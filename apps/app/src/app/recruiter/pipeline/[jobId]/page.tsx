import { redirect, notFound } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { getJobById, getApplicationsByJob, countMatchesByJob } from '@mbc/core/appwrite/jobs'
import { stepsInput } from '@/lib/recruitment-progress-store'
import { getStagesForJob } from '@/lib/appwrite/funnel'
import { funnelForCandidate } from '@mbc/core/candidate-funnel'
import { outStatuses, resolveStatus, withOrphanStages } from '@/lib/funnel-stage-utils'
import { resolveCandidateIdentities } from '@/lib/candidate-identity'
import { normalizeWhatsApp } from '@/lib/whatsapp'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { Query } from 'node-appwrite'
import { viewerCanOpenJob, viewerCanSeeApplication } from '@mbc/core/job-ownership'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { PipelineClient, type PipelineCandidate } from './pipeline-client'
import { offerHeader } from '@/components/recruiter/recruitment-header'
import type { InterviewAnalysis } from '@/app/recruiter/interviews/actions'
import { getEmailsForApplications } from '@/lib/appwrite/application-emails'
import type { FunnelStage } from '@mbc/core/types'
import { isJobWeightsConfigured, loadWeightsForJob } from '@/lib/scoring-weights-store'
import { candidateWeightsKey, displayedScreening, withOverride } from '@/lib/scoring-weights'
import { parseClientSubmission } from '@mbc/core/client-response'
import { recruiterCvExportAccess } from '@/lib/cv-export/recruiter'
import { candidatesInVivier } from '@/lib/candidate-vivier-store'
import { loadTenantAccess } from '@/lib/tenant-access'
import { featureDenial } from '@mbc/core/plans'

// Every interview per application (a recruiter can launch as many as they want for the
// same candidate) — shown as sub-card results on the Kanban card, most recent first. Carries
// enough fields to open the interview-detail modal (transcript/analysis/recordings) without
// a second round-trip just to build its header.
async function getInterviewResultsByApplication(applicationIds: string[]) {
  const map = new Map<string, {
    id: string; title?: string; status: string; score?: number; recommendation?: string; summary?: string
    createdAt: string; completedAt?: string; candidateName: string; candidateEmail: string
    jobTitle: string; questionCount: number; transcriptLength: number
  }[]>()
  if (applicationIds.length === 0) return map
  try {
    const { databases } = createAdminClient()
    // Toutes les candidatures de l'offre, par lots : les entretiens d'une même candidature restent du plus récent au plus ancien.
    const documents = await listAllByValues(databases, DB_ID, COLLECTIONS.INTERVIEWS, 'applicationId', applicationIds, [Query.orderDesc('$createdAt')])
    for (const doc of documents) {
      const appId = doc.applicationId as string
      const analysis: Partial<InterviewAnalysis> = doc.analysis ? JSON.parse(doc.analysis as string) : {}
      let questionCount = 0
      let transcriptLength = 0
      try { questionCount = JSON.parse(doc.questions as string ?? '[]').length } catch { /* */ }
      try { transcriptLength = JSON.parse(doc.transcript as string ?? '[]').length } catch { /* */ }
      const entry = {
        id: doc.$id,
        title: (doc.title as string | null) || undefined,
        status: doc.status as string,
        score: analysis.overallScore,
        recommendation: analysis.recommendation,
        summary: analysis.summary,
        createdAt: doc.$createdAt as string,
        completedAt: doc.completedAt as string | undefined,
        candidateName: (doc.candidateName as string) ?? '',
        candidateEmail: (doc.candidateEmail as string) ?? '',
        jobTitle: (doc.jobTitle as string) ?? '',
        questionCount,
        transcriptLength,
      }
      if (!map.has(appId)) map.set(appId, [])
      map.get(appId)!.push(entry)
    }
  } catch { /* interview results are a bonus display, never block the pipeline */ }
  return map
}

export default async function PipelinePage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')

  const [job, allApps, { stages, pipeline }, { weights, candidates: candidateWeights, unreadable, jobUnreadable, candidatesUnreadable }] = await Promise.all([
    getJobById(jobId), getApplicationsByJob(jobId), getStagesForJob(user.tenantId, jobId), loadWeightsForJob(user.userId, jobId),
  ])
  if (!job) notFound()
  // Offre que le recruteur ouvre (viewerCanOpenJob) : de son organisation — un membre, les siennes seulement (ADR 0043) —
  // ou partagée par la plateforme (tenantId ''). Offre partagée : les candidats ajoutés par une autre organisation ne sont
  // jamais montrés (revue de sécurité du 2026-11-13).
  const viewer = await loadOfferViewer(user)
  if (!viewerCanOpenJob(job, viewer)) redirect('/recruiter/dashboard')
  const apps = allApps.filter(a => viewerCanSeeApplication(job, a.tenantId ?? '', viewer))

  // Candidat classique, ou profil du vivier d'un chasseur (contact = le chasseur) : voir lib/candidate-identity.
  const userMap = await resolveCandidateIdentities(apps.map(a => a.candidateId))

  const appIds = apps.map(a => a.$id)
  const [interviewResults, emails, cvExport, matches, interviewDenied] = await Promise.all([
    getInterviewResultsByApplication(appIds), getEmailsForApplications(appIds), recruiterCvExportAccess(user), countMatchesByJob(user.tenantId, jobId),
    // Formule illisible : la fenêtre « Entretien IA » s'ouvre comme avant, le serveur revérifie à chaque action.
    loadTenantAccess(user.tenantId).then(a => featureDenial(a.entitlements, 'aiInterviews')).catch((err: unknown) => {
      console.error('[pipeline] formule de l\'organisation illisible', err instanceof Error ? err.message : err)
      return null
    }),
  ])
  // Barre des étapes : ce que les cartes ne disent pas (envoi au client, CV prêt) ; leur phase et leur funnel changent à l'écran.
  const input = await stepsInput(user.tenantId, jobId, apps, stages, matches[jobId] ?? 0)
  const clientSide = Object.fromEntries(apps.map((a, i) => [a.$id, {
    atClient: input.apps[i].atClient, closed: input.apps[i].closed, refused: parseClientSubmission(a.clientJson)?.response === 'rejected',
  }]))

  const candidates: PipelineCandidate[] = apps.map(a => {
    const info = userMap.get(a.candidateId)
    // Score aux poids du recruteur pour ce candidat (les siens, sinon ceux de l'offre, sinon globaux), recalculé d'après
    // les jugements enregistrés (scoring-weights.ts).
    const shown = a.aiScore == null ? undefined
      : displayedScreening(a.aiScore, a.aiSummary ?? '', a.aiRecommendation ?? undefined, withOverride(weights, candidateWeights[candidateWeightsKey({ source: 'application', id: a.$id })]))
    return {
      appId: a.$id,
      candidateId: a.candidateId,
      candidateName: info?.name || `Candidat #${a.candidateId.slice(-6)}`,
      candidateEmail: info?.email ?? '',
      photoUrl: info?.photoUrl,
      // WhatsApp confirmé par le candidat ; à défaut son téléphone (contact possible, mais numéro non confirmé).
      whatsapp: info?.whatsapp || normalizeWhatsApp(info?.phone ?? '').e164 || undefined,
      whatsappConfirmed: !!info?.whatsapp,
      hunterName: info?.hunter?.name,
      shared: (a.tenantId ?? '') !== user.tenantId && job.tenantId !== user.tenantId,
      cvFileId: a.cvFileId || undefined,
      // Statut rattaché à l'étape actuelle du funnel (une étape recréée sous un autre identifiant
      // ne doit pas faire apparaître les anciennes candidatures dans une colonne en double).
      status: resolveStatus(stages, a.status),
      stageStatus: a.stageStatus,
      // Funnel du candidat : celui qu'il a enregistré, sinon le funnel par défaut aligné sur sa colonne.
      funnel: funnelForCandidate(a.funnelJson, resolveStatus(stages, a.status)).steps,
      // Appwrite returns null (not undefined) for a numeric attribute that was never
      // set — normalize here so downstream `!== undefined` checks work correctly.
      aiScore: shown?.score,
      aiSummary: a.aiSummary ?? undefined,
      aiRecommendation: shown ? shown.recommendation : a.aiRecommendation ?? undefined,
      storedScore: a.aiScore ?? undefined,
      storedRecommendation: a.aiRecommendation ?? undefined,
      interviews: interviewResults.get(a.$id) ?? [],
      tags: a.tags ?? [],
      note: a.note ?? '',
      createdAt: a.createdAt,
    }
  })

  // Candidats mis au vivier (KO, ADR 0077) : leur CV y est-il vraiment ? Illisible : la page ne l'affirme pas. Le profil d'un
  // chasseur reste chez lui (l'e-mail affiché est celui du chasseur).
  const vivierStatus = outStatuses(stages).vivier
  const sentToVivier = candidates.filter(c => c.status === vivierStatus && !c.hunterName)
  const inVivier = await candidatesInVivier(user.tenantId, sentToVivier.map(c => ({ candidateId: c.candidateId, email: c.candidateEmail })))
    .then(found => sentToVivier.filter(c => found.has(c.candidateId)).map(c => c.appId))
    .catch((err: unknown) => { console.error('[pipeline] viviers illisibles', err instanceof Error ? err.message : err); return null })

  // Une offre peut changer de pipeline : les candidatures dont la phase n'existe pas dans le nouveau pipeline
  // gardent une colonne (sinon elles disparaîtraient du tableau).
  const boardStages: FunnelStage[] = withOrphanStages(stages, candidates.map(c => c.status)).map(s =>
    stages.find(x => x.slug === s.slug) ?? { $id: `orphan-${s.slug}`, tenantId: user.tenantId!, slug: s.slug, label: s.label, color: s.color, order: s.order })

  // Remonté quand le recruteur change ses poids (router.refresh) : les cartes, gardées dans l'état du client, reprennent leurs scores.
  return <PipelineClient key={JSON.stringify(weights)} jobId={jobId} tenantId={user.tenantId} offer={offerHeader(job)} initialCandidates={candidates} initialStages={boardStages} initialEmails={emails} clientSide={clientSide} found={input.found} pipeline={pipeline} weights={weights} weightsUnreadable={unreadable}
    candidateWeights={isJobWeightsConfigured() ? candidateWeights : undefined} savedWeightsUnreadable={jobUnreadable || candidatesUnreadable} cvExport={cvExport.access} initialInVivier={inVivier} interviewDenied={interviewDenied} />
}
