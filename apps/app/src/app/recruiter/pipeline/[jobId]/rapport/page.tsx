import { offerHeader } from '@/components/recruiter/recruitment-header'
import { countMatchesByJob } from '@mbc/core/appwrite/jobs'
import { loadCriteriaContext } from '@/lib/criteria-rescore'
import { formatDateFr } from '@mbc/core/format-date'
import { foundPeople } from '@/lib/found-people'
import { getJobMatches } from '@/lib/matching-core'
import { progressOf } from '@/lib/recruitment-progress-store'
import { recruitmentReport } from '@/lib/recruitment-report'
import { diffusionText } from '@/lib/social-content'
import { loadReportCandidates } from '../client/data'
import { ReportView } from './report-view'

// Rapport final du recrutement (demande du 2026-12-15, maquette version A). Accès vérifié par loadClientData, aucun appel d'IA.

const STATE_TEXT = { online: 'En ligne', expired: 'Plus en ligne : expirée', archived: 'Plus en ligne : archivée' } as const

export default async function RecruitmentReportPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const { tenantId, job, apps, stages, rows, candidates, saved } = await loadReportCandidates(jobId)
  const shared = job.tenantId !== tenantId
  const now = new Date()
  const offer = offerHeader(job, now)

  const { latestPostsByJob } = await import('@/lib/social')
  const [progress, people, diffusion] = await Promise.all([
    countMatchesByJob(tenantId, jobId).then(matches => progressOf(tenantId, jobId, apps, stages, matches[jobId] ?? 0)),
    // Mêmes personnes et mêmes scores que « Trouver un candidat ».
    loadCriteriaContext(jobId, saved).then(criteria => getJobMatches(jobId, tenantId, saved.weights, saved.candidates, criteria ?? undefined))
      .then(({ matches }) => foundPeople(matches)).catch((e: unknown) => {
        console.error('[rapport] matching non lu', jobId, e instanceof Error ? e.message : e)
        return null
      }),
    (shared ? Promise.resolve(null) : latestPostsByJob(tenantId).then(posts => posts[jobId])).then(post => {
      // Dernière diffusion connue, même pour une annonce qui n'est plus en ligne : le rapport dit ce qui a été fait.
      return diffusionText(post ? { status: post.status, results: post.results, stale: post.stale, sentOn: formatDateFr(post.sentAt ?? post.createdAt) } : undefined, shared, 'online')
    }).catch((e: unknown) => {
      console.error('[rapport] diffusion non lue', jobId, e instanceof Error ? e.message : e)
      return 'état illisible pour le moment'
    }),
  ])
  const report = recruitmentReport({
    publishedAt: job.createdAt, people, candidates, progress, now,
    offer: [STATE_TEXT[offer.state], `Réseaux sociaux : ${diffusion}`],
  })
  const recruits = rows.filter(r => r.retained?.hired)

  return <ReportView jobId={jobId} offer={offer} report={report} today={formatDateFr(now.toISOString())}
    chosen={recruits.length > 0 ? recruits : rows.filter(r => r.retained)} />
}
