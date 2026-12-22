import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { VIVIER_MATCH_MIN_SCORE } from './vivier-matching'

// Page des viviers paginée par le serveur (demande du 2026-12-22, ADR 0084) : avant, la page lisait d'un coup jusqu'à 500
// CV complets (profil, expériences, scores) et filtrait dans le navigateur. Désormais le serveur ne lit que de petits
// champs pour tout le vivier (identifiant, importateur, état du profil), applique filtres et tri, et ne lit en entier
// que les CV de la page affichée. Règles pures, testées dans vivier-page.test.ts ; lecture : vivier-page-store.ts.

/** CV par page : 3 colonnes × 8 rangées au vivier général, 2 × 12 au vivier d'une offre. */
export const VIVIER_PAGE_SIZE = 24
const MAX_PAGE = 10_000
export const VIVIER_SEARCH_MAX = 100

export type VivierSort = 'recent' | 'score'

/** Filtres de la page, lus dans l'adresse (q, offre, importe, tri, page). */
export interface VivierFilters {
  /** Recherche (nom, adresse, fichier, profil) ; '' : aucune. */
  q: string
  /** Vivier général : offre ouverte à laquelle les CV correspondent (65 ou plus) ; '' : toutes. */
  offer: string
  /** Profil du recruteur qui a importé les CV ; '' : tous les viviers de l'organisation. */
  importer: string
  sort: VivierSort
  /** À partir de 1. */
  page: number
}

export const DEFAULT_VIVIER_FILTERS: VivierFilters = { q: '', offer: '', importer: '', sort: 'recent', page: 1 }

/** Noms des paramètres de l'adresse (français, comme ?vue=offres des onglets). */
const PARAM = { q: 'q', offer: 'offre', importer: 'importe', sort: 'tri', page: 'page' } as const

type ParamsLike = { get(name: string): string | null }

/** Paramètres de la page tels que Next les donne (`searchParams`) : première valeur d'un paramètre répété. */
export const paramsOf = (record: Record<string, string | string[] | undefined>): ParamsLike => ({
  get: name => { const v = record[name]; return typeof v === 'string' ? v : Array.isArray(v) ? v[0] ?? null : null },
})

/**
 * Filtres lus dans l'adresse ; une valeur invalide est ignorée (recherche bornée, identifiants Appwrite seulement : ils
 * entrent dans des requêtes). `general` faux : pas de filtre par offre (vivier d'une offre).
 */
export function vivierFiltersFrom(params: ParamsLike, general: boolean): VivierFilters {
  const id = (value: string | null) => (value && isDocumentId(value) ? value : '')
  const page = Number(params.get(PARAM.page))
  return {
    q: (params.get(PARAM.q) ?? '').replace(/\s+/g, ' ').trim().slice(0, VIVIER_SEARCH_MAX),
    offer: general ? id(params.get(PARAM.offer)) : '',
    importer: id(params.get(PARAM.importer)),
    sort: params.get(PARAM.sort) === 'score' ? 'score' : 'recent',
    page: Number.isInteger(page) && page >= 1 ? Math.min(page, MAX_PAGE) : 1,
  }
}

/** Adresse de la page pour ces filtres : valeurs par défaut omises, autres paramètres de `base` (?vue=…) gardés. */
export function vivierFiltersToParams(filters: VivierFilters, base: string | URLSearchParams = ''): URLSearchParams {
  const params = new URLSearchParams(base)
  for (const name of Object.values(PARAM)) params.delete(name)
  if (filters.q) params.set(PARAM.q, filters.q)
  if (filters.offer) params.set(PARAM.offer, filters.offer)
  if (filters.importer) params.set(PARAM.importer, filters.importer)
  if (filters.sort !== 'recent') params.set(PARAM.sort, filters.sort)
  if (filters.page > 1) params.set(PARAM.page, String(filters.page))
  return params
}

/** Vue par défaut (première page, sans filtre, plus récents d'abord) : les CV importés depuis la page s'y ajoutent en tête. */
export const isDefaultVivierView = (f: VivierFilters) => !f.q && !f.offer && !f.importer && f.sort === 'recent' && f.page === 1

export const pageCountOf = (total: number, size = VIVIER_PAGE_SIZE) => Math.max(1, Math.ceil(total / size))

/** Pages à proposer : la première, la dernière, l'actuelle et ses voisines ; 'gap' entre deux pages non contiguës. */
export function pageWindow(current: number, count: number): (number | 'gap')[] {
  const pages = [...new Set([1, current - 1, current, current + 1, count])].filter(p => p >= 1 && p <= count).sort((a, b) => a - b)
  return pages.flatMap((p, i) => (i > 0 && p - pages[i - 1] > 1 ? ['gap' as const, p] : [p]))
}

/**
 * Ordre des CV de la page. `ids` : CV qui passent les filtres, du plus récent au plus ancien.
 * - Offre choisie (`offerScores`) : ses CV seulement (65 ou plus), du meilleur score au moins bon.
 * - Tri « Meilleur matching » : par score décroissant (vivier général : meilleur score parmi les offres ouvertes, 65 ou
 *   plus ; vivier d'une offre : score pour l'offre), les CV sans score ensuite ; plus récent d'abord à score égal.
 * - Sinon : plus récents d'abord.
 */
export function orderVivierIds(input: {
  ids: readonly string[]
  sort: VivierSort
  offerScores?: ReadonlyMap<string, number> | null
  scores?: ReadonlyMap<string, number | null>
}): string[] {
  const rank = (scores: ReadonlyMap<string, number | null>) => (id: string) => scores.get(id) ?? -1
  if (input.offerScores) {
    const score = rank(input.offerScores)
    // sort() est stable : à score égal, l'ordre d'arrivée (le plus récent d'abord) est gardé.
    return input.ids.filter(id => input.offerScores!.has(id)).sort((a, b) => score(b) - score(a))
  }
  if (input.sort === 'score' && input.scores) {
    const score = rank(input.scores)
    return [...input.ids].sort((a, b) => score(b) - score(a))
  }
  return [...input.ids]
}

/** Petits champs d'un CV lus pour tout le vivier. */
export interface VivierCvBrief { $id: string; recruiterId: string; profileStatus: string | null }
/** Correspondance d'un CV du vivier général avec une offre ouverte (vivier_offer_matches). */
export interface VivierMatchBrief { vivierCvId: string; jobId: string; score: number }

const AWAITING = new Set(['pending', 'processing'])

/**
 * Chiffres du vivier général, sur tout le vivier : meilleur score de chaque CV parmi les offres ouvertes (65 ou plus),
 * nombre de CV par offre, CV « sans offre correspondante », CV dont le profil attend. Lignes de correspondance d'un CV
 * supprimé écartées (elles sont supprimées après lui). « Sans offre » : profil créé (hors de la file, pas en échec) et
 * aucune offre ouverte à 65 ou plus ; un très vieux CV sans profil n'est écarté qu'à l'ouverture de la liste, qui lit les
 * profils.
 */
export function generalVivierStats(cvs: readonly VivierCvBrief[], matches: readonly VivierMatchBrief[]) {
  const known = new Set(cvs.map(cv => cv.$id))
  const bestScores = new Map<string, number>()
  const offerCounts: Record<string, number> = {}
  for (const m of matches) {
    if (!known.has(m.vivierCvId) || m.score < VIVIER_MATCH_MIN_SCORE) continue
    bestScores.set(m.vivierCvId, Math.max(bestScores.get(m.vivierCvId) ?? 0, m.score))
    offerCounts[m.jobId] = (offerCounts[m.jobId] ?? 0) + 1
  }
  const unmatchedIds = cvs.filter(cv => cv.profileStatus === null && !bestScores.has(cv.$id)).map(cv => cv.$id)
  return { bestScores, offerCounts, unmatchedIds, awaiting: awaitingCount(cvs) }
}

export const awaitingCount = (cvs: readonly VivierCvBrief[]) => cvs.filter(cv => cv.profileStatus !== null && AWAITING.has(cv.profileStatus)).length

/**
 * CV importés depuis la page que le serveur n'avait pas encore quand il a lu le vivier : créés après le plus récent qu'il
 * a vu (`newestAt`, date d'Appwrite : même horloge que celle des CV). Eux seuls s'ajoutent à l'affichage et au compte ;
 * les autres y sont déjà (sinon un import de 30 CV compterait 30 de trop après la relecture).
 */
export function unreadImports<T extends { createdAt: string }>(imported: readonly T[], newestAt: string | null): T[] {
  const newest = newestAt ? Date.parse(newestAt) : NaN
  return Number.isNaN(newest) ? [...imported] : imported.filter(cv => Date.parse(cv.createdAt) > newest)
}

/**
 * Noms des champs du profil enregistré (JSON de cvProfileJson) : une recherche qui en fait partie (« skills », « title »,
 * « name ») trouverait tous les CV. Elle ne porte alors que sur le nom, l'adresse et le fichier.
 */
const PROFILE_KEYS = [
  'skills', 'experienceSummary', 'experiences', 'education', 'languages', 'yearsOfExperience', 'candidateName', 'candidateEmail',
  'candidatePhone', 'extractedAt', 'title', 'company', 'period', 'missions', 'degree', 'school', 'year', 'name', 'level', 'null', 'true', 'false',
].map(k => k.toLowerCase())

/** La recherche `q` peut-elle porter sur le profil (JSON) : ni nom de champ, ni guillemet ou barre oblique inverse (échappés dans le JSON). */
export function searchesProfile(q: string): boolean {
  const term = q.trim().toLowerCase()
  return term.length > 0 && !/["\\]/.test(term) && !PROFILE_KEYS.some(key => key.includes(term))
}
