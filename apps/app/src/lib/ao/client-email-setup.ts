import 'server-only'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import type { ClientEmailSetup } from '@/components/ao/client-email'
import { isEmailSenderConfigured, readEmailSender } from './email-sender'

/**
 * Prospection du client d'un AO (ADR 0080, 0089) pour les pages d'une offre et de son dossier : routes et boîte d'envoi du
 * recruteur ; null : l'admin ne l'a pas ouverte à l'organisation. Lève si les réglages de l'organisation sont illisibles.
 */
export async function loadClientEmailSetup(userId: string, tenantId: string): Promise<ClientEmailSetup | null> {
  if (!(await readTenantDetails(tenantId)).aoClientLookup) return null
  const canSend = isEmailSenderConfigured()
  let mailbox: string | null = null
  try {
    mailbox = canSend ? (await readEmailSender(userId, tenantId))?.address ?? null : null
  } catch (err) {
    // La fenêtre propose alors IONOS seulement.
    console.error('AO: boîte d\'envoi du recruteur illisible, envoi depuis MBC masqué', tenantId, err instanceof Error ? err.message : err)
  }
  return { api: '/api/recruiter/ao/client', mailbox, settingsHref: canSend ? '/recruiter/profil#envoi-ao' : null }
}
