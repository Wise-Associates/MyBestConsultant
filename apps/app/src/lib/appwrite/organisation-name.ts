import 'server-only'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { companyOfOrganisation } from '@/lib/job-company'

/**
 * Nom de l'organisation (tenants.name), comme entreprise des offres qu'elle crée (job-company.ts), ou '' s'il est
 * illisible : l'offre est alors créée sans entreprise affichée, jamais avec le nom du recruteur. Cause dans le journal.
 */
export async function readOrganisationName(tenantId: string): Promise<string> {
  if (!tenantId) return ''
  try {
    const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    return companyOfOrganisation(tenant.name)
  } catch (err) {
    console.error('[offres] nom de l\'organisation illisible', tenantId, err instanceof Error ? err.message : String(err))
    return ''
  }
}
