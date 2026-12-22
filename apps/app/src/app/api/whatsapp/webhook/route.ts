import { timingSafeEqual } from 'node:crypto'
import { after, NextResponse, type NextRequest } from 'next/server'
import { answerCandidate, receiveMessage } from '@/lib/candidate-outreach/service'
import { applyDelivery, isOutreachConfigured } from '@/lib/candidate-outreach/store'
import { whatsAppSettings } from '@/lib/candidate-outreach/whatsapp-api'
import { hasValidSignature, readNotification } from '@/lib/candidate-outreach/whatsapp-webhook'

// Notifications de l'API WhatsApp Business (Meta) pour l'agent de contact (ADR 0084) : réponses des candidats et accusés
// de remise. Toujours traitées tant que les réglages sont là, même quand les envois sont coupés : un STOP compte toujours.
export const maxDuration = 300

const MAX_BODY = 1_000_000

/** Vérification de l'adresse par Meta, à l'enregistrement du webhook. */
export function GET(req: NextRequest) {
  const expected = Buffer.from(whatsAppSettings()?.verifyToken ?? '')
  const received = Buffer.from(req.nextUrl.searchParams.get('hub.verify_token') ?? '')
  const ok = expected.length > 0 && expected.length === received.length && timingSafeEqual(expected, received)
    && req.nextUrl.searchParams.get('hub.mode') === 'subscribe'
  const challenge = req.nextUrl.searchParams.get('hub.challenge') ?? ''
  if (!ok || !/^\w{1,100}$/.test(challenge)) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 })
  return new NextResponse(challenge, { headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(req: NextRequest) {
  const settings = whatsAppSettings()
  if (!settings || !isOutreachConfigured()) return NextResponse.json({ error: 'Non configuré' }, { status: 503 })
  if (!(Number(req.headers.get('content-length')) <= MAX_BODY)) return NextResponse.json({ error: 'Trop volumineux' }, { status: 413 })
  const raw = await req.text()
  if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Trop volumineux' }, { status: 413 })
  if (!hasValidSignature(raw, req.headers.get('x-hub-signature-256'), settings.appSecret)) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'JSON invalide' }, { status: 400 }) }

  const { messages, deliveries, skipped } = readNotification(body, settings.phoneNumberId)
  if (skipped > 0) console.warn('[agent de contact] notifications WhatsApp d\'une forme inconnue', skipped)
  try {
    const toAnswer = new Set<string>()
    for (const m of messages) {
      const id = await receiveMessage(m)
      if (id) toAnswer.add(id)
    }
    for (const d of deliveries) await applyDelivery(d.waId, d.delivery, d.errorCode)
    // Après la réponse à Meta : la rédaction par l'IA prend plusieurs secondes.
    if (toAnswer.size > 0) after(() => Promise.all([...toAnswer].map(answerCandidate)))
    return NextResponse.json({ ok: true })
  } catch (err) {
    // 500 : Meta renverra la même notification ; tout ce qui précède peut être refait sans doublon.
    console.error('[agent de contact] notification non enregistrée', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Erreur' }, { status: 500 })
  }
}
