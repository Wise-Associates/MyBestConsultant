import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { hasBearerSecret } from '@/lib/cron-auth'

// Accès aux routes /api/rag/* (ADR 0069, 0071) : un seul jeton, `RAG_API_TOKEN`, donné au système de matching RAG de
// Wise Associates. Les CV demandent en plus `RAG_ID_KEY` (curseurs chiffrés), gardée dans MBC. Seule la recherche par nom
// de l'assistant (/api/rag/personnes, ADR 0091) a son propre jeton, `RAG_PERSONNES_TOKEN` : le moteur de matching, qui a
// `RAG_API_TOKEN`, ne peut pas relier un nom à un CV, et l'assistant ne peut pas lire toute la base.

export const RAG_NO_STORE = { 'Cache-Control': 'no-store' }
const MIN_SECRET = 32
let missingTokenLogged = false
let missingPersonTokenLogged = false

export const ragJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: RAG_NO_STORE })

/** Secrets des autres intégrations, qu'aucun jeton de ces routes ne doit reprendre. */
const otherSecrets = () => [
  process.env.CRON_SECRET, process.env.VEILLE_CONFIG_TOKEN, process.env.SCRAPER_STATUS_TOKEN, process.env.SOCIAL_WEBHOOK_SECRET,
  process.env.STRIPE_WEBHOOK_SECRET, process.env.MEILI_API_KEY, process.env.APPWRITE_API_KEY,
]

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
  const others = [...otherSecrets(), process.env.RAG_PERSONNES_TOKEN]
  const badToken = others.includes(token) || token === idKey
  const badKey = requireIdKey && (!idKey || idKey.length < MIN_SECRET || others.includes(idKey))
  if (badToken || badKey) {
    console.error('[rag] API refusée : RAG_API_TOKEN égal à un autre secret, ou (CV) RAG_ID_KEY absent, trop court ou égal à un autre secret')
    return ragJson({ error: 'API RAG mal configurée.' }, 503)
  }
  return null
}

/** La recherche par nom est réglée : l'assistant peut l'annoncer. */
export const isPersonSearchConfigured = () => (process.env.RAG_PERSONNES_TOKEN?.length ?? 0) >= MIN_SECRET

/** Comme ragAccessRefusal, pour la recherche par nom et son propre jeton. */
export function personSearchRefusal(req: NextRequest): NextResponse | null {
  const token = process.env.RAG_PERSONNES_TOKEN
  if (!isPersonSearchConfigured() && !missingPersonTokenLogged) {
    console.error('[rag] RAG_PERSONNES_TOKEN absent ou trop court (32 caractères au moins) : recherche par nom refusée')
    missingPersonTokenLogged = true
  }
  if (!hasBearerSecret(req, token, MIN_SECRET)) return ragJson({ error: 'Non autorisé' }, 401)
  const others = [
    ...otherSecrets(), process.env.RAG_API_TOKEN, process.env.RAG_ID_KEY, process.env.ASSISTANT_API_TOKEN,
    process.env.MATCHING_API_KEY, process.env.MATCHING_API_OFFRES_KEY, process.env.MATCHING_SYNC_API_TOKEN,
  ]
  if (others.includes(token)) {
    console.error('[rag] recherche par nom refusée : RAG_PERSONNES_TOKEN égal à un autre secret')
    return ragJson({ error: 'Recherche par nom mal configurée.' }, 503)
  }
  return null
}
