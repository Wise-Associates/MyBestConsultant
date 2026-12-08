import 'server-only'
import { AppwriteException, Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID } from '@mbc/core/appwrite/config'

// Pages des routes /api/rag/* (ADR 0069, 0071) : documents dans l'ordre de leur identifiant, après le dernier de la page
// précédente. Le lecteur retire de son index tout document absent d'un parcours complet : une erreur doit rester une
// erreur HTTP, jamais une page vide.

/** Le curseur désigne un document supprimé depuis la page précédente : la synchronisation doit repartir du début. */
export class RagCursorExpired extends Error {}
/** Rien du tout à servir (collection vide ou mauvais projet) : le lecteur ne doit pas vider son index (503). */
export class RagNothingToServe extends Error {}

/**
 * Au-delà de la moitié d'une page de 10 documents ou plus écartés pour une donnée en défaut, la page est refusée : un
 * défaut général (format changé, collection introuvable), pas d'un document, que le lecteur prendrait pour des suppressions.
 */
export function assertFewAnomalies(rows: number, anomalies: string[], what: string): void {
  if (rows >= 10 && anomalies.length * 2 > rows) {
    throw new Error(`${anomalies.length} ${what} sur ${rows} en anomalie dans la page (${anomalies.slice(0, 5).join(' ')}…) : page refusée plutôt que de les faire retirer de l'index`)
  }
}

/** Une page de `collectionId` après `cursor` (identifiant d'un document de cette collection). */
export async function listRagPage(collectionId: string, queries: string[], cursor: string | null): Promise<Models.Document[]> {
  const { databases } = createAdminClient()
  try {
    return (await databases.listDocuments(DB_ID, collectionId, cursor ? [...queries, Query.cursorAfter(cursor)] : queries)).documents
  } catch (err) {
    // Appwrite refuse un curseur dont le document n'existe plus ; on le vérifie avant de répondre « recommencez ».
    if (cursor && err instanceof AppwriteException && (err.code === 400 || err.code === 404)) {
      let gone: boolean
      try {
        gone = !(await documentExists(collectionId, cursor))
      } catch (checkErr) {
        throw new Error(`page illisible (vérification du curseur impossible : ${checkErr instanceof Error ? checkErr.message : checkErr})`, { cause: err })
      }
      if (gone) throw new RagCursorExpired('curseur expiré', { cause: err })
    }
    throw err
  }
}

async function documentExists(collectionId: string, id: string): Promise<boolean> {
  try {
    await createAdminClient().databases.getDocument(DB_ID, collectionId, id, [Query.select(['$id'])])
    return true
  } catch (err) {
    // Seul un document absent dit « supprimé » ; une collection ou une base introuvable est une erreur de configuration.
    if (err instanceof AppwriteException && err.type === 'document_not_found') return false
    throw err
  }
}
