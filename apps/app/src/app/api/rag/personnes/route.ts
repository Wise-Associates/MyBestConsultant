import { AppwriteException } from 'node-appwrite'
import type { NextRequest } from 'next/server'
import { readBoundedBody } from '@/lib/http/read-bounded-body'
import { takeBurstSlot } from '@/lib/mbc-search/burst'
import { PersonSearchBody, nameTerms } from '@/lib/rag/person-search'
import { findPeople } from '@/lib/rag/person-search-store'
import { personSearchRefusal, ragJson as json } from '@/lib/rag/rag-auth'

// Identifiants des CV dont la personne porte un nom donné, pour l'assistant IA (ADR 0091, docs/api-rag.md). Lu avec
// `Authorization: Bearer $RAG_PERSONNES_TOKEN`. POST : un nom dans l'adresse resterait dans les journaux des serveurs.
// Ni la demande ni la réponse ne sont journalisées, et la réponse ne contient aucun nom.
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 2_000
/** Un recruteur envoie quelques questions par minute ; une organisation ne doit pas épuiser la limite de toutes. */
const SEARCHES_PER_MINUTE = { organisation: 20, total: 60 } as const
const recentSearches = new Map<string, number[]>()

function takeSearchSlot(organisationId: string, now: number): boolean {
  return takeBurstSlot(recentSearches, `organisation:${organisationId}`, now, SEARCHES_PER_MINUTE.organisation)
    && takeBurstSlot(recentSearches, 'total', now, SEARCHES_PER_MINUTE.total)
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // Corps illisible : refusé par le schéma, comme un corps vide.
    return null
  }
}

export async function POST(req: NextRequest) {
  const refusal = personSearchRefusal(req)
  if (refusal) return refusal
  const raw = await readBoundedBody(req, MAX_BODY_BYTES)
  const body = PersonSearchBody.safeParse(raw === null ? null : parsedJson(raw))
  if (!body.success) return json({ error: 'Demande invalide : { nom, organisationId, limite } attendus (docs/api-rag.md).' }, 400)
  if (!takeSearchSlot(body.data.organisationId, Date.now())) {
    console.warn('[rag] recherche par nom refusée : trop de demandes en une minute')
    return json({ error: 'Trop de demandes : réessayez dans une minute.' }, 429)
  }

  try {
    const found = await findPeople(body.data.organisationId, nameTerms(body.data.nom), body.data.limite)
    console.info(`[rag] recherche par nom : ${found.documents.length} CV`)
    return json(found)
  } catch (err) {
    // Le message d'Appwrite peut recopier la requête, donc le nom cherché : seuls son code et son type sont gardés.
    const cause = err instanceof AppwriteException ? `Appwrite ${err.code} ${err.type}` : err instanceof Error ? err.stack ?? err.message : String(err)
    console.error('[rag] recherche par nom impossible :', cause)
    return json({ error: 'Recherche par nom impossible pour le moment, réessayez plus tard.' }, 500)
  }
}
