import type { NextRequest } from 'next/server'
import { draftRoute } from '@/lib/ao/client-email-server'

// E-mail au client d'un AO, texte proposé par l'IA (premier texte ou réécriture selon une consigne) : contrôles et règles
// dans src/lib/ao/client-email-server.ts (ADR 0080, complément du 2026-12-22).
export const maxDuration = 60

type Context = { params: Promise<{ offerId: string }> }

export async function POST(req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return draftRoute(req, offerId)
}
