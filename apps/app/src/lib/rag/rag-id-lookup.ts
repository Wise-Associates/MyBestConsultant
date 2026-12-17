import { ragDocumentId } from './cv-rag'

// Retrouver le CV d'un identifiant de l'API RAG (« cv » + 32 caractères hexadécimaux, ADR 0069, addendum du 2026-12-17) :
// le système de matching ne renvoie que ces identifiants, et l'équipe doit pouvoir ouvrir le CV d'un résultat. Seul MBC
// peut faire le lien (HMAC par RAG_ID_KEY) : on recalcule l'identifiant de chaque classification et on garde ceux
// demandés. L'API RAG reste inchangée. Règles pures ; lecture Appwrite dans rag-id-lookup-store.ts.

/** Identifiants demandés en une fois : la recherche relit toutes les classifications, une liste plus longue n'y change rien mais l'écran deviendrait illisible. */
export const RAG_LOOKUP_MAX = 50

const RAG_ID = /^cv[0-9a-f]{32}$/

export type RagIdsInput =
  | { ok: true; ids: string[] }
  | { ok: false; error: string }

/**
 * Identifiants collés par l'admin (séparés par des espaces, virgules, points-virgules ou retours à la ligne ; casse
 * ignorée, doublons retirés, ordre gardé). Refus en bloc si l'un est mal formé : l'admin corrige plutôt que de croire
 * à un CV introuvable.
 */
export function parseRagIds(text: string): RagIdsInput {
  const tokens = text.split(/[\s,;]+/).map(t => t.trim().toLowerCase()).filter(Boolean)
  if (tokens.length === 0) return { ok: false, error: 'Collez au moins un identifiant (cv suivi de 32 caractères).' }
  const invalid = tokens.filter(t => !RAG_ID.test(t))
  if (invalid.length > 0) {
    const shown = invalid.slice(0, 3).map(t => `« ${t.slice(0, 40)} »`).join(', ')
    return { ok: false, error: `Identifiant mal formé : ${shown}. Attendu : cv suivi de 32 caractères de 0 à 9 et a à f.` }
  }
  const ids = [...new Set(tokens)]
  if (ids.length > RAG_LOOKUP_MAX) return { ok: false, error: `${RAG_LOOKUP_MAX} identifiants au plus par recherche (${ids.length} collés).` }
  return { ok: true, ids }
}

/** Ajoute à `found` (identifiant RAG → classification) les classifications de `classificationIds` dont l'identifiant RAG est demandé. */
export function matchRagIds(classificationIds: readonly string[], wanted: ReadonlySet<string>, secret: string, found: Map<string, string>): void {
  for (const id of classificationIds) {
    const ragId = ragDocumentId(id, secret)
    if (wanted.has(ragId)) found.set(ragId, id)
  }
}

/** Refus de la recherche, ou null : admin seulement (toute la plateforme), et RAG_ID_KEY présente (sans elle, aucun lien possible). */
export function ragLookupRefusal(user: { role: string } | null, idKey: string | undefined): string | null {
  if (!user || user.role !== 'admin') return 'Non autorisé'
  if (!idKey || idKey.length < 32) return 'RAG_ID_KEY absente ou trop courte sur ce serveur : les identifiants RAG ne peuvent pas être retrouvés.'
  return null
}
