import 'server-only'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { DEFAULT_GENERIC_QUESTIONS } from '@/lib/interview-rules'

// Questions par défaut des entretiens d'une organisation, lues sans session : l'agent de contact (ADR 0084) crée un entretien
// quand le candidat accepte, sans recruteur connecté. Actions du recruteur : generic-questions-actions.ts.

export type GenericQuestion = (typeof DEFAULT_GENERIC_QUESTIONS)[number]

/** Celles de l'organisation ; sans réglage ou illisibles : celles de la plateforme. */
export async function loadGenericQuestions(tenantId: string): Promise<GenericQuestion[]> {
  try {
    const { databases } = createAdminClient()
    const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    const raw = tenant.genericQuestions as string | undefined
    if (!raw) return DEFAULT_GENERIC_QUESTIONS
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_GENERIC_QUESTIONS
  } catch (err) {
    console.error('[entretiens] questions par défaut illisibles, celles de la plateforme à la place', tenantId, err instanceof Error ? err.message : err)
    return DEFAULT_GENERIC_QUESTIONS
  }
}
