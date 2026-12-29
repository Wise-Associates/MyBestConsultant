import { z } from 'zod'
import { words } from '../name-match'
import {
  CompanySchema, PersonSchema, canRefresh, sameCompanyName, withoutForeignEmail, type ClientCompany, type ClientContact, type ClientLookup, type CompanyRelative,
} from '../client-lookup/rules'

// Dossier complet du client d'un AO (ADR 0089, page /recruiter/parametres/boites-ao/<offre>/client) : raison de l'appel
// d'offres, projets et points de douleur de la direction qui a le besoin, contacts, histoire, groupe et autres projets de la
// société, trouvés chez Apollo puis sur le web. Règles pures, testées
// dans rules.test.ts, sans dépendance serveur (la page lit les types et les libellés). **L'IA cherche, le code vérifie** :
// une information du web sans lien rendu par la recherche elle-même n'est jamais gardée.

/** Contacts du dossier, ceux de la fiche simple (3 au plus) compris. */
export const MAX_DOSSIER_CONTACTS = 10
/** Crédits Apollo au plus pour un dossier, en plus de ceux de la fiche simple : société à compléter, puis personnes. */
export const MAX_DOSSIER_CREDITS = 7
/** En dessous, Apollo n'a presque personne : on cherche sur le web qui est publiquement en poste. */
export const MIN_CONTACTS = 3
export const MAX_WEB_PEOPLE = 6

const text = (max: number) => z.string().max(max)

// ── Sources ──────────────────────────────────────────────────────

const SourceSchema = z.object({ url: z.string().max(500).refine(url => urlKey(url) !== ''), title: text(150) })
/** Page du web rendue par la recherche du modèle. */
export type WebSource = z.infer<typeof SourceSchema>
/** Pages rendues par la recherche, par adresse simplifiée (urlKey). */
export type SeenSources = ReadonlyMap<string, WebSource>

/** Adresse simplifiée pour comparer deux liens (www, ancre, barre finale, suivi publicitaire) ; '' : pas un lien du web. */
export function urlKey(raw: string): string {
  let url: URL
  try { url = new URL(raw.trim()) } catch { return '' }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return ''
  for (const name of [...url.searchParams.keys()]) if (/^utm_/i.test(name)) url.searchParams.delete(name)
  const query = url.searchParams.toString()
  return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`
}

/** La page (lien valide) est-elle sur ce site, sous-domaines compris ? */
export function isOnSite(url: string, site: string): boolean {
  const { hostname } = new URL(url)
  return hostname === site || hostname.endsWith(`.${site}`)
}

/** Sources citées par un bloc du dossier, dans l'ordre ; `cite` rend le rang du lien, ou null si la recherche ne l'a pas rendu. */
export function citations(seen: SeenSources) {
  const sources: WebSource[] = []
  const ranks = new Map<string, number>()
  return {
    sources,
    cite(raw: unknown): number | null {
      const key = typeof raw === 'string' ? urlKey(raw) : ''
      const source = key ? seen.get(key) : undefined
      if (!source) return null
      const rank = ranks.get(key) ?? sources.push(source) - 1
      ranks.set(key, rank)
      return rank
    },
  }
}

// ── Recherche sur une société ────────────────────────────────────

export const GROUP_LINKS = { parent: 'Maison mère', shareholder: 'Actionnaire', subsidiary: 'Filiale', sister: 'Société sœur' } as const
export type GroupLink = keyof typeof GROUP_LINKS

/** Points de douleur des projets du client : ce qui y pose problème, un angle pour lui écrire. Toujours avec leur preuve. */
export const PAIN_KINDS = {
  delay: 'Retard ou surcoût', legacy: 'Système ancien', resources: 'Compétences ou moyens', compliance: 'Mise en conformité', incident: 'Panne ou sécurité',
  usage: 'Utilisateurs ou données', steering: 'Pilotage du projet', other: 'Autre',
} as const
export type PainKind = keyof typeof PAIN_KINDS
const painKind = z.enum(['delay', 'legacy', 'resources', 'compliance', 'incident', 'usage', 'steering', 'other'])

/**
 * Recherche enregistrée avant les points de douleur (`painPoints` null, 2026-12-28) : ils n'ont pas été cherchés, ce qui
 * n'est pas « aucun trouvé ». Elle reste affichée et « Compléter la recherche » les ajoute.
 */
export const lacksPainPoints = (found: { painPoints: unknown[] | null } | null) => !!found && !found.painPoints

const MAX_HISTORY = 10
const MAX_GROUP = 12
const MAX_PROJECTS = 8
const MAX_PAINS = 6
export const RESEARCH_LIMITS = { history: MAX_HISTORY, group: MAX_GROUP, projects: MAX_PROJECTS, painPoints: MAX_PAINS } as const

const rank = z.number().int().nonnegative()
/** Modèle qui a cherché ; affiché avec les sources. */
const by = z.enum(['claude', 'gpt4o'])
export type SearchedBy = z.infer<typeof by>

/** Problème publié sur le web ; `project` : '' quand la page parle des projets en général. */
const WebPainSchema = z.object({ kind: painKind, problem: text(200), project: text(150), detail: text(350), period: text(40), source: rank })

export const ResearchSchema = z.object({
  at: text(40),
  by,
  /** Site officiel d'après le modèle, lu par la recherche (prompts.ts) ; sert à demander à Apollo une société qu'il n'avait pas trouvée, dont le nom est alors vérifié. */
  domain: text(255),
  activity: text(400),
  headquarters: text(200),
  /** Source de l'activité et du siège ; null : aucune, les deux sont alors vides. */
  source: rank.nullable(),
  /** `date` : « 2019 », « 2019-05 » ou « 2019-05-12 » ; la plus récente d'abord. */
  history: z.array(z.object({ date: text(10), fact: text(300), source: rank })).max(MAX_HISTORY),
  group: z.array(z.object({ name: text(120), link: z.enum(['parent', 'shareholder', 'subsidiary', 'sister']), detail: text(160), source: rank })).max(MAX_GROUP),
  projects: z.array(z.object({ name: text(150), detail: text(350), period: text(40), source: rank })).max(MAX_PROJECTS),
  painPoints: z.array(WebPainSchema).max(MAX_PAINS).nullable().default(null),
  sources: z.array(SourceSchema),
  /** Informations données par l'IA et écartées faute de source vérifiable. */
  dropped: z.number().int().nonnegative(),
})
export type CompanyResearch = z.infer<typeof ResearchSchema>

/** Taille de `dataJson` dans ao_client_profiles (20 000), avec une marge. */
const MAX_JSON = 19_500

/** Recherche ramenée à ce que la base accepte : la plus longue des listes perd ses derniers éléments (les moins utiles). */
export function fitResearch(research: CompanyResearch, max = MAX_JSON): CompanyResearch {
  let fitted = research
  const size = (value: unknown) => JSON.stringify(value).length
  while (size(fitted) > max) {
    const [longest] = (['history', 'group', 'projects', 'painPoints'] as const).toSorted((a, b) => size(fitted[b]) - size(fitted[a]))
    const list = fitted[longest]
    if (!list?.length) break
    fitted = keepCitedSources({ ...fitted, [longest]: list.slice(0, -1) })
  }
  return fitted
}

function keepCitedSources(r: CompanyResearch): CompanyResearch {
  const used = [...new Set([r.source, ...[...r.history, ...r.group, ...r.projects, ...(r.painPoints ?? [])].map(item => item.source)].filter(s => s !== null))]
  const moved = <T extends { source: number }>(items: T[]) => items.map(item => ({ ...item, source: used.indexOf(item.source) }))
  return {
    ...r, source: r.source === null ? null : used.indexOf(r.source), history: moved(r.history), group: moved(r.group), projects: moved(r.projects),
    painPoints: r.painPoints && moved(r.painPoints), sources: used.map(i => r.sources[i]),
  }
}

// ── Raison de l'appel d'offres ───────────────────────────────────

export const REASON_KINDS = {
  project: 'Nouveau projet', regulation: 'Obligation réglementaire', replacement: 'Remplacement', growth: 'Croissance', reinforcement: 'Renfort d’équipe',
  other: 'Autre raison', unknown: 'Raison inconnue',
} as const
export type ReasonKind = keyof typeof REASON_KINDS
export const CONFIDENCE = { high: 'Indices solides', medium: 'Indices partiels', low: 'Peu d’indices' } as const
export type Confidence = keyof typeof CONFIDENCE

export const MAX_TENDER_PAINS = 4
export const ReasonSchema = z.object({
  at: text(40),
  by,
  kind: z.enum(['project', 'regulation', 'replacement', 'growth', 'reinforcement', 'other', 'unknown']),
  confidence: z.enum(['high', 'medium', 'low']),
  /** Déduction de l'IA, toujours présentée comme telle. */
  summary: text(600),
  /** Passages de l'AO, vérifiés mot pour mot (isQuoted). */
  quotes: z.array(text(300)).max(5),
  /** Ce que l'AO dit poser problème, chacun avec sa phrase, vérifiée mot pour mot. */
  painPoints: z.array(z.object({ kind: painKind, problem: text(200), quote: text(300) })).max(MAX_TENDER_PAINS).nullable().default(null),
  /** Faits publiés sur le web. */
  facts: z.array(z.object({ fact: text(300), source: rank })).max(5),
  hypotheses: z.array(text(300)).max(4),
  sources: z.array(SourceSchema),
})
export type TenderReason = z.infer<typeof ReasonSchema>

/** Le passage est-il bien dans le texte ? Casse, accents, ponctuation et espaces ignorés ; trois mots au moins. */
export function isQuoted(quote: string, source: string): boolean {
  const wanted = words(quote)
  return wanted.length >= 3 && ` ${words(source).join(' ')} `.includes(` ${wanted.join(' ')} `)
}

// ── Direction qui a le besoin ────────────────────────────────────

const MAX_DIRECTION_PROJECTS = 6
const MAX_DIRECTION_PAINS = 5
export const DIRECTION_LIMITS = { projects: MAX_DIRECTION_PROJECTS, painPoints: MAX_DIRECTION_PAINS } as const

/**
 * Projets et points de douleur de la direction (métier) qui a le besoin de l'AO, et non de toute la société (demande du
 * 2026-12-29). Propre à l'offre : deux AO du même client viennent souvent de deux directions.
 */
export const DirectionSchema = z.object({
  at: text(40),
  by,
  /** « Direction des risques » ; '' : l'AO ne permet pas de la reconnaître, les listes sont alors vides. */
  name: text(120),
  /** Nommée par l'AO (vérifié, prompts.ts) ; false : déduite de la mission par l'IA, présentée comme telle. */
  inTender: z.boolean(),
  /** Société de cette direction, telle que cherchée : le client final s'il y en a un, sinon le client. */
  company: text(200),
  part: z.enum(['client', 'endClient']),
  /** Département français du lieu de la mission (« 75 ») ; '' : inconnu. */
  area: text(3),
  /** `place` : lieu donné par la page ; `area` : son département ; `link` : ce qui rattache le projet à la direction. */
  projects: z.array(z.object({ name: text(150), detail: text(450), period: text(40), place: text(80), area: text(3), link: text(200), source: rank })).max(MAX_DIRECTION_PROJECTS),
  painPoints: z.array(WebPainSchema).max(MAX_DIRECTION_PAINS),
  sources: z.array(SourceSchema),
  dropped: z.number().int().nonnegative(),
})
export type ClientDirection = z.infer<typeof DirectionSchema>
/** Ce que rend la recherche : `part` est ajouté par le déroulé, qui sait chez qui il a cherché (engine.ts). */
export type FoundDirection = Omit<ClientDirection, 'part'>

/** Projet mené dans le département du lieu de la mission ; un lieu inconnu d'un côté ou de l'autre ne compte pas. */
export const isInSameArea = (project: { area: string }, direction: { area: string }) => !!direction.area && project.area === direction.area

const sameText = (a: string, b: string) => words(a).join(' ') === words(b).join(' ')

/** Projets et points de douleur du reste de la société : sans ceux déjà montrés pour la direction. */
export function outsideDirection(research: CompanyResearch, direction: ClientDirection | null): Pick<CompanyResearch, 'projects' | 'painPoints'> {
  return {
    projects: research.projects.filter(p => !direction?.projects.some(d => sameText(d.name, p.name))),
    painPoints: research.painPoints && research.painPoints.filter(p => !direction?.painPoints.some(d => sameText(d.problem, p.problem))),
  }
}

// ── Contacts ─────────────────────────────────────────────────────

const DossierContactSchema = PersonSchema.extend({
  id: text(40),
  /** ai : employé trouvé chez Apollo et choisi par l'IA ; web : cité par une page publique pour sa fonction. */
  origin: z.enum(['ai', 'web']),
  reason: text(300),
  source: SourceSchema.nullable(),
})
/** Contact ajouté par le dossier à ceux de la fiche simple. */
export type DossierContact = z.infer<typeof DossierContactSchema>
/** Contact affiché : ceux de la fiche simple n'ont pas de source web. */
export type ShownContact = Omit<ClientContact, 'origin'> & { origin: ClientContact['origin'] | 'web'; source?: WebSource | null }

export const CONTACT_ROLES = { known: 'Interlocuteur de l’appel d’offres', purchasing: 'Achats', it: 'Informatique et données', leadership: 'Direction générale', business: 'Métiers' } as const
export type ContactRole = keyof typeof CONTACT_ROLES

const has = (title: string, list: ReadonlySet<string>) => words(title).some(w => list.has(w))
const PURCHASING = new Set(['achat', 'achats', 'acheteur', 'acheteuse', 'purchasing', 'procurement', 'buyer', 'sourcing', 'approvisionnement', 'approvisionnements'])
const IT = new Set(['dsi', 'si', 'it', 'cio', 'cto', 'cdo', 'ciso', 'rssi', 'informatique', 'informatiques', 'digital', 'numerique', 'data', 'donnees', 'technology', 'technologies', 'software', 'infrastructure', 'infrastructures', 'architecte', 'architect', 'cybersecurite', 'cybersecurity'])
const LEADERSHIP = new Set(['ceo', 'pdg', 'president', 'presidente', 'gerant', 'gerante', 'founder', 'cofounder', 'fondateur', 'fondatrice'])

/** Rôle d'après l'intitulé du poste : le classement ne dépend pas de l'IA. */
export function roleOf(contact: Pick<ShownContact, 'origin' | 'title'>): ContactRole {
  if (contact.origin === 'email') return 'known'
  if (has(contact.title, PURCHASING)) return 'purchasing'
  if (has(contact.title, IT) || /syst[èe]mes? d['’]information|information systems?/i.test(contact.title)) return 'it'
  // « Vice President, Risk » dirige un domaine, pas la société.
  if ((has(contact.title, LEADERSHIP) && !/vice/i.test(contact.title)) || /directeur g[ée]n[ée]ral|directrice g[ée]n[ée]rale|managing director/i.test(contact.title)) return 'leadership'
  return 'business'
}

/** Contacts par rôle, rôles vides omis, dans l'ordre des libellés. */
export function contactsByRole(contacts: ShownContact[]): { role: ContactRole; contacts: ShownContact[] }[] {
  return (Object.keys(CONTACT_ROLES) as ContactRole[])
    .map(role => ({ role, contacts: contacts.filter(c => roleOf(c) === role) }))
    .filter(g => g.contacts.length > 0)
}

// ── Dossier ──────────────────────────────────────────────────────

/** Parties cherchées séparément : l'échec de l'une laisse les autres, « Compléter » ne refait qu'elle. */
export const DOSSIER_PARTS = ['client', 'endClient', 'reason', 'direction', 'contacts'] as const
export type DossierPart = (typeof DOSSIER_PARTS)[number]

export const StoredDossierSchema = z.object({
  at: text(40),
  companies: z.array(z.object({
    part: z.enum(['client', 'endClient']),
    name: text(200),
    company: CompanySchema.nullable(),
    /** Ce qui retrouve la recherche web de cette société, partagée par ses autres AO (store.ts, companyKey). */
    key: z.object({ name: text(200), domain: text(255) }),
  })).max(2),
  contacts: z.array(DossierContactSchema).max(MAX_DOSSIER_CONTACTS),
  reason: ReasonSchema.nullable(),
  /** null : pas cherchée (dossier d'avant le 2026-12-29) ou recherche en échec ; « Compléter la recherche » l'ajoute. */
  direction: DirectionSchema.nullable().default(null),
  missing: z.array(z.enum(DOSSIER_PARTS)),
  notes: z.array(text(300)).max(8),
  /** AO venu d'un autre domaine que celui de la société trouvée par le dossier (domainWarning). */
  warning: text(400),
})
/** Dossier tel qu'enregistré : les contacts de la fiche simple et les recherches sur les sociétés restent dans leurs documents. */
export type StoredDossier = z.infer<typeof StoredDossierSchema>

/** Retire la fin de chaque liste, dans l'ordre donné, tant que la donnée dépasse `max` caractères. */
function trimToFit(data: unknown, lists: (unknown[] | undefined)[], max: number, afterEach: () => void) {
  for (const list of lists) {
    while (list?.length && JSON.stringify(data).length > max) {
      list.pop()
      afterEach()
    }
  }
}
/** Sources rangées dans l'ordre où elles sont citées (citations) : celles de ce qui a été retiré sont les dernières. */
const dropUncited = (sources: WebSource[], cited: { source: number }[]) => {
  sources.length = Math.min(sources.length, Math.max(0, ...cited.map(item => item.source + 1)))
}

/**
 * Dossier ramené à ce que la base accepte : filiales (leur nombre reste affiché), hypothèses, extraits, faits et points de
 * douleur partent d'abord ; les contacts, payés, en dernier. La direction est mesurée à part : elle a son document
 * (store.ts), elle ne fait donc rien perdre au reste.
 */
export function fitDossier(dossier: StoredDossier, max = MAX_JSON): StoredDossier {
  const { direction, ...rest } = structuredClone(dossier)
  const { companies, reason, contacts } = rest
  trimToFit(rest, [
    ...companies.map(c => c.company?.group?.subsidiaries), reason?.hypotheses, reason?.quotes, reason?.facts, reason?.painPoints ?? undefined, contacts,
  ], max, () => { if (reason) dropUncited(reason.sources, reason.facts) })
  if (direction) trimToFit(direction, [direction.painPoints, direction.projects], max, () => dropUncited(direction.sources, [...direction.projects, ...direction.painPoints]))
  return { ...rest, direction }
}

export interface DossierCompany { part: 'client' | 'endClient'; name: string; company: ClientCompany | null; research: CompanyResearch | null }

/** Dossier affiché. */
export interface ClientDossier {
  at: string
  companies: DossierCompany[]
  contacts: ShownContact[]
  reason: TenderReason | null
  direction: ClientDirection | null
  missing: DossierPart[]
  notes: string[]
  /** AO venu d'un autre domaine que celui du client (domainWarning). */
  warning: string
}

/** Réponse de /api/recruiter/ao/client/<offre>/dossier. */
export interface ClientDossierResponse {
  dossier?: ClientDossier
  /** L'AO ne dit pas qui est le client : rien à chercher. */
  noClient?: boolean
  /** Avec `noClient` : la lecture de l'AO peut être refaite (un jour après). */
  retry?: boolean
  /** Aucun dossier : true, la page peut lancer la recherche d'elle-même. */
  auto?: boolean
  running?: boolean
  denied?: string
  error?: string
}

/** Société de la fiche simple changée depuis (fiche refaite) : le dossier est celui d'une autre société. */
export function isForSameClient(dossier: Pick<StoredDossier, 'companies'>, lookup: Pick<ClientLookup, 'company'>): boolean {
  const known = dossier.companies.find(c => c.part === 'client')?.company
  return !lookup.company || !known || known.id === lookup.company.id
}

/** `lookup` null : fiche simple jamais obtenue (Apollo en panne). */
export function dossierView(
  dossier: StoredDossier, lookup: Pick<ClientLookup, 'contacts' | 'warning'> | null, researches: (CompanyResearch | null)[],
): ClientDossier {
  // Adresse écrite dans l'AO (sans statut Apollo) : retirée si le dossier découvre qu'il vient d'un autre domaine, comme sur la
  // fiche simple. Adresse d'Apollo : masquée si le dossier découvre que la fiche de la société a le site d'un autre organisme.
  const client = dossier.companies.find(c => c.part === 'client')?.company ?? null
  const known: ShownContact[] = (lookup?.contacts ?? []).map(c => (
    c.origin === 'email' && c.emailStatus === '' ? { ...c, email: dossier.warning ? '' : c.email } : withoutForeignEmail(c, client)
  ))
  const companies = dossier.companies.map(({ part, name, company }, i) => ({ part, name, company, research: researches[i] ?? null }))
  // Recherche sur une société en échec, non enregistrée, déjà purgée ou sans points de douleur, direction pas encore cherchée : à compléter.
  const missing = DOSSIER_PARTS.filter(part => dossier.missing.includes(part) || (part === 'reason' && lacksPainPoints(dossier.reason)) || (part === 'direction' && !dossier.direction)
    || companies.some(c => c.part === part && (!c.research || lacksPainPoints(c.research))))
  return {
    at: dossier.at, companies, missing,
    contacts: [...known, ...dossier.contacts.filter(c => !known.some(k => k.id === c.id))].slice(0, MAX_DOSSIER_CONTACTS),
    reason: dossier.reason, direction: dossier.direction, notes: dossier.notes, warning: lookup?.warning || dossier.warning,
  }
}

// ── Groupe ───────────────────────────────────────────────────────

/** Société du groupe à l'écran ; `source` null : donnée d'Apollo. */
export interface GroupNode { name: string; label: string; detail: string; source: WebSource | null }
export interface GroupTree { head: GroupNode | null; owners: GroupNode[]; sisters: GroupNode[]; subsidiaries: GroupNode[]; hiddenSubsidiaries: number }

/** Groupe d'Apollo complété par la recherche web : une société donnée par les deux n'apparaît qu'une fois, avec la page qui la cite. */
export function groupTree({ company, research }: Pick<DossierCompany, 'company' | 'research'>): GroupTree {
  const fromApollo = (r: CompanyRelative | null | undefined, label: string): GroupNode[] => (r
    ? [{ name: r.name, label, detail: [r.country, r.employees && `${r.employees.toLocaleString('fr-FR')} personnes`].filter(Boolean).join(' · '), source: null }] : [])
  const known = company?.group
  const head = fromApollo(known?.ultimateParent, 'Tête du groupe')
  const owners = fromApollo(known?.parent, GROUP_LINKS.parent)
  const sisters: GroupNode[] = []
  const subsidiaries = (known?.subsidiaries ?? []).flatMap(s => fromApollo(s, GROUP_LINKS.subsidiary))
  const listOf: Record<GroupLink, GroupNode[]> = { parent: owners, shareholder: owners, subsidiary: subsidiaries, sister: sisters }
  for (const { name, link, detail, source } of research?.group ?? []) {
    const node = [...head, ...owners, ...sisters, ...subsidiaries].find(n => sameCompanyName(n.name, name, true))
    const page = research?.sources[source] ?? null
    if (node) Object.assign(node, { detail: node.detail || detail, source: node.source ?? page })
    else listOf[link].push({ name, label: GROUP_LINKS[link], detail, source: page })
  }
  return { head: head[0] ?? null, owners, sisters, subsidiaries, hiddenSubsidiaries: Math.max(0, (known?.subsidiariesTotal ?? 0) - (known?.subsidiaries.length ?? 0)) }
}

const REFRESH_AFTER_MS = 24 * 3_600_000
/**
 * Ce que « Rechercher à nouveau » peut refaire : `missing`, les seules parties qui ont échoué ; `all`, tout, un jour après ;
 * null, rien (le même dossier serait payé deux fois).
 */
export function refreshScope(dossier: Pick<ClientDossier, 'at' | 'missing'>, nowMs: number): 'missing' | 'all' | null {
  if (dossier.missing.length > 0) return 'missing'
  return nowMs - Date.parse(dossier.at) > REFRESH_AFTER_MS ? 'all' : null
}

/**
 * Recherche à faire ; null : aucune, le dossier est rendu tel quel. `fresh` : les recherches sur les sociétés sont refaites ;
 * un premier dossier relit celles déjà payées pour un autre AO.
 */
export function searchToRun(dossier: Pick<ClientDossier, 'at' | 'missing'> | null, refresh: boolean, nowMs: number): { scope: 'missing' | 'all'; fresh: boolean } | null {
  if (!dossier) return { scope: 'all', fresh: false }
  const scope = refresh ? refreshScope(dossier, nowMs) : null
  return scope && { scope, fresh: scope === 'all' }
}

/**
 * L'identification du client (fiche simple, ADR 0080) est-elle refaite aussi ? Elle n'a pas de bouton à elle : sans cela, un
 * client mal lu le resterait 90 jours. Oui quand tout est refait, ou quand l'AO n'avait pas donné de client ; non pour
 * compléter un dossier, qui garde ses sociétés. Une société dont le site n'a jamais été comparé au site cherché (fiche d'avant
 * le 2026-12-28) est revue dès qu'une recherche part : ses contacts peuvent être ceux d'un autre organisme.
 */
export function redoesLookup(
  lookup: Pick<ClientLookup, 'at' | 'status' | 'notes' | 'company'>, dossier: Pick<ClientDossier, 'at' | 'missing'> | null, refresh: boolean, nowMs: number,
): boolean {
  if (lookup.company && !lookup.company.searchedDomain) return searchToRun(dossier, refresh, nowMs) !== null
  if (!refresh || !canRefresh(lookup, nowMs)) return false
  return lookup.status === 'no_client' || (!!dossier && refreshScope(dossier, nowMs) === 'all')
}

/** Toutes les pages citées, sans doublon, numérotées de 1 : le même numéro partout dans la page. */
export function numberedSources(dossier: Pick<ClientDossier, 'companies' | 'contacts' | 'reason' | 'direction'>): { list: WebSource[]; numberOf: (source: WebSource) => number } {
  const list = new Map<string, WebSource>()
  const all = [
    ...(dossier.reason?.sources ?? []), ...(dossier.direction?.sources ?? []), ...dossier.contacts.flatMap(c => (c.source ? [c.source] : [])),
    ...dossier.companies.flatMap(c => c.research?.sources ?? []),
  ]
  for (const source of all) if (!list.has(urlKey(source.url))) list.set(urlKey(source.url), source)
  const keys = [...list.keys()]
  return { list: [...list.values()], numberOf: source => keys.indexOf(urlKey(source.url)) + 1 }
}

/** « 2019-05-12 » → « 12/05/2019 », « 2019-05 » → « 05/2019 ». */
export const formatHistoryDate = (date: string) => date.split('-').reverse().join('/')

/** « +5 % », « −12 % ». */
export const formatGrowth = (rate: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(rate)
