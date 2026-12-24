import 'server-only'
import type { AssistantError } from '@/assistant/core/turn'
import { isAssistantEnabled } from './host'

const NOT_ENABLED: AssistantError = { ok: false, code: 'unavailable', error: 'L’assistant n’est pas disponible.' }

/**
 * Entrée commune des actions et de la route de l'assistant : assistant désactivé, et pannes de la base traduites en
 * erreur affichable propre à l'étape (la cause va dans les journaux). Utilisateur, rôle, saisie et propriété de la
 * conversation sont vérifiés par le module (src/assistant/core/turn.ts) à chaque appel.
 */
export async function guardAssistant<T>(stage: string, failure: string, fn: () => Promise<T>): Promise<T | AssistantError> {
  if (!isAssistantEnabled()) return NOT_ENABLED
  try {
    return await fn()
  } catch (err) {
    console.error(`[assistant] ${stage} en échec`, err instanceof Error ? (err.stack ?? err.message).slice(0, 1500) : String(err))
    return { ok: false, code: 'unavailable', error: failure }
  }
}
