import 'server-only'
import { countMatchesByJob, getApplicationsByJob } from '@/lib/appwrite/jobs'
import { jobsWithVivierMatches } from '@/lib/appwrite/vivier-offer-matches'
import { getStagesForJob } from '@/lib/appwrite/funnel'
import { viewerCanSeeApplication, type OfferViewer } from '@/lib/job-ownership'
import { recruitmentProgress, stepApp, type RecruitmentProgress } from '@/lib/recruitment-steps'
import type { Job } from '@/types'

/**
 * Personnes trouvées pour une offre (`found` de recruitmentProgress) : `matches` (countMatchesByJob), et le vivier général
 * seulement s'il peut changer l'étape (ni candidature, ni correspondance).
 */
export async function foundForJob(tenantId: string, jobId: string, applications: number, matches: number): Promise<number> {
  return applications > 0 || matches > 0 ? matches : (await jobsWithVivierMatches(tenantId, [jobId])).size
}

/**
 * Avancement d'un recrutement pour la barre des étapes, pour les pages qui ne lisent pas elles-mêmes les candidatures
 * (« Trouver un candidat », « Analyser »). Mêmes candidatures que le funnel. Illisible : null, la barre reste affichée sans
 * dire ce qui est fait.
 */
export async function loadRecruitmentProgress(job: Pick<Job, '$id' | 'tenantId' | 'recruiterId'>, viewer: OfferViewer): Promise<RecruitmentProgress | null> {
  try {
    const [apps, { stages }, matches] = await Promise.all([
      getApplicationsByJob(job.$id), getStagesForJob(viewer.tenantId, job.$id), countMatchesByJob(viewer.tenantId, job.$id),
    ])
    const visible = apps.filter(a => viewerCanSeeApplication(job, a.tenantId ?? '', viewer))
    return recruitmentProgress(visible.map(stepApp), stages, await foundForJob(viewer.tenantId, job.$id, visible.length, matches[job.$id] ?? 0))
  } catch (e) {
    console.error('[offres] avancement du recrutement non lu', job.$id, e instanceof Error ? e.message : e)
    return null
  }
}
