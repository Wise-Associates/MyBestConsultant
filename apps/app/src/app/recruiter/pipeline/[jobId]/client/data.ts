import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { countMatchesByJob, getApplicationsByJob, getJobById } from '@mbc/core/appwrite/jobs'
import { progressOf } from '@/lib/recruitment-progress-store'
import { getFunnelEvents, getStagesForJob } from '@/lib/appwrite/funnel'
import { resolveCandidateIdentities } from '@/lib/candidate-identity'
import { funnelForCandidate, isRetained, type FunnelStep } from '@mbc/core/candidate-funnel'
import { cvExportErrorName, isCvExportStorageConfigured, loadCvExportVersions } from '@/lib/cv-export/store'
import { cvPair, type CvExportVersion } from '@/lib/cv-export/stored'
import { getEsnTemplateInfo } from '@/lib/cv-export/templates'
import { hiredMoveAt, retainedAt, type CabinetCvState, type ReportCandidate } from '@/lib/recruitment-report'
import { outStatuses, resolveStatus } from '@/lib/funnel-stage-utils'
import { viewerCanOpenJob, viewerCanSeeApplication } from '@mbc/core/job-ownership'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { parseClientSubmission, sentSteps, synthesisSteps, type ClientSubmission } from '@mbc/core/client-response'
import { buildClientSheet, type ClientSheet } from '@/lib/client-sheet'
import { getJobClient, isJobClientsConfigured } from '@/lib/appwrite/job-clients'
import type { JobClient } from '@mbc/core/client-response'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { Query } from 'node-appwrite'
import { loadWeightsForJob } from '@/lib/scoring-weights-store'
import { candidateWeightsKey, personalScore, withOverride } from '@/lib/scoring-weights'
import { mapLimit } from '@/lib/concurrency'
import { formatDateFr } from '@mbc/core/format-date'
import type { RecruitmentProgress } from '@/lib/recruitment-steps'
import type { Job, UserProfile } from '@mbc/core/types'

/** Identifiant Appwrite : l'adresse ne doit pas viser un autre chemin de l'API. */
const JOB_ID = /^[\w-]{1,36}$/

/** Une étape de la synthèse envoyée au client : ce qu'en voit le recruteur et ce qui est imprimé. */
export interface SynthesisStep { id: string; label: string; report: string; validatedBy?: string; validatedAt?: string }

/** Une candidature de l'offre, vue de l'onglet « Réponse client ». */
export interface ClientRow {
  appId: string
  /** Document « users » du candidat (export « CV format cabinet »). */
  candidateId: string
  /** Profil d'un chasseur : pas de compte candidat, pas d'export « CV format cabinet » (loadCandidate). */
  hunterProfile: boolean
  name: string
  email: string
  /** Score aux poids du recruteur, comme dans le funnel. */
  score?: number
  /** Phase actuelle dans le funnel. */
  stageLabel: string
  /** En échec (KO : au vivier ou gardé comme candidat) : pas proposé au client. */
  rejected: boolean
  /** Candidature directe à une offre de la plateforme : son envoi serait commun à toutes les organisations, refusé (actions.ts). */
  shared: boolean
  /** Envoi au client ; null : pas encore envoyé. */
  submission: ClientSubmission | null
  /** « 14 nov. 2026 » : date de l'envoi, formatée par le serveur (même texte au rendu et dans le navigateur). */
  sentOn?: string
  /** Envoyé : la synthèse envoyée ; sinon, les étapes qu'un envoi reprendrait (vide : pas encore envoyable). */
  steps: SynthesisStep[]
  /** Retenu au bout de ses entretiens (isRetained), et pas refusé par le client : son CV est à préparer. null sinon. */
  retained: RetainedInfo | null
}
export interface RetainedInfo {
  /** « 9 déc. 2026 » ; absent : date non enregistrée. */
  on?: string
  at?: string
  /** Recrue validée (« Embauchés »). */
  hired: boolean
  cv: CabinetCvState
}

/** CV format cabinet d'un candidat pour l'organisation (cvPair), avec ses dates en clair. */
async function cabinetCv(tenantId: string, candidateId: string, templateUploadedAt: string): Promise<CabinetCvState> {
  if (!isCvExportStorageConfigured()) return 'off'
  const { versions, error, gone } = await loadCvExportVersions(tenantId, candidateId, templateUploadedAt)
  if (gone) return 'gone'
  if (error) return 'unreadable'
  const pair = cvPair(versions)
  const file = (v: CvExportVersion | null) => v && { on: formatDateFr(v.generatedAt), stale: v.stale }
  return pair && { mode: pair.mode, fr: file(pair.fr), en: file(pair.en) }
}

/**
 * Candidatures d'une offre pour l'onglet « Réponse client » et ses fiches imprimables. Mêmes règles d'accès que le funnel :
 * recruteur connecté, offre de son organisation ou de la plateforme, candidatures d'une autre organisation jamais lues.
 */
export async function loadClientData(jobId: string) {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')
  if (!JOB_ID.test(jobId)) notFound()
  const tenantId = user.tenantId

  const [job, allApps, { stages }, saved] = await Promise.all([
    getJobById(jobId), getApplicationsByJob(jobId), getStagesForJob(tenantId, jobId), loadWeightsForJob(user.userId, jobId),
  ])
  if (!job) notFound()
  const { weights, candidates } = saved
  const viewer = await loadOfferViewer(user)
  if (!viewerCanOpenJob(job, viewer)) redirect('/recruiter/dashboard')
  const apps = allApps.filter(a => viewerCanSeeApplication(job, a.tenantId ?? '', viewer))
  // Poids du recruteur pour chaque candidature : les siens, sinon ceux de l'offre, sinon globaux (ADR 0049).
  const weightsOf = (appId: string) => withOverride(weights, candidates[candidateWeightsKey({ source: 'application', id: appId })])
  const [identities, client] = await Promise.all([
    resolveCandidateIdentities(apps.map(a => a.candidateId)),
    // Client de l'offre : illisible, l'onglet s'affiche quand même et le signale (« unavailable »).
    getJobClient(tenantId, jobId).catch(err => {
      console.error('[réponse client] client de l\'offre illisible', jobId, err instanceof Error ? err.message : err)
      return 'unavailable' as const
    }),
  ])

  const accepted = resolveStatus(stages, 'accepted')
  const out = outStatuses(stages)
  const funnels = new Map<string, FunnelStep[]>()
  const rows = apps.map((a): ClientRow => {
    const status = resolveStatus(stages, a.status)
    const funnel = funnelForCandidate(a.funnelJson, status).steps
    funnels.set(a.$id, funnel)
    const submission = parseClientSubmission(a.clientJson)
    const rejected = Object.values(out).includes(status)
    const info = identities.get(a.candidateId)
    return {
      appId: a.$id,
      candidateId: a.candidateId,
      hunterProfile: !!info?.hunter,
      name: info?.name || `Candidat #${a.candidateId.slice(-6)}`,
      email: info?.email ?? '',
      score: a.aiScore == null ? undefined : personalScore(a.aiScore, a.aiSummary ?? '', weightsOf(a.$id)),
      stageLabel: stages.find(s => s.slug === status)?.label ?? status,
      rejected,
      retained: !rejected && submission?.response !== 'rejected' && isRetained(funnel, status, accepted) ? { hired: status === accepted, cv: null } : null,
      shared: (a.tenantId ?? '') !== tenantId && job.tenantId !== tenantId,
      submission,
      sentOn: submission ? formatDateFr(submission.sentAt) : undefined,
      steps: (submission ? sentSteps(funnel, submission) : synthesisSteps(funnel))
        .map(s => ({ id: s.id, label: s.label, report: s.report ?? '', validatedBy: s.validatedBy, validatedAt: s.validatedAt })),
    }
  })
  return { user, tenantId, job, apps, stages, rows, funnels, saved, weightsOf, client }
}

/** Candidats retenus : date et CV format cabinet, lus seulement pour eux (complète `rows`). */
async function withRetained({ tenantId, rows, stages, funnels }: Awaited<ReturnType<typeof loadClientData>>): Promise<ClientRow[]> {
  if (!rows.some(r => r.retained)) return rows
  const accepted = resolveStatus(stages, 'accepted')
  const templateUploadedAt = await getEsnTemplateInfo(tenantId).then(t => t?.uploadedAt ?? '').catch((e: unknown) => {
    // Sans la date du modèle, un CV antérieur à son remplacement n'est simplement pas signalé.
    console.error('[réponse client] date du modèle CV illisible', tenantId, cvExportErrorName(e))
    return ''
  })
  // 5 à la fois : trois lectures par candidat retenu.
  return mapLimit(rows, 5, async row => {
    if (!row.retained) return row
    const [cv, events] = await Promise.all([
      // Profil d'un chasseur : pas de CV format cabinet (pas de compte candidat).
      row.hunterProfile ? null : cabinetCv(tenantId, row.candidateId, templateUploadedAt),
      row.retained.hired ? getFunnelEvents(row.appId) : [],
    ])
    const movedAt = hiredMoveAt(events, accepted)
    const at = retainedAt(funnels.get(row.appId) ?? [], row.submission, movedAt)
    return { ...row, retained: { ...row.retained, cv, at, on: at && formatDateFr(at) } }
  })
}

/** Ce que le rapport du recrutement lit en plus : funnel et issue de chaque candidat. */
export async function loadReportCandidates(jobId: string) {
  const data = await loadClientData(jobId)
  const rows = await withRetained(data)
  const out = outStatuses(data.stages)
  const statusOf = new Map(data.apps.map(a => [a.$id, resolveStatus(data.stages, a.status)]))
  const candidates = rows.map((r): ReportCandidate => {
    const status = statusOf.get(r.appId)
    return {
      name: r.name, score: r.score, retained: r.retained !== null, hired: r.retained?.hired ?? false,
      out: status === out.vivier ? 'vivier' : status === out.candidate ? 'candidate' : null,
      steps: data.funnels.get(r.appId) ?? [], retainedAt: r.retained?.at, submission: r.submission, cv: r.retained?.cv ?? null,
    }
  })
  return { ...data, rows, candidates }
}

/** Client de l'offre : null s'il n'est pas renseigné ; 'unavailable' : illisible ; 'off' : collection non configurée. */
export type ClientState = JobClient | null | 'unavailable' | 'off'

export async function loadClientRows(jobId: string): Promise<{ user: UserProfile; job: Job; rows: ClientRow[]; client: ClientState; progress: RecruitmentProgress }> {
  const data = await loadClientData(jobId)
  const { user, tenantId, job, apps, stages, client } = data
  const [rows, progress] = await Promise.all([
    withRetained(data),
    countMatchesByJob(tenantId, jobId).then(matches => progressOf(tenantId, jobId, apps, stages, matches[jobId] ?? 0)),
  ])
  return { user, job, rows, client: isJobClientsConfigured() ? client : 'off', progress }
}

/**
 * Fiches des candidatures `ids` déjà notées comme envoyées au client (client-sheet.ts : initiales, sans coordonnées), avec
 * l'envoi (date, recruteur). Le CV analysé et la ville sont lus sur le compte du candidat.
 */
export async function loadClientSheets(jobId: string, ids: Set<string>): Promise<{ job: Job; client: JobClient | null; sheets: (ClientSheet & { sentBy: string; sentOn: string })[] }> {
  const { job, apps, rows, weightsOf, client } = await loadClientData(jobId)
  const shown = rows.filter(r => r.submission && ids.has(r.appId))
  const appOf = new Map(apps.map(a => [a.$id, a]))
  const candidateIds = [...new Set(shown.map(r => appOf.get(r.appId)!.candidateId))]
  const { databases } = createAdminClient()
  const people = candidateIds.length === 0 ? [] : (await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [
    Query.equal('$id', candidateIds), Query.select(['$id', 'firstName', 'lastName', 'city', 'cvProfileJson']), Query.limit(candidateIds.length),
  ])).documents
  const personOf = new Map(people.map(d => [d.$id, d]))

  const sheets = shown.map(r => {
    const app = appOf.get(r.appId)!
    const person = personOf.get(app.candidateId)
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    return {
      ...buildClientSheet({
        appId: r.appId, firstName: str(person?.firstName), lastName: str(person?.lastName), city: str(person?.city),
        cvProfileJson: person?.cvProfileJson, score: r.score, aiSummary: app.aiSummary ?? undefined, weights: weightsOf(r.appId),
        steps: r.steps.map(s => ({ id: s.id, label: s.label, report: s.report, validatedAt: s.validatedAt })),
      }),
      sentBy: r.submission!.sentBy,
      sentOn: r.sentOn ?? '',
    }
  })
  return { job, client: client === 'unavailable' ? null : client, sheets }
}
