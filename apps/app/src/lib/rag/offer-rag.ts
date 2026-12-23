import { createHash } from 'node:crypto'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import type { ZoneUrls } from '@mbc/core/zones'
import { OBFUSCATED_EMAIL, namesToHide, removePersonalContacts } from '@/lib/ao/anonymize'
import { parseOfferDate } from '@/lib/ao/dates'
import { replaceNames, words } from '@/lib/ao/name-match'
import type { AoEmail, AoEngagement, AoOffer } from '@/lib/ao/types'
import { parseDescription, stripInline } from '@/lib/description-sections'
import { aoOfferIdOfJob } from '@/lib/job-origin'
import { payText } from '@mbc/core/job-pay'
import { cvTextForScoring } from '@/lib/match-scoring'
import type { OfferCriteriaSet } from '@/lib/offer-criteria'
import { PERSONAL_LINK, RAG_PAGE_DEFAULT, RAG_PAGE_MAX } from './cv-rag'
import type { RagFields } from './rag-filter'
import { aoPageUrl, jobPageUrl, originalAdUrl } from './rag-links'

// Appels d'offres (AO) et offres publiques exposés au système de matching RAG (ADR 0071) : règles pures, testées dans
// offer-rag.test.ts. Décisions de l'utilisateur du 2026-12-09 : AO de toutes les organisations (chacun porte son
// organisation : au lecteur de ne pas mélanger les organisations), client nommé, coordonnées et noms des personnes
// (expéditeurs, interlocuteur) retirés, tous les statuts avec statut et date limite ; offres : les offres publiques
// (actives, non expirées) et ce que la page /jobs en montre.

/** Version du format renvoyé : à changer quand un champ change de sens ou disparaît (le lecteur réindexe tout). */
export const OFFER_RAG_FORMAT_VERSION = 1

/** Longueur d'un texte de section, titre compris : une section plus longue est coupée entre deux mots. */
const CHUNK_MAX = 1500
/** Titre de section repris en tête de chacun de ses textes, coupé au-delà (avant tout nettoyage : texte non fiable). */
const TITLE_MAX = 120

export interface RagCriteria {
  criteria: { name: string; weight: number; labels: { label: string; weight: number; required: boolean }[] }[]
  alternativeTitles: string[]
}

export interface OfferRagChunk {
  /** `<document>:resume` ou `<document>:section:<rang>`. */
  id: string
  type: 'summary' | 'section'
  text: string
  /** Empreinte du texte et de ses métadonnées : à revectoriser quand elle change. */
  hash: string
  metadata: Record<string, unknown>
}

/** Textes d'un AO ou d'une offre (OfferRagChunk), dans les filtres. */
const CHUNK_FIELDS: RagFields = {
  'chunks.id': 'id', 'chunks.type': 'text', 'chunks.text': 'text', 'chunks.hash': 'id', 'chunks.metadata.section': 'text', 'chunks.metadata.title': 'text',
}

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)

/**
 * Coordonnées masquées : e-mails (même déguisés : « x [at] y.fr »), téléphones et liens, y compris sans « http » ni
 * « www » (« calendly.com/jdurand »). Toutes ces expressions sont en temps linéaire : le texte vient d'un e-mail, d'un
 * tableau joint ou d'une offre saisie, jusqu'à 65 535 caractères.
 */
const maskContacts = (text: string) =>
  cvTextForScoring(text).replace(PERSONAL_LINK, '‹lien masqué›').replace(OBFUSCATED_EMAIL, '‹e-mail masqué›')

/** Mots de boîtes génériques (« Service Recrutement ») : un expéditeur ainsi nommé n'est pas une personne. */
const GENERIC_SENDER_WORDS = new Set([
  'service', 'services', 'recrutement', 'recrutements', 'recruitment', 'recruiting', 'talent', 'talents', 'acquisition',
  'achats', 'achat', 'equipe', 'team', 'ressources', 'humaines', 'direction', 'support', 'contact', 'contacts',
  'commercial', 'commerciale', 'carrieres', 'careers', 'emploi', 'emplois', 'jobs', 'info', 'infos', 'admin', 'noreply',
  'appels', 'offres', 'marches', 'publics', 'cellule', 'pole', 'departement', 'groupe', 'agence', 'sourcing',
])

/**
 * Noms à retirer (mots normalisés, les plus longs d'abord) des expéditeurs et de l'interlocuteur : le nom complet dans
 * les deux ordres (« DURAND Jeanne » pour « Jeanne Durand »), et chaque mot d'au moins 4 lettres (« Mme Durand »,
 * « Cordialement, Jeanne ») — seulement pour un nom de personne : 2 à 4 mots, sans chiffre, sans mot de boîte générique.
 * Le client reste nommé : un nom qui est celui du client (expéditeur affiché « Banque Exemple »), ou un mot du client,
 * n'est pas retiré.
 */
export function personNames(names: string[], clients: string[]): string[][] {
  const clientVariants = namesToHide(clients.filter(Boolean))
  const clientFull = new Set(clientVariants.map(v => v.join(' ')))
  const clientWords = new Set(clientVariants.flat())
  const out = new Map<string, string[]>()
  const add = (ws: string[]) => out.set(ws.join(' '), ws)
  for (const name of names) {
    const ws = words(name)
    if (ws.length === 0 || clientFull.has(ws.join(' '))) continue
    add(ws)
    add([...ws].reverse())
    const looksPersonal = ws.length >= 2 && ws.length <= 4 && ws.every(w => /^\p{L}+$/u.test(w) && !GENERIC_SENDER_WORDS.has(w))
    if (looksPersonal) for (const w of ws) if (w.length >= 4 && !clientWords.has(w)) add([w])
  }
  return [...out.values()].sort((a, b) => b.length - a.length)
}

/** Critères de matching d'un AO, sans l'identifiant interne des critères. */
function ragCriteria(set: OfferCriteriaSet | null, clean: (text: string) => string): RagCriteria | null {
  if (!set) return null
  return {
    criteria: set.criteria.map(c => ({
      name: clean(c.name), weight: c.weight, labels: c.labels.map(l => ({ label: clean(l.label), weight: l.weight, required: l.required })),
    })),
    alternativeTitles: set.alternativeTitles.map(clean),
  }
}

/**
 * Texte coupé en morceaux de `max` caractères au plus, entre deux mots ; un mot plus long est coupé entre deux caractères
 * (jamais au milieu d'un emoji : un demi-caractère serait refusé par un lecteur en UTF-8).
 */
function splitToFit(text: string, max: number): string[] {
  if (text.length <= max) return [text]
  const out: string[] = []
  let current = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (word.length > max) {
      if (current) out.push(current)
      current = ''
      for (const char of word) {
        if (current.length + char.length > max) { out.push(current); current = '' }
        current += char
      }
      continue
    }
    if (current && current.length + 1 + word.length > max) { out.push(current); current = '' }
    current = current ? `${current} ${word}` : word
  }
  if (current) out.push(current)
  return out
}

/**
 * Description découpée par section (Contexte, Missions, Profil, Modalités : description-sections.ts), une section trop
 * longue en plusieurs textes de CHUNK_MAX caractères au plus, titre compris ; chaque texte commence par le titre de sa
 * section. Les lignes de contact (« Contact : … », « Tél. … ») sont retirées d'abord (removePersonalContacts, ligne par
 * ligne) ; chaque paragraphe ou puce est nettoyé (`clean`) avant d'être mesuré et coupé : coupé avant, un téléphone ou un
 * nom à cheval sur deux textes ne serait plus reconnu.
 */
export function descriptionChunks(docId: string, description: string, clean: (text: string) => string): OfferRagChunk[] {
  const chunks: OfferRagChunk[] = []
  for (const section of parseDescription(removePersonalContacts(description))) {
    const title = clean(stripInline(section.title).trim().slice(0, TITLE_MAX))
    const prefix = title ? `${title} : ` : ''
    const metadata = { section: section.kind, title }
    const parts = section.blocks
      .flatMap(b => (b.type === 'paragraph' ? [stripInline(b.text)] : b.items.map(item => `- ${stripInline(item)}`)))
      .map(part => clean(part).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .flatMap(part => splitToFit(part, CHUNK_MAX - prefix.length))
    const push = (body: string) => {
      const text = prefix + body
      chunks.push({ id: `${docId}:section:${chunks.length + 1}`, type: 'section', text, hash: hashOf({ text, metadata }), metadata })
    }
    let body = ''
    for (const part of parts) {
      if (body && prefix.length + body.length + 1 + part.length > CHUNK_MAX) { push(body); body = '' }
      body = body ? `${body} ${part}` : part
    }
    if (body) push(body)
  }
  return chunks
}

const CONTRACT_LABEL: Record<string, string> = { cdi: 'CDI', cdd: 'CDD', freelance: 'Freelance', mission: 'Mission' }
const REMOTE_LABEL: Record<string, string> = { onsite: 'Sur site', hybrid: 'Hybride', remote: 'Télétravail' }
const ENGAGEMENT_LABEL: Record<AoEngagement, string> = { assistance: 'Assistance technique', forfait: 'Forfait', '': '' }

/** Résumé « Libellé : valeur. » des valeurs présentes (non borné : quelques centaines de caractères en pratique). */
const sentence = (entries: [string, string | undefined | null][]) =>
  entries.filter(([, v]) => v).map(([k, v]) => `${k} : ${v}.`).join(' ').replace(/\.\./g, '.')
const amountText = (salary: number | null | undefined, contract: string | null | undefined) =>
  salary && salary > 0 ? ` ${payText(salary, contract)}.` : ''
const summaryChunk = (docId: string, text: string): OfferRagChunk =>
  ({ id: `${docId}:resume`, type: 'summary', text, hash: hashOf({ text, metadata: {} }), metadata: {} })

// ─── Appels d'offres ───────────────────────────────────────────────────────────────────────────────────────────────

export interface AoRagSource {
  offer: AoOffer
  /** E-mail d'origine ; null s'il est introuvable (loadAoRagPage écarte alors l'AO : organisation inconnue). */
  email: Pick<AoEmail, 'receivedAt' | 'deadline' | 'citedClients'> | null
  /** `sourceUrl` : annonce d'origine citée par l'e-mail, '' sans lien. */
  details: { engagement: AoEngagement; technologies: string[]; channel: string; sourceUrl: string } | null
  criteria: OfferCriteriaSet | null
  /** Organisation de la boîte qui a reçu l'AO (« admin » : la plateforme). */
  organisationId: string
  /** Noms affichés des expéditeurs (e-mail, message d'origine) et de l'interlocuteur du client : retirés (personNames). */
  senderNames: string[]
  /** La plus récente des dates de modification de l'AO, de son e-mail et de ses détails. */
  updatedAt: string
}

export interface AoRagDocument {
  id: string
  kind: 'ao'
  organisationId: string
  /** to_review (à valider), published (publié : `jobId`), ignored. */
  status: AoOffer['status']
  updatedAt: string
  receivedAt: string | null
  /** Date limite telle qu'enregistrée, coordonnées et noms retirés ; '' inconnue. */
  deadline: string
  /**
   * Date limite lue comme l'application la lit (parseOfferDate : « 02/11 », « 30.10.26 », « lundi 2 novembre »…, l'année
   * manquante d'après la réception), AAAA-MM-JJ ; null si illisible. Le lecteur la compare à la date du jour.
   */
  deadlineDate: string | null
  /** Offre publique créée à la publication (même identifiant que dans /api/rag/offres). */
  jobId: string | null
  /** Page de l'AO dans MBC : connexion demandée, réservée à son organisation. */
  url: string
  /** Annonce ou avis d'origine sur le site du client ou du diffuseur ; null si l'e-mail n'en cite pas (originalAdUrl). */
  sourceUrl: string | null
  hash: string
  metadata: {
    title: string
    /** Client et clients cités : nommés (décision de l'utilisateur), coordonnées seulement masquées. */
    client: string
    citedClients: string[]
    location: string
    contractType: string
    remote: string
    /** TJM ou salaire selon le contrat (job-pay.ts) ; null s'il n'est pas donné. */
    amount: number | null
    skills: string[]
    technologies: string[]
    engagement: AoEngagement
    duration: string
    startDate: string
    experience: string
    /** email : reçu par e-mail ; scraping : relevé par la veille. */
    channel: string
    /** Critères de matching enregistrés pour l'AO (internes à son organisation, jamais anonymisés : ADR 0061). */
    criteria: RagCriteria | null
  }
  chunks: OfferRagChunk[]
}

/** Filtres de GET /api/rag/appels-offres : chaque champ d'AoRagDocument, par son chemin (comme CV_RAG_FIELDS). */
export const AO_RAG_FIELDS: RagFields = {
  id: 'id', kind: 'text', organisationId: 'id', status: 'text', updatedAt: 'date', receivedAt: 'date', jobId: 'id', url: 'id',
  sourceUrl: 'id', hash: 'id',
  // Texte libre de l'AO ; la date lue est dans deadlineDate.
  deadline: 'text', deadlineDate: 'date',
  'metadata.title': 'text', 'metadata.client': 'text', 'metadata.citedClients': 'text', 'metadata.location': 'text',
  'metadata.contractType': 'text', 'metadata.remote': 'text', 'metadata.amount': 'number', 'metadata.skills': 'skill',
  'metadata.technologies': 'skill', 'metadata.engagement': 'text', 'metadata.duration': 'text',
  // Texte libre (« ASAP », « début janvier ») : pas une date.
  'metadata.startDate': 'text',
  'metadata.experience': 'text', 'metadata.channel': 'text',
  'metadata.criteria.criteria.name': 'text', 'metadata.criteria.criteria.weight': 'number', 'metadata.criteria.criteria.labels.label': 'text',
  'metadata.criteria.criteria.labels.weight': 'number', 'metadata.criteria.criteria.labels.required': 'boolean',
  'metadata.criteria.alternativeTitles': 'text',
  ...CHUNK_FIELDS,
}

/** Document d'un AO : résumé et description par section, client nommé, sans coordonnées ni nom de personne. */
export function buildAoRagDocument(s: AoRagSource, urls: ZoneUrls): AoRagDocument {
  const o = s.offer
  const people = personNames(s.senderNames, [o.companyName, ...(s.email?.citedClients ?? [])])
  // Pas removePersonalContacts sur un champ d'une ligne : il retire toute ligne qui commence par « Contact », « Mobile »,
  // « Mail »… (un intitulé, une compétence) ; il s'applique à la description, ligne par ligne (descriptionChunks).
  const clean = (text: string) => replaceNames(maskContacts(text), people, '[nom]')
  const rawDeadline = s.email?.deadline ?? ''
  const receivedAt = s.email?.receivedAt || null
  const deadlineDay = rawDeadline ? parseOfferDate(rawDeadline, new Date(receivedAt ?? o.createdAt)) : null
  const deadline = clean(rawDeadline)
  const metadata: AoRagDocument['metadata'] = {
    title: clean(o.title),
    client: maskContacts(o.companyName),
    citedClients: (s.email?.citedClients ?? []).map(maskContacts),
    location: clean(o.location),
    contractType: o.contractType ?? '',
    remote: o.remote ?? '',
    amount: o.salary && o.salary > 0 ? o.salary : null,
    skills: o.skills.map(clean),
    technologies: (s.details?.technologies ?? []).map(clean),
    engagement: s.details?.engagement ?? '',
    duration: clean(o.duration ?? ''),
    startDate: clean(o.startDate ?? ''),
    experience: clean(o.experience ?? ''),
    channel: s.details?.channel ?? 'email',
    criteria: ragCriteria(s.criteria, clean),
  }
  const summary = sentence([
    ['Appel d\'offres', metadata.title],
    ['Client', metadata.client],
    ['Clients cités', metadata.citedClients.join(', ')],
    ['Lieu', metadata.location],
    ['Contrat', CONTRACT_LABEL[metadata.contractType] ?? metadata.contractType],
    ['Mode', ENGAGEMENT_LABEL[metadata.engagement]],
    ['Télétravail', REMOTE_LABEL[metadata.remote] ?? metadata.remote],
    ['Expérience', metadata.experience],
    ['Durée', metadata.duration],
    ['Démarrage', metadata.startDate],
    ['Compétences', metadata.skills.join(', ')],
    ['Technologies', metadata.technologies.join(', ')],
    ['Date limite', deadline],
  ]) + amountText(metadata.amount, metadata.contractType)
  const chunks = [summaryChunk(o.$id, summary), ...descriptionChunks(o.$id, o.description, clean)]
  const head = {
    status: o.status, deadline, deadlineDate: deadlineDay ? deadlineDay.toISOString().slice(0, 10) : null, jobId: o.jobId,
    receivedAt, organisationId: s.organisationId,
    url: aoPageUrl(o.$id, s.organisationId, urls), sourceUrl: originalAdUrl(s.details?.sourceUrl ?? '', people),
  }
  return {
    id: o.$id,
    kind: 'ao',
    organisationId: s.organisationId,
    status: o.status,
    updatedAt: s.updatedAt,
    receivedAt,
    deadline,
    deadlineDate: head.deadlineDate,
    jobId: o.jobId,
    url: head.url,
    sourceUrl: head.sourceUrl,
    hash: hashOf({ v: OFFER_RAG_FORMAT_VERSION, head, metadata, chunks: chunks.map(c => [c.id, c.hash]) }),
    metadata,
    chunks,
  }
}

// ─── Offres publiques ──────────────────────────────────────────────────────────────────────────────────────────────

export interface JobRagSource {
  $id: string
  tenantId: string
  title: string
  description: string
  skills: string[]
  location: string
  contractType?: string
  remote?: string
  salary?: number
  /** Entreprise affichée sur l'offre publique (« Grand groupe bancaire » pour un AO anonymisé). */
  companyName?: string
  createdAt: string
  updatedAt: string
  expiresAt?: string
}

/**
 * Document d'une offre publique : ce que la page /jobs en montre, rien de plus (ses critères de matching, internes à
 * l'organisation et jamais anonymisés, n'y sont pas : revue de sécurité du 2026-12-09).
 */
export interface JobRagDocument {
  id: string
  kind: 'offre'
  /** Organisation qui publie l'offre (« admin » : la plateforme ; vide : ancienne offre de la plateforme). */
  organisationId: string
  updatedAt: string
  createdAt: string
  expiresAt: string | null
  /** AO dont l'offre est la publication (même identifiant que dans /api/rag/appels-offres) ; null sinon. */
  aoId: string | null
  /** Page publique de l'offre (www). */
  url: string
  hash: string
  metadata: {
    title: string
    company: string
    location: string
    contractType: string
    remote: string
    amount: number | null
    skills: string[]
  }
  chunks: OfferRagChunk[]
}

/** Filtres de GET /api/rag/offres : chaque champ de JobRagDocument, par son chemin (comme CV_RAG_FIELDS). */
export const JOB_RAG_FIELDS: RagFields = {
  id: 'id', kind: 'text', organisationId: 'id', updatedAt: 'date', createdAt: 'date', expiresAt: 'date', aoId: 'id', url: 'id', hash: 'id',
  'metadata.title': 'text', 'metadata.company': 'text', 'metadata.location': 'text', 'metadata.contractType': 'text',
  'metadata.remote': 'text', 'metadata.amount': 'number', 'metadata.skills': 'skill',
  ...CHUNK_FIELDS,
}

/** Offre visible sur la page publique /jobs : active et non expirée (getActiveJobs). */
export function isPublicJob(job: { isActive: boolean; expiresAt?: string | null }, now: Date): boolean {
  if (!job.isActive) return false
  return !job.expiresAt || Date.parse(job.expiresAt) >= now.getTime()
}

/** Document d'une offre publique : résumé et description par section, sans coordonnées ni lien autre que sa page. */
export function buildJobRagDocument(s: JobRagSource, urls: ZoneUrls): JobRagDocument {
  const metadata: JobRagDocument['metadata'] = {
    title: maskContacts(s.title),
    company: maskContacts(s.companyName ?? ''),
    location: maskContacts(s.location ?? ''),
    contractType: s.contractType ?? '',
    remote: s.remote ?? '',
    amount: s.salary && s.salary > 0 ? s.salary : null,
    skills: s.skills.map(maskContacts),
  }
  const summary = sentence([
    ['Offre', metadata.title],
    ['Entreprise', metadata.company],
    ['Lieu', metadata.location],
    ['Contrat', CONTRACT_LABEL[metadata.contractType] ?? metadata.contractType],
    ['Télétravail', REMOTE_LABEL[metadata.remote] ?? metadata.remote],
    ['Compétences', metadata.skills.join(', ')],
  ]) + amountText(metadata.amount, metadata.contractType)
  const chunks = [summaryChunk(s.$id, summary), ...descriptionChunks(s.$id, s.description ?? '', maskContacts)]
  const aoId = aoOfferIdOfJob(s.$id)
  const head = { organisationId: s.tenantId, createdAt: s.createdAt, expiresAt: s.expiresAt ?? null, aoId, url: jobPageUrl(s.$id, urls) }
  return {
    id: s.$id,
    kind: 'offre',
    organisationId: s.tenantId,
    updatedAt: s.updatedAt,
    createdAt: s.createdAt,
    expiresAt: head.expiresAt,
    aoId,
    url: head.url,
    hash: hashOf({ v: OFFER_RAG_FORMAT_VERSION, head, metadata, chunks: chunks.map(c => [c.id, c.hash]) }),
    metadata,
    chunks,
  }
}

// ─── Pages ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Paramètres d'une page : `curseur` (`nextCursor` de la page précédente : identifiant d'un document) et `limite`. */
export function parseOfferPageParams(params: URLSearchParams): { cursor: string | null; limit: number } | { error: string } {
  const cursor = params.get('curseur')
  if (cursor !== null && !isDocumentId(cursor)) return { error: 'curseur invalide : reprenez le « nextCursor » de la page précédente.' }
  const rawLimit = params.get('limite')
  const limit = rawLimit === null ? RAG_PAGE_DEFAULT : Number(rawLimit)
  if (!Number.isInteger(limit) || limit < 1 || limit > RAG_PAGE_MAX) return { error: `limite : un entier de 1 à ${RAG_PAGE_MAX}.` }
  return { cursor, limit }
}
