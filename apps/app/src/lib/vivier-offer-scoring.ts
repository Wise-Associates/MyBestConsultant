import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { getOpenJobsOfTenant } from '@mbc/core/appwrite/jobs'
import { listAllByValues, listAllDocuments } from '@mbc/core/appwrite/list-all'
import { assertVivierOfferMatchesReady, saveVivierOfferScores } from '@/lib/appwrite/vivier-offer-matches'
import { mapLimit } from '@/lib/concurrency'
import { rescoredStored } from '@/lib/criteria-view'
import type { CvProfile } from '@/lib/cv-profile-extract'
import { offerDetails } from '@/lib/match-scoring'
import { matchingOfferIds, rankCvsForOffer, rankedFirst, rankingNotice } from '@/lib/matching-api'
import { vivierCvText } from '@/lib/matching-core'
import { criteriaFingerprint, type OfferCriteriaSet } from '@/lib/offer-criteria'
import { loadOfferCriteria } from '@/lib/offer-criteria-store'
import { offerLocation, prefilterVivier, type VivierSearchScope } from '@/lib/search/prefilter'
import { aoSourceContext, matchingScorer } from '@/lib/sourcing-core'
import { saveScoreEvidence } from '@/lib/score-evidence-store'
import { VIVIER_MATCH_MIN_SCORE, needsOfferScoring, parseOfferScores } from '@/lib/vivier-matching'
import { takeVivierMatchingSlot } from '@/lib/vivier-matching-quota'
import { VIVIER_PASS_MAX, isSettled, type VivierPassResult, type VivierSlotRefusal } from '@/lib/vivier-offer-pass'

// Viviers dans le matching d'une offre (ADR 0065) : chaque lancement du matching d'une offre (publication, « Rafraîchir »
// du Matching IA, « Recalculer » d'un AO, critères changés) note aussi les CV des viviers qui ne le sont pas encore pour
// elle — d'abord ceux du vivier de l'offre restés sans score (notation de l'import en échec), puis ceux du vivier général
// les plus proches de l'offre d'après le moteur de matching (ADR 0087), puis d'après l'index de recherche avec le filtre des
// statistiques des CV (préfiltre de la base candidats, prefilter.ts), revérifiés dans Appwrite. Même notation que la base
// candidats (matchingScorer : critères de l'offre s'il y en a) ; scores du vivier général enregistrés comme à l'import
// (saveVivierOfferScores), toutes les notes comprises, et lus par le Matching IA (getJobMatches). Règles pures : vivier-offer-pass.ts, needsOfferScoring.

/** Appels d'IA simultanés, comme la base candidats (SCORING_CONCURRENCY de sourcing-core.ts). */
const CONCURRENCY = 5
/** CV retenus par l'index relus dans Appwrite par lot, dans leur ordre, jusqu'à en trouver VIVIER_PASS_MAX à noter. */
const READ_CHUNK = 50
/** Sans index : CV les plus récents relus au plus par passage (scores de chacun compris, jusqu'à 19 000 caractères). */
const MAX_RECENT_READ = 1000
const FIELDS = ['$id', '$createdAt', 'tenantId', 'jobId', 'recruiterId', 'cvFileId', 'candidateName', 'cvProfileJson']

export interface VivierPassOptions {
  /** Organisation de l'appelant : l'offre doit être l'une de ses offres ouvertes. */
  tenantId: string
  /** Place du quota prise avant l'appel d'IA de chaque CV (vivier-matching-quota.ts) ; un refus arrête le passage. */
  takeSlot: () => Promise<VivierSlotRefusal | null>
  /** Ce CV seulement, même déjà noté (« Relever les passages du CV », ADR 0085) ; absent : ceux qui restent à noter. */
  only?: string
  now?: Date
}

/** CV à noter : document lu, profil extrait à son import, vivier général ou vivier de l'offre. */
interface ToScore { doc: Models.Document; profile: CvProfile; general: boolean }

/** Profil extrait à l'import, s'il a abouti (même règle que la page du vivier, profileReady) ; sinon le CV n'est pas noté. */
function readyProfile(doc: Models.Document): CvProfile | null {
  let profile: Partial<CvProfile>
  try {
    profile = doc.cvProfileJson ? JSON.parse(String(doc.cvProfileJson)) as Partial<CvProfile> : {}
  } catch {
    return null // profil illisible : « Analyser à nouveau » depuis la page du vivier, comme pour la comparaison à l'import
  }
  const ready = !!((doc.candidateName as string) || profile.candidateName || profile.skills?.length || profile.experienceSummary)
  return ready ? profile as CvProfile : null
}

// Viviers de tous les recruteurs de l'organisation (viviers partagés, ADR 0066).
const ownerQueries = (opts: VivierPassOptions) => [Query.equal('tenantId', opts.tenantId)]

/** Vivier de l'offre : CV au profil créé, sans score pour elle ou noté sur d'anciens critères, les plus récents d'abord. */
async function offerVivierToScore(jobId: string, opts: VivierPassOptions, fingerprint: string | null, now: Date): Promise<ToScore[]> {
  const docs = await listAllDocuments(createAdminClient().databases, DB_ID, COLLECTIONS.VIVIER_CVS, [
    Query.equal('jobId', jobId), ...ownerQueries(opts), Query.orderDesc('$createdAt'), Query.select([...FIELDS, 'matchScore', 'matchReason']),
  ])
  return docs.flatMap(doc => {
    const profile = readyProfile(doc)
    const stored = typeof doc.matchScore === 'number' ? { reason: String(doc.matchReason ?? '') } : undefined
    return profile && isSettled(doc.$createdAt, now) && needsOfferScoring(stored, fingerprint) ? [{ doc, profile, general: false }] : []
  }).slice(0, VIVIER_PASS_MAX)
}

/**
 * Vivier général : `max` CV à noter pour l'offre, les plus proches d'abord : choix du moteur de matching, puis de l'index de
 * recherche (filtre des critères de l'offre). Sans index (non configuré, en panne) ou s'il ne connaît aucun CV de ces
 * viviers pour l'offre, les plus récents complètent (MAX_RECENT_READ relus au plus). Comme pour la base candidats, quand
 * l'index trouve des CV proches de l'offre, un passage n'en prend pas d'autres (pas de complément par les récents).
 * `notice` : pourquoi le moteur n'a pas choisi.
 */
async function generalVivierToScore(
  job: Models.Document, criteria: OfferCriteriaSet | null, opts: VivierPassOptions, max: number, now: Date,
): Promise<{ picked: ToScore[]; notice?: string }> {
  if (max <= 0) return { picked: [] }
  const { databases } = createAdminClient()
  const fingerprint = criteria ? criteriaFingerprint(criteria) : null
  const base = [Query.isNull('jobId'), ...ownerQueries(opts), Query.select([...FIELDS, 'offerMatchesJson'])]
  const picked: ToScore[] = []
  const consider = (doc: Models.Document) => {
    const profile = readyProfile(doc)
    const stored = parseOfferScores(doc.offerMatchesJson as string | null).find(s => s.jobId === job.$id)
    if (profile && isSettled(doc.$createdAt, now) && needsOfferScoring(stored, fingerprint)) picked.push({ doc, profile, general: true })
  }

  const scope: VivierSearchScope = { tenantId: opts.tenantId }
  const offer = { title: String(job.title ?? ''), skills: (job.skills as string[]) ?? [], location: offerLocation(offerDetails(job)) }
  const [ranking, filtered] = await Promise.all([rankCvsForOffer(matchingOfferIds(job.$id)), prefilterVivier(offer, scope, criteria)])
  const notice = rankingNotice(ranking)
  const ids = rankedFirst(ranking, filtered?.ids ?? [])
  // Le moteur et l'index ont choisi : ces CV valent un appel d'IA (même règle que la base candidats), revérifiés ici —
  // organisation, vivier général : le document de l'index peut avoir un jour de retard (synchronisation de nuit), et le
  // classement du moteur contient aussi des CV de la base candidats.
  for (let i = 0; i < ids.length && picked.length < max; i += READ_CHUNK) {
    const chunk = ids.slice(i, i + READ_CHUNK)
    const byId = new Map((await listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', chunk, base)).map(d => [d.$id, d]))
    for (const id of chunk) {
      const doc = byId.get(id)
      if (doc) consider(doc)
      if (picked.length === max) break
    }
  }
  // Le moteur seul ne dispense pas de compléter : son classement peut ne contenir aucun CV de vivier à noter (ADR 0087).
  if (picked.length === max || (filtered && filtered.found > 0)) return { picked, notice }
  const chosen = new Set(picked.map(p => p.doc.$id))
  let cursor: string | undefined
  for (let read = 0; read < MAX_RECENT_READ;) {
    const { documents } = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
      ...base, Query.orderDesc('$createdAt'), Query.limit(100), ...(cursor ? [Query.cursorAfter(cursor)] : []),
    ])
    read += documents.length
    for (const doc of documents) {
      if (!chosen.has(doc.$id)) consider(doc)
      if (picked.length === max) return { picked, notice }
    }
    if (documents.length < 100) return { picked, notice }
    cursor = documents[documents.length - 1].$id
  }
  return { picked, notice }
}

/** Le CV demandé (`only`) : de l'organisation, du vivier de l'offre ou du vivier général, au profil créé. */
async function chosenToScore(jobId: string, cvId: string, opts: VivierPassOptions): Promise<ToScore[]> {
  const { documents } = await createAdminClient().databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
    Query.equal('$id', cvId), ...ownerQueries(opts), Query.select(FIELDS), Query.limit(1),
  ])
  return documents.flatMap(doc => {
    const profile = readyProfile(doc)
    return profile && (!doc.jobId || doc.jobId === jobId) ? [{ doc, profile, general: !doc.jobId }] : []
  })
}

/**
 * Note pour l'offre `jobId` les CV des viviers qui ne le sont pas encore (VIVIER_PASS_MAX au plus), ou le seul CV
 * `opts.only`, enregistre leurs scores et rend compte. Ne lève pas pour un CV (compté dans `failed`) ; lève si l'offre ou les viviers sont illisibles.
 */
export async function scoreViviersForJob(jobId: string, opts: VivierPassOptions): Promise<VivierPassResult> {
  const now = opts.now ?? new Date()
  const result: VivierPassResult = { scored: 0, matching: 0, failed: 0 }
  const { databases } = createAdminClient()
  const job = await databases.getDocument(DB_ID, COLLECTIONS.JOBS, jobId).catch(err => {
    if ((err as { code?: unknown }).code === 404) return null
    throw err
  })
  // Offre ouverte de l'organisation seulement : les scores du vivier général ne sont gardés que pour elles (la comparaison
  // suivante d'un CV retire les autres, mergeOfferScores) ; une offre partagée par la plateforme n'est pas notée.
  if (!job || job.tenantId !== opts.tenantId) return { ...result, skipped: 'not-own-open-offer' }
  const openIds = new Set((await getOpenJobsOfTenant(opts.tenantId)).map(o => o.$id))
  if (!openIds.has(jobId)) return { ...result, skipped: 'not-own-open-offer' }
  try {
    await assertVivierOfferMatchesReady()
  } catch (err) {
    console.error('[matching] viviers non notés : correspondances du vivier général illisibles (ADR 0026)', jobId, err instanceof Error ? err.message : err)
    return { ...result, skipped: 'not-configured' }
  }

  const criteria = await loadOfferCriteria(jobId)
  const fingerprint = criteria ? criteriaFingerprint(criteria) : null
  let todo: ToScore[]
  if (opts.only) todo = await chosenToScore(jobId, opts.only, opts)
  else {
    const offerVivier = await offerVivierToScore(jobId, opts, fingerprint, now)
    const general = await generalVivierToScore(job, criteria, opts, VIVIER_PASS_MAX - offerVivier.length, now)
    todo = [...offerVivier, ...general.picked]
    result.notice = general.notice
  }
  if (todo.length === 0) return result

  // Même notation que la base candidats et le vivier de l'offre à l'import (ADR 0029, critères de l'offre : ADR 0061).
  const score = matchingScorer({
    title: String(job.title ?? ''), skills: (job.skills as string[]) ?? [], description: String(job.description ?? ''),
    details: offerDetails(job), sourceContext: await aoSourceContext(job), criteria,
  })
  await mapLimit(todo, CONCURRENCY, async ({ doc, profile, general: isGeneral }) => {
    if (result.refused) return
    try {
      // Texte lu avant la place du quota : un CV illisible ne la consomme pas.
      const text = await vivierCvText(doc.cvFileId as string | undefined, profile)
      if (!text) {
        result.failed++
        console.error('[matching] CV du vivier sans texte à noter pour l\'offre', jobId, doc.$id)
        return
      }
      // Une place par CV noté, vivier de l'offre compris (revue de sécurité du 2026-12-02 : sans elle, « Rafraîchir »
      // relancé en boucle notait sans limite les CV du vivier de l'offre restés sans score).
      const refused = await opts.takeSlot()
      if (refused) {
        result.refused ??= refused
        return
      }
      const scored = await score(text)
      if (!scored) {
        result.failed++
        console.error('[matching] réponse de l\'IA sans jugement lisible pour un CV du vivier', jobId, doc.$id)
        return
      }
      if (isGeneral) await saveVivierOfferScores(opts.tenantId, doc.$id, [{ jobId, score: scored.score, reason: scored.reason }], openIds)
      else await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, doc.$id, { matchScore: scored.score, matchReason: scored.reason.slice(0, 500) })
      await saveScoreEvidence([{ jobId, candidate: `v:${doc.$id}`, cvFileId: String(doc.cvFileId ?? ''), evidence: scored.evidence }])
      result.scored++
      if (scored.score >= VIVIER_MATCH_MIN_SCORE) result.matching++
    } catch (err) {
      // CV supprimé pendant la notation, IA, stockage ou quota illisibles : les autres CV continuent.
      result.failed++
      console.error('[matching] CV du vivier non noté pour l\'offre', jobId, doc.$id, err instanceof Error ? err.message : err)
    }
  })
  return result
}

/**
 * Passage des viviers sans recruteur qui attend (publication d'une offre, critères changés) : tous les viviers de
 * l'organisation de l'offre. `emailVerified` : adresse du compte à l'origine du passage ; false : aucun passage (le quota
 * des viviers est commun à la plateforme, l'inscription libre) ; null : admin de la plateforme. Ne lève jamais :
 * journalisé (« Rafraîchir » du Matching IA le refait).
 */
export async function scoreViviersInBackground(jobId: string, emailVerified: boolean | null): Promise<void> {
  if (emailVerified === false) {
    console.info('[matching] viviers non notés à la publication : adresse e-mail du compte non vérifiée', jobId)
    return
  }
  try {
    const job = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.JOBS, jobId)
    const tenantId = String(job.tenantId ?? '')
    if (!tenantId) return // offre partagée par la plateforme : aucun vivier (scoreViviersForJob)
    const r = await scoreViviersForJob(jobId, { tenantId, takeSlot: () => takeVivierMatchingSlot(tenantId, emailVerified) })
    if (r.failed > 0 || r.refused || r.skipped === 'not-configured') {
      console.warn('[matching] viviers notés en partie pour l\'offre', jobId, { notés: r.scored, échecs: r.failed, refus: r.refused?.kind, sauté: r.skipped })
    }
  } catch (err) {
    console.error('[matching] viviers non notés pour l\'offre', jobId, err instanceof Error ? err.message : err)
  }
}

/**
 * Critères de l'offre changés sur leurs poids ou ★ seuls (mêmes libellés, rescoreGeneral) : scores du vivier général notés
 * sur eux recalculés sans IA, comme ceux de la base candidats (les seuils automatiques et « Correspond à » les lisent).
 */
export async function rescoreStoredVivierScores(jobId: string, next: OfferCriteriaSet): Promise<void> {
  if (!COLLECTIONS.VIVIER_OFFER_MATCHES) return
  const { databases } = createAdminClient()
  const rows = await listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_OFFER_MATCHES, [
    Query.equal('jobId', jobId), Query.select(['$id', 'tenantId', 'vivierCvId', 'score', 'reason']),
  ])
  const byCv = new Map(rows.map(r => [String(r.vivierCvId), r]))
  const changes = rescoredStored(rows.map(r => ({ id: String(r.vivierCvId), score: Number(r.score), reason: String(r.reason ?? '') })), next)
  if (changes.length === 0) return
  const openByTenant = new Map<string, Set<string>>()
  const openIdsOf = async (tenantId: string) => {
    let ids = openByTenant.get(tenantId)
    if (!ids) {
      ids = new Set((await getOpenJobsOfTenant(tenantId)).map(o => o.$id))
      openByTenant.set(tenantId, ids)
    }
    return ids
  }
  await mapLimit(changes, CONCURRENCY, async c => {
    const row = byCv.get(c.id)
    if (!row) return
    const tenantId = String(row.tenantId)
    try {
      const openIds = await openIdsOf(tenantId)
      // Offre fermée : l'enregistrement retirerait ses scores du CV (mergeOfferScores ne garde que les offres ouvertes).
      if (!openIds.has(jobId)) return
      await saveVivierOfferScores(tenantId, c.id, [{ jobId, score: c.score, reason: String(row.reason ?? '') }], openIds)
    } catch (err) {
      console.error('[critères] score du vivier général non recalculé', jobId, c.id, err instanceof Error ? err.message : err)
    }
  })
}
