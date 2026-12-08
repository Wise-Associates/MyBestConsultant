import { AppwriteException } from 'node-appwrite'
import type { NextRequest } from 'next/server'
import { OFFER_RAG_FORMAT_VERSION, parseOfferPageParams } from '@/lib/rag/offer-rag'
import { loadJobRagPage } from '@/lib/rag/offer-rag-store'
import { ragAccessRefusal, ragJson as json } from '@/lib/rag/rag-auth'
import { RagCursorExpired } from '@/lib/rag/rag-page'

// Offres publiques (actives et non expirées, toutes organisations : ce que montre la page /jobs) prêtes pour un matching
// par recherche sémantique (RAG), ADR 0071. Lu avec `Authorization: Bearer $RAG_API_TOKEN`, par pages
// (`?curseur=<nextCursor>&limite=1..100`) ; une page peut avoir moins d'offres que `limite` (offres expirées écartées),
// suivre `nextCursor` jusqu'à null. Synchronisation complète : une offre absente du parcours (désactivée, expirée,
// supprimée) est à retirer de l'index. Aucune offre publique : page vide (légitime, contrairement aux CV et aux AO).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const refusal = ragAccessRefusal(req, { requireIdKey: false })
  if (refusal) return refusal
  const params = parseOfferPageParams(req.nextUrl.searchParams)
  if ('error' in params) return json({ error: params.error }, 400)

  try {
    const page = await loadJobRagPage(params)
    console.info(`[rag] page servie : ${page.documents.length} offres`)
    return json({ formatVersion: OFFER_RAG_FORMAT_VERSION, generatedAt: new Date().toISOString(), documents: page.documents, nextCursor: page.nextCursor })
  } catch (err) {
    if (err instanceof RagCursorExpired) {
      console.warn('[rag] curseur expiré (offres) : le lecteur doit recommencer', params.cursor)
      return json({ error: 'Curseur expiré (offre supprimée entre deux pages) : recommencez la synchronisation depuis la première page.' }, 409)
    }
    const appwrite = err instanceof AppwriteException ? ` (Appwrite ${err.code} ${err.type})` : ''
    console.error(`[rag] page d'offres illisible${appwrite} · curseur ${params.cursor ?? 'début'} · limite ${params.limit} :`, err instanceof Error ? err.stack ?? err.message : String(err))
    return json({ error: 'Offres illisibles pour le moment, réessayez plus tard (ne videz pas votre index).' }, 500)
  }
}
