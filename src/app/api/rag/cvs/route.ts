import { AppwriteException } from 'node-appwrite'
import { NextRequest, NextResponse } from 'next/server'
import { isCvClassificationsConfigured } from '@/lib/appwrite/cv-classifications'
import { hasBearerSecret } from '@/lib/cron-auth'
import { RAG_FORMAT_VERSION, parseRagPageParams } from '@/lib/rag/cv-rag'
import { RagCursorExpired, RagNothingToServe, loadCvRagPage } from '@/lib/rag/cv-rag-store'

// CV prêts pour un matching par recherche sémantique (RAG), ADR 0069 : base candidats et vivier de la plateforme, sans
// identité, par pages (`?curseur=<nextCursor>&limite=1..100`). Lu par un système de Wise Associates avec
// `Authorization: Bearer $RAG_API_TOKEN` (32 caractères au moins, propre à cette route : il ne donne accès à rien
// d'autre). Identifiants et curseurs dérivés de `RAG_ID_KEY`, que le lecteur n'a pas. Synchronisation complète :
// parcourir toutes les pages ; un CV absent du parcours est à retirer de l'index (compte supprimé, refus d'être contacté,
// CV remplacé pas encore reclassé).
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const MIN_SECRET = 32
let missingTokenLogged = false

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })

export async function GET(req: NextRequest) {
  const token = process.env.RAG_API_TOKEN
  const idKey = process.env.RAG_ID_KEY
  if (!token || token.length < MIN_SECRET) {
    // Variable absente : toute demande est refusée ; dit une fois dans le journal, sinon personne ne sait pourquoi.
    if (!missingTokenLogged) console.error('[rag] RAG_API_TOKEN absent ou trop court (32 caractères au moins) : API refusée')
    missingTokenLogged = true
  }
  if (!hasBearerSecret(req, token, MIN_SECRET)) return json({ error: 'Non autorisé' }, 401)
  // Un jeton partagé avec une autre intégration (dont Make, qui garde l'en-tête du webhook social dans son historique)
  // donnerait à celle-ci tous les CV ; la clé des identifiants doit rester inconnue du lecteur.
  const others = [
    process.env.CRON_SECRET, process.env.VEILLE_CONFIG_TOKEN, process.env.SCRAPER_STATUS_TOKEN, process.env.SOCIAL_WEBHOOK_SECRET,
    process.env.STRIPE_WEBHOOK_SECRET, process.env.MEILI_API_KEY, process.env.APPWRITE_API_KEY,
  ]
  if (others.includes(token) || !idKey || idKey.length < MIN_SECRET || idKey === token || others.includes(idKey)) {
    console.error('[rag] API refusée : RAG_ID_KEY absent ou trop court, ou un des deux secrets RAG identique à un autre (jeton, clé, l\'un l\'autre)')
    return json({ error: 'API RAG mal configurée.' }, 503)
  }
  if (!isCvClassificationsConfigured()) {
    return json({ error: 'Classification des CV désactivée (APPWRITE_COLLECTION_CV_CLASSIFICATIONS).' }, 503)
  }
  const params = parseRagPageParams(req.nextUrl.searchParams, idKey)
  if ('error' in params) return json({ error: params.error }, 400)

  try {
    const page = await loadCvRagPage(params, idKey)
    const excluded = Object.entries(page.excluded).map(([reason, n]) => `${reason} ${n}`).join(' · ')
    console.info(`[rag] page servie : ${page.documents.length} CV${excluded ? ` · non exposés : ${excluded}` : ''}`)
    // Identifiants de classifications (empreintes) : ni nom ni contenu de CV.
    if (page.anomalies.length) console.warn('[rag] CV retirés du parcours pour une donnée en défaut', page.anomalies.join(' '))
    return json({ formatVersion: RAG_FORMAT_VERSION, generatedAt: new Date().toISOString(), documents: page.documents, nextCursor: page.nextCursor })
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
    console.error(`[rag] page illisible${appwrite} · curseur ${params.cursor ?? 'début'} · limite ${params.limit} :`, err instanceof Error ? err.stack ?? err.message : String(err))
    return json({ error: 'CV illisibles pour le moment, réessayez plus tard (ne videz pas votre index).' }, 500)
  }
}
