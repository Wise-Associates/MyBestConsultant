import { NextRequest, NextResponse } from 'next/server'
import type { ClientDossierResponse } from '@/lib/ao/client-dossier/rules'
import { readClientDossier, runClientDossier } from '@/lib/ao/client-dossier/service'
import { denialFor, isFromOtherSite, recruiterFor, type LookupCaller } from '@/lib/ao/client-lookup/caller'

// Dossier complet du client d'un AO (page /recruiter/parametres/boites-ao/<offre>/client, ADR 0089) : GET le relit (sans
// frais), POST le cherche chez Apollo et sur le web (payant, plusieurs minutes). Une route et non une Server Action : le
// navigateur exécute ces dernières une par une, et la recherche retiendrait les autres. Droits vérifiés à chaque appel (caller.ts).
export const maxDuration = 300

type Context = { params: Promise<{ offerId: string }> }
const reply = (body: ClientDossierResponse, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

async function answer(offerId: string, what: string, run: (me: LookupCaller) => Promise<ClientDossierResponse>): Promise<NextResponse> {
  try {
    const me = await recruiterFor(offerId)
    return 'refusal' in me ? reply({ error: me.refusal }, me.status) : reply(await run(me))
  } catch (err) {
    console.error(`[ao-dossier] ${what} impossible`, offerId.slice(0, 36), err instanceof Error ? err.message : err)
    return reply({ error: 'Dossier du client indisponible pour le moment : réessayez dans quelques instants.' }, 502)
  }
}

export async function GET(_req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return answer(offerId, 'lecture', async me => {
    const res = await readClientDossier(me.tenantId, offerId)
    if (res.dossier || res.running || res.noClient || res.error) return res
    const denied = await denialFor(me)
    return denied ? { denied } : res
  })
}

export async function POST(req: NextRequest, { params }: Context) {
  if (isFromOtherSite(req)) return reply({ error: 'Accès refusé' }, 403)
  const { offerId } = await params
  const refresh = req.nextUrl.searchParams.get('refaire') === '1'
  return answer(offerId, 'recherche', async me => {
    const denied = await denialFor(me)
    return denied ? { denied } : runClientDossier(me.tenantId, offerId, { refresh, holder: 'recruiter' })
  })
}
