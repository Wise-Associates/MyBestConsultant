'use server'

import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { updateApplicationStatus, updateApplicationCard, deleteApplication, getJobById } from '@mbc/core/appwrite/jobs'
import { logFunnelEvent, getFunnelEvents, getStagesForJob, replaceStages, ensureColumns, funnelMoveRefusal } from '@/lib/appwrite/funnel'
import {
  alignToColumn, columnOf, currentIndex, customizedFunnel, FUNNEL_LIMITS, funnelForCandidate, KO_DESTINATIONS, koStep,
  sanitizeFunnel, serializeFunnel, stepColumn, validationRefusal, withKo, withoutKo, type FunnelStep, type StepResult, type StepStatus,
} from '@mbc/core/candidate-funnel'
import { callLLM } from '@/lib/ai/llm-router'
import { addCandidateToVivier } from '@/lib/candidate-vivier-store'
import { outStatuses, resolveStatus } from '@/lib/funnel-stage-utils'
import { cleanStepReport, stepReportPrompt, type InterviewAnalysisFacts } from '@/lib/step-report-prompt'
import { sanitizeStageInputs } from '@/lib/funnel-config'
import { screenAllApplications, sendInterviewInvitationEmail } from '@/app/recruiter/screening/actions'
import { createInterviewSession, type InterviewQuestion } from '@/app/recruiter/interviews/actions'
import { applicationOfOrganisation } from '@/lib/screening-core'
import { deleteEvidenceOfCandidates, sweepEvidence } from '@/lib/score-evidence-store'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { viewerCanOpenJob } from '@mbc/core/job-ownership'
import type { FunnelStage, FunnelEvent } from '@mbc/core/types'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'
import { startVivierProfileQueue } from '@/lib/vivier-profile-queue-store'
import { ScaleWeightsSchemas } from '@/lib/scoring-weights'
import { saveRecruiterWeights } from '@/lib/scoring-weights-store'

export async function requireRecruiter() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) throw new Error('Non autorisé')
  return user
}

/**
 * Candidature que le recruteur voit (viewerCanSeeApplication : offre de son organisation qu'il ouvre — un membre, les
 * siennes seulement, ADR 0043 —, ou offre partagée et candidature à lui ou directe) et qui est bien de l'offre `jobId`. Revue de sécurité du 2026-11-13 : avant, déplacer,
 * annoter ou supprimer une candidature ne vérifiait que le rôle de recruteur.
 */
async function visibleApplication(applicationId: unknown, jobId: unknown, user: Awaited<ReturnType<typeof requireRecruiter>>) {
  const owned = await applicationOfOrganisation(applicationId, await loadOfferViewer(user))
  if (!owned || owned.application.jobId !== jobId) throw new Error('Non autorisé')
  return owned
}

/**
 * Entretien de l'organisation du recruteur ; lié à une candidature, celle-ci doit être d'une offre qu'il ouvre (ADR 0043 :
 * un membre, les siennes seulement).
 */
async function sessionVisible(session: Record<string, unknown>, user: Awaited<ReturnType<typeof requireRecruiter>>): Promise<boolean> {
  if (session.tenantId !== user.tenantId) return false
  const applicationId = typeof session.applicationId === 'string' ? session.applicationId : ''
  return !applicationId || !!(await applicationOfOrganisation(applicationId, await loadOfferViewer(user)))
}

/**
 * Candidature écrite par l'organisation seule : la sienne, ou sur une offre de l'organisation. Une candidature directe à
 * une offre partagée par la plateforme (tenantId '' des deux côtés) est vue de toutes les organisations : son funnel, son
 * statut de phase et son historique seraient communs, elle n'est donc pas modifiable ici (comme la réponse client).
 */
const ownedByOrganisation = (owned: { application: Record<string, unknown>; job: Record<string, unknown> }, user: { tenantId?: string }) =>
  owned.application.tenantId === user.tenantId || owned.job.tenantId === user.tenantId

/** Candidat sorti du funnel entre-temps (échec noté par un collègue, page pas rechargée) : raison du refus, sinon null. */
async function outOfFunnel(application: Record<string, unknown>, tenantId: string, jobId: string): Promise<string | null> {
  const { stages } = await getStagesForJob(tenantId, jobId)
  const status = resolveStatus(stages, String(application.status ?? ''))
  return Object.values(outStatuses(stages)).includes(status) ? 'Ce candidat est sorti du funnel : rechargez la page.' : null
}

// Le candidat vient de changer de colonne : son statut de phase est remis à zéro et son funnel suit (les étapes qui précèdent sont « passées »).
async function syncFunnelToColumn(applicationId: string, columnSlug: string): Promise<void> {
  try {
    const { databases } = createAdminClient()
    const app = await databases.getDocument(DB_ID, COLLECTIONS.APPLICATIONS, applicationId)
    const patch: Record<string, unknown> = { stageStatus: null }
    const f = funnelForCandidate(app.funnelJson, columnSlug)
    if (f.saved) patch.funnelJson = serializeFunnel(alignToColumn(f.steps, columnSlug))
    await databases.updateDocument(DB_ID, COLLECTIONS.APPLICATIONS, applicationId, patch)
  } catch { /* le funnel n'est jamais un obstacle au déplacement */ }
}

/** `fromBoard` : carte déplacée dans le funnel. La fenêtre « Candidatures » de « Mes offres » change aussi un candidat refusé. */
export async function moveApplicationStage(
  applicationId: string,
  jobId: string,
  stageSlug: string,
  fromBoard = false,
): Promise<{ error?: string }> {
  try {
    const user = await requireRecruiter()
    const { application } = await visibleApplication(applicationId, jobId, user)
    const refusal = (fromBoard ? await outOfFunnel(application, user.tenantId!, jobId) : null)
      ?? await funnelMoveRefusal(application, user.tenantId!, jobId, stageSlug)
    if (refusal) return { error: refusal }
    await updateApplicationStatus(applicationId, stageSlug)
    await syncFunnelToColumn(applicationId, stageSlug)
    await logFunnelEvent(applicationId, stageSlug, 'stage_change', undefined, `${user.firstName} ${user.lastName}`)
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    revalidatePath('/recruiter/dashboard')
    revalidatePath('/candidate/dashboard')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors du déplacement' }
  }
}

// Trace « X a contacté Y sur WhatsApp » dans l'historique d'équipe (jamais bloquant, jamais de contenu du message).
export async function logWhatsAppContactAction(applicationId: string): Promise<{ error?: string }> {
  try {
    const user = await requireRecruiter()
    const owned = await applicationOfOrganisation(applicationId, await loadOfferViewer(user))
    if (!owned || !ownedByOrganisation(owned, user)) return { error: 'Non autorisé' }
    await logFunnelEvent(applicationId, (owned.application.status as string) || 'pending', 'contact', 'WhatsApp', `${user.firstName} ${user.lastName}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur' }
  }
}

export async function saveFunnelStagesAction(
  jobId: string,
  stages: { slug: string; label: string; color: string; autoAction?: FunnelStage['autoAction']; statuses?: string[] }[],
): Promise<{ stages?: FunnelStage[]; error?: string }> {
  try {
    const user = await requireRecruiter()
    const job = await getJobById(jobId)
    if (!job || !viewerCanOpenJob(job, await loadOfferViewer(user))) return { error: 'Offre introuvable.' }

    // Le pipeline concerné est celui de l'offre (pipeline par défaut si aucun pipeline personnalisé ne lui est affecté).
    const current = await getStagesForJob(user.tenantId!, jobId)
    const keep = new Map(current.stages.map(s => [s.slug, s.statuses]))
    const parsed = sanitizeStageInputs(stages.map(s => ({ ...s, statuses: s.statuses ?? keep.get(s.slug) ?? [] })))
    if (!parsed.stages) return { error: parsed.error }

    const saved = await replaceStages(user.tenantId!, current.pipeline?.id ?? null, parsed.stages)
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    revalidatePath('/recruiter/funnel')
    return { stages: saved }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de l\'enregistrement des étapes' }
  }
}

// Statut d'un candidat à l'intérieur de sa phase (ex. « Planifié », « À recontacter »). Vide = aucun statut.
export async function setApplicationStageStatusAction(applicationId: string, jobId: string, status: string): Promise<{ error?: string }> {
  try {
    const user = await requireRecruiter()
    const { databases } = createAdminClient()
    const owned = await applicationOfOrganisation(applicationId, await loadOfferViewer(user))
    if (!owned || !ownedByOrganisation(owned, user)) return { error: 'Non autorisé' }
    const app = owned.application
    const { stages } = await getStagesForJob(user.tenantId!, app.jobId as string)
    const stage = stages.find(s => s.slug === app.status)
    const value = status.trim()
    if (value && !(stage?.statuses ?? []).includes(value)) return { error: 'Statut non proposé pour cette phase.' }
    await databases.updateDocument(DB_ID, COLLECTIONS.APPLICATIONS, applicationId, { stageStatus: value || null })
    await logFunnelEvent(applicationId, app.status as string, 'stage_change', value ? `Statut : ${value}` : 'Statut retiré', `${user.firstName} ${user.lastName}`)
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de la mise à jour du statut' }
  }
}

export async function updateApplicationCardAction(
  applicationId: string,
  jobId: string,
  data: { tags: string[]; note: string },
): Promise<{ error?: string }> {
  try {
    const user = await requireRecruiter()
    await visibleApplication(applicationId, jobId, user)
    await updateApplicationCard(applicationId, { tags: data.tags, note: data.note || undefined })
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de la mise à jour' }
  }
}

export async function deleteApplicationAction(applicationId: string, jobId: string): Promise<{ error?: string }> {
  try {
    const user = await requireRecruiter()
    await visibleApplication(applicationId, jobId, user)
    await deleteEvidenceOfCandidates([`a:${applicationId}`]) // extraits du CV derrière son score (ADR 0085) : s'ils restent, la candidature aussi
    await deleteApplication(applicationId)
    await sweepEvidence({ candidate: `a:${applicationId}` }) // ceux d'une notation en cours pendant la suppression (ne lève jamais)
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    revalidatePath('/recruiter/dashboard')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de la suppression' }
  }
}

// Re-scores a single candidate against the job — the same AI screening used for bulk
// screening, just triggered for one card without leaving the pipeline. Also moves the
// card into the "screening" stage so the Kanban reflects that it's been screened.
export async function launchScreeningAction(applicationId: string, jobId: string, stageSlug?: string): Promise<{ score?: number; recommendation?: string; summary?: string; error?: string }> {
  try {
    const user = await requireRecruiter()
    // Candidature que le recruteur voit, de cette offre (avant : seul le rôle était vérifié).
    const { application } = await visibleApplication(applicationId, jobId, user)
    // Phase de destination : celle demandée, sinon la phase « screening » de CE pipeline. Sans phase de ce type, la candidature ne bouge pas
    // (avant, le statut « screening » était écrit en dur : sur un funnel personnalisé la carte n'avait plus de colonne et disparaissait).
    const { stages } = await getStagesForJob(user.tenantId!, jobId)
    const target = (stageSlug && stages.some(s => s.slug === stageSlug) ? stageSlug : undefined)
      ?? stages.find(s => s.autoAction === 'screening')?.slug ?? stages.find(s => s.slug === 'screening')?.slug
    // Refusé avant l'analyse (payante) : la carte ne pourrait pas rejoindre la colonne du screening.
    const refusal = await outOfFunnel(application, user.tenantId!, jobId)
      ?? (target ? await funnelMoveRefusal(application, user.tenantId!, jobId, target) : null)
    if (refusal) return { error: refusal }
    const { results, errors } = await screenAllApplications(jobId, [applicationId])
    if (errors.length > 0) return { error: errors[0] }
    if (target) { await updateApplicationStatus(applicationId, target); await syncFunnelToColumn(applicationId, target) }
    await logFunnelEvent(applicationId, target ?? 'screening', 'screening', results[0] ? `Score: ${results[0].score}/100` : undefined)
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    return { score: results[0]?.score, recommendation: results[0]?.recommendation, summary: results[0]?.summary }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors du screening' }
  }
}

/**
 * Entretien IA préparé dans la fenêtre du pipeline (ADR 0054) : questions générées par l'IA, écrites ou importées par le
 * recruteur puis éventuellement ajustées par l'IA, relues, puis envoyées. L'entretien n'est créé qu'ici, à l'envoi :
 * fermer la fenêtre avant ne laisse rien (avant, il était créé à l'ouverture et supprimé à la fermeture). La carte passe
 * dans la colonne de l'entretien seulement si l'invitation est partie ; sinon l'entretien reste, avec son lien à copier.
 * Peut être relancé pour un même candidat : chaque envoi crée son entretien.
 */
export async function sendPipelineInterviewAction(params: {
  applicationId: string
  jobId: string
  targetStage: string
  questions: InterviewQuestion[]
  title?: string
  /** Avatar de l'entretien vocal (ADR 0075), vérifié par createInterviewSession ; absent : Alex. */
  avatarId?: string
}): Promise<{ sessionId: string; emailError?: string } | { error: string }> {
  try {
    const user = await requireRecruiter()
    const questions = (Array.isArray(params.questions) ? params.questions : [])
      .map(q => ({ ...q, text: typeof q?.text === 'string' ? q.text.trim() : '' }))
      .filter(q => q.text.length > 0)
    if (questions.length === 0) return { error: 'Gardez au moins une question avant d\'envoyer' }
    // Entretien du pipeline : toujours en vidéo (demande du 2026-11-21) ; le format se choisit sur /recruiter/interviews/new.
    const mediaMode = 'video'
    if (params.title !== undefined && typeof params.title !== 'string') return { error: 'Titre invalide' }
    const title = params.title?.trim().slice(0, 120) || null

    // L'envoi fait passer la carte dans la colonne de l'entretien : même règle du compte rendu qu'un déplacement,
    // vérifiée avant de créer l'entretien.
    const { application, job } = await visibleApplication(params.applicationId, params.jobId, user)
    const refusal = await outOfFunnel(application, user.tenantId!, params.jobId)
      ?? await funnelMoveRefusal(application, user.tenantId!, params.jobId, params.targetStage)
    if (refusal) return { error: refusal }
    const previousStatus = application.status as string

    // Candidat et poste lus en base, pas dans la demande (revue de sécurité du 2026-11-21) : l'invitation part de toute
    // façon au candidat de la candidature, l'entretien doit porter son nom et son adresse.
    const { databases } = createAdminClient()
    const candidate = await databases.getDocument(DB_ID, COLLECTIONS.USERS, application.candidateId as string)
    const candidateName = `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim()
    const candidateEmail = typeof candidate.email === 'string' ? candidate.email : ''
    const jobTitle = typeof job.title === 'string' ? job.title : ''

    // Contrôles de la création : formule avec entretiens IA, candidature de l'organisation, textes bornés (30 questions).
    const created = await createInterviewSession(params.applicationId, params.jobId, candidateName, candidateEmail, jobTitle, questions, params.avatarId)
    if ('error' in created) return { error: created.error }

    // L'entretien existe : une erreur après ce point rend le lien (à copier) et remet la candidature dans son statut ;
    // sinon la carte resterait en « interview » sans invitation, et un nouvel essai créerait un second entretien.
    try {
      if (title) await databases.updateDocument(DB_ID, COLLECTIONS.INTERVIEWS, created.sessionId, { title })
      const res = await sendInterviewInvitationEmail({
        applicationId: params.applicationId, candidateEmail, sessionId: created.sessionId, jobTitle, candidateName, mediaMode,
      })
      if (res.error) throw new Error(res.error)
      await updateApplicationStatus(params.applicationId, params.targetStage)
      await syncFunnelToColumn(params.applicationId, params.targetStage)
      await logFunnelEvent(params.applicationId, params.targetStage, 'interview')
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Erreur lors de l\'envoi'
      // createInterviewSession a passé la candidature en « interview » : elle reprend son statut, la carte ne bouge pas.
      await updateApplicationStatus(params.applicationId, previousStatus).catch(statusErr => {
        console.error('[pipeline] statut de la candidature non rétabli', params.applicationId, statusErr instanceof Error ? statusErr.message : statusErr)
      })
      revalidatePath(`/recruiter/pipeline/${params.jobId}`)
      return { sessionId: created.sessionId, emailError: reason }
    }
    revalidatePath(`/recruiter/pipeline/${params.jobId}`)
    revalidatePath('/recruiter/dashboard')
    return { sessionId: created.sessionId }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de l\'envoi' }
  }
}

export async function renameInterviewAction(sessionId: string, title: string): Promise<{ error?: string }> {
  try {
    const user = await requireRecruiter()
    const { databases } = createAdminClient()
    const doc = await databases.getDocument(DB_ID, COLLECTIONS.INTERVIEWS, sessionId)
    if (!(await sessionVisible(doc, user))) return { error: 'Non autorisé' }
    await databases.updateDocument(DB_ID, COLLECTIONS.INTERVIEWS, sessionId, { title: title.trim().slice(0, 120) || null })
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors du renommage' }
  }
}

export async function getEventsAction(applicationId: string): Promise<FunnelEvent[]> {
  try {
    const user = await requireRecruiter()
    // Historique d'une candidature que le recruteur voit seulement (avant : celui de n'importe quelle candidature).
    if (!(await applicationOfOrganisation(applicationId, await loadOfferViewer(user)))) return []
    return await getFunnelEvents(applicationId)
  } catch (err) {
    console.error('[pipeline] historique de la candidature illisible', err instanceof Error ? err.message : String(err))
    return []
  }
}

// ── Funnel du candidat : étapes, résultats, comptes rendus, validation humaine ────────────────────

async function ownApplication(applicationId: string, jobId: string) {
  const user = await requireRecruiter()
  const owned = await visibleApplication(applicationId, jobId, user)
  if (!ownedByOrganisation(owned, user)) throw new Error('Non autorisé')
  return { user, app: owned.application, databases: createAdminClient().databases }
}

export type FunnelResult = { funnel?: FunnelStep[]; stages?: FunnelStage[]; next?: { id: string; label: string; column: string; autoAction?: string } | null; error?: string }

async function persist(applicationId: string, jobId: string, tenantId: string, steps: FunnelStep[]): Promise<FunnelStage[]> {
  const { databases } = createAdminClient()
  const { pipeline } = await getStagesForJob(tenantId, jobId)
  // Le funnel « génère » le pipeline : les colonnes qui manquent pour ses types d'étapes sont créées.
  const stages = await ensureColumns(tenantId, pipeline?.id ?? null, steps.map(columnOf))
  await databases.updateDocument(DB_ID, COLLECTIONS.APPLICATIONS, applicationId, { funnelJson: serializeFunnel(steps) })
  revalidatePath(`/recruiter/pipeline/${jobId}`)
  return stages
}

/** Enregistre le funnel personnalisé d'un candidat (étapes, ordre, nombre). Une étape déjà validée ne peut pas être supprimée. */
export async function saveCandidateFunnelAction(applicationId: string, jobId: string, input: unknown): Promise<FunnelResult> {
  try {
    const { user, app } = await ownApplication(applicationId, jobId)
    const parsed = sanitizeFunnel(input)
    if (!parsed.steps) return { error: parsed.error }
    const stored = funnelForCandidate(app.funnelJson, app.status as string)
    const kept = new Set(parsed.steps.map(s => s.id))
    if (stored.saved && stored.steps.some(s => s.status === 'validated' && !kept.has(s.id))) return { error: 'Une étape déjà validée ne peut pas être supprimée.' }
    const steps = customizedFunnel(parsed.steps, stored, app.status as string)
    const stages = await persist(applicationId, jobId, user.tenantId!, steps)
    await logFunnelEvent(applicationId, app.status as string, 'stage_change', `Funnel personnalisé : ${steps.map(s => s.label).join(' → ')}`.slice(0, 1900), `${user.firstName} ${user.lastName}`)
    return { funnel: steps, stages }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de l\'enregistrement du funnel' }
  }
}

interface StepPatch { status?: StepStatus; result?: StepResult; report?: string; reportBy?: 'ai' | 'manual' }

function applyPatch(step: FunnelStep, patch: StepPatch): FunnelStep {
  const next: FunnelStep = { ...step }
  if (patch.status && patch.status !== 'validated' && patch.status !== 'skipped') next.status = patch.status
  if (patch.result !== undefined) next.result = patch.result || undefined
  if (patch.report !== undefined) {
    const r = patch.report.trim().slice(0, 1200)
    next.report = r || undefined
    next.reportBy = r ? (patch.reportBy === 'ai' ? 'ai' : 'manual') : undefined
  }
  return next
}

/** Statut, résultat et compte rendu d'une étape en cours (sans la valider). */
export async function saveStepProgressAction(applicationId: string, jobId: string, stepId: string, patch: StepPatch): Promise<FunnelResult> {
  try {
    const { user, app } = await ownApplication(applicationId, jobId)
    const f = funnelForCandidate(app.funnelJson, app.status as string)
    const step = f.steps.find(s => s.id === stepId)
    if (!step) return { error: 'Étape introuvable.' }
    if (step.status === 'validated') return { error: 'Cette étape est déjà validée.' }
    const gone = await outOfFunnel(app, user.tenantId!, jobId)
    if (gone) return { error: gone }
    const steps = f.steps.map(s => (s.id === stepId ? applyPatch(s, patch) : s))
    const stages = await persist(applicationId, jobId, user.tenantId!, steps)
    return { funnel: steps, stages }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de l\'enregistrement de l\'étape' }
  }
}

/** Validation humaine de l'étape en cours : obligatoire avant de passer à la suivante. Renvoie l'étape suivante (et sa colonne). */
export async function validateStepAction(applicationId: string, jobId: string, stepId: string, patch: StepPatch): Promise<FunnelResult> {
  try {
    const { user, app } = await ownApplication(applicationId, jobId)
    const gone = await outOfFunnel(app, user.tenantId!, jobId)
    if (gone) return { error: gone }
    const f = funnelForCandidate(app.funnelJson, app.status as string)
    const idx = f.steps.findIndex(s => s.id === stepId)
    if (idx < 0) return { error: 'Étape introuvable.' }
    if (idx !== currentIndex(f.steps)) return { error: 'Seule l’étape en cours peut être validée.' }
    const merged = applyPatch(f.steps[idx], patch)
    const refusal = validationRefusal(merged)
    if (refusal) return { error: refusal }
    const who = `${user.firstName} ${user.lastName}`.trim()
    const steps = f.steps.map((s, i) => (i === idx ? { ...merged, status: 'validated' as StepStatus, validatedAt: new Date().toISOString(), validatedBy: who } : s))
    const stages = await persist(applicationId, jobId, user.tenantId!, steps)
    const ni = currentIndex(steps)
    const nextStep = ni >= 0 ? steps[ni] : null
    const column = nextStep ? stepColumn(nextStep, stages) : null
    await logFunnelEvent(applicationId, stepColumn(merged, stages), 'stage_change', `Étape validée : ${merged.label} (${merged.result === 'positive' ? 'favorable' : 'réservé'})`, who)
    return {
      funnel: steps, stages,
      next: nextStep && column ? { id: nextStep.id, label: nextStep.label, column, autoAction: stages.find(s => s.slug === column)?.autoAction } : null,
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de la validation' }
  }
}

// ── Échec (KO) à une étape et retour dans le funnel (ADR 0077) ─────────────────────────────────────

const koInput = z.object({ report: z.string().trim().min(1).max(FUNNEL_LIMITS.report), destination: z.enum(KO_DESTINATIONS) })

function revalidateFunnel(jobId: string) {
  revalidatePath(`/recruiter/pipeline/${jobId}`)
  revalidatePath('/recruiter/dashboard')
  revalidatePath('/candidate/dashboard')
}

/** Copie au vivier sans jamais faire échouer l'appelant : raison à montrer, ou null (le candidat y est). */
async function copyToVivier(user: Awaited<ReturnType<typeof requireRecruiter>>, application: Record<string, unknown>): Promise<string | null> {
  try {
    const result = await addCandidateToVivier(user, user.tenantId!, application)
    if ('error' in result) return result.error
    if (result.added) startVivierProfileQueue(user.tenantId!, 'ko', after)
    return null
  } catch (err) {
    console.error('[vivier] CV d\'un candidat non copié', application.$id, err instanceof Error ? err.message : String(err))
    return 'Le CV n’a pas pu être copié pour le moment : réessayez dans quelques instants.'
  }
}

/**
 * Candidat en échec (KO) à l'étape en cours : compte rendu obligatoire, puis il quitte les colonnes du funnel — mis au
 * vivier de l'organisation, ou gardé comme candidat de l'offre. `vivierError` : échec noté, mais CV non copié au vivier.
 */
export async function failCandidateAction(
  applicationId: string, jobId: string, input: unknown,
): Promise<{ funnel: FunnelStep[]; status: string; vivierError?: string } | { error: string }> {
  const parsed = koInput.safeParse(input)
  if (!parsed.success) return { error: 'Rédigez le compte rendu de l’échec (1 200 caractères au plus), puis choisissez ce que devient le candidat.' }
  const { report, destination } = parsed.data
  try {
    const { user, app, databases } = await ownApplication(applicationId, jobId)
    const { stages } = await getStagesForJob(user.tenantId!, jobId)
    const from = resolveStatus(stages, app.status as string)
    const out = outStatuses(stages)
    if (Object.values(out).includes(from)) return { error: 'Ce candidat est déjà sorti du funnel : rechargez la page.' }
    const before = funnelForCandidate(app.funnelJson, from).steps
    const steps = withKo(before, report)
    const status = out[destination]
    await databases.updateDocument(DB_ID, COLLECTIONS.APPLICATIONS, applicationId, { status, stageStatus: null, funnelJson: serializeFunnel(steps) })
    await logFunnelEvent(applicationId, status, 'stage_change',
      `Échec (KO) à l’étape « ${koStep(before)?.label ?? ''} » : ${destination === 'vivier' ? 'mis au vivier' : 'gardé comme candidat'}`, `${user.firstName} ${user.lastName}`.trim())
    const vivierError = destination === 'vivier' ? await copyToVivier(user, app) : null
    revalidateFunnel(jobId)
    return { funnel: steps, status, ...(vivierError && { vivierError }) }
  } catch (e) {
    console.error('[funnel] échec du candidat non enregistré', applicationId, e instanceof Error ? e.message : String(e))
    return { error: e instanceof Error && e.message === 'Non autorisé' ? e.message : 'L’échec n’a pas pu être enregistré. Réessayez.' }
  }
}

/** « Remettre dans le funnel » : le candidat revient dans la colonne de l'étape où il s'est arrêté. Son CV reste au vivier. */
export async function restoreCandidateAction(
  applicationId: string, jobId: string,
): Promise<{ funnel: FunnelStep[]; status: string; stages: FunnelStage[] } | { error: string }> {
  try {
    const { user, app, databases } = await ownApplication(applicationId, jobId)
    const current = await getStagesForJob(user.tenantId!, jobId)
    const from = resolveStatus(current.stages, app.status as string)
    if (!Object.values(outStatuses(current.stages)).includes(from)) return { error: 'Ce candidat est déjà dans le funnel : rechargez la page.' }
    const steps = withoutKo(funnelForCandidate(app.funnelJson, from).steps)
    const step = koStep(steps)
    if (!step) return { error: 'Ce candidat n’a aucune étape à reprendre.' }
    // Colonne de l'étape créée si le pipeline de l'offre ne l'a pas (plus), comme pour toute étape du funnel.
    const stages = await ensureColumns(user.tenantId!, current.pipeline?.id ?? null, [columnOf(step)])
    const status = stepColumn(step, stages)
    await databases.updateDocument(DB_ID, COLLECTIONS.APPLICATIONS, applicationId, { status, stageStatus: null, funnelJson: serializeFunnel(steps) })
    await logFunnelEvent(applicationId, status, 'stage_change', `Remis dans le funnel à l’étape « ${step.label} »`, `${user.firstName} ${user.lastName}`.trim())
    revalidateFunnel(jobId)
    return { funnel: steps, status, stages }
  } catch (e) {
    console.error('[funnel] candidat non remis dans le funnel', applicationId, e instanceof Error ? e.message : String(e))
    return { error: e instanceof Error && e.message === 'Non autorisé' ? e.message : 'Le candidat n’a pas pu être remis dans le funnel. Réessayez.' }
  }
}

/** Candidat déjà sorti du funnel vers « Vivier » dont le CV n'est pas (encore) dans les viviers : le copie. */
export async function addToVivierAction(applicationId: string, jobId: string): Promise<{ error?: string }> {
  try {
    const { user, app } = await ownApplication(applicationId, jobId)
    const error = await copyToVivier(user, app)
    if (error) return { error }
    revalidatePath(`/recruiter/pipeline/${jobId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Le CV n’a pas pu être ajouté. Réessayez.' }
  }
}

/** Compte rendu d'étape proposé par l'IA à partir de ce que l'on sait du candidat (screening, entretien IA, notes). Rien n'est enregistré : le recruteur relit, corrige, valide. */
export async function generateStepReportAction(applicationId: string, jobId: string, stepId: string, draft?: { result?: StepResult; notes?: string }): Promise<{ report?: string; error?: string }> {
  try {
    const { user, app, databases } = await ownApplication(applicationId, jobId)
    const f = funnelForCandidate(app.funnelJson, app.status as string)
    const step = f.steps.find(s => s.id === stepId)
    if (!step) return { error: 'Étape introuvable.' }
    const job = await getJobById(jobId)

    // Analyses des derniers entretiens IA, lues jusqu'à la première illisible
    const interviewAnalyses: (InterviewAnalysisFacts | null)[] = []
    try {
      const { Query } = await import('node-appwrite')
      const res = await databases.listDocuments(DB_ID, COLLECTIONS.INTERVIEWS, [Query.equal('applicationId', applicationId), Query.orderDesc('$createdAt'), Query.limit(3)])
      for (const d of res.documents) {
        interviewAnalyses.push(d.analysis ? JSON.parse(d.analysis as string) as InterviewAnalysisFacts : null)
      }
    } catch { /* les entretiens IA sont un plus */ }

    const { system, user: content } = stepReportPrompt({
      jobTitle: job?.title,
      step,
      funnelSteps: f.steps,
      result: draft?.result,
      notes: draft?.notes,
      applicationNote: app.note as string | null | undefined,
      aiScore: app.aiScore as number | null | undefined,
      aiSummary: app.aiSummary as string | null | undefined,
      interviewAnalyses,
    })
    const { content: text } = await callLLM([{ role: 'user', content }], system, { usage: { feature: 'funnel-step-report', tenantId: user.tenantId } })
    const report = cleanStepReport(text)
    if (!report) return { error: 'L’IA n’a pas pu rédiger de compte rendu. Réessayez.' }
    return { report }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de la génération du compte rendu' }
  }
}

/**
 * Poids personnels du recruteur connecté (scoring-weights.ts) pour un barème — matching depuis le Matching IA d'une
 * offre, score final depuis son pipeline : enregistrés sur son propre compte seulement, refusés s'ils ne sont pas valides
 * (un entier par critère du barème, total 100).
 */
export async function saveScoringWeightsAction(scale: unknown, input: unknown): Promise<{ error?: string }> {
  const user = await requireRecruiter()
  if (scale !== 'matching' && scale !== 'final') return { error: 'Demande invalide.' }
  const parsed = ScaleWeightsSchemas[scale].safeParse(input)
  if (!parsed.success) return { error: 'Poids invalides : le total doit faire 100 points, en nombres entiers.' }
  try {
    await saveRecruiterWeights(user.userId, scale, parsed.data)
    return {}
  } catch (e) {
    console.error('[poids] enregistrement des poids impossible', e instanceof Error ? e.message : e)
    return { error: 'Enregistrement impossible pour le moment : réessayez dans quelques instants.' }
  }
}
