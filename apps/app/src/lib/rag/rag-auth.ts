import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { hasBearerSecret } from '@/lib/cron-auth'

// Accès aux routes /api/rag/* (ADR 0069, 0071) : un seul jeton, `RAG_API_TOKEN`, donné au système de matching RAG de
// Wise Associates. Les CV demandent en plus `RAG_ID_KEY` (identifiants et curseurs opaques), gardée dans MBC.

export const RAG_NO_STORE = { 'Cache-Control': 'no-store' }
const MIN_SECRET = 32
let missingTokenLogged = false

export const ragJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: RAG_NO_STORE })

/**
 * Réponse de refus (401 jeton, 503 configuration), ou null si la demande peut être servie. Un jeton partagé avec une
 * autre intégration (dont Make, qui garde l'en-tête du webhook social dans son historique) donnerait à celle-ci toutes ces
 * données : refusé ; `requireIdKey` (CV) : `RAG_ID_KEY` présente, assez longue, différente du jeton et des autres secrets.
 */
export function ragAccessRefusal(req: NextRequest, { requireIdKey }: { requireIdKey: boolean }): NextResponse | null {
  const token = process.env.RAG_API_TOKEN
  if (!token || token.length < MIN_SECRET) {
    // Variable absente : toute demande est refusée ; dit une fois dans le journal, sinon personne ne sait pourquoi.
    if (!missingTokenLogged) console.error('[rag] RAG_API_TOKEN absent ou trop court (32 caractères au moins) : API refusée')
    missingTokenLogged = true
  }
  if (!hasBearerSecret(req, token, MIN_SECRET)) return ragJson({ error: 'Non autorisé' }, 401)
  const idKey = process.env.RAG_ID_KEY
  const others = [
    process.env.CRON_SECRET, process.env.VEILLE_CONFIG_TOKEN, process.env.SCRAPER_STATUS_TOKEN, process.env.SOCIAL_WEBHOOK_SECRET,
    process.env.STRIPE_WEBHOOK_SECRET, process.env.MEILI_API_KEY, process.env.APPWRITE_API_KEY,
  ]
  const badToken = others.includes(token) || token === idKey
  const badKey = requireIdKey && (!idKey || idKey.length < MIN_SECRET || others.includes(idKey))
  if (badToken || badKey) {
    console.error('[rag] API refusée : RAG_API_TOKEN égal à un autre secret, ou (CV) RAG_ID_KEY absent, trop court ou égal à un autre secret')
    return ragJson({ error: 'API RAG mal configurée.' }, 503)
  }
  return null
}
