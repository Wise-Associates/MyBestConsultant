import { AppwriteException } from 'node-appwrite'
import type { NextRequest } from 'next/server'
import { AO_RAG_FIELDS, OFFER_RAG_FORMAT_VERSION, parseOfferPageParams } from '@/lib/rag/offer-rag'
import { loadAoRagPage } from '@/lib/rag/offer-rag-store'
import { ragAccessRefusal, ragJson as json } from '@/lib/rag/rag-auth'
import { filtersForLog, parseRagFilters } from '@/lib/rag/rag-filter'
import { RagCursorExpired, RagNothingToServe } from '@/lib/rag/rag-page'

// Appels d'offres reçus par toutes les organisations, prêts pour un matching par recherche sémantique (RAG), ADR 0071 :
// client nommé, coordonnées et noms des personnes retirés, tous les statuts avec statut et date limite. Chaque AO porte
// son organisation (`organisationId`) : le lecteur ne montre à une organisation que ses AO. Lu avec
// `Authorization: Bearer $RAG_API_TOKEN`, par pages (`?curseur=<nextCursor>&limite=1..100`). Synchronisation complète :
// un AO absent du parcours est à retirer de l'index (supprimé, purgé après 365 jours).
// Filtres (ADR 0082, docs/api-rag.md) : chaque champ renvoyé, par son chemin (`?metadata.client__contains=banque`) ;
// la réponse porte alors `filtered: true` et ne sert plus à synchroniser un index.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const refusal = ragAccessRefusal(req, { requireIdKey: false })
  if (refusal) return refusal
  const params = parseOfferPageParams(req.nextUrl.searchParams)
  if ('error' in params) return json({ error: params.error }, 400)
  const parsed = parseRagFilters(req.nextUrl.searchParams, AO_RAG_FIELDS)
  if ('error' in parsed) return json({ error: parsed.error }, 400)
  const { filters } = parsed
  const filteredBy = filtersForLog(filters)

  try {
    const page = await loadAoRagPage({ ...params, filters })
    console.info(`[rag] page servie : ${page.documents.length} AO${filteredBy}`)
    // Identifiants d'AO seulement : ni client ni contenu.
    if (page.anomalies.length) console.warn('[rag] AO retirés du parcours pour une donnée en défaut', page.anomalies.join(' '))
    return json({ formatVersion: OFFER_RAG_FORMAT_VERSION, generatedAt: new Date().toISOString(), filtered: filters.length > 0, documents: page.documents, nextCursor: page.nextCursor })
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
    console.error(`[rag] page d'AO illisible${appwrite} · curseur ${params.cursor ?? 'début'} · limite ${params.limit}${filteredBy} :`, err instanceof Error ? err.stack ?? err.message : String(err))
    return json({ error: 'Appels d\'offres illisibles pour le moment, réessayez plus tard (ne videz pas votre index).' }, 500)
  }
}
