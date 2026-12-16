import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/appwrite/auth'
import { clientLookupDenial } from '@/lib/ao/client-lookup/access'
import type { ClientLookupResponse } from '@/lib/ao/client-lookup/rules'
import { isClientLookupConfigured, readClientLookup, runClientLookup } from '@/lib/ao/client-lookup/service'
import { viewerCanUseAoOffer } from '@/lib/offer-viewer'
import { loadTenantAccess } from '@/lib/tenant-access'
import type { UserProfile } from '@/types'

// Fiche du client d'un AO de /recruiter/parametres/boites-ao/<offre> (ADR 0080) : GET la relit (sans frais), POST la
// cherche par l'IA et Apollo (payant). Des routes et non des Server Actions : le navigateur exécute ces dernières une par
// une, et une recherche (jusqu'à une minute) retiendrait « Publier » ou le sourcing. Recruteur de la session, offres de son
// organisation seulement (et, une fois publiées, celles qu'il peut ouvrir : ADR 0043).
export const maxDuration = 300

type Context = { params: Promise<{ offerId: string }> }
const reply = (body: ClientLookupResponse, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/** Recruteur qui peut voir cette offre, ou la réponse de refus. */
async function recruiterFor(offerId: string): Promise<{ user: UserProfile; tenantId: string } | NextResponse> {
  const user = await getCurrentUser()
  if (!user) return reply({ error: 'Session expirée : rechargez la page et reconnectez-vous.' }, 401)
  if (user.role !== 'recruiter' || !user.tenantId) return reply({ error: 'Accès refusé' }, 403)
  if (!isClientLookupConfigured()) return reply({ error: 'La recherche du client n’est pas activée sur la plateforme.' }, 503)
  if (!(await viewerCanUseAoOffer(user, offerId))) return reply({ error: 'Offre introuvable : rechargez la page.' }, 404)
  return { user, tenantId: user.tenantId }
}

/** Droit de chercher, relu au moment d'agir : raison du refus, et recherches par jour de la formule. */
async function rightsOf(user: UserProfile, tenantId: string): Promise<{ denied: string | null; limit: number }> {
  const { subscriptionStatus, entitlements } = await loadTenantAccess(tenantId)
  return { denied: clientLookupDenial({ tenantId, subscriptionStatus, entitlements, emailVerified: user.emailVerification }), limit: entitlements.dailyQuotas.aoClient }
}

async function answer(offerId: string, what: string, run: (me: { user: UserProfile; tenantId: string }) => Promise<ClientLookupResponse>): Promise<NextResponse> {
  try {
    const me = await recruiterFor(offerId)
    return me instanceof NextResponse ? me : reply(await run(me))
  } catch (err) {
    console.error(`[ao-client] ${what} impossible`, offerId.slice(0, 36), err instanceof Error ? err.message : err)
    return reply({ error: 'Fiche du client indisponible pour le moment : réessayez dans quelques instants.' }, 502)
  }
}

export async function GET(_req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return answer(offerId, 'lecture', async ({ user, tenantId }) => {
    const res = await readClientLookup(tenantId, offerId)
    if (res.lookup || res.running || res.error) return res
    const { denied } = await rightsOf(user, tenantId)
    return denied ? { denied } : res
  })
}

export async function POST(req: NextRequest, { params }: Context) {
  // Le cookie de session ne suffit pas pour une demande payante : elle doit venir d'une page du site.
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return reply({ error: 'Accès refusé' }, 403)
  const { offerId } = await params
  const refresh = req.nextUrl.searchParams.get('refaire') === '1'
  return answer(offerId, 'recherche', async ({ user, tenantId }) => {
    const { denied, limit } = await rightsOf(user, tenantId)
    return denied ? { denied } : runClientLookup(tenantId, offerId, { refresh, holder: 'recruiter', limit })
  })
}
