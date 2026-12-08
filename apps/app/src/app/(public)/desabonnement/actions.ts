'use server'

import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'

export async function unsubscribeFromOutreach(candidateId: string): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { databases } = createAdminClient()
    await databases.updateDocument(DB_ID, COLLECTIONS.USERS, candidateId, {
      optedOutOfOutreach: true,
    })
    return { ok: true }
  } catch {
    return { error: 'Lien invalide ou expiré.' }
  }
}
