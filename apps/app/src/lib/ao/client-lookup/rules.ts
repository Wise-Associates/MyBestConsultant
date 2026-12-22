import { z } from 'zod'
import type { MbcProfile, MbcRevealed } from '@/lib/mbc-search/rules'
import { LEGAL_SUFFIXES } from '../legal-suffixes'
import { words } from '../name-match'
import { PLAIN_EMAIL, domainLabel } from '../origin'
import type { AoContact } from '../types'

// Fiche du client d'un appel d'offres (ADR 0080) : sa société et ses contacts chez Apollo, trouvés d'après ce que l'IA lit
// dans l'AO. Règles pures, testées dans rules.test.ts, sans dépendance serveur (la page lit les types et les libellés).
// L'IA propose (domaine, client final, fonctions, contacts) ; le code vérifie que la société trouvée est bien celle de
// l'AO et écrit seul les demandes à Apollo.

/** Interlocuteur de l'e-mail compris : au plus un contact connu et MAX_CHOSEN décideurs (1 crédit Apollo chacun). */
export const MAX_CHOSEN = 2
/**
 * Recherches du client proposées par l'IA (prompts.ts) : chacune est une demande à Apollo par domaine, payée seulement si
 * une société est trouvée (1 crédit, même si elle n'est pas la bonne et est écartée).
 */
export const MAX_COMPANY_SEARCHES = 3
/** Demandes de société à Apollo par recherche du client : les deux premières recherches qui ont un domaine. */
export const MAX_COMPANY_TRIES = 2
/** Plus grande dépense d'une recherche : société (essais), client final, interlocuteur et décideurs. */
export const MAX_CREDITS = MAX_COMPANY_TRIES + 2 + MAX_CHOSEN
/** Une offre reçue depuis plus longtemps ne lance plus la recherche d'elle-même : le bouton reste. Durée de conservation d'une fiche. */
export const AUTO_LOOKUP_DAYS = 90

const text = (max: number) => z.string().max(max)
const link = z.string().max(500).refine(v => v === '' || /^https:\/\/[^\s"'<>]+$/.test(v))

export const CompanySchema = z.object({
  id: text(40),
  name: text(200),
  domain: text(255),
  website: link,
  linkedinUrl: link,
  industry: text(120),
  employees: z.number().int().positive().nullable(),
  /** Chiffre d'affaires annuel estimé par Apollo, en dollars. */
  revenueUsd: z.number().positive().nullable(),
  address: text(300),
  phone: text(40),
  foundedYear: z.number().int().nullable(),
})
export type ClientCompany = z.infer<typeof CompanySchema>

export const PersonSchema = z.object({
  id: text(24),
  name: text(200),
  title: text(300),
  company: text(300),
  location: text(300),
  linkedinUrl: link,
  email: text(320).refine(v => v === '' || PLAIN_EMAIL.test(v)),
  emailStatus: text(40),
})
export type ClientPerson = z.infer<typeof PersonSchema>

const ContactSchema = PersonSchema.extend({
  /** email : l'interlocuteur lu dans l'AO, complété ; ai : décideur choisi par l'IA. */
  origin: z.enum(['email', 'ai']),
  /** Pourquoi l'IA l'a choisi ; '' pour l'interlocuteur. */
  reason: text(300),
})
export type ClientContact = z.infer<typeof ContactSchema>

export const LookupSchema = z.object({
  at: text(40),
  /** found : société trouvée ; not_found : société introuvable ou différente ; no_client : l'AO ne dit pas qui est le client. */
  status: z.enum(['found', 'not_found', 'no_client']),
  company: CompanySchema.nullable(),
  /** Client final cité par l'AO : sa société seulement, jamais de contact (choix du 2026-12-16 : ne pas contourner l'intermédiaire). */
  endClient: CompanySchema.nullable(),
  contacts: z.array(ContactSchema).max(1 + MAX_CHOSEN),
  /** L'AO ne vient pas du domaine de la société montrée : à vérifier avant d'écrire ou d'envoyer un CV ('' : rien à signaler). */
  warning: text(400),
  /** Ce qui n'a pas abouti, en clair pour le recruteur. */
  notes: z.array(text(300)).max(6),
})
export type ClientLookup = z.infer<typeof LookupSchema>

/** Réponse de /api/recruiter/ao/client/<offre>. */
export interface ClientLookupResponse {
  lookup?: ClientLookup
  /** Aucune fiche : true, la page peut lancer la recherche d'elle-même ; false, seulement sur un clic. */
  auto?: boolean
  /** Une recherche de cette offre est déjà en cours (autre onglet, collègue) : relire dans quelques secondes. */
  running?: boolean
  /** Recherche fermée à ce recruteur (abonnement, adresse à vérifier…) : message à la place du bouton. */
  denied?: string
  error?: string
}

/** La recherche se lance-t-elle d'elle-même à l'ouverture ? Pas pour une offre écartée ni trop ancienne (crédits payés). */
export function startsAlone(offer: { status: string; receivedAt: string }, now: Date): boolean {
  const received = Date.parse(offer.receivedAt)
  return offer.status !== 'ignored' && Number.isFinite(received) && now.getTime() - received <= AUTO_LOOKUP_DAYS * 86_400_000
}

/** Une fiche complète ne se refait pas avant ce délai : elle donnerait la même chose et prendrait une place du jour. */
const REFRESH_AFTER_MS = 24 * 3_600_000
/** « Rechercher à nouveau » : fiche de plus d'un jour, ou à laquelle il manque quelque chose. */
export const canRefresh = (lookup: Pick<ClientLookup, 'at' | 'status' | 'notes'>, nowMs: number): boolean =>
  nowMs - Date.parse(lookup.at) > REFRESH_AFTER_MS || (lookup.status === 'found' && lookup.notes.length > 0)
  // Société introuvable : une nouvelle recherche ne coûte rien tant qu'Apollo ne trouve rien, et peut aboutir (recherche
  // mise en forme autrement par l'IA, fiche créée chez Apollo depuis).
  || lookup.status === 'not_found'

// ── Société : lecture d'Apollo et vérification ───────────────────

const cut = (v: string | null | undefined, max: number) => (v ?? '').replace(/\p{Cc}/gu, ' ').trim().slice(0, max)
const httpsLink = (v: string | null | undefined) => {
  const url = (v ?? '').trim().replace(/^http:\/\//, 'https://')
  return url.length <= 500 && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : ''
}

/** Domaine nu (« https://www.client.fr/x » → « client.fr ») ; '' s'il n'en est pas un. */
export function cleanDomain(value: unknown): string {
  if (typeof value !== 'string') return ''
  const host = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#:]/)[0]
  return host.length <= 253 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/.test(host) ? host : ''
}

const apolloOrganizationSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().nullish(),
  primary_domain: z.string().nullish(),
  website_url: z.string().nullish(),
  linkedin_url: z.string().nullish(),
  industry: z.string().nullish(),
  estimated_num_employees: z.number().nullish(),
  annual_revenue: z.number().nullish(),
  raw_address: z.string().nullish(),
  city: z.string().nullish(),
  country: z.string().nullish(),
  phone: z.string().nullish(),
  primary_phone: z.object({ number: z.string().nullish() }).nullish().catch(null),
  founded_year: z.number().nullish(),
})

/** Société rendue par `organizations/enrich` ; null : aucune (ou fiche sans nom, inutilisable). */
export function parseApolloCompany(json: unknown): ClientCompany | null {
  const parsed = z.object({ organization: apolloOrganizationSchema }).safeParse(json)
  if (!parsed.success) return null
  const o = parsed.data.organization
  const name = cut(o.name, 200)
  if (!name) return null
  const count = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.round(n) : null)
  return {
    id: o.id, name,
    domain: cleanDomain(o.primary_domain) || cleanDomain(o.website_url),
    website: httpsLink(o.website_url), linkedinUrl: httpsLink(o.linkedin_url),
    industry: cut(o.industry, 120),
    employees: count(o.estimated_num_employees), revenueUsd: count(o.annual_revenue),
    address: cut(o.raw_address, 300) || cut([o.city, o.country].filter(Boolean).join(', '), 300),
    phone: cut(o.primary_phone?.number || o.phone, 40).replace(/[^\d+().\s-]/g, ''),
    foundedYear: count(o.founded_year),
  }
}

const MINOR = new Set(['de', 'des', 'du', 'la', 'le', 'les', 'l', 'd', 'et', 'en', 'au', 'aux', 'the', 'of', 'and'])
// « France » n'est pas retiré ici, au contraire de l'empreinte d'une offre : « Air France » deviendrait « Air », retrouvé
// dans « Air Liquide ».
const nameWords = (name: string) => {
  const kept = words(name).filter(w => !MINOR.has(w) && (w === 'france' || !LEGAL_SUFFIXES.has(w)))
  return kept.length ? kept : words(name)
}

/** Mot seul assez distinctif pour reconnaître une société dont il ouvre le nom (« Orange » → « Orange Business »). */
const MIN_SINGLE_WORD = 3

/**
 * Même société d'après les noms : identiques à la forme juridique et à la casse près, l'un ouvre l'autre (« Capgemini » et
 * « Capgemini Engineering »), ou l'un est le sigle de l'autre. Un nom contenu ailleurs ne suffit pas (« Banque Populaire »
 * et « Crédit Populaire »). `exact` : sans « l'un ouvre l'autre », sauf pour « France » (« Orange » n'est pas « Orange County »).
 */
export function sameCompanyName(a: string, b: string, exact = false): boolean {
  const names = [a, b].map(name => ({ kept: nameWords(name), all: words(name) })).sort((x, y) => x.kept.length - y.kept.length)
  const [short, long] = names.map(n => n.kept)
  if (!short.length) return false
  // Tous les mots aussi : « L'Oréal » et « LOreal ».
  if (short.join('') === long.join('') || names[0].all.join('') === names[1].all.join('')) return true
  const opens = short.join('').length >= MIN_SINGLE_WORD && short.every((w, i) => long[i] === w)
  if (opens && (!exact || long.slice(short.length).join() === 'france')) return true
  // Sigle, avec ou sans ses petits mots : « SNCF », « EDF » (Électricité de France).
  return short.length === 1 && short[0].length >= MIN_SINGLE_WORD
    && [long, names[1].all].some(list => list.length >= MIN_SINGLE_WORD && list.map(w => w[0]).join('').startsWith(short[0]))
}

/**
 * La société rendue par Apollo est-elle celle de l'AO ? Oui si son domaine est celui de l'adresse qui a envoyé l'AO
 * (`senderDomain`, '' si cette adresse ne désigne pas le client ; `exactName` : société cherchée par son nom seul), si les noms désignent la même société, ou si son domaine
 * est le nom du client collé (« Sopra Steria » et soprasteria.com). Sinon elle n'est jamais montrée.
 */
export function isExpectedCompany(company: Pick<ClientCompany, 'name' | 'domain'>, expected: { name: string; senderDomain: string; exactName?: boolean }): boolean {
  const { domain } = company
  if (domain && expected.senderDomain && (expected.senderDomain === domain || expected.senderDomain.endsWith(`.${domain}`))) return true
  if (!expected.name.trim()) return false
  if (sameCompanyName(expected.name, company.name, expected.exactName)) return true
  const label = domain ? words(domainLabel(`x@${domain}`)).join('') : ''
  return label.length >= MIN_SINGLE_WORD && label === nameWords(expected.name).join('')
}

/**
 * Avertissement quand l'AO vient d'un autre domaine que celui de la société reconnue : un fraudeur qui signe du nom d'un
 * vrai acheteur obtiendrait sinon la fiche de cet acheteur à côté de SA propre adresse. Comparaison stricte : une autre
 * extension (« client-test.com » pour « client-test.fr ») est l'imitation la plus courante. '' : rien à signaler.
 */
export function domainWarning(company: Pick<ClientCompany, 'name' | 'domain'> | null, senderDomain: string, email: string): string {
  if (!company?.domain) return ''
  const foreign = [email.split('@')[1]?.toLowerCase() ?? '', senderDomain].find(host => host && host !== company.domain && !host.endsWith(`.${company.domain}`))
  return foreign
    ? `Cet appel d’offres vient de ${foreign}, qui n’est pas le domaine connu de ${company.name} (${company.domain}). Vérifiez l’expéditeur avant de lui écrire ou d’envoyer un CV.`.slice(0, 400)
    : ''
}

// ── Contacts ─────────────────────────────────────────────────────

/** Personne à compléter chez Apollo : il lui faut un nom entier, et une adresse ou le domaine de sa société. */
export interface KnownPerson { name: string; email: string; domain: string }

const ROLE_MAILBOX = /^(?:no-?reply|ne-?pas-?repondre|contact|achats?|info|commercial|recrutement|jobs?|ao|marches?|appels?-?d?-?offres?|notifications?|support|admin)[._+@-]/i

/** « Service achats », « Direction des SI » : un expéditeur qui n'est pas une personne. */
const TEAM_NAME = /^(?:service|direction|d[ée]partement|[ée]quipe|p[ôo]le|cellule|achats?|recrutement|contact|support|team)\b/i

/** Nom entier d'une personne (« Camille Exemple »), pas une boîte de service ni un prénom seul. */
export const isPersonName = (name: string) => words(name).length >= 2 && !TEAM_NAME.test(name.trim())

/**
 * Interlocuteur à demander à Apollo ; null si l'AO ne donne pas le nom d'une personne (boîte de service, nom de société) :
 * Apollo ne chercherait personne de précis.
 */
export function knownPersonOf(contact: AoContact | null, clientName: string, domain: string): KnownPerson | null {
  const name = contact?.name.trim() ?? ''
  if (!contact || !isPersonName(name) || (clientName && sameCompanyName(name, clientName))) return null
  const email = PLAIN_EMAIL.test(contact.email) && !ROLE_MAILBOX.test(contact.email) ? contact.email.toLowerCase() : ''
  return email || domain ? { name: name.slice(0, 200), email, domain } : null
}

/** La personne rendue est-elle celle demandée ? Même adresse, ou tous les mots d'un nom dans l'autre. */
export function isSamePerson(known: Pick<KnownPerson, 'name' | 'email'>, found: Pick<ClientPerson, 'name' | 'email'>): boolean {
  if (known.email && found.email.toLowerCase() === known.email) return true
  const [a, b] = [words(known.name), words(found.name)]
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.length >= 2 && short.every(w => long.includes(w))
}

/** Profil de recherche (nom de famille masqué : « Du***t » ou « D. ») qui est peut-être l'interlocuteur déjà connu : pas payé deux fois. */
export function looksLikeKnown(profile: Pick<MbcProfile, 'firstName' | 'lastNameMasked'>, known: Pick<KnownPerson, 'name'> | null): boolean {
  if (!known) return false
  const name = words(known.name)
  const first = words(profile.firstName)
  const last = words(profile.lastNameMasked.split(/[*.]/)[0]).join('')
  return first.length > 0 && first.every(w => name.includes(w)) && last.length > 0 && name.some(w => !first.includes(w) && w.startsWith(last))
}

export function toClientPerson(p: MbcRevealed): ClientPerson {
  return {
    id: p.id.slice(0, 24), name: cut(p.name, 200), title: cut(p.title, 300), company: cut(p.company, 300), location: cut(p.location, 300),
    linkedinUrl: httpsLink(p.linkedinUrl), email: p.email.length <= 320 && PLAIN_EMAIL.test(p.email) ? p.email : '', emailStatus: cut(p.emailStatus, 40),
  }
}

/** Corps de la recherche de personnes d'Apollo (sans crédit) : employés de la société, aux fonctions demandées par l'IA. */
export function employeesQuery(companyId: string, titles: string[], inFrance: boolean) {
  return {
    organization_ids: [companyId], person_titles: titles, include_similar_titles: true,
    ...(inFrance ? { person_locations: ['France'] } : {}),
    // L'IA lit toute la page : assez large pour qu'une fonction fréquente (informatique) ne cache pas les achats.
    page: 1, per_page: 50,
  }
}

/** Corps de l'enrichissement (1 crédit par personne trouvée) : l'interlocuteur par son nom, les décideurs par leur identifiant. */
export function peopleRequest(known: KnownPerson | null, ids: string[]) {
  return {
    details: [
      ...(known ? [{ name: known.name, ...(known.email ? { email: known.email } : {}), ...(known.domain ? { domain: known.domain } : {}) }] : []),
      ...ids.map(id => ({ id })),
    ],
  }
}

// ── Affichage ────────────────────────────────────────────────────

/** Secteurs d'Apollo (en anglais) les plus courants chez les clients d'AO ; un autre secteur s'affiche tel quel. */
const INDUSTRY_LABEL: Record<string, string> = {
  'information technology & services': 'Services informatiques', 'computer software': 'Logiciels', internet: 'Internet',
  'management consulting': 'Conseil en management', 'staffing & recruiting': 'Recrutement et intérim', 'human resources': 'Ressources humaines',
  banking: 'Banque', 'investment banking': 'Banque d’investissement', 'investment management': 'Gestion d’actifs', 'financial services': 'Services financiers',
  insurance: 'Assurance', accounting: 'Comptabilité et audit', 'government administration': 'Administration publique', 'public policy': 'Politique publique',
  'higher education': 'Enseignement supérieur', 'education management': 'Éducation', research: 'Recherche', 'hospital & health care': 'Santé',
  pharmaceuticals: 'Pharmacie', telecommunications: 'Télécommunications', utilities: 'Énergie et services publics', 'oil & energy': 'Énergie',
  'renewables & environment': 'Environnement et renouvelables', construction: 'Construction', 'real estate': 'Immobilier', automotive: 'Automobile',
  'aviation & aerospace': 'Aéronautique et spatial', 'defense & space': 'Défense et spatial', 'transportation/trucking/railroad': 'Transport',
  'logistics & supply chain': 'Logistique', retail: 'Distribution', 'consumer goods': 'Biens de consommation', 'food & beverages': 'Agroalimentaire',
  'luxury goods & jewelry': 'Luxe', 'media production': 'Médias', 'broadcast media': 'Audiovisuel', 'nonprofit organization management': 'Association',
}
export const industryLabel = (industry: string) => INDUSTRY_LABEL[industry.toLowerCase()] ?? industry

/** « 4,5 Md $ » : arrondi, c'est une estimation. */
export const formatRevenue = (usd: number) =>
  new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumSignificantDigits: 2, style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' }).format(usd)
