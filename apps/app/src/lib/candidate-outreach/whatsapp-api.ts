import 'server-only'
import type { OutreachMode } from './rules'

// Envoi par l'API WhatsApp Business de Meta (Cloud API). Réglages : docs/agent-contact.md. Le jeton, le numéro et le
// texte des messages ne sont jamais journalisés.

const GRAPH = 'https://graph.facebook.com/v26.0'
const TIMEOUT_MS = 15_000

export interface WhatsAppSettings { token: string; phoneNumberId: string; appSecret: string; verifyToken: string; template: string; templateLang: string }

/** Réglages complets, ou null : un seul manquant et rien ne part (un envoi sans webhook laisserait les STOP sans effet). */
export function whatsAppSettings(env: Record<string, string | undefined> = process.env): WhatsAppSettings | null {
  const read = (key: string) => env[key]?.trim() ?? ''
  const s = {
    token: read('WHATSAPP_ACCESS_TOKEN'), phoneNumberId: read('WHATSAPP_PHONE_NUMBER_ID'), appSecret: read('WHATSAPP_APP_SECRET'),
    verifyToken: read('WHATSAPP_VERIFY_TOKEN'), template: read('WHATSAPP_TEMPLATE_NAME'), templateLang: read('WHATSAPP_TEMPLATE_LANG') || 'fr',
  }
  return Object.values(s).every(Boolean) ? s : null
}

/** Envois réels seulement avec `CANDIDATE_OUTREACH_MODE=live` et tous les réglages ; sinon, simulation. */
export const outreachMode = (env: Record<string, string | undefined> = process.env): OutreachMode =>
  env.CANDIDATE_OUTREACH_MODE === 'live' && whatsAppSettings(env) ? 'live' : 'simulation'

/** `refused` : WhatsApp a répondu non, rien n'est parti. `uncertain` : pas de réponse, le message a pu partir — ne pas renvoyer. */
export type SendResult = { waId: string; /** Numéro retenu par WhatsApp : celui de ses réponses. */ phone: string | null } | { failure: 'refused' | 'uncertain'; code: number | null }

async function send(payload: Record<string, unknown>): Promise<SendResult> {
  const settings = whatsAppSettings()
  if (!settings) return { failure: 'refused', code: null }
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(settings.phoneNumberId)}/messages`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${settings.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
    })
    const body = await res.json().catch(() => null) as { messages?: { id?: unknown }[]; contacts?: { wa_id?: unknown }[]; error?: { code?: unknown } } | null
    if (!res.ok) {
      const code = typeof body?.error?.code === 'number' ? body.error.code : res.status
      console.error('[agent de contact] WhatsApp a refusé un message', res.status, code)
      return { failure: res.status >= 500 ? 'uncertain' : 'refused', code }
    }
    const id = body?.messages?.[0]?.id
    const wa = body?.contacts?.[0]?.wa_id
    return typeof id === 'string' && id ? { waId: id, phone: typeof wa === 'string' && /^\d{6,20}$/.test(wa) ? `+${wa}` : null } : { failure: 'uncertain', code: null }
  } catch (err) {
    console.error('[agent de contact] WhatsApp sans réponse', err instanceof Error ? err.name : 'erreur')
    return { failure: 'uncertain', code: null }
  }
}

export const sendWhatsAppText = (to: string, text: string) => send({ to, type: 'text', text: { body: text, preview_url: false } })

export function sendWhatsAppTemplate(to: string, values: string[]): Promise<SendResult> {
  const s = whatsAppSettings()
  return send({
    to, type: 'template',
    template: {
      name: s?.template, language: { code: s?.templateLang },
      components: [{ type: 'body', parameters: values.map(text => ({ type: 'text', text })) }],
    },
  })
}
