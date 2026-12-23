import { AppwriteException } from 'node-appwrite'
import type { NextRequest } from 'next/server'
import { isCvClassificationsConfigured } from '@/lib/appwrite/cv-classifications'
import { CV_RAG_FIELDS, RAG_FORMAT_VERSION, parseRagPageParams } from '@/lib/rag/cv-rag'
import { loadCvRagPage } from '@/lib/rag/cv-rag-store'
import { ragAccessRefusal, ragJson as json } from '@/lib/rag/rag-auth'
import { filtersForLog, parseRagFilters } from '@/lib/rag/rag-filter'
import { RagCursorExpired, RagNothingToServe } from '@/lib/rag/rag-page'

// CV prêts pour un matching par recherche sémantique (RAG), ADR 0069 : base candidats et CV de tous les viviers (chacun
// avec son organisation, addendum du 2026-12-11), sans identité, par pages (`?curseur=<nextCursor>&limite=1..100`). Lu par un système de Wise Associates avec
// `Authorization: Bearer $RAG_API_TOKEN` (32 caractères au moins, propre aux routes /api/rag : CV, AO et offres,
// ADR 0071). `id` : identifiant du CV dans MBC ; `url` : ouvre son fichier à qui en a le droit (/cv/<kind>/<id>). Curseurs
// chiffrés avec `RAG_ID_KEY`, que le lecteur n'a pas. Synchronisation complète :
// parcourir toutes les pages ; un CV absent du parcours est à retirer de l'index (compte supprimé, refus d'être contacté,
// CV remplacé pas encore reclassé).
// Filtres (ADR 0082, docs/api-rag.md) : chaque champ renvoyé, par son chemin (`?metadata.city=Paris`) ;
// la réponse porte alors `filtered: true` et ne sert plus à synchroniser un index.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const refusal = ragAccessRefusal(req, { requireIdKey: true })
  if (refusal) return refusal
  const idKey = process.env.RAG_ID_KEY as string // vérifiée par ragAccessRefusal
  if (!isCvClassificationsConfigured()) {
    return json({ error: 'Classification des CV désactivée (APPWRITE_COLLECTION_CV_CLASSIFICATIONS).' }, 503)
  }
  const params = parseRagPageParams(req.nextUrl.searchParams, idKey)
  if ('error' in params) return json({ error: params.error }, 400)
  const parsed = parseRagFilters(req.nextUrl.searchParams, CV_RAG_FIELDS)
  if ('error' in parsed) return json({ error: parsed.error }, 400)
  const { filters } = parsed
  const filteredBy = filtersForLog(filters)

  try {
    const page = await loadCvRagPage({ ...params, filters }, idKey)
    const excluded = Object.entries(page.excluded).map(([reason, n]) => `${reason} ${n}`).join(' · ')
    console.info(`[rag] page servie : ${page.documents.length} CV${excluded ? ` · non exposés : ${excluded}` : ''}${filteredBy}`)
    // Identifiants de classifications (empreintes) : ni nom ni contenu de CV.
    if (page.anomalies.length) console.warn('[rag] CV retirés du parcours pour une donnée en défaut', page.anomalies.join(' '))
    return json({ formatVersion: RAG_FORMAT_VERSION, generatedAt: new Date().toISOString(), filtered: filters.length > 0, documents: page.documents, nextCursor: page.nextCursor })
  } catch (err) {
    if (err instanceof RagCursorExpired) {
      console.warn('[rag] curseur expiré : le lecteur doit recommencer', params.cursor)
      return json({ error: 'Curseur expiré (CV supprimé entre deux pages) : recommencez la synchronisation depuis la première page.' }, 409)
    }
    if (err instanceof RagNothingToServe) {
      console.error('[rag] aucune classification de CV : collection vide ou mauvais projet (APPWRITE_COLLECTION_CV_CLASSIFICATIONS)')
      return json({ error: 'Aucun CV disponible : ne videz pas votre index, réessayez plus tard.' }, 503)
    }
    const appwrite = err instanceof AppwriteException ? ` (Appwrite ${err.code} ${err.type})` : ''
    console.error(`[rag] page illisible${appwrite} · curseur ${params.cursor ?? 'début'} · limite ${params.limit}${filteredBy} :`, err instanceof Error ? err.stack ?? err.message : String(err))
    return json({ error: 'CV illisibles pour le moment, réessayez plus tard (ne videz pas votre index).' }, 500)
  }
}
