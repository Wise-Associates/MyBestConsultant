// Core "Matching IA" logic — shared by the automatic trigger fired on job creation
// (population 1: platform's candidate database) and the vivier upload flow (population 2:
// CVs the recruiter picked for this job). Not 'use server' on purpose, same reasoning as
// sourcing-core.ts: everything exported from a 'use server' file becomes a remotely-callable
// action, and these skip auth checks since they're called from trusted server contexts only.
import { rescoreOnCriteria, type CriteriaContext } from '@/lib/criteria-view'
import { displayEmail } from '@/lib/candidate-identity'
import { callLLM } from '@/lib/ai/llm-router'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS, BUCKETS } from '@mbc/core/appwrite/config'
import { Query } from 'node-appwrite'
import type { CvProfile } from '@/lib/cv-profile-extract'
import {
  VIVIER_MATCHING_SYSTEM, offerBatches, parseVivierMatching, profileForAi, vivierMatchingPrompt, vivierScore,
  type OfferScore, type OfferToScore, type ProfileToScore,
} from '@/lib/vivier-matching'
import { expertiseBoost, withRecommendationBonus } from '@/lib/recommendation-boost'
import { listAllByValues, listAllDocuments } from '@mbc/core/appwrite/list-all'
import { listVivierOfferMatches } from '@/lib/appwrite/vivier-offer-matches'
import { planPoolRows, poolRowId } from '@/lib/pool-matching'
import { scaleEvidence } from '@/lib/cv-evidence'
import { dropReplacedEvidence, dropScoreEvidence, saveScoreEvidence, type EvidenceEntry } from '@/lib/score-evidence-store'
import { withCheckedTitles } from '@/lib/title-check'
import { aoSourceContext, matchingScorer, readCvForScoring, type MatchResult } from '@/lib/sourcing-core'
import { loadOfferCriteria } from '@/lib/offer-criteria-store'
import { SCORING_AI } from '@/lib/ai/models'
import { offerDetails } from '@/lib/match-scoring'
import { rescoreForRecruiter, type RecruiterWeights, type WeightsOverride } from '@/lib/scoring-weights'
import { alertIdealCandidates } from '@/lib/recruiter-alerts-store'
import { parseMatchOrigin, parseReviewStatus, type MatchOrigin, type ReviewStatus } from '@/lib/match-review'
import { organisationOf } from '@/lib/ai/usage'

export interface JobMatchResult {
  source: 'pool' | 'vivier' | 'application'
  id: string                // job_matches doc id (pool), vivier_cvs doc id, or applications doc id
  candidateId?: string      // set for 'pool' + 'application' — an existing platform candidate
  applicationId?: string    // set for 'application' — links to the existing candidate profile page
  name: string
  email: string
  score: number | null      // null only possible for 'application' if auto-screening hasn't run yet
  reason: string
  cvFileId?: string
  cvBucket?: 'cvs' | 'vivier'
  // true once this candidate already has an Application for this job — for 'application'
  // rows this is always true (that's what they are); for 'pool'/'vivier' it means someone
  // already clicked "Ajouter dans le funnel" for them, so the Matching page greys them out.
  alreadyInFunnel: boolean
  /** Candidature reçue / CV importé au vivier (ISO). Absent pour la base candidats (pas de réception). */
  receivedAt?: string
  /** Date du matching (score attribué), ISO ; null = pas encore fait (candidature en attente d'analyse). */
  matchedAt?: string | null
  /** Renseigné quand la candidature est une proposition d'un chasseur de têtes. */
  hunterName?: string
  /** Source 'vivier' : prénom et nom du recruteur qui a importé le CV (absent s'il n'a plus de profil). */
  vivierOwner?: string
  /** Points ajoutés au score grâce aux recommandations reçues sur des expertises demandées par l'offre. */
  recommendation?: { points: number; matched: { expertise: string; count: number }[] }
  /** Base candidats (ADR 0047) : trouvé au premier CV du candidat (« Proposé par l'IA ») ou par le Matching IA de l'offre. */
  origin?: MatchOrigin
  /** Base candidats : revue du recruteur (nouveau, retenu, contacté, écarté). */
  review?: ReviewStatus
  /** Base candidats : ville et compétences du profil, pour la recherche de la page. */
  city?: string
  skills?: string[]
  /** Critères propres du recruteur aux libellés pas encore jugés pour ce candidat (ADR 0061) : score de l'offre affiché. */
  criteriaPending?: boolean
  /** Score noté sur d'anciens libellés de l'offre (renotation en cours ou interrompue : « Rafraîchir ») ; score affiché tel quel. */
  criteriaStale?: boolean
}

/**
 * 'new' note seulement les candidats de la base pas encore notés pour l'offre et les ajoute aux autres, dont les scores
 * ne bougent pas (2026-11-04 : chaque clic recalculait tout, et tous les scores changeaient) ; 'all' recalcule les
 * candidats déjà notés (« Recalculer » d'un AO publié), ou note les plus récents s'il n'y en a aucun. « Rafraîchir »
 * du Matching IA fait 'all' puis 'new' (matching-client.tsx).
 */
export type PoolMatchingMode = 'new' | 'all'

/** Candidats renotés au plus par le mode 'all' : un appel d'IA chacun, 5 à la fois, dans les 300 s de la page. */
const RESCORE_MAX = 120

// Population 1 — scores the platform candidate pool against this job and stores the results (job_matches). Runs
// automatically right after a job is created; the recruiter can also trigger it again later from the Matching page.
// `computed`: a ranking already made for this job by matchCandidatesForJob (automatic sourcing at
// creation), stored as is instead of paying a second AI call on the same CVs. `tenantId`: organisation that triggers the
// scoring, for the AI usage log (ADR 0070); default: the job's.
export async function runPoolMatching(
  jobId: string, computed?: MatchResult, mode: PoolMatchingMode = 'all', tenantId?: string,
): Promise<{ matched: number; error?: string; notice?: string }> {
  try {
    const { databases } = createAdminClient()
    const job = await databases.getDocument(DB_ID, COLLECTIONS.JOBS, jobId)
    const existing = await listAllDocuments(databases, DB_ID, COLLECTIONS.JOB_MATCHES, [
      Query.equal('jobId', jobId), Query.select(['$id', 'candidateId']),
    ])

    const { matchCandidatesForJob } = await import('@/lib/sourcing-core')
    const scored = [...new Set(existing.map(d => d.candidateId as string))]
    // Périmètre : candidats dont ce passage a la charge, les seuls dont une note peut être retirée (planPoolRows).
    let result: MatchResult
    let scope: Set<string>
    if (computed) {
      result = computed
      scope = new Set(scored)
    } else if (mode === 'new') {
      result = await matchCandidatesForJob(jobId, { exclude: new Set(scored), tenantId })
      scope = new Set()
    } else if (scored.length > 0) {
      const only = scored.slice(0, RESCORE_MAX)
      result = await matchCandidatesForJob(jobId, { only, tenantId })
      scope = new Set(only)
    } else {
      result = await matchCandidatesForJob(jobId, { tenantId })
      scope = new Set()
    }
    const { matches, error, notice } = result
    // Aucun CV noté (IA indisponible…) : les notes d'avant restent telles quelles.
    if (matches.length === 0) return { matched: 0, error, notice }

    const considered = new Set(result.considered ?? matches.map(m => m.candidateId))
    const plan = planPoolRows(existing.map(d => ({ id: d.$id, candidateId: d.candidateId as string })), matches, scope, considered)
    const fields = (m: { score: number; reason: string }) => ({ score: m.score, reason: m.reason.slice(0, 1000) })
    await Promise.all([
      ...plan.update.map(([id, m]) => databases.updateDocument(DB_ID, COLLECTIONS.JOB_MATCHES, id, fields(m))),
      ...plan.create.map(async m => {
        const id = poolRowId(jobId, m.candidateId)
        const data = { tenantId: job.tenantId as string, jobId, candidateId: m.candidateId, ...fields(m) }
        try {
          await databases.createDocument(DB_ID, COLLECTIONS.JOB_MATCHES, id, data)
        } catch (err) {
          // Écrite entre-temps par un autre passage (même identifiant) : la note de celui-ci, plus récente, l'emporte.
          if ((err as { code?: unknown }).code !== 409) throw err
          await databases.updateDocument(DB_ID, COLLECTIONS.JOB_MATCHES, id, fields(m))
        }
      }),
      ...plan.remove.map(id => databases.deleteDocument(DB_ID, COLLECTIONS.JOB_MATCHES, id).catch(err => {
        if ((err as { code?: unknown }).code !== 404) throw err
      })),
    ])
    // Passages du CV derrière chaque score (ADR 0085) ; ceux des candidats retirés de l'offre partent avec leur ligne.
    await saveScoreEvidence(matches.map(m => ({ jobId, candidate: `p:${m.candidateId}`, cvFileId: m.cvFileId, evidence: m.evidence })))
    const removed = new Set(plan.remove)
    const kept = new Set([...existing.filter(d => !removed.has(d.$id)).map(d => d.candidateId as string), ...matches.map(m => m.candidateId)])
    await dropScoreEvidence(scored.filter(id => !kept.has(id)).map(id => ({ jobId, candidate: `p:${id}` })))
    // Une renotation interrompue après un changement de critères se finit par « Rafraîchir » : ses anciens passages aussi.
    await dropReplacedEvidence(jobId, matches[0].evidence.basis)
    // Profils idéaux de la base : le recruteur de l'offre est prévenu une fois par candidat (ADR 0044).
    await alertIdealCandidates(matches.map(m => ({ jobId, source: 'base' as const, subjectId: m.candidateId, score: m.score })))

    // Une partie des CV non notés (IA indisponible, réponse illisible) : dit, les autres sont enregistrés.
    return { matched: matches.length, error, notice }
  } catch (e) {
    return { matched: 0, error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

/**
 * Texte d'un CV du vivier tel que la notation le lit (ADR 0029) : le fichier, comme pour une candidature et la base
 * candidats (readCvForScoring) ; le profil extrait seulement s'il n'y a pas de fichier (profil ajouté depuis MBC Search)
 * ou si le fichier n'a pas de texte (PDF scanné, lu par l'IA à l'import). '' : rien à noter. Fichier illisible
 * (stockage injoignable, fichier abîmé) : lève — le CV n'est pas noté sur un autre texte que le sien.
 */
export async function vivierCvText(cvFileId: string | null | undefined, profile: ProfileToScore | null): Promise<string> {
  const fromFile = cvFileId ? await readCvForScoring(cvFileId, BUCKETS.VIVIER_CVS) : ''
  return fromFile || (profile ? profileForAi(profile) : '')
}

// Population 2 — scores a single vivier CV against a job right after it's uploaded, with the scoring used for
// applications and the candidate database (cvScorer, ADR 0029; matchingScorer: the offer's criteria, ADR 0061).
export async function matchVivierCvAgainstJob(jobId: string, vivierCvId: string, profile: CvProfile): Promise<void> {
  try {
    const { databases } = createAdminClient()
    const [job, doc] = await Promise.all([
      databases.getDocument(DB_ID, COLLECTIONS.JOBS, jobId),
      databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, vivierCvId),
    ])
    const cvText = await vivierCvText(doc.cvFileId as string | undefined, profile)
    if (!cvText) {
      console.error('[matching] CV du vivier de l\'offre sans texte à noter', jobId, vivierCvId)
      return
    }
    // Critères de l'offre s'il y en a (ADR 0061) : le même score qu'à « Rafraîchir » pour la base candidats.
    const scored = await matchingScorer({
      title: String(job.title ?? ''), skills: (job.skills as string[]) ?? [], description: String(job.description ?? ''), details: offerDetails(job),
      sourceContext: await aoSourceContext(job), criteria: await loadOfferCriteria(jobId),
      // Organisation du recruteur qui a importé le CV (journal de consommation, ADR 0070).
      tenantId: organisationOf(String(doc.tenantId || job.tenantId || '')),
    })(cvText)
    // Réponse sans jugement : CV non noté (jamais un score inventé).
    if (!scored) {
      console.error('[matching] réponse de l\'IA sans jugement lisible pour un CV du vivier de l\'offre', jobId, vivierCvId)
      return
    }
    await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, vivierCvId, {
      matchScore: scored.score,
      matchReason: scored.reason.slice(0, 500),
    })
    await saveScoreEvidence([{ jobId, candidate: `v:${vivierCvId}`, cvFileId: String(doc.cvFileId ?? ''), evidence: scored.evidence }])
    // Pas d'alerte : le recruteur a importé ce CV lui-même (ADR 0047, alertes du vivier retirées).
  } catch (e) {
    // best-effort — a vivier CV stays usable (unscored) even if matching fails
    console.error('[matching] CV du vivier de l\'offre non noté', jobId, vivierCvId, e instanceof Error ? e.message : e)
  }
}

/**
 * Vivier général : note un CV de 0 à 100 pour chacune des `offers`, par lots envoyés en parallèle, avec le modèle de
 * toute notation (SCORING_AI) et le texte du CV (`cvText` : vivierCvText). Un lot en échec laisse ses offres non comparées
 * (elles le seront à la synchronisation suivante) et donne `failed`, détaillé dans les journaux seulement.
 * `tenantId` : organisation du recruteur, pour le journal de consommation de l'IA (ADR 0070). `evidence` : passages du CV
 * derrière chaque score (ADR 0085) ; ceux du poste, des exigences et des compétences seulement, les autres critères
 * n'étant pas cités dans un lot (la réponse de 5 offres est déjà longue).
 */
export async function scoreCvAgainstOffers(
  cvText: string, offers: OfferToScore[], tenantId: string,
): Promise<{ scores: OfferScore[]; evidence: Pick<EvidenceEntry, 'jobId' | 'evidence'>[]; failed: boolean }> {
  const batches = await Promise.all(offerBatches(offers).map(async batch => {
    try {
      const { content } = await callLLM([{ role: 'user', content: vivierMatchingPrompt(cvText, batch) }], VIVIER_MATCHING_SYSTEM, {
        // 5 offres, une preuve par élément jugé de chacune : réponse plus longue qu'une note par offre.
        ...SCORING_AI, maxTokens: 8000, timeoutMs: 120_000, usage: { feature: 'vivier-matching', tenantId },
      })
      const judged = parseVivierMatching(content, batch, cvText)
      if (!judged) {
        console.error('Vivier : réponse de l\'IA illisible pour la comparaison CV / offres')
        return null
      }
      // Métiers du titre de chaque offre confirmés par une seule comparaison des intitulés (title-check.ts).
      const checked = await withCheckedTitles(judged.map(j => j.judgements), { feature: 'title-check', tenantId })
      return judged.map((item, i) => ({
        score: vivierScore({ ...item, judgements: checked[i] }),
        evidence: { jobId: item.jobId, evidence: scaleEvidence(checked[i], item.criteria, item.answer, cvText) },
      }))
    } catch (e) {
      console.error('Vivier : comparaison CV / offres en échec :', e instanceof Error ? e.message : e)
      return null
    }
  }))
  const compared = batches.flatMap(b => b ?? [])
  return { scores: compared.map(c => c.score), evidence: compared.map(c => c.evidence), failed: batches.some(b => b === null) }
}

// Champs d'un CV du vivier lus par la page : ni le profil ni les scores enregistrés, jusqu'à 20 000 caractères chacun.
const VIVIER_FIELDS = ['$id', '$createdAt', '$updatedAt', 'tenantId', 'jobId', 'recruiterId', 'candidateName', 'fileName', 'candidateEmail', 'cvFileId', 'matchScore', 'matchReason']

// Combined, ranked results for the Matching page — 3 populations: job_matches (pool,
// candidates who haven't applied), vivier_cvs (CVs of the organisation's recruiters in this job's vivier, or in their
// general viviers when the CV was scored for this job: rows of vivier_offer_matches, ADR 0026 — every score since ADR 0065), and applications
// (candidates who actually applied — scored by the automatic matching that runs on every new application, incl.
// profiles proposed by headhunters). Every list is read in full, page by page: a capped read silently dropped people.
// `tenantId` = the caller's organisation: a job shared by the platform has the viviers of every organisation.
// Viviers shared by the organisation (ADR 0066, 2026-12-08; before, a recruiter saw only the CVs they had imported):
// every vivier CV of `tenantId` is shown, each with the name of the recruiter who imported it (`vivierOwner`).
// `weights` : poids du recruteur qui regarde (scoring-weights.ts) ; scores recalculés à partir de leurs jugements, puis
// classés. Absents : scores enregistrés (poids par défaut).
/** Compétences d'un profil (cvProfileJson), 15 au plus ; profil illisible : aucune. */
function profileSkills(json: unknown): string[] {
  if (typeof json !== 'string' || !json) return []
  try {
    const skills = (JSON.parse(json) as { skills?: unknown }).skills
    return Array.isArray(skills) ? skills.filter((x): x is string => typeof x === 'string').slice(0, 15) : []
  } catch {
    return [] // profil illisible : la recherche de la page porte alors sur le nom, l'e-mail et la ville
  }
}

export async function getJobMatches(
  jobId: string, tenantId: string, weights?: RecruiterWeights,
  /** Poids propres à certains candidats, par clé candidateWeightsKey (ADR 0049), par-dessus `weights`. */
  candidateWeights: Record<string, WeightsOverride> = {},
  /** Offre notée sur ses critères (ADR 0061) : critères du recruteur et jugements pour leurs libellés (criteria-view.ts). */
  criteria?: CriteriaContext,
): Promise<{ matches: JobMatchResult[]; poolComputedAt: string | null }> {
  const { databases } = createAdminClient()
  const jobDoc = await databases.getDocument(DB_ID, COLLECTIONS.JOBS, jobId).catch(err => {
    if ((err as { code?: unknown }).code === 404) return null
    throw err
  })
  // Offre partagée par la plateforme : chaque organisation y ajoute ses candidats (« Ajouter dans le funnel ») ; seules
  // les siennes et les candidatures directes à l'offre (tenantId '') sont montrées, jamais celles d'une autre.
  const appQueries = [Query.equal('jobId', jobId), ...(jobDoc?.tenantId === '' ? [Query.equal('tenantId', [tenantId, ''])] : [])]
  const ownVivier = [Query.equal('tenantId', tenantId)]

  const [poolDocs, vivierDocs, generalRows, appDocs] = await Promise.all([
    listAllDocuments(databases, DB_ID, COLLECTIONS.JOB_MATCHES, [Query.equal('jobId', jobId), Query.orderDesc('score')]),
    listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [Query.equal('jobId', jobId), ...ownVivier, Query.select(VIVIER_FIELDS)]),
    listVivierOfferMatches(jobId, tenantId),
    listAllDocuments(databases, DB_ID, COLLECTIONS.APPLICATIONS, appQueries),
  ])
  // Organisation et vivier général vérifiés sur le CV ; une ligne d'un CV supprimé depuis est écartée.
  const generalCvs = new Map((await listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', generalRows.map(r => r.vivierCvId), [
    ...ownVivier, Query.isNull('jobId'), Query.select(VIVIER_FIELDS),
  ])).map(d => [d.$id, d]))

  const candidateIds = [...poolDocs, ...appDocs].map(d => d.candidateId as string)
  const usersMap = new Map<string, { name: string; email: string; cvFileId?: string; hunterUserId?: string; city: string; skills: string[] }>()
  for (const u of await listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', candidateIds, [])) {
    usersMap.set(u.$id, {
      name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim(),
      email: displayEmail(u),
      cvFileId: u.cvFileId as string | undefined,
      hunterUserId: u.role === 'hunter_profile' ? (u.hunterUserId as string) : undefined,
      city: typeof u.city === 'string' ? u.city : '',
      skills: profileSkills(u.cvProfileJson),
    })
  }

  // Proposé par un chasseur : on retrouve son nom pour l'afficher dans la liste (illisible : « Chasseur »).
  const hunterNames = new Map<string, string>()
  const hunterIds = [...usersMap.values()].map(u => u.hunterUserId).filter((h): h is string => !!h)
  const hunters = await listAllByValues(databases, DB_ID, COLLECTIONS.USERS, 'userId', hunterIds, []).catch(err => {
    console.error('[matching] noms des chasseurs non lus', jobId, err instanceof Error ? err.message : err)
    return []
  })
  for (const h of hunters) hunterNames.set(h.userId as string, `${h.firstName ?? ''} ${h.lastName ?? ''}`.trim() || 'Chasseur')

  // Date du matching d'une candidature = date de sa dernière analyse (screening). Lots par candidature : toutes les
  // analyses d'une candidature sont dans le même lot, la plus récente l'emporte. Illisible : date non affichée.
  const matchedAtByApp = new Map<string, string>()
  const screenings = await listAllByValues(databases, DB_ID, COLLECTIONS.SCREENINGS, 'applicationId', appDocs.map(d => d.$id), [
    Query.orderAsc('$createdAt'),
  ]).catch(err => {
    console.error('[matching] dates des analyses non lues', jobId, err instanceof Error ? err.message : err)
    return []
  })
  for (const d of screenings) matchedAtByApp.set(d.applicationId as string, (d.scoredAt as string) || d.$createdAt)

  const applicantCandidateIds = new Set(appDocs.map(d => d.candidateId as string))
  const applicantEmails = new Set(
    appDocs.map(d => usersMap.get(d.candidateId as string)?.email).filter((e): e is string => !!e)
  )

  // Recommandations : plus un candidat est recommandé sur une expertise demandée par l'offre, plus son score monte (plafonné).
  const { getSubmittedRecommendationsFor } = await import('@/lib/appwrite/recommendations')
  const jobText = jobDoc ? `${jobDoc.title ?? ''} ${((jobDoc.skills as string[]) ?? []).join(' ')} ${jobDoc.description ?? ''}` : ''
  const recsByCandidate = await getSubmittedRecommendationsFor(poolDocs.map(d => d.candidateId as string))

  const poolMatches: JobMatchResult[] = poolDocs.map(d => {
    const info = usersMap.get(d.candidateId as string)
    const recs = recsByCandidate.get(d.candidateId as string) ?? []
    // Même règle que le screening d'une candidature (withRecommendationBonus) : rapproche du seuil « correspond » un
    // candidat noté en dessous, sans le lui faire passer.
    const { score, reason, points } = withRecommendationBonus(d.score as number, (d.reason as string) ?? '', recs, jobText)
    return {
      source: 'pool', id: d.$id, candidateId: d.candidateId as string,
      name: info?.name || 'Candidat', email: info?.email ?? '',
      score, reason,
      recommendation: points > 0 ? expertiseBoost(recs, jobText) : undefined,
      cvFileId: info?.cvFileId, cvBucket: 'cvs',
      alreadyInFunnel: applicantCandidateIds.has(d.candidateId as string),
      matchedAt: d.$createdAt,
      origin: parseMatchOrigin(d.origin),
      // Revue propre à l'organisation de l'offre : jamais lue sur une offre partagée de la plateforme (ADR 0047).
      review: jobDoc?.tenantId === tenantId ? parseReviewStatus(d.reviewStatus) : undefined,
      city: info?.city || undefined,
      skills: info?.skills.length ? info.skills : undefined,
    }
  })

  // Vivier de l'offre (score sur le CV) et vivier général (CV noté pour l'offre, quel que soit le score : ADR 0065).
  const vivierScored = [
    ...vivierDocs.filter(d => d.matchScore != null)
      .map(d => ({ d, score: d.matchScore as number, reason: (d.matchReason as string) ?? '', matchedAt: d.$updatedAt })),
    ...generalRows.flatMap(r => {
      const d = generalCvs.get(r.vivierCvId)
      return d ? [{ d, score: r.score, reason: r.reason, matchedAt: r.updatedAt }] : []
    }),
  ]
  const owners = new Map<string, string>()
  for (const u of await listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', vivierScored.map(v => v.d.recruiterId as string), [])) {
    owners.set(u.$id, `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim())
  }
  const vivierMatches: JobMatchResult[] = vivierScored.map(({ d, score, reason, matchedAt }) => ({
    source: 'vivier', id: d.$id,
    name: (d.candidateName as string) || (d.fileName as string) || 'CV importé',
    email: (d.candidateEmail as string) ?? '',
    score, reason,
    cvFileId: d.cvFileId as string, cvBucket: 'vivier',
    alreadyInFunnel: d.candidateEmail ? applicantEmails.has(d.candidateEmail as string) : false,
    receivedAt: d.$createdAt, matchedAt,
    vivierOwner: owners.get(d.recruiterId as string) || undefined,
  }))

  const applicationMatches: JobMatchResult[] = appDocs.map(d => {
    const info = usersMap.get(d.candidateId as string)
    const score = typeof d.aiScore === 'number' ? d.aiScore : null
    return {
      source: 'application', id: d.$id, candidateId: d.candidateId as string, applicationId: d.$id,
      name: info?.name || 'Candidat', email: info?.email ?? '',
      score, reason: (d.aiSummary as string) ?? '',
      cvFileId: (d.cvFileId as string) || info?.cvFileId, cvBucket: 'cvs',
      alreadyInFunnel: true,
      receivedAt: d.$createdAt,
      matchedAt: score === null ? null : matchedAtByApp.get(d.$id) ?? null,
      hunterName: info?.hunterUserId ? hunterNames.get(info.hunterUserId) ?? 'Chasseur' : undefined,
    }
  })

  const all = [...poolMatches, ...vivierMatches, ...applicationMatches]
  const weighted = weights ? rescoreForRecruiter(all, weights, candidateWeights) : all
  const matches = (criteria ? rescoreOnCriteria(weighted, criteria) : weighted)
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
  const poolComputedAt = poolDocs[0]?.$createdAt as string | undefined ?? null

  return { matches, poolComputedAt }
}

// Le matching d'une candidature se lance automatiquement à sa réception ; s'il a échoué (IA indisponible,
// CV illisible…) ou n'a jamais démarré, on le relance ici, en arrière-plan, à l'ouverture de la page.
// Garde-fous : candidatures de plus de 90 s (celles en cours d'analyse ne sont pas doublées), 5 par passage,
// et jamais plus d'une relance par heure et par candidature (sur cette instance).
const lastRetry = new Map<string, number>()
export function unmatchedApplicationIds(matches: JobMatchResult[], now = Date.now()): string[] {
  return matches
    .filter(m => m.source === 'application' && m.score === null && m.applicationId && m.receivedAt && now - new Date(m.receivedAt).getTime() > 90_000)
    .map(m => m.applicationId as string)
    .filter(id => now - (lastRetry.get(id) ?? 0) > 3_600_000)
    .slice(0, 5)
    .map(id => { lastRetry.set(id, now); return id })
}
