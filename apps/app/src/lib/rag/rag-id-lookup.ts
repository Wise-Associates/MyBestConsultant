import { isDocumentId } from '@mbc/core/appwrite/document-id'

// Retrouver le CV d'un identifiant de l'API RAG (ADR 0069, addenda des 2026-12-17 et 2026-12-23) : le système de matching
// renvoie des identifiants, et l'équipe doit pouvoir ouvrir le CV d'un résultat. L'identifiant est celui du profil du
// candidat ou du CV du vivier. Règles pures ; lecture Appwrite dans rag-id-lookup-store.ts.

/** Identifiants demandés en une fois : au-delà, l'écran deviendrait illisible. */
export const RAG_LOOKUP_MAX = 50

export type RagIdsInput =
  | { ok: true; ids: string[] }
  | { ok: false; error: string }

/**
 * Identifiants collés par l'admin (séparés par des espaces, virgules, points-virgules ou retours à la ligne ; doublons
 * retirés, ordre et casse gardés). Refus en bloc si l'un est mal formé : l'admin corrige plutôt que de croire à un CV
 * introuvable.
 */
export function parseRagIds(text: string): RagIdsInput {
  const tokens = text.split(/[\s,;]+/).filter(Boolean)
  if (tokens.length === 0) return { ok: false, error: 'Collez au moins un identifiant de CV.' }
  const invalid: string[] = tokens.filter(t => !isDocumentId(t))
  if (invalid.length > 0) {
    const shown = invalid.slice(0, 3).map(t => `« ${t.slice(0, 40)} »`).join(', ')
    return { ok: false, error: `Identifiant mal formé : ${shown}. Attendu : le champ « id » d'un CV de l'API RAG, 36 caractères au plus.` }
  }
  const ids = [...new Set(tokens)]
  if (ids.length > RAG_LOOKUP_MAX) return { ok: false, error: `${RAG_LOOKUP_MAX} identifiants au plus par recherche (${ids.length} collés).` }
  return { ok: true, ids }
}

/** Refus de la recherche, ou null : admin seulement (toute la plateforme). */
export function ragLookupRefusal(user: { role: string } | null): string | null {
  return user?.role === 'admin' ? null : 'Non autorisé'
}
