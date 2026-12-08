import { NextRequest, NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { runVivierProfileQueue } from '@/lib/vivier-profile-queue-store'

// File des profils du vivier (ADR 0067), toutes les 5 minutes sur le VPS (deploy/crontab) : reprend les longs imports
// (au-delà d'un passage lancé par la page) et les CV dont le passage a été interrompu (déploiement, erreur). Toutes les
// organisations ; un CV n'est jamais pris par deux passages (verrous, vivier-profile-queue-store.ts).
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    return NextResponse.json(await runVivierProfileQueue(null, 'cron'))
  } catch (err) {
    console.error('[vivier] file des profils : passage du cron en échec', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Passage en échec' }, { status: 500 })
  }
}
