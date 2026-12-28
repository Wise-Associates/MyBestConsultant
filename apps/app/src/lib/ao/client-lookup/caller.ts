import 'server-only'
import type { NextRequest } from 'next/server'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import type { UserProfile } from '@mbc/core/types'
import { viewerCanUseAoOffer } from '@/lib/offer-viewer'
import { loadTenantAccess } from '@/lib/tenant-access'
import { clientLookupDenial } from './access'
import { isClientLookupConfigured } from './service'

// Qui appelle la route du dossier du client d'un AO (ADR 0080, 0089) : recruteur de la session, dans
// une organisation à qui l'admin a ouvert la fonction (liste « Entreprises »), offres de cette organisation seulement (et,
// une fois publiées, celles qu'il peut ouvrir : ADR 0043).

export interface LookupCaller { user: UserProfile; tenantId: string }

/** Recruteur qui peut voir cette offre, ou le message et le statut du refus. */
export async function recruiterFor(offerId: string): Promise<LookupCaller | { refusal: string; status: number }> {
  const user = await getCurrentUser()
  if (!user) return { refusal: 'Session expirée : rechargez la page et reconnectez-vous.', status: 401 }
  if (user.role !== 'recruiter' || !user.tenantId) return { refusal: 'Accès refusé', status: 403 }
  if (!isClientLookupConfigured()) return { refusal: 'La recherche du client n’est pas activée sur la plateforme.', status: 503 }
  if (!(await readTenantDetails(user.tenantId)).aoClientLookup) return { refusal: 'La recherche du client n’est pas activée pour votre organisation.', status: 403 }
  if (!(await viewerCanUseAoOffer(user, offerId))) return { refusal: 'Offre introuvable : rechargez la page.', status: 404 }
  return { user, tenantId: user.tenantId }
}

/** Droit de chercher (payant), relu au moment d'agir : raison du refus, ou null. */
export async function denialFor({ user, tenantId }: LookupCaller): Promise<string | null> {
  const { subscriptionStatus, entitlements } = await loadTenantAccess(tenantId)
  return clientLookupDenial({ tenantId, subscriptionStatus, entitlements, emailVerified: user.emailVerification })
}

/** Le cookie de session ne suffit pas pour une demande payante : elle doit venir d'une page du site. */
export function isFromOtherSite(req: NextRequest): boolean {
  const site = req.headers.get('sec-fetch-site')
  return !!site && site !== 'same-origin'
}
