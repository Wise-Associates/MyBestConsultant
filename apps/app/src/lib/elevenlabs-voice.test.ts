import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_ELEVENLABS_MODEL, elevenLabsBody, elevenLabsConfig, elevenLabsErrorMessage, synthesizeWithElevenLabs, type ElevenLabsVoice,
} from './elevenlabs-voice'

const ID_A = 'AbCdEfGhIjKlMnOpQr01'
const ID_B = 'ZyXwVuTsRqPoNmLkJi02'
const voice: ElevenLabsVoice = { apiKey: 'cle-secrete', model: DEFAULT_ELEVENLABS_MODEL, voiceId: ID_A }

describe('réglages ElevenLabs (ADR 0094)', () => {
  it('n\'utilise ElevenLabs qu\'avec une clé', () => {
    assert.equal(elevenLabsConfig({}), null)
    assert.equal(elevenLabsConfig({ ELEVENLABS_API_KEY: '  ', ELEVENLABS_VOICES: `alex:${ID_A}` }), null)
  })

  it('lit une voix par avatar et signale les avatars qui n\'en ont pas', () => {
    const config = elevenLabsConfig({ ELEVENLABS_API_KEY: ' k ', ELEVENLABS_VOICES: ` alex : ${ID_A} , claire:${ID_B}, ` })
    assert.deepEqual(config, {
      apiKey: 'k', model: DEFAULT_ELEVENLABS_MODEL, voices: { alex: ID_A, claire: ID_B }, problems: ['sans voix ElevenLabs : thomas, lea, nadia'],
    })
    assert.equal(elevenLabsConfig({ ELEVENLABS_API_KEY: 'k', ELEVENLABS_MODEL: ' eleven_v4 ' })?.model, 'eleven_v4')
  })

  it('refuse un avatar inconnu ou un identifiant qui sortirait de l\'adresse appelée', () => {
    for (const entry of [`bob:${ID_A}`, 'alex', 'alex:', 'alex:../../v1/user', `alex:${ID_A}?x=1`, `alex:${ID_A}:${ID_B}`]) {
      const config = elevenLabsConfig({ ELEVENLABS_API_KEY: 'k', ELEVENLABS_VOICES: entry })
      assert.deepEqual(config?.voices, {}, entry)
      assert.match(config?.problems[0] ?? '', /^entrée illisible/, entry)
    }
  })
})

describe('demande à ElevenLabs', () => {
  it('ne laisse pas un texte entre crochets devenir une consigne de jeu', () => {
    assert.equal(JSON.parse(elevenLabsBody('Parlez-moi de [votre dernier poste].', 'eleven_v4')).text, 'Parlez-moi de votre dernier poste.')
  })

  it('n\'impose la langue qu\'aux modèles qui l\'acceptent', () => {
    assert.deepEqual(JSON.parse(elevenLabsBody('Bonjour', 'eleven_multilingual_v2')), { text: 'Bonjour', model_id: 'eleven_multilingual_v2' })
    assert.equal(JSON.parse(elevenLabsBody('Bonjour', 'eleven_v4')).language_code, 'fr')
  })

  it('résume un refus pour le journal, sans la clé et borné', () => {
    assert.equal(elevenLabsErrorMessage(402, { detail: { code: 'insufficient_credits', message: 'No credits' } }, 'k-1'), 'ElevenLabs 402 : insufficient_credits, No credits')
    assert.equal(elevenLabsErrorMessage(422, { detail: [{ loc: ['body'], msg: 'x' }] }, 'k-1'), 'ElevenLabs 422')
    assert.equal(elevenLabsErrorMessage(503, null, 'k-1'), 'ElevenLabs 503')
    const long = elevenLabsErrorMessage(401, { detail: { message: `cle-secrete ${'x'.repeat(1000)}` } }, 'cle-secrete')
    assert.ok(!long.includes('cle-secrete') && long.length < 240)
  })
})

describe('appel d\'ElevenLabs', () => {
  const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x44])
  const ok = () => new Response(new Uint8Array(mp3), { headers: { 'content-type': 'audio/mpeg' } })
  const refusal = (status: number, code: string) => Response.json({ detail: { code } }, { status })

  /** Faux service : rend `responses` dans l'ordre et note les demandes et les attentes. */
  function fake(...responses: Response[]) {
    const calls: { url: string; init: RequestInit }[] = []
    const waits: number[] = []
    const deps = {
      fetch: (async (url: unknown, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} })
        const next = responses.shift()
        if (!next) throw new Error('appel inattendu')
        return next
      }) as typeof fetch,
      sleep: async (ms: number) => { waits.push(ms) },
    }
    return { calls, waits, deps }
  }

  it('demande un MP3 avec la voix choisie, la clé en en-tête seulement', async () => {
    const { calls, deps } = fake(ok())
    assert.deepEqual(await synthesizeWithElevenLabs('Bonjour', voice, deps), mp3)
    assert.equal(calls[0].url, `https://api.elevenlabs.io/v1/text-to-speech/${ID_A}?output_format=mp3_44100_128`)
    assert.equal(new Headers(calls[0].init.headers).get('xi-api-key'), 'cle-secrete')
    assert.ok(!String(calls[0].init.body).includes('cle-secrete'))
  })

  it('réessaie une fois quand le service est saturé, pour garder la même voix', async () => {
    const busy = fake(refusal(429, 'concurrent_limit_exceeded'), ok())
    assert.deepEqual(await synthesizeWithElevenLabs('Bonjour', voice, busy.deps), mp3)
    assert.equal(busy.waits.length, 1)

    const still = fake(refusal(429, 'system_busy'), refusal(429, 'system_busy'))
    await assert.rejects(synthesizeWithElevenLabs('Bonjour', voice, still.deps), /ElevenLabs 429 : system_busy/)
    assert.equal(still.calls.length, 2)
  })

  it('ne réessaie pas un refus qui ne passera pas : clé, crédits, voix retirée', async () => {
    for (const [status, code] of [[401, 'invalid_api_key'], [402, 'insufficient_credits'], [404, 'voice_not_found']] as const) {
      const { calls, deps } = fake(refusal(status, code))
      await assert.rejects(synthesizeWithElevenLabs('Bonjour', voice, deps), new RegExp(`${status} : ${code}`))
      assert.equal(calls.length, 1, code)
    }
  })

  it('refuse une réponse sans audio', async () => {
    await assert.rejects(synthesizeWithElevenLabs('Bonjour', voice, fake(new Response(new Uint8Array(0))).deps), /sans audio/)
    await assert.rejects(synthesizeWithElevenLabs('Bonjour', voice, fake(Response.json({ ok: true })).deps), /sans audio/)
  })
})
