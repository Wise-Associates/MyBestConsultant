import 'server-only'
import { countMatchesByJob, getApplicationsByJob } from '@mbc/core/appwrite/jobs'
import { jobsWithVivierMatches } from '@/lib/appwrite/vivier-offer-matches'
import { getStagesForJob } from '@/lib/appwrite/funnel'
import { candidatesWithReadyCv, cvExportErrorName } from '@/lib/cv-export/store'
import type { StageLite } from '@/lib/funnel-stage-utils'
import { viewerCanSeeApplication, type OfferViewer } from '@mbc/core/job-ownership'
import { recruitmentProgress, stepApp, type RecruitmentProgress, type StepApp } from '@/lib/recruitment-steps'
import type { Application, Job } from '@mbc/core/types'

/**
 * Candidatures d'une offre pour la barre des étapes, et `found` de recruitmentProgress : `matches` (countMatchesByJob), et
 * le vivier général seulement s'il peut changer l'étape (ni candidature, ni correspondance). CV format cabinet illisibles :
 * aucun n'est tenu pour prêt (le recrutement n'est pas annoncé terminé à tort).
 */
export async function stepsInput(tenantId: string, jobId: string, apps: Application[], stages: StageLite[], matches: number): Promise<{ apps: StepApp[]; found: number }> {
  // Seules les recrues attendent leur CV pour terminer le recrutement : pas de lecture sans elles.
  const recruits = apps.map(a => ({ id: a.candidateId, app: stepApp(a, stages, null) })).filter(r => r.app.retained).map(r => r.id)
  const [found, cvReady] = await Promise.all([
    apps.length > 0 || matches > 0 ? matches : jobsWithVivierMatches(tenantId, [jobId]).then(jobs => jobs.size),
    recruits.length === 0 ? new Set<string>() : candidatesWithReadyCv(tenantId, recruits).catch((e: unknown) => {
      console.error('[offres] CV format cabinet non lus', jobId, cvExportErrorName(e))
      return new Set<string>()
    }),
  ])
  return { apps: apps.map(a => stepApp(a, stages, cvReady)), found }
}

/** Avancement d'un recrutement, pour une page qui a déjà lu les candidatures visibles et les phases de l'offre. */
export async function progressOf(tenantId: string, jobId: string, apps: Application[], stages: StageLite[], matches: number): Promise<RecruitmentProgress> {
  const input = await stepsInput(tenantId, jobId, apps, stages, matches)
  return recruitmentProgress(input.apps, stages, input.found)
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
    return await progressOf(viewer.tenantId, job.$id, visible, stages, matches[job.$id] ?? 0)
  } catch (e) {
    console.error('[offres] avancement du recrutement non lu', job.$id, e instanceof Error ? e.message : e)
    return null
  }
}
