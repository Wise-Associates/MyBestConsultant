import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ContentBlock } from '@anthropic-ai/sdk/resources/messages'
import { BLOCKED_SITES, claudeRequest, openAiRequest, readClaudeAnswer, readOpenAiAnswer } from './web-answer'

const question = { system: 'consigne', user: 'demande', maxSearches: 4 }
const url = 'https://presse-fictive.fr/a'
const blocks = (list: unknown[]) => list as ContentBlock[]
const result = (...pages: { url: string; title: string }[]) => ({ type: 'web_search_tool_result', tool_use_id: 't', content: pages.map(p => ({ type: 'web_search_result', encrypted_content: 'x', page_age: null, ...p })) })

describe('demande au modèle', () => {
  it('borne les recherches et écarte réseaux sociaux et revendeurs de coordonnées', () => {
    const claude = claudeRequest(question, [{ role: 'assistant', content: 'pause' }])
    assert.deepEqual(claude.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4, blocked_domains: BLOCKED_SITES, user_location: { type: 'approximate', country: 'FR', timezone: 'Europe/Paris' } }])
    assert.deepEqual(claude.messages.map(m => m.role), ['user', 'assistant'])
    // Refusés par Sonnet 5.6.
    for (const field of ['thinking', 'temperature', 'tool_choice']) assert.equal(field in claude, false)
    const gpt = openAiRequest(question)
    assert.deepEqual([gpt.max_tool_calls, gpt.store, gpt.tools[0].filters.blocked_domains], [4, false, BLOCKED_SITES])
    assert.ok(BLOCKED_SITES.includes('linkedin.com'))
  })
})

describe('réponse de Claude', () => {
  it('lit les pages rendues et le texte écrit après la dernière recherche, citations recollées', () => {
    const answer = readClaudeAnswer(blocks([
      { type: 'text', text: 'Je cherche {…}' }, { type: 'server_tool_use', id: 't', name: 'web_search', input: {} }, result({ url, title: 'A' }),
      { type: 'thinking', thinking: '', signature: '' }, result({ url: 'https://presse-fictive.fr/b', title: 'B' }),
      { type: 'text', text: '{"raison":"Le client ' }, { type: 'text', text: 'refond son SI' }, { type: 'text', text: '"}' },
    ]))
    assert.equal(answer.text, '{"raison":"Le client refond son SI"}')
    assert.deepEqual([...answer.seen.values()], [{ url, title: 'A' }, { url: 'https://presse-fictive.fr/b', title: 'B' }])
  })

  it('une recherche en erreur ne rend aucune page', () => {
    const answer = readClaudeAnswer(blocks([{ type: 'web_search_tool_result', tool_use_id: 't', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } }, { type: 'text', text: '{}' }]))
    assert.deepEqual([answer.seen.size, answer.text], [0, '{}'])
  })
})

describe('réponse de GPT', () => {
  const body = {
    status: 'completed',
    output: [
      { type: 'reasoning' }, { type: 'web_search_call', action: { type: 'search', query: 'x', sources: [{ type: 'url', url }, { url: 'javascript:alert(1)' }, {}] } },
      { type: 'web_search_call', action: { type: 'open_page', url } },
      { type: 'message', content: [{ type: 'output_text', text: '{"a":1}', annotations: [{ type: 'url_citation', url: `${url}?utm_source=openai`, title: 'Titre' }] }] },
    ],
  }
  it('lit pages consultées, titres cités, texte et nombre de recherches', () => {
    const answer = readOpenAiAnswer(body)
    assert.deepEqual([answer.text, answer.searches, answer.complete, answer.seen.size], ['{"a":1}', 2, true, 1])
    assert.equal([...answer.seen.values()][0].title, 'Titre')
  })

  it('écarte un site exclu, même si le fournisseur le rend quand même', () => {
    const pages = ['https://fr.linkedin.com/in/fictif', 'https://www.zoominfo.com/p/fictif', 'https://x.com/fictif', 'https://ax.com/fictif', url]
    assert.deepEqual([...readClaudeAnswer(blocks([result(...pages.map(p => ({ url: p, title: '' })))])).seen.values()].map(s => s.url), ['https://ax.com/fictif', url])
  })

  it('signale une réponse coupée, et supporte n’importe quelle forme', () => {
    assert.equal(readOpenAiAnswer({ ...body, status: 'incomplete' }).complete, false)
    for (const odd of [null, 'x', {}, { output: 'x' }, { output: [{ type: 'message' }] }]) assert.deepEqual([readOpenAiAnswer(odd).text, readOpenAiAnswer(odd).seen.size], ['', 0])
  })
})
