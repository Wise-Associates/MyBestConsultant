import 'server-only'
import {
  GOOGLE_TTS_URL, audioOfGoogleResponse, googleErrorMessage, googleFailureAllowsFallback, googleSynthesizeBody, googleVoiceSettings,
  type GoogleVoiceSettings,
} from '@/lib/interview-voice-rules'
import { avatarGoogleVoice, openAiVoiceFor, type InterviewAvatar } from '@/lib/interview-avatars'
import { elevenLabsConfig, synthesizeWithElevenLabs } from '@/lib/elevenlabs-voice'

// Voix de l'avatar dans l'entretien vocal (/interview/<id>/v2, ADR 0052, 0075, 0094) : ElevenLabs si ELEVENLABS_API_KEY est
// définie et que l'avatar a une voix dans ELEVENLABS_VOICES ; sinon ou en cas d'échec Google Cloud Text-to-Speech avec la
// voix de l'avatar si GOOGLE_TTS_API_KEY est définie, puis une voix d'OpenAI du même genre ; tout en échec, le navigateur
// lit avec sa propre voix (du même genre si possible). La voix gratuite de Microsoft Edge (salle actuelle) n'est plus
// essayée ici : son service refuse les connexions (403), ce qui ajoutait environ une seconde avant chaque question.

const GOOGLE_TIMEOUT_MS = 10_000
const OPENAI_TIMEOUT_MS = 15_000

export type VoiceProvider = 'elevenlabs' | 'google' | 'openai'

// Réglages ElevenLabs incomplets : signalés une fois par démarrage, pas à chaque phrase.
let elevenLabsProblemsLogged = false

/** Refus de Google, avec son code HTTP (null : pas de réponse, délai ou réseau). */
class GoogleVoiceError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message)
  }
}

/** MP3 de `text` et le service qui l'a produit, ou la cause de l'échec de tous (pour le journal ; jamais le texte). */
export async function synthesizeInterviewVoice(
  text: string,
  avatar: InterviewAvatar,
): Promise<{ audio: Buffer; provider: VoiceProvider } | { error: string }> {
  const tried: string[] = []
  const elevenLabs = elevenLabsConfig(process.env)
  if (elevenLabs && elevenLabs.problems.length > 0 && !elevenLabsProblemsLogged) {
    elevenLabsProblemsLogged = true
    console.error('[entretien] ELEVENLABS_VOICES à compléter :', elevenLabs.problems.join(' ; '))
  }
  const voiceId = elevenLabs?.voices[avatar.id]
  if (elevenLabs && voiceId) {
    try {
      return { audio: await synthesizeWithElevenLabs(text, { apiKey: elevenLabs.apiKey, model: elevenLabs.model, voiceId }), provider: 'elevenlabs' }
    } catch (err) {
      // Relais aussi quand les crédits du mois sont épuisés : cas ordinaire d'une formule prépayée, qui ne doit pas donner
      // la voix du navigateur au candidat. La dépense reste bornée par les quotas des voix (takeSpeechSlot).
      tried.push('ElevenLabs')
      console.error('[entretien] voix ElevenLabs indisponible, autre voix à la place :', avatar.id, err instanceof Error ? err.message : String(err))
    }
  }
  const google = googleVoiceSettings(process.env, avatarGoogleVoice(avatar, process.env))
  if (google) {
    tried.push('Google')
    try {
      return { audio: await synthesizeWithGoogle(text, google), provider: 'google' }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      if (!googleFailureAllowsFallback(err instanceof GoogleVoiceError ? err.status : null)) return { error: reason }
      // Journalisé même si OpenAI prend le relais : sinon une clé refusée ou une voix inconnue passerait inaperçue.
      console.error('[entretien] voix Google indisponible, voix d\'OpenAI à la place :', reason)
    }
  }
  try {
    return { audio: await synthesizeWithOpenAI(text, openAiVoiceFor(avatar.gender)), provider: 'openai' }
  } catch (err) {
    return { error: `${[...tried, 'OpenAI'].join(' puis ')} : ${err instanceof Error ? err.message : String(err)}` }
  }
}

async function synthesizeWithGoogle(text: string, settings: GoogleVoiceSettings): Promise<Buffer> {
  const res = await fetch(GOOGLE_TTS_URL, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    headers: { 'X-Goog-Api-Key': settings.apiKey, 'Content-Type': 'application/json; charset=utf-8' },
    body: googleSynthesizeBody(text, settings),
  })
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) throw new GoogleVoiceError(googleErrorMessage(res.status, body), res.status)
  const audio = audioOfGoogleResponse(body)
  if (!audio) throw new GoogleVoiceError('Google Text-to-Speech : réponse sans audio', res.status)
  return audio
}

/** tts-1 ; pour Alex « onyx », la voix du relais de la salle actuelle (generateInterviewSpeech). */
async function synthesizeWithOpenAI(text: string, voice: 'onyx' | 'nova'): Promise<Buffer> {
  const { getRecentLLMConfig } = await import('@/lib/ai/llm-config-store')
  const apiKey = (await getRecentLLMConfig()).openaiApiKey || process.env.OPENAI_API_KEY || ''
  if (!apiKey) throw new Error('aucune clé OpenAI (Config IA ou OPENAI_API_KEY)')
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'tts-1', voice, input: text, response_format: 'mp3', speed: 1.1 }),
  })
  if (!res.ok) {
    if (res.status === 401) throw new Error('clé OpenAI refusée (Config IA)')
    const body = await res.json().catch(() => null) as { error?: { message?: unknown } } | null
    const message = typeof body?.error?.message === 'string' ? body.error.message : ''
    // OpenAI recopie parfois une partie de la clé dans son message : elle ne doit pas finir dans le journal.
    throw new Error(`${res.status}${message ? ` : ${message.replaceAll(apiKey, '[clé]').slice(0, 200)}` : ''}`)
  }
  return Buffer.from(await res.arrayBuffer())
}
