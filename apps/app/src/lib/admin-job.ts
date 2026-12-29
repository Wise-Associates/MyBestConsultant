import { ID } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { oneMonthFromNow } from '@mbc/core/appwrite/jobs'
import { signalMatching } from '@mbc/core/matching-signal'
import { jobOwnership, type JobCreator } from '@mbc/core/job-ownership'

// Création d'une offre publique par l'admin (import d'offres, /admin/jobs). La publication depuis la page
// « Candidats » (appels d'offres) passe par publishAoOfferOf (src/lib/ao/offer-actions.ts).
// À n'appeler qu'après avoir vérifié que l'appelant est admin.

export interface AdminJobInput {
  title: string
  companyName: string
  location: string
  contractType: 'cdi' | 'cdd' | 'freelance' | 'mission'
  remote: 'onsite' | 'hybrid' | 'remote'
  salary: number | null
  skills: string[]
  description: string
}

/** Crée l'offre (active un mois), puis la diffusion LinkedIn et le sourcing automatiques. Renvoie son $id. */
export async function createAdminJob(job: AdminJobInput, tenantId: string, creator: JobCreator): Promise<string> {
  const { databases } = createAdminClient()
  const { tryAutoPostJobToLinkedIn } = await import('@/lib/linkedin-publish')
  const { tryAutoSourceCandidates } = await import('@/lib/auto-source-candidates')
  const doc = await databases.createDocument(DB_ID, COLLECTIONS.JOBS, ID.unique(), {
    tenantId,
    title: job.title,
    description: job.description,
    skills: job.skills.slice(0, 10),
    // "France" was too generic and would silently match any region/city search (it's
    // literally a substring of "Île-de-France"), polluting results. An honest
    // placeholder that doesn't accidentally match real place names is safer.
    location: job.location || 'Non spécifié',
    contractType: job.contractType || 'mission',
    remote: job.remote || 'hybrid',
    salary: job.salary ?? undefined,
    companyName: job.companyName || undefined,
    isActive: true,
    expiresAt: oneMonthFromNow(),
    ...jobOwnership(creator),
  })
  signalMatching('offres', doc.$id, 'saved')
  await tryAutoPostJobToLinkedIn({ ...doc, $id: doc.$id } as never)
  await tryAutoSourceCandidates({ ...doc, $id: doc.$id } as never, { emailVerified: null })
  return doc.$id
}
