import type { ContentBlock, MessageCreateParamsNonStreaming, MessageParam } from '@anthropic-ai/sdk/resources/messages'
import { WEB_RESEARCH_MODELS } from '@/lib/ai/models'
import type { WebAnswer } from './prompts'
import { isOnSite, urlKey, type WebSource } from './rules'

// Recherche web du dossier d'un client (ADR 0089) : forme des demandes à Claude (outil `web_search` de l'API Messages) et à
// GPT (outil `web_search` de l'API Responses), et lecture de leurs réponses. Pur, testé dans web-answer.test.ts ; les
// appels sont dans web-search.ts.

export interface WebQuestion { system: string; user: string; maxSearches: number }

/**
 * Jamais lus : réseaux sociaux (profils personnels) et revendeurs de coordonnées. Les personnes viennent d'Apollo ou d'une
 * page qui les cite pour leur fonction (RGPD).
 */
export const BLOCKED_SITES = [
  'linkedin.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'tiktok.com',
  'rocketreach.co', 'zoominfo.com', 'contactout.com', 'lusha.com', 'signalhire.com', 'kaspr.io', 'apollo.io',
]
const FRANCE = { type: 'approximate', country: 'FR', timezone: 'Europe/Paris' } as const
/** Réflexion comprise. */
const MAX_OUTPUT_TOKENS = 16_000

/** `web_search_20250305` : rend directement la liste des pages, que le code compare aux sources citées (pas d'exécution de code). */
export function claudeRequest({ system, user, maxSearches }: WebQuestion, paused: MessageParam[] = []): MessageCreateParamsNonStreaming {
  return {
    model: WEB_RESEARCH_MODELS.claude, max_tokens: MAX_OUTPUT_TOKENS, output_config: { effort: 'medium' }, system,
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: maxSearches, blocked_domains: BLOCKED_SITES, user_location: FRANCE }],
    messages: [{ role: 'user', content: user }, ...paused],
  }
}

export function openAiRequest({ system, user, maxSearches }: WebQuestion) {
  return {
    model: WEB_RESEARCH_MODELS.gpt4o, max_output_tokens: MAX_OUTPUT_TOKENS, instructions: system, input: user,
    tools: [{ type: 'web_search', filters: { blocked_domains: BLOCKED_SITES }, user_location: FRANCE }],
    max_tool_calls: maxSearches, include: ['web_search_call.action.sources'],
    // Sans quoi OpenAI garde la réponse (et l'AO) 30 jours.
    store: false,
  }
}

/** Pages rendues par la recherche ; les sites exclus le sont aussi ici, si le fournisseur ignorait la demande. */
function collect(pages: { url?: unknown; title?: unknown }[]): Map<string, WebSource> {
  const seen = new Map<string, WebSource>()
  for (const { url, title } of pages) {
    if (typeof url !== 'string' || url.length > 500) continue
    const key = urlKey(url)
    const name = typeof title === 'string' ? title.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 150) : ''
    // GPT rend les pages d'abord sans titre, puis celles qu'il cite avec leur titre.
    if (key && !BLOCKED_SITES.some(site => isOnSite(url, site)) && !seen.get(key)?.title) seen.set(key, { url: url.trim(), title: name })
  }
  return seen
}

/** Réponse de Claude (blocs de toutes les étapes, si la recherche a été reprise) : le texte écrit après la dernière recherche. */
export function readClaudeAnswer(blocks: ContentBlock[]): WebAnswer {
  const pages = blocks.flatMap(b => (b.type === 'web_search_tool_result' && Array.isArray(b.content) ? b.content : []))
  const lastSearch = blocks.findLastIndex(b => b.type === 'web_search_tool_result')
  // Les citations coupent le texte en plusieurs blocs : mis bout à bout, sans rien entre eux.
  const text = blocks.slice(lastSearch + 1).flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  return { text, seen: collect(pages), by: 'claude' }
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object'
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : [])

/** Réponse de l'API Responses ; `searches` : recherches faites (facturées), `complete` : false si elle a été coupée. */
export function readOpenAiAnswer(json: unknown): WebAnswer & { searches: number; complete: boolean } {
  const body = isObject(json) ? json : {}
  const output = list(body.output)
  const calls = output.filter(o => o.type === 'web_search_call')
  const parts = output.filter(o => o.type === 'message').flatMap(o => list(o.content)).filter(c => c.type === 'output_text')
  const cited = parts.flatMap(p => list(p.annotations)).filter(a => a.type === 'url_citation')
  return {
    text: parts.map(p => (typeof p.text === 'string' ? p.text : '')).join(''),
    seen: collect([...calls.flatMap(c => (isObject(c.action) ? list(c.action.sources) : [])), ...cited]),
    by: 'gpt4o', searches: calls.length, complete: body.status === 'completed',
  }
}
