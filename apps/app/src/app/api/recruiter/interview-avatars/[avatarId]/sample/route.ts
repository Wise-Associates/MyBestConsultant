import { NextResponse, type NextRequest } from 'next/server'
import { isAvatarId, resolveAvatar, avatarSampleLine } from '@/lib/interview-avatars'
import { aiInterviewRecruiter } from '@/lib/interview-access'
import { takeRecruiterSpeechSlot } from '@/lib/interview-room-access'
import { synthesizeInterviewVoice, type VoiceProvider } from '@/lib/interview-voice'
import { TtlCache } from '@/lib/ttl-cache'

// « Écouter » du choix de l'avatar d'un entretien IA (ADR 0075) : la phrase d'exemple de l'avatar, lue par sa voix. Le
// recruteur ne choisit que l'avatar (liste fermée) : texte et voix viennent du catalogue, jamais de la demande. La voix
// est payante au caractère : recruteur dont la formule comprend les entretiens IA, adresse vérifiée, quotas des voix de
// l'organisation ; la phrase étant toujours la même, son MP3 est gardé 6 h par avatar et réécouté sans quota.

const SAMPLE_CACHE_MS = 6 * 3600_000
const samples = new TtlCache<{ audio: Buffer; provider: VoiceProvider }>(SAMPLE_CACHE_MS, 20)

export async function GET(req: NextRequest, { params }: { params: Promise<{ avatarId: string }> }) {
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return NextResponse.json({ error: 'Accès refusé' }, { status: 403 })

  const me = await aiInterviewRecruiter()
  if ('error' in me) return NextResponse.json({ error: me.error }, { status: 403 })
  if (!me.user.emailVerification) {
    return NextResponse.json({ error: 'Vérifiez votre adresse e-mail (lien reçu à l’inscription) pour écouter les voix.' }, { status: 403 })
  }
  const { avatarId } = await params
  if (!isAvatarId(avatarId)) return NextResponse.json({ error: 'Avatar inconnu' }, { status: 404 })
  const avatar = resolveAvatar(avatarId)

  try {
    let sample = samples.get(avatar.id, Date.now())
    if (!sample) {
      if (!(await takeRecruiterSpeechSlot(me.tenantId))) {
        return NextResponse.json({ error: 'Limite du jour des voix atteinte pour votre organisation : réessayez demain.' }, { status: 429 })
      }
      const voice = await synthesizeInterviewVoice(avatarSampleLine(avatar), avatar)
      if ('error' in voice) {
        console.error('[entretiens] exemple de voix indisponible', avatar.id, voice.error)
        return NextResponse.json({ error: 'Voix indisponible pour le moment' }, { status: 502 })
      }
      sample = voice
      samples.set(avatar.id, sample, Date.now())
    }
    return new NextResponse(new Uint8Array(sample.audio), {
      headers: {
        'Content-Type': 'audio/mpeg',
        // Pas gardé par le navigateur : une voix changée dans les réglages s'entend dès le redémarrage de l'application.
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        // Service qui a lu la phrase, comme la route de l'entretien : vérifier que la voix attendue est bien utilisée.
        'X-Voice-Provider': sample.provider,
      },
    })
  } catch (err) {
    console.error('[entretiens] exemple de voix en échec', avatar.id, err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Voix indisponible pour le moment' }, { status: 500 })
  }
}
