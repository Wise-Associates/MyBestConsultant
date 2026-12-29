import { z } from 'zod'
import { aoOfferIdOfJob } from '@/lib/job-origin'
import { serverApiOrigin } from '@mbc/core/server-api-url'

// Moteur de matching (dépôt matching_cv_offres, docs/api_cvs.md et docs/api_offres.md ; ADR 0087) : il classe les CV les
// plus proches d'une offre, et les offres les plus proches d'un CV. Il ne donne aucun score : MBC choisit avec lui les CV
// à noter, puis les note comme avant (matchingScorer). Appelé par le serveur seulement : une même clé ouvre les offres et
// les CV de toutes les organisations. Chaque identifiant reçu est revérifié dans Appwrite par l'appelant (organisation,
// désinscription, CV présent) : l'index du moteur a du retard, une minute environ quand les changements lui sont signalés
// (ADR 0090), 20 sinon.

/** 5 à 9 secondes par appel en temps normal ; 60 secondes au moins demandées par la documentation du moteur. */
export const MATCHING_API_TIMEOUT_MS = 60_000
/** Maximum du moteur. Demandé en entier : le classement mêle base candidats et viviers, et des CV déjà notés. */
const RESULT_COUNT = 50
/**
 * Clés du moteur : 32 caractères au moins, comme il l'exige, sans espace ni retour à la ligne — fetch citerait sinon la clé
 * entière dans son message d'erreur, qui est journalisé.
 */
const KEY_FORMAT = /^[\x21-\x7e]{32,}$/
/** Durée de réutilisation d'un classement : un CV entré dans l'index entre-temps attend le prochain « Rafraîchir ». */
const REUSE_MS = 10 * 60_000
/**
 * Appels simultanés au plus : le moteur calcule sur peu de processeurs, partagés avec l'assistant, et « Rafraîchir » n'a pas
 * de quota. Au-delà, le choix se fait sans lui plutôt que d'allonger sa file.
 */
const MAX_CONCURRENT = 3

type Env = Record<string, string | undefined>
type KeyVariable = 'MATCHING_API_KEY' | 'MATCHING_API_OFFRES_KEY'
const isConfigured = (env: Env, keyVariable: KeyVariable) => !!env.MATCHING_API_URL && !!env[keyVariable]

/** Le moteur choisit les offres d'un nouveau candidat (rankOffersForCv). */
export const ranksOffers = (env: Env) => isConfigured(env, 'MATCHING_API_OFFRES_KEY')

/**
 * Réponse du moteur : `ranked`, identifiants du plus proche au moins proche ; `off`, moteur non réglé ; `unknown`, offre
 * ou CV pas (encore) dans son index ; `unsupported`, offre sans organisation (partagée par la plateforme) ou CV refusé ;
 * `unavailable`, panne, délai dépassé, clé refusée ou réponse illisible (journalisée).
 */
export type Ranking = { status: 'ranked'; ids: string[] } | { status: 'off' | 'unknown' | 'unsupported' | 'unavailable' }

const DocumentId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/)
// Seuls les identifiants sont gardés : la réponse contient aussi le texte des CV, dont MBC n'a pas besoin ici.
const CvsAnswer = z.object({ candidats: z.array(z.object({ cv_id: DocumentId })) }).transform(a => a.candidats.map(c => c.cv_id))
const OffersAnswer = z.object({ offres: z.array(z.object({ offre_id: DocumentId })) }).transform(a => a.offres.map(o => o.offre_id))

/** Identifiants sous lesquels le moteur peut connaître une offre publiée : le sien, puis celui de son appel d'offres, indexé avant elle. */
export function matchingOfferIds(jobId: string): string[] {
  const aoId = aoOfferIdOfJob(jobId)
  return aoId ? [jobId, aoId] : [jobId]
}

/** Classements récents et appels en cours, par adresse : identifiants seulement, en mémoire de ce serveur. */
const recent = new Map<string, { until: number; ranking: Ranking }>()
const running = new Map<string, Promise<Ranking>>()

/**
 * Classement récent, appel identique déjà en cours (la base candidats et les viviers d'une offre posent la même question),
 * ou nouvel appel.
 */
async function ask(path: string, keyVariable: KeyVariable, answer: z.ZodType<string[]>, env: Env, timeoutMs: number): Promise<Ranking> {
  if (!isConfigured(env, keyVariable)) return { status: 'off' }
  const question = `${env.MATCHING_API_URL} ${path}`
  const now = Date.now()
  const known = recent.get(question)
  if (known && known.until > now) return known.ranking
  const same = running.get(question)
  if (same) return same
  if (running.size >= MAX_CONCURRENT) {
    console.warn('[moteur de matching] trop d\'appels en même temps, choix par le filtre habituel')
    return { status: 'unavailable' }
  }
  const call = callEngine(path, keyVariable, answer, env, timeoutMs)
  running.set(question, call)
  try {
    const ranking = await call
    if (ranking.status === 'ranked') {
      for (const [key, entry] of recent) if (entry.until <= now) recent.delete(key)
      recent.set(question, { until: Date.now() + REUSE_MS, ranking })
    }
    return ranking
  } finally {
    running.delete(question)
  }
}

/** Un appel au moteur. Ne lève jamais : un échec est journalisé et rendu par le statut. */
async function callEngine(path: string, keyVariable: KeyVariable, answer: z.ZodType<string[]>, env: Env, timeoutMs: number): Promise<Ranking> {
  try {
    const origin = serverApiOrigin('MATCHING_API_URL', env.MATCHING_API_URL)
    const key = env[keyVariable] ?? ''
    if (!KEY_FORMAT.test(key)) throw new Error(`${keyVariable} : 32 caractères au moins, sans espace ni retour à la ligne`)
    const res = await fetch(`${origin}${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store',
      // Une redirection emmènerait la clé ailleurs.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.status === 404) return { status: 'unknown' }
    if (res.status === 422) return { status: 'unsupported' }
    if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 401 ? ` (${keyVariable} refusée)` : ''}`)
    const parsed = answer.safeParse(await res.json())
    if (!parsed.success) throw new Error('réponse hors format')
    return { status: 'ranked', ids: [...new Set(parsed.data)] }
  } catch (err) {
    // Jamais la réponse ni la clé : une réponse illisible peut contenir le texte d'un CV (message de JSON.parse compris).
    const reason = err instanceof SyntaxError ? 'réponse illisible' : err instanceof Error ? err.message : 'erreur inconnue'
    // « fetch failed » seul ne dit pas si c'est le DNS, le certificat ou un port fermé.
    const cause = (err as { cause?: { code?: unknown } } | null)?.cause?.code
    console.error('[moteur de matching] indisponible, choix par le filtre habituel :', reason, typeof cause === 'string' ? cause : '')
    return { status: 'unavailable' }
  }
}

/**
 * CV les plus proches d'une offre, parmi la base candidats et les viviers de l'organisation de l'offre. `offerIds` :
 * identifiants essayés dans l'ordre tant que le moteur ne connaît pas l'offre (matchingOfferIds). Ne lève jamais.
 */
export async function rankCvsForOffer(offerIds: string[], env: Env = process.env, timeoutMs = MATCHING_API_TIMEOUT_MS): Promise<Ranking> {
  let ranking: Ranking = { status: 'unknown' }
  for (const id of offerIds) {
    ranking = await ask(`/v1/offres/${encodeURIComponent(id)}/candidats?nombre=${RESULT_COUNT}`, 'MATCHING_API_KEY', CvsAnswer, env, timeoutMs)
    if (ranking.status !== 'unknown') break
  }
  if (ranking.status === 'unknown' || ranking.status === 'unsupported') {
    console.info('[moteur de matching] offre non classée, choix par le filtre habituel', ranking.status, offerIds[0])
  }
  return ranking
}

/** Offres publiées et ouvertes les plus proches d'un CV (celles de toutes les organisations pour un candidat). Ne lève jamais. */
export function rankOffersForCv(cvId: string, env: Env = process.env, timeoutMs = MATCHING_API_TIMEOUT_MS): Promise<Ranking> {
  return ask(`/v1/cvs/${encodeURIComponent(cvId)}/offres?nombre=${RESULT_COUNT}&genre=offre`, 'MATCHING_API_OFFRES_KEY', OffersAnswer, env, timeoutMs)
}

/** Ordre de notation : les choix du moteur d'abord, puis ceux du filtre habituel, qui prennent les places restantes. */
export const rankedFirst = (ranking: Ranking, others: string[]) =>
  [...new Set([...(ranking.status === 'ranked' ? ranking.ids : []), ...others])]

/** Phrase pour le recruteur quand le moteur n'a pas choisi les CV ; rien s'il a répondu ou s'il n'est pas réglé. */
export function rankingNotice(ranking: Ranking): string | undefined {
  switch (ranking.status) {
    case 'unknown':
      return 'Le moteur de matching ne connaît pas encore cette offre (comptez 20 minutes après sa publication) : CV choisis par le filtre habituel. Relancez la notation plus tard pour ajouter ses choix.'
    case 'unsupported':
      return 'Le moteur de matching ne traite pas les offres partagées par la plateforme : CV choisis par le filtre habituel.'
    case 'unavailable':
      return 'Le moteur de matching ne répond pas pour le moment : CV choisis par le filtre habituel.'
    default:
      return undefined
  }
}
