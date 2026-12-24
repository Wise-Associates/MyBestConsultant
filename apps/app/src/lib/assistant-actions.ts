'use server'

import { revalidatePath } from 'next/cache'
import { handoffToSupport, loadLatest, type HandoffOutcome, type LatestResult } from '@/assistant/core/turn'
import { guardAssistant } from '@/lib/assistant/guard'
import { createAssistantHost } from '@/lib/assistant/host'

// Actions de l'assistant IA (espaces candidat et recruteur), sauf l'envoi d'un message : une route (/api/assistant), car
// une réponse peut prendre deux minutes et le navigateur exécute les Server Actions une par une.

export async function loadAssistantConversation(): Promise<LatestResult> {
  return guardAssistant('lecture', 'Impossible de charger la conversation. Réessayez dans quelques minutes.',
    () => loadLatest(createAssistantHost()))
}

export async function sendAssistantConversationToSupport(conversationId: string): Promise<HandoffOutcome> {
  return guardAssistant('transmission au support', 'La conversation n’a pas pu être transmise au support. Réessayez, ou écrivez-nous depuis la page Aide & support.', async () => {
    const res = await handoffToSupport(createAssistantHost(), conversationId)
    if (res.ok) { revalidatePath('/recruiter/support'); revalidatePath('/candidate/support'); revalidatePath('/admin/support') }
    return res
  })
}
