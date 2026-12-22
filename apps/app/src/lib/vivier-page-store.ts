import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { listAllByValues, listAllDocuments } from '@mbc/core/appwrite/list-all'
import { importerOptions, type ImporterOption, type OwnerNames } from './vivier-access'
import { docToVivierCv, type VivierCv } from './vivier-cv'
import { VIVIER_MATCH_MIN_SCORE, matchingOffers } from './vivier-matching'
import {
  VIVIER_PAGE_SIZE, awaitingCount, generalVivierStats, orderVivierIds, pageCountOf, searchesProfile, type VivierCvBrief, type VivierFilters,
  type VivierMatchBrief,
} from './vivier-page'
import { loadOwnerNames } from './vivier-owners'

// Lecture paginée d'un vivier (ADR 0084) : petits champs pour tout le vivier (ordre, filtres, chiffres), CV complets pour
// la page seulement. L'appelant vérifie le recruteur et son offre ; tout est lu dans SON organisation (`tenantId`).

/** Une page du vivier et les chiffres de tout le vivier. */
export interface VivierPageData {
  cvs: VivierCv[]
  /** CV qui passent les filtres. */
  total: number
  /** Page affichée (ramenée à la dernière si l'adresse en demandait une au-delà). */
  page: number
  pageCount: number
  /** Tous les CV du vivier, sans filtre. */
  all: number
  /** CV dont le profil est en file ou en cours de création. */
  awaiting: number
  /** « Importé par » : chaque recruteur et son nombre de CV (« Tous » en tête). */
  importers: ImporterOption[]
  ownerNames: OwnerNames
  /** Vivier général : CV sans offre ouverte à 65 ou plus, et nombre de CV par offre ouverte. */
  unmatched: number
  offerCounts: Record<string, number>
  /** Filtres réellement appliqués (une offre fermée ou un importateur inconnu de l'adresse sont ignorés). */
  filters: VivierFilters
  /** Offre choisie : score de chaque CV de la page pour elle (un CV ne garde sur lui que ses 10 meilleurs scores). */
  offerScoreOf: Record<string, number>
  /** Date (Appwrite) du CV le plus récent lu ; '' : vivier vide. Les CV importés depuis la page après elle ne sont pas comptés. */
  newestAt: string
}

const vivierScope = (tenantId: string, jobId: string | null) => [Query.equal('tenantId', tenantId), jobId ? Query.equal('jobId', jobId) : Query.isNull('jobId')]

/**
 * Recherche : sous-chaîne, sans casse ni accents (Appwrite 1.7.4), dans le nom, l'adresse et le fichier, et dans le profil
 * (JSON) sauf pour un nom de champ de ce JSON, qui les trouverait tous (searchesProfile).
 */
const searchQuery = (q: string) => Query.or(['candidateName', 'candidateEmail', 'fileName', ...(searchesProfile(q) ? ['cvProfileJson'] : [])]
  .map(attribute => Query.contains(attribute, q)))

const brief = (d: Models.Document): VivierCvBrief =>
  ({ $id: d.$id, recruiterId: String(d.recruiterId ?? ''), profileStatus: typeof d.profileStatus === 'string' ? d.profileStatus : null })

/** Correspondances à 65 ou plus des CV du vivier général avec les offres ouvertes de l'organisation. */
async function openOfferMatches(tenantId: string, openOfferIds: string[]): Promise<VivierMatchBrief[]> {
  if (openOfferIds.length === 0) return []
  const { databases } = createAdminClient()
  const rows = await listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_OFFER_MATCHES, 'jobId', openOfferIds, [
    Query.equal('tenantId', tenantId), Query.greaterThanEqual('score', VIVIER_MATCH_MIN_SCORE), Query.select(['$id', 'vivierCvId', 'jobId', 'score']),
  ])
  return rows.map(r => ({ vivierCvId: String(r.vivierCvId), jobId: String(r.jobId), score: Number(r.score) }))
}

/** CV complets `ids`, dans cet ordre (un CV supprimé entre-temps est sauté). */
async function fullCvs(tenantId: string, jobId: string | null, ids: string[]): Promise<VivierCv[]> {
  if (ids.length === 0) return []
  const { databases } = createAdminClient()
  const docs = await listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', ids, vivierScope(tenantId, jobId))
  const byId = new Map(docs.map(d => [d.$id, d]))
  return ids.flatMap(id => { const d = byId.get(id); return d ? [docToVivierCv(d as never)] : [] })
}

/**
 * Page `filters.page` du vivier `jobId` (null : vivier général, comparé aux `openOfferIds`) de l'organisation `tenantId`.
 * `viewerProfileId` : « Moi » dans « Importé par ».
 */
export async function loadVivierPage(args: {
  tenantId: string; jobId: string | null; filters: VivierFilters; openOfferIds: string[]; viewerProfileId: string
}): Promise<VivierPageData> {
  const { tenantId, jobId, openOfferIds, viewerProfileId } = args
  const general = jobId === null
  const { databases } = createAdminClient()
  const scope = vivierScope(tenantId, jobId)
  const newest = Query.orderDesc('$createdAt')
  const [docs, matches, latest] = await Promise.all([
    listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [...scope, newest, Query.select(['$id', 'recruiterId', 'profileStatus', ...(general ? [] : ['matchScore'])])]),
    general ? openOfferMatches(tenantId, openOfferIds) : Promise.resolve([]),
    // Le plus récent, document entier : sa date d'Appwrite (Query.select ne la garantit pas).
    databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [...scope, newest, Query.limit(1)]),
  ])
  const cvs = docs.map(brief)
  const stats = general ? generalVivierStats(cvs, matches) : null

  // Filtres de l'adresse ramenés à ce qui existe : une offre fermée depuis, un recruteur sans CV ici ne vident pas la liste.
  const filters: VivierFilters = {
    ...args.filters,
    offer: general && openOfferIds.includes(args.filters.offer) ? args.filters.offer : '',
    importer: cvs.some(cv => cv.recruiterId === args.filters.importer) ? args.filters.importer : '',
  }
  // « Importé par » sur les petits champs déjà lus ; seule la recherche demande une seconde lecture.
  const searched = filters.q
    ? new Set((await listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [...scope, searchQuery(filters.q), Query.select(['$id'])])).map(d => d.$id))
    : null
  const ids = cvs.filter(cv => (!filters.importer || cv.recruiterId === filters.importer) && (!searched || searched.has(cv.$id))).map(cv => cv.$id)
  const offerScores = filters.offer ? new Map(matches.filter(m => m.jobId === filters.offer).map(m => [m.vivierCvId, m.score])) : null
  const ordered = orderVivierIds({
    ids,
    sort: filters.sort,
    offerScores,
    scores: stats?.bestScores ?? new Map(docs.map(d => [d.$id, typeof d.matchScore === 'number' ? d.matchScore : null])),
  })

  const pageCount = pageCountOf(ordered.length)
  const page = Math.min(filters.page, pageCount)
  const slice = ordered.slice((page - 1) * VIVIER_PAGE_SIZE, page * VIVIER_PAGE_SIZE)
  const [pageCvs, ownerNames] = await Promise.all([
    fullCvs(tenantId, jobId, slice),
    loadOwnerNames([...new Set(cvs.map(cv => cv.recruiterId))]),
  ])
  return {
    cvs: pageCvs, total: ordered.length, page, pageCount, all: cvs.length,
    awaiting: stats?.awaiting ?? awaitingCount(cvs),
    importers: importerOptions(cvs, viewerProfileId, ownerNames), ownerNames,
    unmatched: stats?.unmatchedIds.length ?? 0, offerCounts: stats?.offerCounts ?? {},
    filters: { ...filters, page },
    offerScoreOf: offerScores ? Object.fromEntries(slice.flatMap(id => (offerScores.has(id) ? [[id, offerScores.get(id)!]] : []))) : {},
    newestAt: latest.documents[0]?.$createdAt ?? '',
  }
}

/** Liste « Sans offre correspondante » : les plus récents d'abord, bornée (chaque CV est lu en entier, et comparé un par un). */
export const UNMATCHED_LIST_MAX = 300

/**
 * CV du vivier général sans offre ouverte correspondante, lus en entier pour la fenêtre « Sans offre correspondante »
 * (ouverte à la demande), du plus récent au plus ancien, UNMATCHED_LIST_MAX au plus (`more` : il y en a d'autres). Profil
 * créé seulement (vérifié ici sur le profil lu).
 */
export async function loadUnmatchedVivierCvs(tenantId: string, openOfferIds: string[]): Promise<{ cvs: VivierCv[]; more: boolean }> {
  const { databases } = createAdminClient()
  const scope = vivierScope(tenantId, null)
  const [docs, matches] = await Promise.all([
    listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [...scope, Query.orderDesc('$createdAt'), Query.select(['$id', 'recruiterId', 'profileStatus'])]),
    openOfferMatches(tenantId, openOfferIds),
  ])
  const openIds = new Set(openOfferIds)
  const { unmatchedIds } = generalVivierStats(docs.map(brief), matches)
  const full = await fullCvs(tenantId, null, unmatchedIds.slice(0, UNMATCHED_LIST_MAX))
  return { cvs: full.filter(cv => cv.profileReady && matchingOffers(cv.offerScores, openIds).length === 0), more: unmatchedIds.length > UNMATCHED_LIST_MAX }
}
