import { NextResponse, type NextRequest } from 'next/server'
import { runTurn, type AssistantErrorCode, type TurnResult } from '@/assistant/core/turn'
import { guardAssistant } from '@/lib/assistant/guard'
import { createAssistantHost } from '@/lib/assistant/host'
import { readBoundedBody } from '@/lib/http/read-bounded-body'

// Message envoyé à l'assistant IA (espaces candidat et recruteur). Une route et non une Server Action : le navigateur
// exécute les Server Actions une par une, et une réponse, qui peut prendre deux minutes (ADR 0086), retiendrait toutes
// les autres actions de la page. L'utilisateur, sa conversation, sa saisie et ses quotas sont vérifiés par runTurn.

/** Délai de l'API de l'assistant (ASSISTANT_API_TIMEOUT_MS), plus la lecture et l'enregistrement de la conversation. */
export const maxDuration = 180

/** Un message de 2 000 caractères, chacun sur 6 octets au plus en JSON (« \u00e9 »), et l'identifiant de la conversation. */
const MAX_BODY_BYTES = 16_000

const STATUS: Record<AssistantErrorCode, number> = {
  unauthorized: 401, invalid: 400, not_found: 404, quota: 429, unavailable: 503, refused: 409,
}

const reply = (result: TurnResult) =>
  NextResponse.json(result, { status: result.ok ? 200 : STATUS[result.code], headers: { 'Cache-Control': 'no-store' } })

export async function POST(req: NextRequest) {
  // Un POST qui coûte des appels d'IA : refusé s'il vient d'une page d'un autre site. Les vieux navigateurs n'envoient pas
  // Sec-Fetch-Site ; leur cookie de session (SameSite=Lax) ne part pas non plus d'un autre site.
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return NextResponse.json({ error: 'Accès refusé' }, { status: 403 })

  return reply(await guardAssistant('envoi', 'Votre message n’a pas pu être traité. Réessayez dans quelques minutes.', async () => {
    const raw = await readBoundedBody(req, MAX_BODY_BYTES)
    let input: unknown = null
    try {
      input = raw === null ? null : JSON.parse(raw)
    } catch {
      // Corps illisible : refusé par runTurn comme une saisie invalide.
    }
    return runTurn(createAssistantHost(), input, new Date())
  }))
}
