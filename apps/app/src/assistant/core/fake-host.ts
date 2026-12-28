// Site fictif des tests du module : discussions en mémoire, modèle et quotas simulés.

import type { AssistantHost, AssistantUser, ChatMessage, Filing, QuotaCheck, TurnRecord } from './types'

export interface StoredTurn extends TurnRecord { userId: string; provider: string }

/** Échange enregistré ; `minute` donne l'ordre des échanges. */
export function turnOf(userId: string, conversationId: string, minute: number, fields: Partial<StoredTurn> = {}): StoredTurn {
  return {
    userId, conversationId, question: `q${minute}`, answer: `r${minute}`, provider: 'fake', saved: false, group: null,
    createdAt: new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString(), ...fields,
  }
}

export function fakeHost(opts: { user?: AssistantUser | null; quota?: QuotaCheck; answer?: string | Error; saved?: StoredTurn[]; appendFails?: boolean } = {}) {
  const saved: StoredTurn[] = opts.saved ?? []
  const calls = { answer: [] as { user: AssistantUser; question: string; history: ChatMessage[] }[], handoff: [] as string[], quota: 0, store: 0 }
  let next = 0
  const own = (userId: string, conversationId: string) => {
    calls.store++
    return saved.filter(s => s.userId === userId && s.conversationId === conversationId)
  }
  const filingOf = (turns: StoredTurn[]): Filing | null => {
    const last = turns.at(-1)
    return last ? { saved: last.saved, group: last.group } : null
  }
  const host: AssistantHost = {
    siteName: 'Site test',
    getUser: async () => (opts.user === undefined ? { id: 'u1', role: 'candidate' } : opts.user),
    store: {
      newId: () => `conv${++next}`,
      list: async (userId, conversationId, maxTurns) => own(userId, conversationId).slice(-maxTurns)
        .flatMap(s => [{ role: 'user' as const, content: s.question }, { role: 'assistant' as const, content: s.answer, provider: s.provider }]),
      latestId: async userId => saved.filter(s => s.userId === userId).at(-1)?.conversationId ?? null,
      append: async (user, { conversationId, isNew, question, answer, provider }) => {
        if (opts.appendFails) throw new Error('Appwrite indisponible')
        const filing = filingOf(own(user.id, conversationId))
        if (!isNew && !filing) throw new Error('discussion supprimée')
        saved.push(turnOf(user.id, conversationId, 1000 + saved.length, { question, answer, provider, ...filing }))
      },
      scan: async (userId, withAnswers, visit) => {
        calls.store++
        for (const s of saved) if (s.userId === userId) visit({ ...s, answer: withAnswers ? s.answer : '' })
      },
      filing: async (userId, conversationId) => filingOf(own(userId, conversationId)),
      file: async (userId, conversationId, filing) => { for (const s of own(userId, conversationId)) Object.assign(s, filing) },
      remove: async (userId, conversationId) => { for (const s of own(userId, conversationId)) saved.splice(saved.indexOf(s), 1) },
      purgeBefore: async () => 0,
      deleteForUser: async () => undefined,
    },
    takeQuota: async () => { calls.quota++; return opts.quota ?? 'ok' },
    answer: async (user, question, history) => {
      calls.answer.push({ user, question, history })
      if (opts.answer instanceof Error) throw opts.answer
      return { text: opts.answer ?? 'Réponse.', provider: 'fake' }
    },
    handoff: async (_user, transcript) => { calls.handoff.push(transcript); return { ok: true, url: '/support/t1' } },
  }
  return { host, saved, calls }
}
