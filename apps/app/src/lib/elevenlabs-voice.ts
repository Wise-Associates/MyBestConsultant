// Voix ElevenLabs des avatars de l'entretien vocal (/interview/<id>/v2, ADR 0094), par fetch, sans SDK. Réglages lus dans
// l'environnement et appel aux dépendances injectées, testés dans elevenlabs-voice.test.ts ; ordre des voix et relais :
// interview-voice.ts (serveur seulement, la clé ne quitte jamais le serveur).

import { AVATAR_IDS, isAvatarId, type AvatarId } from '@/lib/interview-avatars'

const TTS_URL = 'https://api.elevenlabs.io/v1/text-to-speech'
/** Lecture posée et régulière, en français ; la langue est reconnue dans le texte. Autre modèle : ELEVENLABS_MODEL. */
export const DEFAULT_ELEVENLABS_MODEL = 'eleven_multilingual_v2'
// La toute première phrase d'une voix prend 7 à 9 s chez ElevenLabs, les suivantes environ 1 s (mesuré le 2026-12-30). Le
// navigateur attend 20 s : ce délai laisse encore à la voix de Google le temps de prendre le relais.
const TIMEOUT_MS = 12_000
const BUSY_RETRY_DELAY_MS = 1_000

export interface ElevenLabsConfig {
  apiKey: string
  model: string
  /** Identifiant de la voix de chaque avatar. Un avatar sans voix garde sa voix Google. */
  voices: Partial<Record<AvatarId, string>>
  /** Erreurs de réglage, pour le journal : un avatar sans voix ne doit pas passer inaperçu. */
  problems: string[]
}

/**
 * Réglages lus dans `env` ; null sans clé (ElevenLabs n'est pas utilisé). ELEVENLABS_VOICES : « alex:<id>,claire:<id> ».
 * Aucune voix par défaut dans le code : les voix sont celles ajoutées au compte ElevenLabs, et leur auteur peut les retirer.
 */
export function elevenLabsConfig(env: Record<string, string | undefined>): ElevenLabsConfig | null {
  const apiKey = env.ELEVENLABS_API_KEY?.trim()
  if (!apiKey) return null
  const voices: ElevenLabsConfig['voices'] = {}
  const problems: string[] = []
  for (const entry of (env.ELEVENLABS_VOICES ?? '').split(',').map(part => part.trim()).filter(Boolean)) {
    const [avatar, voiceId, ...rest] = entry.split(':').map(part => part.trim())
    // L'identifiant entre dans l'adresse appelée : lettres et chiffres seulement.
    if (rest.length > 0 || !isAvatarId(avatar) || !/^[A-Za-z0-9]{8,64}$/.test(voiceId ?? '')) problems.push(`entrée illisible « ${entry.slice(0, 80)} »`)
    else voices[avatar] = voiceId
  }
  const missing = AVATAR_IDS.filter(id => !voices[id])
  if (missing.length > 0) problems.push(`sans voix ElevenLabs : ${missing.join(', ')}`)
  return { apiKey, model: env.ELEVENLABS_MODEL?.trim() || DEFAULT_ELEVENLABS_MODEL, voices, problems }
}

export interface ElevenLabsVoice { apiKey: string; model: string; voiceId: string }

/**
 * Corps de la demande. Ni stabilité ni style : ceux réglés sur la voix dans ElevenLabs s'appliquent. Les modèles récents
 * lisent un texte entre crochets comme une consigne de jeu (« [rire] ») : une question du recruteur n'en est jamais une.
 */
export function elevenLabsBody(text: string, model: string): string {
  return JSON.stringify({
    text: text.replace(/[[\]]/g, ''),
    model_id: model,
    // Sans effet sur les modèles « multilingual », qui refusent ce champ ; évite ailleurs une lecture à l'anglaise.
    ...(model.includes('multilingual') ? {} : { language_code: 'fr' }),
  })
}

/** Cause d'un refus pour le journal : code HTTP, code d'erreur et message borné, jamais le texte envoyé ni la clé. */
export function elevenLabsErrorMessage(status: number, body: unknown, apiKey: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail
  const { code, message } = (typeof detail === 'object' && detail !== null ? detail : {}) as { code?: unknown; message?: unknown }
  const parts = [code, message].filter((part): part is string => typeof part === 'string' && part !== '')
  return `ElevenLabs ${status}${parts.length > 0 ? ` : ${parts.join(', ').replaceAll(apiKey, '[clé]').slice(0, 200)}` : ''}`
}

interface Deps { fetch: typeof fetch; sleep: (ms: number) => Promise<void> }
const realDeps: Deps = { fetch: (...args) => fetch(...args), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)) }

/** MP3 de `text`. Lève une erreur sans donnée personnelle quand ElevenLabs refuse, ne répond pas ou ne rend pas d'audio. */
export async function synthesizeWithElevenLabs(text: string, voice: ElevenLabsVoice, deps: Deps = realDeps): Promise<Buffer> {
  const request = () => deps.fetch(`${TTS_URL}/${voice.voiceId}?output_format=mp3_44100_128`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'xi-api-key': voice.apiKey, 'Content-Type': 'application/json' },
    body: elevenLabsBody(text, voice.model),
  })
  let res = await request()
  if (res.status === 429) {
    // Trop de voix demandées en même temps (chaque formule a sa limite) ou service saturé, sans rapport avec les crédits
    // (402) : un second essai, pour ne pas changer de voix au milieu d'un entretien.
    await deps.sleep(BUSY_RETRY_DELAY_MS)
    res = await request()
  }
  if (!res.ok) throw new Error(elevenLabsErrorMessage(res.status, await res.json().catch(() => null), voice.apiKey))
  const audio = Buffer.from(await res.arrayBuffer())
  if (audio.length === 0 || res.headers.get('content-type')?.includes('json')) throw new Error('ElevenLabs : réponse sans audio')
  return audio
}
