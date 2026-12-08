import { AppwriteException } from 'node-appwrite'
import type { NextRequest } from 'next/server'
import { OFFER_RAG_FORMAT_VERSION, parseOfferPageParams } from '@/lib/rag/offer-rag'
import { loadAoRagPage } from '@/lib/rag/offer-rag-store'
import { ragAccessRefusal, ragJson as json } from '@/lib/rag/rag-auth'
import { RagCursorExpired, RagNothingToServe } from '@/lib/rag/rag-page'

// Appels d'offres reçus par toutes les organisations, prêts pour un matching par recherche sémantique (RAG), ADR 0071 :
// client nommé, coordonnées et noms des personnes retirés, tous les statuts avec statut et date limite. Chaque AO porte
// son organisation (`organisationId`) : le lecteur ne montre à une organisation que ses AO. Lu avec
// `Authorization: Bearer $RAG_API_TOKEN`, par pages (`?curseur=<nextCursor>&limite=1..100`). Synchronisation complète :
// un AO absent du parcours est à retirer de l'index (supprimé, purgé après 365 jours).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const refusal = ragAccessRefusal(req, { requireIdKey: false })
  if (refusal) return refusal
  const params = parseOfferPageParams(req.nextUrl.searchParams)
  if ('error' in params) return json({ error: params.error }, 400)

  try {
    const page = await loadAoRagPage(params)
    console.info(`[rag] page servie : ${page.documents.length} AO`)
    // Identifiants d'AO seulement : ni client ni contenu.
    if (page.anomalies.length) console.warn('[rag] AO retirés du parcours pour une donnée en défaut', page.anomalies.join(' '))
    return json({ formatVersion: OFFER_RAG_FORMAT_VERSION, generatedAt: new Date().toISOString(), documents: page.documents, nextCursor: page.nextCursor })
  } catch (err) {
    if (err instanceof RagCursorExpired) {
      console.warn('[rag] curseur expiré (AO) : le lecteur doit recommencer', params.cursor)
      return json({ error: 'Curseur expiré (AO supprimé entre deux pages) : recommencez la synchronisation depuis la première page.' }, 409)
    }
    if (err instanceof RagNothingToServe) {
      console.error('[rag] aucun appel d\'offres : collection vide ou mauvais projet (APPWRITE_COLLECTION_AO_OFFERS)')
      return json({ error: 'Aucun appel d\'offres disponible : ne videz pas votre index, réessayez plus tard.' }, 503)
    }
    const appwrite = err instanceof AppwriteException ? ` (Appwrite ${err.code} ${err.type})` : ''
    console.error(`[rag] page d'AO illisible${appwrite} · curseur ${params.cursor ?? 'début'} · limite ${params.limit} :`, err instanceof Error ? err.stack ?? err.message : String(err))
    return json({ error: 'Appels d\'offres illisibles pour le moment, réessayez plus tard (ne videz pas votre index).' }, 500)
  }
}
