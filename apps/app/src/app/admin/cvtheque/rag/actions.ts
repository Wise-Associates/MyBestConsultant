'use server'

import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { COLLECTIONS } from '@mbc/core/appwrite/config'
import { parseRagIds, ragLookupRefusal } from '@/lib/rag/rag-id-lookup'
import { lookupRagIds, type RagIdResult } from '@/lib/rag/rag-id-lookup-store'

export type RagLookupState = { results?: RagIdResult[]; error?: string }

/**
 * CV des identifiants de l'API RAG collés par l'admin (ADR 0069, addendum du 2026-12-17). Server Action = point d'entrée
 * public : l'appelant est vérifié ici. Rien n'est journalisé sur les personnes ; une panne d'Appwrite l'est sans les identifiants.
 */
export async function lookupRagIdsAction(_prev: RagLookupState, form: FormData): Promise<RagLookupState> {
  const refusal = ragLookupRefusal(await getCurrentUser(), process.env.RAG_ID_KEY)
  if (refusal) return { error: refusal }
  if (!COLLECTIONS.CV_CLASSIFICATIONS) return { error: 'Classification des CV désactivée sur ce serveur (APPWRITE_COLLECTION_CV_CLASSIFICATIONS) : aucun identifiant RAG ne peut exister.' }

  const input = parseRagIds(String(form.get('ids') ?? ''))
  if (!input.ok) return { error: input.error }
  try {
    // RAG_ID_KEY vérifiée par ragLookupRefusal.
    return { results: await lookupRagIds(input.ids, process.env.RAG_ID_KEY as string) }
  } catch (err) {
    console.error('[rag] recherche d\'identifiants impossible', err instanceof Error ? err.message : err)
    return { error: 'Lecture des CV impossible pour le moment (Appwrite). Réessayez dans un instant.' }
  }
}
