'use server'

import { deleteJudgementsOfJob } from '@/lib/criteria-judgements-store'
import { deleteEvidenceOfJob, sweepEvidence } from '@/lib/score-evidence-store'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@mbc/core/appwrite/auth'
import { signalMatching } from '@mbc/core/matching-signal'
import { deleteJobClients } from '@/lib/appwrite/job-clients'
import { deleteWeightsOfJob } from '@/lib/scoring-weights-store'
import { createAdminJob } from '@/lib/admin-job'

export async function updateJob(
  id: string,
  // Contrat et télétravail à `null` : « Non précisé » de la fenêtre, la valeur enregistrée est effacée.
  data: Partial<Omit<ExtractedJob, 'contractType' | 'remote'> & {
    contractType: ExtractedJob['contractType'] | null
    remote: ExtractedJob['remote'] | null
    isActive: boolean
    expiresAt: string
  }>,
): Promise<{ ok?: boolean; error?: string }> {
  await requireAdmin()
  try {
    const { databases } = createAdminClient()
    const payload: Record<string, unknown> = {}
    if (data.title !== undefined) payload.title = data.title
    if (data.companyName !== undefined) payload.companyName = data.companyName || undefined
    if (data.location !== undefined) payload.location = data.location
    if (data.contractType !== undefined) payload.contractType = data.contractType
    if (data.remote !== undefined) payload.remote = data.remote
    if (data.salary !== undefined) payload.salary = data.salary ?? undefined
    if (data.skills !== undefined) payload.skills = data.skills.slice(0, 10)
    if (data.description !== undefined) payload.description = data.description
    if (data.isActive !== undefined) payload.isActive = data.isActive
    if (data.expiresAt !== undefined) payload.expiresAt = data.expiresAt || null
    await databases.updateDocument(DB_ID, COLLECTIONS.JOBS, id, payload)
    signalMatching('offres', id, 'saved')
    revalidatePath('/admin/jobs')
    revalidatePath('/recruiter/dashboard')
    revalidatePath('/jobs')
    return { ok: true }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

export async function deleteJob(id: string): Promise<{ ok?: boolean; error?: string }> {
  await requireAdmin()
  try {
    const { databases } = createAdminClient()
    await deleteEvidenceOfJob(id) // extraits de CV derrière les scores (ADR 0085) : s'ils restent, l'offre aussi
    await databases.deleteDocument(DB_ID, COLLECTIONS.JOBS, id)
    signalMatching('offres', id, 'deleted')
    await sweepEvidence({ jobId: id }) // ceux d'une notation en cours pendant la suppression (ne lève jamais)
    await deleteJobClients(id) // contacts des clients de l'offre effacés avec elle (ne lève jamais)
    await deleteWeightsOfJob(id) // poids du matching réglés pour l'offre (ne lève jamais)
    await deleteJudgementsOfJob(id) // jugements des critères propres des recruteurs, ADR 0061 (ne lève jamais)
    revalidatePath('/admin/jobs')
    revalidatePath('/recruiter/dashboard')
    revalidatePath('/jobs')
    return { ok: true }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

export interface ExtractedJob {
  title: string
  companyName: string
  location: string
  contractType: 'cdi' | 'cdd' | 'freelance' | 'mission'
  remote: 'onsite' | 'hybrid' | 'remote'
  salary: number | null
  skills: string[]
  description: string
  duration: string
  startDate: string
  experience: string
}

export type CreateJobsResult = { ok: true; created: number } | { error: string }

export async function createJobsFromExtracted(
  jobs: ExtractedJob[],
  tenantId: string,
): Promise<CreateJobsResult> {
  const admin = await requireAdmin()
  try {
    for (const job of jobs) await createAdminJob(job, tenantId, admin)
    revalidatePath('/admin/jobs')
    return { ok: true, created: jobs.length }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
