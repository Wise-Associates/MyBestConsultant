'use client'

import type { TurnResult } from '@/assistant/core/turn'
import { AssistantChat } from '@/assistant/react/assistant-chat'
import { loadAssistantConversation, sendAssistantConversationToSupport } from '@/lib/assistant-actions'

/** Envoi par la route /api/assistant ; une réponse illisible (proxy, déploiement en cours) lève une erreur, affichée par la fenêtre. */
async function sendAssistantMessage(conversationId: string | null, text: string): Promise<TurnResult> {
  const res = await fetch('/api/assistant', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId, text }),
  })
  const result: unknown = await res.json()
  if (typeof result !== 'object' || result === null || !('ok' in result)) throw new Error(`réponse inattendue (HTTP ${res.status})`)
  return result as TurnResult
}

/** Fenêtre de l'assistant branchée sur le site ; `linkOrigins` : les origines dont les liens s'affichent. */
export function MbcAssistantChat(props: { welcome: string; retentionDays: number; linkOrigins: string[] }) {
  return (
    <AssistantChat {...props} send={sendAssistantMessage} loadLatest={loadAssistantConversation}
      handoff={sendAssistantConversationToSupport} />
  )
}
