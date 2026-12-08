import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { acquireSyncLock, releaseSyncLock } from '@/lib/ao/state'
import { mapLimit } from '@/lib/concurrency'
import { createVivierCvProfile } from '@/lib/vivier-profile'
import { listSuspendedTenantIds } from '@mbc/core/appwrite/tenant-details'
import {
  PROCESSING_STALE_MS, QUEUE_CONCURRENCY, RUN_BUDGET_MS, afterAttempt, canStartAnother, claimDecision, claimPatch, parseAttempts,
  parseProfileStatus,
} from '@/lib/vivier-profile-queue'

// Passages de la file des profils du vivier (ADR 0067 ; règles : vivier-profile-queue.ts). Un passage prend les CV en
// file, les plus anciens d'abord, QUEUE_CONCURRENCY à la fois, jusqu'à RUN_BUDGET_MS. Lancé par la page après un import
// (`after`, la réponse n'attend pas : il continue si l'on quitte la page), par l'ouverture d'une page du vivier qui a des
// CV en attente, et par le cron toutes les 5 minutes (deploy/crontab) pour les longs imports et les reprises.
// Verrous (documents à identifiant fixe d'AO_STATE, ao/state.ts) : un passage à la fois par organisation, et chaque CV
// pris par un seul passage, même quand le cron et la page tournent ensemble. Le cron fait le tour des organisations.

const BATCH = 20
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const isNotFound = (err: unknown) => (err as { code?: unknown } | null)?.code === 404

export interface QueueRun {
  /** Profils créés. */
  created: number
  /** CV passés en « Échec » (MAX_PROFILE_ATTEMPTS essais). */
  failed: number
  /** CV remis en file après un premier échec. */
  retried: number
  /** Un autre passage tient déjà la file de cette organisation : rien n'a été fait. */
  busy?: boolean
}

/**
 * CV que ce passage peut prendre et n'a pas encore vus : en file (les plus anciens d'abord), ou « en cours » abandonnés.
 * Les CV déjà vus qui restent en file (premier échec, pris par un autre passage) sont en tête de liste : la lecture va au-
 * delà d'eux, page par page, au lieu de s'arrêter devant (revue du 2026-12-08). Liste vide : plus rien à prendre.
 */
async function nextBatch(tenantId: string | null, now: Date, seen: Set<string>): Promise<Models.Document[]> {
  const { databases } = createAdminClient()
  const scope = tenantId ? [Query.equal('tenantId', tenantId)] : []
  const select = Query.select(['$id', '$updatedAt', 'tenantId', 'jobId', 'cvFileId', 'recruiterId', 'profileStatus', 'profileAttempts'])
  const stale = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
    ...scope, Query.equal('profileStatus', 'processing'), Query.lessThan('$updatedAt', new Date(now.getTime() - PROCESSING_STALE_MS).toISOString()), select, Query.limit(BATCH),
  ])
  const batch = stale.documents.filter(d => !seen.has(d.$id))
  for (let offset = 0; batch.length < BATCH; offset += BATCH) {
    const page = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
      ...scope, Query.equal('profileStatus', 'pending'), Query.orderAsc('$createdAt'), select, Query.limit(BATCH), Query.offset(offset),
    ])
    batch.push(...page.documents.filter(d => !seen.has(d.$id)))
    if (page.documents.length < BATCH) break
  }
  return batch.slice(0, BATCH)
}

/**
 * Adresse e-mail vérifiée du recruteur qui a importé le CV : la comparaison aux offres se fait pour lui (quota,
 * vivier-matching-quota.ts). Illisible : non vérifiée (fermé par défaut ; le profil est créé, la comparaison refusée).
 */
async function importerVerified(recruiterId: string, cache: Map<string, Promise<boolean>>): Promise<boolean> {
  let pending = cache.get(recruiterId)
  if (!pending) {
    pending = (async () => {
      try {
        const { databases, users } = createAdminClient()
        const profile = await databases.getDocument(DB_ID, COLLECTIONS.USERS, recruiterId)
        return (await users.get(String(profile.userId ?? ''))).emailVerification === true
      } catch (err) {
        console.error('[vivier] adresse du recruteur illisible : comparaison aux offres refusée', recruiterId, errorText(err))
        return false
      }
    })()
    cache.set(recruiterId, pending)
  }
  return pending
}

type Outcome = 'created' | 'failed' | 'retried' | 'skipped'

/**
 * Un CV : pris sous verrou, relu, marqué « en cours » avec son essai compté (claimPatch), profil créé, puis état suivant
 * (afterAttempt). Ne lève jamais : une erreur d'Appwrite (verrou, lecture, écriture) laisse le CV à un prochain passage,
 * sans arrêter les autres CV du passage ; l'essai, déjà compté, le mène en « Échec » s'il se répète.
 */
async function processOne(doc: Models.Document, holder: string, deadline: number, verified: Map<string, Promise<boolean>>): Promise<Outcome> {
  if (!canStartAnother(new Date(), deadline)) return 'skipped'
  try {
    const lock = await acquireSyncLock(`vpc_${doc.$id}`, holder, new Date())
    if (!lock) return 'skipped' // pris par un autre passage
    try {
      return await attemptProfile(doc.$id, verified)
    } finally {
      await releaseSyncLock(lock)
    }
  } catch (err) {
    console.error('[vivier] CV laissé à un prochain passage (erreur de la file)', doc.$id, errorText(err))
    return 'skipped'
  }
}

/** Sous le verrou du CV : décision (claimDecision), essai compté, création du profil, état suivant. */
async function attemptProfile(cvId: string, verified: Map<string, Promise<boolean>>): Promise<Outcome> {
  const { databases } = createAdminClient()
  const fresh = await databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, cvId).catch(err => { if (isNotFound(err)) return null; throw err })
  if (!fresh) return 'skipped'
  const attempts = parseAttempts(fresh.profileAttempts)
  const decision = claimDecision(parseProfileStatus(fresh.profileStatus), attempts, fresh.$updatedAt, new Date())
  if (decision === 'skip') return 'skipped'
  if (decision === 'give-up') {
    // Essais épuisés par des passages tombés en route (le CV a pu faire tomber le processus) : plus d'essai automatique.
    await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, cvId, { profileStatus: 'failed' })
    console.warn('[vivier] profil abandonné après des passages interrompus', cvId)
    return 'failed'
  }
  const claimed = claimPatch(attempts)
  await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, cvId, claimed)

  let ok = false
  try {
    const result = await createVivierCvProfile(fresh, await importerVerified(String(fresh.recruiterId ?? ''), verified), 'await')
    ok = result.ok
    if (result.notice) console.warn('[vivier] profil créé, CV non comparé aux offres', cvId, result.notice)
  } catch (err) {
    console.error('[vivier] création du profil en échec', cvId, errorText(err))
  }
  const next = afterAttempt(ok, claimed.profileAttempts)
  // CV supprimé pendant sa création : rien à écrire.
  await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, cvId, next).catch(err => {
    if (!isNotFound(err)) console.error('[vivier] état du profil non enregistré (repris après PROCESSING_STALE_MS)', cvId, errorText(err))
  })
  return ok ? 'created' : next.profileStatus === 'failed' ? 'failed' : 'retried'
}

/** CV lus pour trouver les organisations qui ont des CV en attente (cron), de chaque côté de la file. */
const TENANT_SCAN = 500

/**
 * Organisations qui ont des CV en attente, lues parmi les plus anciens **et** les plus récents de la file : une
 * organisation qui vient d'importer est vue même derrière le gros arriéré d'une autre. Une organisation entourée de plus
 * de TENANT_SCAN CV d'autres de chaque côté attend le passage suivant (la file aura avancé).
 */
async function tenantsWithWork(): Promise<string[]> {
  const { databases } = createAdminClient()
  const read = (order: string) => databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
    Query.equal('profileStatus', ['pending', 'processing']), order, Query.select(['$id', 'tenantId']), Query.limit(TENANT_SCAN),
  ])
  const [oldest, newest] = await Promise.all([read(Query.orderAsc('$createdAt')), read(Query.orderDesc('$createdAt'))])
  const tenants = [...new Set([...oldest.documents, ...newest.documents].map(d => String(d.tenantId ?? '')).filter(Boolean))]
  const suspended = await suspendedTenants()
  return tenants.filter(t => !suspended.has(t))
}

/**
 * Organisations suspendues depuis l'admin (ADR 0073) : leur file attend (IA aux frais de la plateforme, organisation peut-
 * être en cours de suppression). Liste illisible : signalée, et la file passe sur toutes (comportement d'avant).
 */
async function suspendedTenants(): Promise<Set<string>> {
  try {
    return await listSuspendedTenantIds()
  } catch (err) {
    console.error('[vivier] organisations suspendues illisibles, file passée sur toutes', err instanceof Error ? err.message : String(err))
    return new Set()
  }
}

/**
 * Passage de la file : CV de l'organisation `tenantId`, ou de toutes (null, cron). Le cron passe d'une organisation à
 * l'autre, QUEUE_CONCURRENCY CV à la fois chacune (revue de sécurité du 2026-12-08 : la file la plus ancienne d'abord, toutes
 * organisations mêlées, faisait attendre des heures une organisation derrière l'arriéré d'une autre). Ne lève pas pour
 * un CV : son échec est compté et journalisé ; une erreur de lecture de la file remonte à l'appelant.
 */
export async function runVivierProfileQueue(tenantId: string | null, holder: string, budgetMs = RUN_BUDGET_MS): Promise<QueueRun> {
  const run: QueueRun = { created: 0, failed: 0, retried: 0 }
  const deadline = Date.now() + budgetMs
  const runLock = await acquireSyncLock(`vpq_${tenantId ?? 'all'}`, holder, new Date())
  if (!runLock) return { ...run, busy: true }
  const seen = new Set<string>()
  const verified = new Map<string, Promise<boolean>>()
  const processBatch = async (batch: Models.Document[]) => {
    for (const doc of batch) seen.add(doc.$id)
    const outcomes = await mapLimit(batch, QUEUE_CONCURRENCY, doc => processOne(doc, holder, deadline, verified))
    for (const outcome of outcomes) if (outcome !== 'skipped') run[outcome]++
  }
  try {
    if (tenantId) {
      if ((await suspendedTenants()).has(tenantId)) return run
      while (canStartAnother(new Date(), deadline)) {
        const batch = await nextBatch(tenantId, new Date(), seen)
        if (batch.length === 0) break
        await processBatch(batch)
      }
    } else {
      // Tour des organisations : un lot par organisation, puis la suivante ; une organisation sans CV restant sort du tour.
      let active = await tenantsWithWork()
      while (active.length > 0 && canStartAnother(new Date(), deadline)) {
        const still: string[] = []
        for (const tenant of active) {
          if (!canStartAnother(new Date(), deadline)) break
          const batch = (await nextBatch(tenant, new Date(), seen)).slice(0, QUEUE_CONCURRENCY)
          if (batch.length === 0) continue
          await processBatch(batch)
          still.push(tenant)
        }
        active = still
      }
    }
  } finally {
    await releaseSyncLock(runLock)
  }
  return run
}

/** L'organisation a des CV dont le profil attend (en file ou en cours) : la page relance alors un passage. */
export async function hasAwaitingProfiles(tenantId: string): Promise<boolean> {
  const { databases } = createAdminClient()
  const res = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
    Query.equal('tenantId', tenantId), Query.equal('profileStatus', ['pending', 'processing']), Query.select(['$id']), Query.limit(1),
  ])
  return res.total > 0
}

/**
 * Ouverture d'une page du vivier : relance un passage si des CV attendent (passage interrompu, preview sans cron). Ne
 * lève jamais : un échec de lecture est journalisé, le cron reprendra.
 */
export async function resumeVivierProfileQueue(tenantId: string, schedule: (task: () => Promise<void>) => void): Promise<void> {
  try {
    if (await hasAwaitingProfiles(tenantId)) startVivierProfileQueue(tenantId, 'page', schedule)
  } catch (err) {
    console.error('[vivier] file des profils illisible à l\'ouverture de la page', tenantId, errorText(err))
  }
}

/** Lance un passage après la réponse (page ou action) ; ne lève jamais : un échec est journalisé, le cron reprendra. */
export function startVivierProfileQueue(tenantId: string, holder: string, schedule: (task: () => Promise<void>) => void): void {
  schedule(async () => {
    try {
      const run = await runVivierProfileQueue(tenantId, holder)
      if (!run.busy) console.info('[vivier] file des profils', tenantId, holder, run)
    } catch (err) {
      console.error('[vivier] passage de la file des profils en échec (repris par le cron)', tenantId, errorText(err))
    }
  })
}
