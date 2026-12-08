'use server'

import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { Query, ID } from 'node-appwrite'
import { contactEmail, parseContactForm } from '@/lib/contact-message'

export async function submitContactForm(formData: FormData): Promise<{ error?: string; success?: true }> {
  const parsed = parseContactForm(Object.fromEntries(formData))
  if (!parsed.ok) return { error: parsed.error }

  try {
    const { databases, messaging } = createAdminClient()

    const admins = await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [
      Query.equal('role', 'admin'),
      Query.limit(50),
    ])
    const adminAuthIds = admins.documents.map(d => d.userId as string).filter(Boolean)
    if (adminAuthIds.length === 0) return { error: 'Formulaire indisponible pour le moment' }

    const { subject, html } = contactEmail(parsed.data)
    await messaging.createEmail(ID.unique(), subject, html, [], adminAuthIds, [], [], [], [], false, true)
    return { success: true }
  } catch (e) {
    // Cause dans le journal (sans la saisie du visiteur), message simple pour lui.
    console.error('[contact] envoi impossible :', e instanceof Error ? e.message : e)
    return { error: "Envoi impossible pour le moment, réessayez ou écrivez-nous à l'adresse indiquée." }
  }
}
