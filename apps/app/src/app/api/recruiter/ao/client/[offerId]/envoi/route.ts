import type { NextRequest } from 'next/server'
import { sendRoute } from '@/lib/ao/client-email-server'

// E-mail au client d'un AO, envoyé depuis la boîte du recruteur avec une copie dans ses « Envoyés » : contrôles et règles
// dans src/lib/ao/client-email-server.ts (ADR 0080, complément du 2026-12-22).
export const maxDuration = 60

type Context = { params: Promise<{ offerId: string }> }

export async function POST(req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return sendRoute(req, offerId)
}
