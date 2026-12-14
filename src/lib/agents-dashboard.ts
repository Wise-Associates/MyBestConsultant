import { createHmac } from 'crypto'

/**
 * Tableau de bord des agents IA de MBC, servi par le serveur Wise (dépôt Wise-Associates/wise-socials, ADR 0004 et
 * 0005) : analyses, plans, contenus, campagnes et publications. MBC ne garde aucune de ces données : son serveur signe
 * un lien court pour un administrateur connecté, et le serveur Wise vérifie la signature avec le même secret.
 *
 * Format du lien (identique à `server/src/domain/dashboard-token.ts` de wise-socials) :
 *   <base>/dashboard?t=<charge>.<signature>
 *   charge = base64url(JSON {aud: "dashboard", product, expiresAt (secondes)})
 *   signature = base64url(HMAC-SHA256(secret, "dashboard." + charge))
 * Le serveur Wise refuse un lien de plus de 12 heures ; le lien ne fait que lire, il ne valide ni ne publie rien.
 */
export const AGENTS_PRODUCT = 'mbc'
export const AGENTS_LINK_MINUTES = 60
const MIN_SECRET_LENGTH = 32

export type AgentsDashboardEnv = {
  WISE_AGENTS_URL?: string | undefined
  WISE_DASHBOARD_SECRET_MBC?: string | undefined
}

export type AgentsDashboardLink =
  | { ok: true; url: string; expiresAt: Date }
  | { ok: false; reason: 'not_configured' | 'invalid_url' | 'short_secret' }

/** Le lien du tableau de bord, ou la raison pour laquelle il ne peut pas être fait (affichée à l'administrateur). */
export function agentsDashboardLink(env: AgentsDashboardEnv, now: Date): AgentsDashboardLink {
  const base = env.WISE_AGENTS_URL?.trim()
  const secret = env.WISE_DASHBOARD_SECRET_MBC
  if (!base || !secret) return { ok: false, reason: 'not_configured' }
  if (secret.length < MIN_SECRET_LENGTH) return { ok: false, reason: 'short_secret' }
  const origin = serverOrigin(base)
  if (!origin) return { ok: false, reason: 'invalid_url' }
  const expiresAt = Math.floor(now.getTime() / 1000) + AGENTS_LINK_MINUTES * 60
  const payload = Buffer.from(JSON.stringify({ aud: 'dashboard', product: AGENTS_PRODUCT, expiresAt })).toString('base64url')
  const signature = createHmac('sha256', secret).update(`dashboard.${payload}`).digest('base64url')
  return { ok: true, url: `${origin}/dashboard?t=${payload}.${signature}`, expiresAt: new Date(expiresAt * 1000) }
}

/** https obligatoire, sauf le serveur Wise lancé sur le poste du développeur. Origine seule : pas de chemin. */
function serverOrigin(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) return null
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null
  return url.origin
}
