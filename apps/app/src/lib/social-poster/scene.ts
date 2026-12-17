import 'server-only'
import type { PostImage } from '../social-content'
import type { PosterScene } from './poster'
import { sceneFailureReason, scenePrompt, sceneRetryWaitMs, sceneTimeoutMs } from './rules'

// Scène photo de l'affiche (ADR 0015), demandée à l'API d'images d'OpenAI avec la clé OpenAI de Config IA (ou
// OPENAI_API_KEY). Facultative : un échec (crédits, délai, modération) donne une affiche sans photo, jamais une
// publication bloquée. Claude ne génère pas d'images : il rédige les textes (lib/social.ts, generateCopy).

const OPENAI_IMAGES_URL = 'https://api.openai.com/v1/images/generations'
/** Le modèle qu'utilisait kie.ai ; OPENAI_IMAGE_MODEL permet d'en changer sans toucher au code. */
const DEFAULT_IMAGE_MODEL = 'gpt-image-2'
// Portrait, accepté par tous les modèles « gpt-image » : la photo remplit l'affiche (recadrage « cover ») et le panneau
// des textes en couvre la droite (poster.tsx). Avant le 2026-12-02 : 1536x1024, en haut de l'affiche.
const SCENE_SIZE = '1024x1536'
const MAX_SCENE_BYTES = 8 * 1024 * 1024

export type SceneResult = ({ ok: true } & PosterScene) | { ok: false; reason: string }

/** Type d'image d'après ses premiers octets (la réponse d'un service externe n'est pas fiable). */
export function sceneMime(bytes: Uint8Array): PosterScene['mime'] | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  return null
}

/**
 * Photo de la scène, finie avant `deadline` (échéance de la fonction, marge de l'envoi comprise : sceneTimeoutMs). Une
 * génération prend 30 à 90 s. Trop de demandes à la fois chez OpenAI : redemandée tant qu'il reste du temps.
 */
export async function generateScene(image: PostImage, deadline: number): Promise<SceneResult> {
  const { getLLMConfig } = await import('@/lib/ai/llm-config-store')
  const apiKey = (await getLLMConfig()).openaiApiKey || process.env.OPENAI_API_KEY || ''
  if (!apiKey) return { ok: false, reason: 'aucune clé OpenAI (Config IA ou OPENAI_API_KEY)' }
  for (;;) {
    const timeoutMs = sceneTimeoutMs(deadline, Date.now())
    if (timeoutMs === null) return { ok: false, reason: 'plus assez de temps pour la photo (la préparation a été longue)' }
    const result = await requestScene(image, apiKey, timeoutMs)
    if (result.ok) return result
    const wait = sceneRetryWaitMs(result.status, result.reason, result.retryAfter, deadline, Date.now())
    if (wait === null) return { ok: false, reason: result.reason }
    console.warn('[social] limite par minute d’OpenAI atteinte, photo redemandée dans', Math.round(wait / 1000), 's')
    await new Promise(resolve => setTimeout(resolve, wait))
  }
}

/** Un essai ; `status` : réponse HTTP d'OpenAI (0 : aucune). */
async function requestScene(
  image: PostImage, apiKey: string, timeoutMs: number,
): Promise<({ ok: true } & PosterScene) | { ok: false; reason: string; status: number; retryAfter: string | null }> {
  const failed = (reason: string, status = 0, retryAfter: string | null = null) => ({ ok: false as const, reason, status, retryAfter })
  let res: Response
  let body: string
  try {
    res = await fetch(OPENAI_IMAGES_URL, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.OPENAI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
        prompt: scenePrompt(image), size: SCENE_SIZE, quality: 'medium', n: 1, output_format: 'jpeg',
      }),
    })
    // Lu dans le même délai : une réponse qui s'interrompt en cours de route est un délai dépassé, pas une erreur interne.
    body = await res.text()
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    return failed(timedOut ? 'OpenAI n’a pas répondu à temps' : 'OpenAI injoignable')
  }
  if (!res.ok) return failed(sceneFailureReason(res.status, body, apiKey), res.status, res.headers.get('retry-after'))

  let b64 = ''
  try {
    const first = (JSON.parse(body) as { data?: { b64_json?: unknown }[] }).data?.[0]?.b64_json
    b64 = typeof first === 'string' ? first : ''
  } catch {
    // Réponse 200 mais pas du JSON : traitée comme une image absente ci-dessous.
  }
  const bytes = new Uint8Array(Buffer.from(b64, 'base64'))
  const mime = sceneMime(bytes)
  if (!mime || bytes.length > MAX_SCENE_BYTES) return failed('réponse d’OpenAI sans image exploitable')
  return { ok: true, bytes, mime }
}
