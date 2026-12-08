// Publication par l'API de Zernio (https://docs.zernio.com), voie de diffusion prioritaire (ADR 0064, 2026-11-30) :
// LinkedIn (page entreprise), Facebook (page), Instagram (compte professionnel) et X, un compte Zernio par réseau.
// Clé API : zernio.com → API keys, valable pour tout l'espace de travail. Remplace le pilote Instagram de la v1.

import type { Network } from './social-content'

const ZERNIO_API = 'https://zernio.com/api/v1'
// La publication immédiate (publishNow) est synchrone chez Zernio : elle attend la réponse du réseau.
const CREATE_TIMEOUT_MS = 45_000
const READ_TIMEOUT_MS = 15_000
const POLL_INTERVAL_MS = 4_000

/** Variable d'environnement qui donne le compte Zernio connecté de chaque réseau. */
export const ACCOUNT_ENV: Record<Network, string> = {
  linkedin: 'ZERNIO_LINKEDIN_ACCOUNT_ID', facebook: 'ZERNIO_FACEBOOK_ACCOUNT_ID', instagram: 'ZERNIO_INSTAGRAM_ACCOUNT_ID', x: 'ZERNIO_X_ACCOUNT_ID',
}
/**
 * Page entreprise LinkedIn où publier. Obligatoire : un compte LinkedIn connecté publie, sans elle, sur l'organisation
 * par défaut ou sur le profil personnel du membre (doc. Zernio, champ `organizationUrn`).
 */
export const LINKEDIN_ORGANIZATION_ENV = 'ZERNIO_LINKEDIN_ORGANIZATION_URN'
/** Page Facebook où publier ; vide : la page choisie à la connexion du compte. */
export const FACEBOOK_PAGE_ENV = 'ZERNIO_FACEBOOK_PAGE_ID'

/** Nom du réseau chez Zernio (champ `platform`) ; X y est « twitter ». */
const PLATFORM: Record<Network, string> = { linkedin: 'linkedin', facebook: 'facebook', instagram: 'instagram', x: 'twitter' }
const LABEL: Record<Network, string> = { linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram', x: 'X' }

export const isOrganizationUrn = (value: string) => /^urn:li:organization:\d+$/.test(value)

export interface ZernioTarget { network: Network; accountId: string; linkedinOrganizationUrn?: string; facebookPageId?: string }

export type ZernioResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** État d'un post chez Zernio, lu dans une réponse de création ou de lecture. */
export type ZernioOutcome =
  | { state: 'published'; url?: string }
  | { state: 'pending'; postId: string }
  | { state: 'failed'; error: string }
  /** Contenu identique déjà envoyé à ce compte dans les 24 h (refus 409) : son état est celui du post existant. */
  | { state: 'duplicate'; postId: string | null }

/**
 * Un post par réseau, publié tout de suite, avec le texte propre au réseau et l'affiche à son adresse publique (Zernio
 * la télécharge). Instagram : publication dans le fil quand `contentType` est absent.
 */
export function createPostBody(target: ZernioTarget, text: string, imageUrl: string) {
  const specific = target.network === 'linkedin' && target.linkedinOrganizationUrn ? { organizationUrn: target.linkedinOrganizationUrn }
    : target.network === 'facebook' && target.facebookPageId ? { pageId: target.facebookPageId }
      : undefined
  return {
    content: text, publishNow: true, mediaItems: [{ url: imageUrl, type: 'image' }],
    platforms: [{ platform: PLATFORM[target.network], accountId: target.accountId, ...(specific ? { platformSpecificData: specific } : {}) }],
  }
}

/**
 * Clé anti-doublon d'un envoi (24 h chez Zernio) : la même requête renvoyée après une coupure ne publie pas deux fois.
 * Le numéro d'essai la change à chaque « Relancer », sinon Zernio renverrait le résultat de l'essai précédent.
 */
export const idempotencyKey = (publicationId: string, network: Network, attempt: number) => `${publicationId}-${network}-${attempt}`.slice(0, 255)

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const httpsUrl = (v: unknown) => { try { const u = new URL(str(v)); return u.protocol === 'https:' ? u.toString() : undefined } catch { return undefined } }
const clip = (s: string) => s.slice(0, 160)

/** Message d'une réponse d'erreur de Zernio (enveloppe `error`, `code`, `details`). */
export function errorMessage(network: Network, httpStatus: number, body: unknown): string {
  const b = obj(body)
  const code = str(b.code)
  const text = str(b.error)
  if (httpStatus === 401) return 'Zernio a refusé la clé API (ZERNIO_API_KEY) : vérifiez-la sur zernio.com.'
  if (httpStatus === 402) return `Solde Zernio insuffisant pour publier sur ${LABEL[network]} : rechargez-le sur zernio.com.`
  if (code === 'ACCOUNT_DISCONNECTED') return `Compte ${LABEL[network]} déconnecté de Zernio : reconnectez-le sur zernio.com.`
  if (code === 'ACCOUNT_NOT_ENABLED_FOR_POSTING') return `Le compte ${LABEL[network]} n’est pas autorisé à publier chez Zernio : vérifiez-le sur zernio.com.`
  if (httpStatus === 403) return `Zernio refuse le compte ${LABEL[network]} (${ACCOUNT_ENV[network]}) : vérifiez qu’il appartient à l’espace de la clé API.`
  if (httpStatus === 404) return `Compte Zernio introuvable (${ACCOUNT_ENV[network]}).`
  if (httpStatus === 429) return 'Limite de requêtes de Zernio atteinte : relancez dans quelques minutes.'
  if (httpStatus === 503) return 'Zernio est momentanément indisponible : relancez plus tard.'
  if (text) return `Zernio : ${clip(text)}`
  return `Zernio a répondu par une erreur (HTTP ${httpStatus}).`
}

const PENDING = new Set(['pending', 'processing', 'publishing', 'uploading', 'scheduled'])

/**
 * État du post pour `network`, dans la réponse de création (201, ou 207 en cas d'échec) ou de lecture (`{ post }`).
 * La documentation nomme les champs de deux façons (platformPostUrl / publishedUrl, errorMessage / error) : les deux
 * sont lus. Un état inconnu n'est jamais pris pour une publication.
 */
export function readPost(network: Network, body: unknown): ZernioOutcome {
  const b = obj(body)
  const post = obj(b.post ?? b)
  const postId = str(post._id) || str(post.id)
  const entries = Array.isArray(post.platforms) ? post.platforms.map(obj) : []
  const entry = entries.find(e => e.platform === PLATFORM[network]) ?? (entries.length === 1 ? entries[0] : {})
  const result = (Array.isArray(b.platformResults) ? b.platformResults.map(obj) : []).find(r => r.platform === PLATFORM[network]) ?? {}
  const status = str(entry.status) || str(result.status) || str(post.status)
  const error = str(entry.errorMessage) || str(entry.error) || str(result.error) || str(b.error)
  if (status === 'published') return { state: 'published', url: httpsUrl(entry.platformPostUrl ?? entry.publishedUrl) }
  if (status === 'failed' || status === 'cancelled' || status === 'partial') {
    return { state: 'failed', error: error ? `Zernio : ${clip(error)}` : `Zernio : publication ${status === 'cancelled' ? 'annulée' : 'échouée'} sur ${LABEL[network]}.` }
  }
  if (PENDING.has(status) && postId) return { state: 'pending', postId }
  return { state: 'failed', error: 'Réponse de Zernio illisible (état du post inconnu) : vérifiez sur zernio.com avant de relancer.' }
}

/** Réponse à la création d'un post. */
export function readCreateResponse(network: Network, httpStatus: number, body: unknown): ZernioOutcome {
  const b = obj(body)
  if (httpStatus === 409) {
    if (str(b.code) === 'idempotency_conflict') return { state: 'failed', error: 'Envoi déjà en cours chez Zernio pour ce réseau : relancez dans une minute.' }
    const existing = str(obj(b.details).existingPostId) || str(b.existingPostId)
    return { state: 'duplicate', postId: existing || null }
  }
  if (httpStatus < 200 || httpStatus >= 300) return { state: 'failed', error: errorMessage(network, httpStatus, body) }
  return readPost(network, body)
}

/** Le compte configuré doit exister, être connecté et être un compte du réseau attendu ; renvoie son nom. */
export function readAccount(network: Network, httpStatus: number, body: unknown): ZernioResult<string> {
  if (httpStatus < 200 || httpStatus >= 300) return { ok: false, error: errorMessage(network, httpStatus, body) }
  const b = obj(body)
  const account = obj(b.account ?? b)
  const platform = str(account.platform)
  if (platform !== PLATFORM[network]) return { ok: false, error: `Le compte Zernio de ${ACCOUNT_ENV[network]} n’est pas un compte ${LABEL[network]} (${platform || 'réseau inconnu'}).` }
  if (account.isActive === false) return { ok: false, error: `Compte ${LABEL[network]} déconnecté de Zernio : reconnectez-le sur zernio.com.` }
  return { ok: true, value: str(account.displayName) || str(account.username) || str(account.name) }
}

type Reply = { status: number; body: unknown } | { error: string }

async function call(apiKey: string, path: string, init: RequestInit, timeoutMs: number, timeoutMessage: string): Promise<Reply> {
  try {
    const res = await fetch(`${ZERNIO_API}${path}`, {
      ...init, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    return { error: timeout ? timeoutMessage : 'Zernio est injoignable.' }
  }
}

const getPost = async (apiKey: string, network: Network, postId: string, timeoutMs: number): Promise<ZernioOutcome> => {
  const r = await call(apiKey, `/posts/${encodeURIComponent(postId)}`, { method: 'GET' }, timeoutMs, 'Zernio ne répond pas (délai dépassé).')
  if ('error' in r) return { state: 'failed', error: r.error }
  return r.status >= 200 && r.status < 300 ? readPost(network, r.body) : { state: 'failed', error: errorMessage(network, r.status, r.body) }
}

/**
 * Échéances d'un envoi : `finishBy`, heure à laquelle tout appel à Zernio doit être fini (il reste ensuite de quoi
 * enregistrer le résultat avant la fin de la fonction) ; `pollUntil`, heure au-delà de laquelle un post encore en cours
 * n'est plus relu.
 */
export interface ZernioTiming { finishBy: number; pollUntil: number }
/** Temps minimal pour envoyer un post : en dessous, le réseau n'est pas tenté (« relancez »), jamais laissé à moitié. */
const MIN_SEND_MS = 15_000

/**
 * Publie sur un réseau et attend l'état final (lecture du post toutes les 4 s) dans les échéances `timing` ; renvoie
 * l'adresse du post publié quand Zernio la donne. Contenu déjà envoyé dans les 24 h : l'état du post existant fait foi.
 */
export async function publishOnZernio(
  apiKey: string, target: ZernioTarget, text: string, imageUrl: string, key: string, timing: ZernioTiming,
): Promise<ZernioResult<string | undefined>> {
  const left = () => timing.finishBy - Date.now()
  if (left() < MIN_SEND_MS) return { ok: false, error: `Plus assez de temps pour publier sur ${LABEL[target.network]} : relancez la publication.` }
  const created = await call(apiKey, '/posts', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(createPostBody(target, text, imageUrl)) },
    Math.min(CREATE_TIMEOUT_MS, left()), 'Zernio ne répond pas (délai dépassé) : vérifiez sur zernio.com si le post existe avant de relancer.')
  if ('error' in created) return { ok: false, error: created.error }
  let outcome = readCreateResponse(target.network, created.status, created.body)
  const readTimeout = () => Math.max(1_000, Math.min(READ_TIMEOUT_MS, left()))
  let duplicate = false
  if (outcome.state === 'duplicate') {
    if (!outcome.postId || left() < 2_000) return { ok: false, error: 'Contenu identique déjà envoyé à ce compte dans les 24 h (Zernio) : vérifiez sur zernio.com.' }
    duplicate = true
    outcome = await getPost(apiKey, target.network, outcome.postId, readTimeout())
  }
  const pollEnd = Math.min(timing.pollUntil, timing.finishBy - 1_000)
  while (outcome.state === 'pending' && Date.now() + POLL_INTERVAL_MS < pollEnd) {
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS))
    outcome = await getPost(apiKey, target.network, outcome.postId, readTimeout())
  }
  if (outcome.state === 'published') return { ok: true, value: outcome.url }
  if (outcome.state === 'failed') {
    // Le même texte vers le même compte est refusé 24 h : un essai précédent en échec ne peut pas être renvoyé tel quel.
    return { ok: false, error: duplicate ? `${outcome.error} (post identique déjà envoyé : Zernio refuse de le renvoyer pendant 24 h)` : outcome.error }
  }
  // Une absence de confirmation n'est jamais une publication ; relancer est sans risque (contenu identique refusé 24 h).
  return { ok: false, error: `Publication ${LABEL[target.network]} pas encore confirmée par Zernio : vérifiez sur zernio.com avant de relancer.` }
}

/** Vérifie la clé et le compte du réseau sans rien publier ; renvoie le nom du compte. */
export async function checkZernioAccount(apiKey: string, network: Network, accountId: string): Promise<ZernioResult<string>> {
  const r = await call(apiKey, `/accounts/${encodeURIComponent(accountId)}`, { method: 'GET' }, READ_TIMEOUT_MS, 'Zernio ne répond pas (délai dépassé).')
  return 'error' in r ? { ok: false, error: r.error } : readAccount(network, r.status, r.body)
}
