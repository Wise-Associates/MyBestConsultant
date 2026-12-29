'use server'

import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { signalMatching } from '@mbc/core/matching-signal'

export async function unsubscribeFromOutreach(candidateId: string): Promise<{ ok?: boolean; error?: string }> {
  if (!isDocumentId(candidateId)) return { error: 'Lien invalide ou expiré.' }
  try {
    const { databases } = createAdminClient()
    // Déjà désinscrit : rien à refaire. Page publique : sans cela, chaque appel ferait relire les CV par le moteur de matching.
    if ((await databases.getDocument(DB_ID, COLLECTIONS.USERS, candidateId)).optedOutOfOutreach === true) return { ok: true }
    await databases.updateDocument(DB_ID, COLLECTIONS.USERS, candidateId, {
      optedOutOfOutreach: true,
    })
    signalMatching('cvs', candidateId, 'saved')
    return { ok: true }
  } catch {
    return { error: 'Lien invalide ou expiré.' }
  }
}
