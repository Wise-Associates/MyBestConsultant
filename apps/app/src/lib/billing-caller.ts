import 'server-only'
import type { Models } from 'node-appwrite'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import type { UserProfile } from '@mbc/core/types'
import { roleOf, type TeamRole } from '@/lib/team-roles'

/** Recruteur connecté, son organisation (relue en base) et son rôle dans elle. */
export interface BillingCaller { user: UserProfile; tenant: Models.Document; role: TeamRole }

export const STRIPE_MISSING = 'Paiement non configuré sur la plateforme : contactez le support.'

/**
 * Appelant d'une action de facturation (ADR 0092) : session et organisation relues à chaque appel, jamais reçues du
 * navigateur. Ne vérifie pas le rôle : chaque action le fait (propriétaire seul, ou administrateurs aussi).
 */
export async function billingCaller(): Promise<BillingCaller | { error: string }> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) return { error: 'Session expirée : rechargez la page et reconnectez-vous.' }
  if (!process.env.STRIPE_SECRET_KEY) return { error: STRIPE_MISSING }
  try {
    const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, user.tenantId)
    return { user, tenant, role: roleOf(user.userId, tenant as unknown as Record<string, unknown>) }
  } catch (err) {
    console.error('[facturation] organisation illisible', user.tenantId, err instanceof Error ? err.message : String(err))
    return { error: 'Organisation illisible pour le moment : réessayez dans quelques instants.' }
  }
}
