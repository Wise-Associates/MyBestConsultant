import 'server-only'
import { AppwriteException, Query } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import type { CvLinkSource } from './rag-links'

// Lecture du CV désigné par un lien de l'API RAG (/cv/<kind>/<id>, règles : rag-links.ts), au moment du clic : le lien
// suit le CV actuel de la personne, et cesse de servir quand il est supprimé.

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Champs `fields` d'un document ; null s'il n'existe pas (toute autre erreur est levée). */
async function getOrNull(collection: string, id: string, fields: string[]) {
  try {
    return await createAdminClient().databases.getDocument(DB_ID, collection, id, [Query.select(fields)])
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 404) return null
    throw err
  }
}

/** CV d'un lien (`id` déjà vérifié par isDocumentId) ; null s'il n'existe plus. Lève si Appwrite est illisible. */
export async function loadCvLinkSource(kind: CvLinkSource['kind'], id: string): Promise<CvLinkSource | null> {
  if (kind === 'vivier') {
    const cv = await getOrNull(COLLECTIONS.VIVIER_CVS, id, ['$id', 'tenantId', 'cvFileId'])
    return cv && { kind, tenantId: str(cv.tenantId), fileId: str(cv.cvFileId) }
  }
  const user = await getOrNull(COLLECTIONS.USERS, id, ['$id', 'role', 'optedOutOfOutreach', 'cvFileId'])
  return user && { kind, role: str(user.role), optedOut: user.optedOutOfOutreach === true, fileId: str(user.cvFileId) }
}
