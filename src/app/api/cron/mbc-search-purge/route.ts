import { NextRequest, NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { purgeClientProfiles } from '@/lib/ao/client-lookup/store'
import { purgeExpiredReveals } from '@/lib/mbc-search/reveal-store'

// Conservation des données d'Apollo : profils révélés par MBC Search (ADR 0018) et fiches des clients d'AO (ADR 0080),
// MBC_REVEAL_RETENTION_DAYS. Appelée chaque jour (deploy/crontab ; Vercel Cron) ; un passage interrompu reprend au suivant.
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  // L'une en échec n'empêche pas l'autre ; la tâche répond alors 500 pour être vue. Collection non configurée : rien à purger.
  const now = new Date()
  const [reveals, clients] = await Promise.allSettled([
    purgeExpiredReveals(now, Date.now() + 240_000), purgeClientProfiles(now, Date.now() + 240_000),
  ])
  for (const [what, res] of [['profils révélés', reveals], ['fiches des clients d\'AO', clients]] as const) {
    if (res.status === 'rejected') console.error(`[mbc-search] purge en échec : ${what}`, res.reason instanceof Error ? res.reason.message : String(res.reason))
  }
  if (reveals.status === 'rejected' || clients.status === 'rejected') return NextResponse.json({ error: 'Purge en échec' }, { status: 500 })
  return NextResponse.json({ purged: reveals.value, purgedClients: clients.value })
}
