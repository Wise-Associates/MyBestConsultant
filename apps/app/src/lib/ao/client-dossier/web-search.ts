import 'server-only'
import type { ContentBlock, MessageParam } from '@anthropic-ai/sdk/resources/messages'
import { getLLMConfig } from '@/lib/ai/llm-config-store'
import { WEB_RESEARCH_MODELS } from '@/lib/ai/models'
import type { TokenCounts } from '@/lib/ai/prices'
import { claudeTokens, directCallRecord, openAiResponsesTokens, outcomeOf } from '@/lib/ai/usage'
import { recordLlmUsage } from '@/lib/ai/usage-store'
import { ClientLookupError } from '../client-lookup/engine'
import type { WebAnswer } from './prompts'
import { claudeRequest, openAiRequest, readClaudeAnswer, readOpenAiAnswer, type WebQuestion } from './web-answer'

// Recherche web du dossier d'un client (ADR 0089) : Claude Sonnet, puis GPT s'il échoue, ne cherche rien ou rend une réponse
// illisible. Hors du routeur (llm-router.ts) : la recherche web n'existe que chez ces deux fournisseurs, chacun avec son
// API. Clés de Config IA, sinon de l'environnement. Journaux sans la demande ni la réponse.

const CLAUDE_TIMEOUT_MS = 150_000
const GPT_TIMEOUT_MS = 100_000
/** En dessous, une recherche n'aurait pas le temps d'aboutir : elle serait payée pour rien. */
const MIN_CALL_MS = 30_000
/** Reprises d'une recherche que Claude met en pause (`pause_turn`). */
const MAX_RESUMES = 3

/** Réponse coupée, refusée ou sans aucune recherche aboutie : l'autre modèle est essayé. */
class UnusableAnswerError extends Error {}

interface Call { question: WebQuestion; apiKey: string; timeoutMs: number; tenantId: string }

const add = (a: TokenCounts | null, b: TokenCounts | null): TokenCounts | null => (a && b ? {
  inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens, cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
} : a ?? b)

/** Ligne du journal de consommation (ADR 0070), recherches web comprises. */
function record(provider: 'claude' | 'gpt4o', tenantId: string, started: number, facts: { tokens: TokenCounts | null; webSearches: number; outcome: string; truncated?: boolean }) {
  recordLlmUsage(directCallRecord({ feature: 'ao-client-dossier', tenantId }, { provider, model: WEB_RESEARCH_MODELS[provider], durationMs: Date.now() - started, ...facts }))
}

async function askClaude({ question, apiKey, timeoutMs, tenantId }: Call): Promise<WebAnswer> {
  const Anthropic = (await import('@anthropic-ai/sdk')).default
  const client = new Anthropic({ apiKey, maxRetries: 0 })
  const started = Date.now()
  const blocks: ContentBlock[] = []
  const paused: MessageParam[] = []
  let tokens: TokenCounts | null = null
  let webSearches = 0
  try {
    for (let resumes = 0; ; resumes++) {
      const res = await client.messages.create(claudeRequest(question, paused), { timeout: Math.max(1_000, timeoutMs - (Date.now() - started)) })
      tokens = add(tokens, claudeTokens(res.usage))
      webSearches += res.usage.server_tool_use?.web_search_requests ?? 0
      blocks.push(...res.content)
      if (res.stop_reason === 'pause_turn' && resumes < MAX_RESUMES) {
        paused.push({ role: 'assistant', content: res.content })
        continue
      }
      record('claude', tenantId, started, { tokens, webSearches, outcome: 'ok', truncated: res.stop_reason === 'max_tokens' })
      if (res.stop_reason !== 'end_turn') throw new UnusableAnswerError(`arrêt : ${res.stop_reason}`)
      return readClaudeAnswer(blocks)
    }
  } catch (err) {
    if (!(err instanceof UnusableAnswerError)) record('claude', tenantId, started, { tokens, webSearches, outcome: outcomeOf(err) })
    throw err
  }
}

async function askGpt({ question, apiKey, timeoutMs, tenantId }: Call): Promise<WebAnswer> {
  const started = Date.now()
  let json: unknown
  try {
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(openAiRequest(question)), cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
    })
    // Statut seul : le message d'OpenAI peut citer la demande.
    if (!res.ok) throw Object.assign(new Error(`OpenAI ${res.status}`), { status: res.status })
    json = await res.json()
  } catch (err) {
    record('gpt4o', tenantId, started, { tokens: null, webSearches: 0, outcome: outcomeOf(err) })
    throw err
  }
  const answer = readOpenAiAnswer(json)
  record('gpt4o', tenantId, started, {
    tokens: openAiResponsesTokens((json as { usage?: unknown } | null)?.usage), webSearches: answer.searches, outcome: 'ok', truncated: !answer.complete,
  })
  if (!answer.complete) throw new UnusableAnswerError('réponse incomplète')
  return answer
}

/** Clé d'au moins un des deux modèles : sans elle, le dossier n'a pas de recherche web. */
async function webKeys(): Promise<{ claude: string; gpt4o: string }> {
  const cfg = await getLLMConfig()
  return { claude: cfg.claudeApiKey || process.env.ANTHROPIC_API_KEY || '', gpt4o: cfg.openaiApiKey || process.env.OPENAI_API_KEY || '' }
}

/**
 * Pose une question à un modèle qui cherche sur le web. `read` lit la réponse ; null (illisible) : l'autre modèle est essayé.
 * `deadline` (ms) : heure limite de tout le dossier. Lève une erreur à montrer si aucun modèle n'a abouti.
 */
export async function searchWeb<T>(question: WebQuestion, read: (answer: WebAnswer) => T | null, { tenantId, deadline }: { tenantId: string; deadline: number }): Promise<T> {
  const keys = await webKeys()
  if (!keys.claude && !keys.gpt4o) throw new ClientLookupError('Recherche web non configurée : il manque la clé de Claude ou celle de GPT dans Config IA.')
  for (const { by, ask, apiKey, limit } of [
    { by: 'claude', ask: askClaude, apiKey: keys.claude, limit: CLAUDE_TIMEOUT_MS }, { by: 'gpt4o', ask: askGpt, apiKey: keys.gpt4o, limit: GPT_TIMEOUT_MS },
  ]) {
    const left = deadline - Date.now()
    if (!apiKey || left < MIN_CALL_MS) continue
    try {
      const answer = await ask({ question, apiKey, timeoutMs: Math.min(limit, left), tenantId })
      if (answer.seen.size === 0) throw new UnusableAnswerError('aucune page trouvée')
      const value = read(answer)
      if (value !== null) return value
      throw new UnusableAnswerError('réponse illisible')
    } catch (err) {
      console.error(`[ao-dossier] recherche web en échec (${by})`, err instanceof UnusableAnswerError ? err.message : outcomeOf(err))
    }
  }
  throw new ClientLookupError('La recherche web n’a pas abouti.')
}
