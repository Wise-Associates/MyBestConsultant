// Notifications de l'API WhatsApp Business (Meta) : signature et lecture. Pur, testé ; route : /api/whatsapp/webhook.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { UNREADABLE } from './rules'

/** En-tête `X-Hub-Signature-256` : HMAC du corps brut avec le secret de l'application Meta. Sans secret, tout est refusé. */
export function hasValidSignature(rawBody: string, header: string | null, appSecret: string | undefined): boolean {
  if (!appSecret || !header) return false
  const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex')}`)
  const received = Buffer.from(header)
  return received.length === expected.length && timingSafeEqual(received, expected)
}

export type Delivery = 'sent' | 'delivered' | 'read' | 'failed'
export interface InboundMessage { waId: string; from: string; text: string; readable: boolean; at: string; /** Message auquel le candidat répond en le citant. */ quoted?: string }
export interface DeliveryUpdate { waId: string; delivery: Delivery; errorCode: number | null }

const messageSchema = z.object({
  id: z.string().min(1).max(200),
  from: z.string().regex(/^\d{6,20}$/),
  timestamp: z.string().regex(/^\d{9,11}$/),
  type: z.string(),
  context: z.object({ id: z.string().max(200).optional() }).optional(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.object({ button_reply: z.object({ title: z.string() }).optional() }).optional(),
})
const statusSchema = z.object({
  id: z.string().min(1).max(200),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  errors: z.array(z.object({ code: z.number() })).optional(),
})
const bodySchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({
    changes: z.array(z.object({
      field: z.string(),
      value: z.object({
        metadata: z.object({ phone_number_id: z.string() }).optional(),
        messages: z.array(z.unknown()).optional(),
        statuses: z.array(z.unknown()).optional(),
      }),
    })),
  })),
})

/**
 * Messages et accusés de `phoneNumberId` seulement (le compte Meta peut avoir d'autres numéros). `skipped` : éléments
 * d'une forme inconnue, à journaliser. Réactions ignorées : elles n'appellent pas de réponse.
 */
export function readNotification(body: unknown, phoneNumberId: string): { messages: InboundMessage[]; deliveries: DeliveryUpdate[]; skipped: number } {
  const out = { messages: [] as InboundMessage[], deliveries: [] as DeliveryUpdate[], skipped: 0 }
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return { ...out, skipped: 1 }
  for (const { field, value } of parsed.data.entry.flatMap(e => e.changes)) {
    if (field !== 'messages' || value.metadata?.phone_number_id !== phoneNumberId) continue
    for (const raw of value.messages ?? []) {
      const m = messageSchema.safeParse(raw)
      if (!m.success) { out.skipped++; continue }
      if (m.data.type === 'reaction') continue
      const text = (m.data.text?.body ?? m.data.button?.text ?? m.data.interactive?.button_reply?.title ?? '').trim()
      out.messages.push({
        waId: m.data.id, from: `+${m.data.from}`, text: text.slice(0, 4000) || UNREADABLE, readable: !!text, quoted: m.data.context?.id,
        at: new Date(Number(m.data.timestamp) * 1000).toISOString(),
      })
    }
    for (const raw of value.statuses ?? []) {
      const s = statusSchema.safeParse(raw)
      if (!s.success) { out.skipped++; continue }
      out.deliveries.push({ waId: s.data.id, delivery: s.data.status, errorCode: s.data.errors?.[0]?.code ?? null })
    }
  }
  return out
}

const RANK: Record<string, number> = { sending: 0, unknown: 0, sent: 1, delivered: 2, read: 3, failed: 4 }
/** Accusés reçus dans le désordre : on n'efface jamais « lu » par « envoyé ». */
export const isNewerDelivery = (current: string, next: Delivery) => (RANK[next] ?? 0) > (RANK[current] ?? 0)
