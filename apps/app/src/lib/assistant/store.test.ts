import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createConversationStore } from './store'

// Base fictive : les seules requêtes Appwrite dont le stockage se sert, sur des documents en mémoire.

type Doc = Record<string, unknown> & { $id: string; $createdAt: string }
type Databases = Parameters<typeof createConversationStore>[0]
interface ParsedQuery { method: string; attribute?: string; values?: unknown[] }

const NOW = new Date('2026-12-28T03:30:00.000Z')
const daysAgo = (days: number, minute = 0) => new Date(NOW.getTime() - days * 86_400_000 + minute * 60_000).toISOString()
const turn = ($id: string, conversationId: string, fields: Partial<Doc> = {}): Doc => ({
  $id, $createdAt: daysAgo(1), userId: 'u1', conversationId, question: `q ${$id}`, answer: `r ${$id}`, provider: 'x', savedAt: null, groupName: null, ...fields,
})

function matches(doc: Doc, { method, attribute = '', values = [] }: ParsedQuery): boolean {
  const value = doc[attribute]
  if (method === 'equal') return values.includes(value)
  if (method === 'isNull') return value === null || value === undefined
  if (method === 'lessThan') return String(value) < String(values[0])
  return true
}

/** `before` : appelé avant chaque requête, pour simuler une panne ou une action faite entre deux requêtes. */
function fakeDatabase(docs: Doc[], before: (method: string, id: string, data?: Record<string, unknown>) => void = () => undefined) {
  let created = 0
  const databases = {
    async listDocuments(_db: string, _collection: string, queries: string[]) {
      before('list', '')
      const parsed = queries.map(q => JSON.parse(q) as ParsedQuery)
      const value = (method: string) => parsed.find(q => q.method === method)?.values?.[0]
      let found = docs.filter(d => parsed.every(q => matches(d, q)))
      if (parsed.some(q => q.method === 'orderDesc')) found = found.sort((a, b) => (a.$createdAt < b.$createdAt ? 1 : -1))
      const cursor = value('cursorAfter')
      if (cursor) found = found.slice(found.findIndex(d => d.$id === cursor) + 1)
      return { total: found.length, documents: structuredClone(found.slice(0, Number(value('limit') ?? 25))) }
    },
    async createDocument(_db: string, _collection: string, _id: string, data: Record<string, unknown>) {
      before('create', '', data)
      const doc = { $id: `new${++created}`, $createdAt: new Date(NOW.getTime() + created).toISOString(), ...data }
      docs.push(doc)
      return structuredClone(doc)
    },
    async updateDocument(_db: string, _collection: string, id: string, data: Record<string, unknown>) {
      before('update', id, data)
      return Object.assign(docs.find(d => d.$id === id) ?? {}, data)
    },
    async deleteDocument(_db: string, _collection: string, id: string) {
      before('delete', id)
      docs.splice(docs.findIndex(d => d.$id === id), 1)
      return {}
    },
  }
  return createConversationStore(databases as unknown as Databases, 'db', 'assistant_turns')
}

const filings = (docs: Doc[]) => docs.map(d => [d.$id, !!d.savedAt, d.groupName ?? null])
const reply = (conversationId: string, isNew = false) => ({ conversationId, isNew, question: 'q', answer: 'r', provider: 'p' })
const USER = { id: 'u1', role: 'recruiter' }

describe('discussions de l\'assistant : conservation', () => {
  it('purge : 30 jours pour une discussion ordinaire, 12 mois par message pour une discussion enregistrée', async () => {
    const saved = { savedAt: daysAgo(400) }
    const docs = [
      turn('récent', 'c1', { $createdAt: daysAgo(29) }), turn('ancien', 'c1', { $createdAt: daysAgo(31) }),
      turn('enregistré', 'c2', { $createdAt: daysAgo(364), ...saved }), turn('enregistré trop ancien', 'c2', { $createdAt: daysAgo(366), ...saved }),
    ]
    assert.equal(await fakeDatabase(docs).purgeBefore({ unsaved: new Date(daysAgo(30)), saved: new Date(daysAgo(365)) }), 2)
    assert.deepEqual(docs.map(d => d.$id), ['récent', 'enregistré'])
  })

  it('suppression du compte : toutes ses discussions, enregistrées comprises, et aucune autre', async () => {
    const docs = [turn('a', 'c1'), turn('b', 'c2', { savedAt: daysAgo(1), groupName: 'Java' }), turn('z', 'c3', { userId: 'u2' })]
    await fakeDatabase(docs).deleteForUser('u1')
    assert.deepEqual(docs.map(d => d.$id), ['z'])
  })
})

describe('discussions de l\'assistant : rangement', () => {
  it('range tous les échanges de la discussion, le dernier en dernier, sans toucher à ceux d\'un autre utilisateur', async () => {
    const docs = [turn('c', 'c1', { $createdAt: daysAgo(1) }), turn('a', 'c1', { $createdAt: daysAgo(3) }), turn('b', 'c1', { $createdAt: daysAgo(2) }), turn('z', 'c1', { userId: 'u2' })]
    const updated: string[] = []
    await fakeDatabase(docs, (method, id) => { if (method === 'update') updated.push(id) }).file('u1', 'c1', { saved: true, group: 'Java' }, NOW)
    assert.deepEqual(filings(docs), [['c', true, 'Java'], ['a', true, 'Java'], ['b', true, 'Java'], ['z', false, null]])
    assert.equal(updated.at(-1), 'c')
  })

  it('panne au milieu : erreur, et l\'état affiché reste l\'ancien ; recommencer termine', async () => {
    const docs = [turn('a', 'c1', { $createdAt: daysAgo(3) }), turn('b', 'c1', { $createdAt: daysAgo(2) }), turn('c', 'c1')]
    let down = true
    const store = fakeDatabase(docs, (method, id) => { if (down && method === 'update' && id === 'b') throw new Error('Appwrite indisponible') })
    await assert.rejects(store.file('u1', 'c1', { saved: true, group: null }, NOW))
    assert.deepEqual(await store.filing('u1', 'c1'), { saved: false, group: null })
    down = false
    await store.file('u1', 'c1', { saved: true, group: null }, NOW)
    assert.ok(docs.every(d => d.savedAt))
  })

  it('changer de groupe garde la date du premier enregistrement', async () => {
    const docs = [turn('a', 'c1', { savedAt: daysAgo(20), groupName: 'Java' })]
    await fakeDatabase(docs).file('u1', 'c1', { saved: true, group: 'Lyon' }, NOW)
    assert.deepEqual([docs[0].savedAt, docs[0].groupName], [daysAgo(20), 'Lyon'])
  })

  it('un échange arrivé pendant le rangement est rangé aussi', async () => {
    const docs = [turn('a', 'c1')]
    let first = true
    const store = fakeDatabase(docs, method => { if (method === 'update' && first) { first = false; docs.push(turn('tardif', 'c1', { $createdAt: daysAgo(0) })) } })
    await store.file('u1', 'c1', { saved: true, group: 'Java' }, NOW)
    assert.deepEqual(filings(docs), [['a', true, 'Java'], ['tardif', true, 'Java']])
  })
})

describe('discussions de l\'assistant : nouvel échange', () => {
  it('prend le rangement de sa discussion ; une nouvelle discussion n\'en a pas', async () => {
    const docs = [turn('a', 'c1', { savedAt: daysAgo(1), groupName: 'Java' })]
    const store = fakeDatabase(docs)
    await store.append(USER, reply('c1'))
    await store.append(USER, reply('c2', true))
    assert.deepEqual(filings(docs), [['a', true, 'Java'], ['new1', true, 'Java'], ['new2', false, null]])
  })

  it('discussion ordinaire : n\'écrit pas les attributs du rangement (base pas encore mise à jour)', async () => {
    const written: string[][] = []
    const store = fakeDatabase([turn('a', 'c1')], (method, _id, data) => { if (method === 'create' && data) written.push(Object.keys(data)) })
    await store.append(USER, reply('c1'))
    assert.deepEqual(written, [['conversationId', 'userId', 'question', 'answer', 'provider']])
  })

  it('discussion enregistrée, ou retirée, juste avant l\'écriture : l\'échange suit', async () => {
    for (const [before, after] of [[null, daysAgo(0)], [daysAgo(5), null]]) {
      const docs = [turn('a', 'c1', { savedAt: before, groupName: before && 'Java' })]
      await fakeDatabase(docs, method => { if (method === 'create') Object.assign(docs[0], { savedAt: after, groupName: after && 'Lyon' }) }).append(USER, reply('c1'))
      assert.deepEqual(filings(docs), [['a', !!after, after && 'Lyon'], ['new1', !!after, after && 'Lyon']])
    }
  })

  it('discussion supprimée avant ou pendant l\'écriture : elle ne réapparaît pas', async () => {
    const gone: Doc[] = []
    await assert.rejects(fakeDatabase(gone).append(USER, reply('c1')), /supprimée/)
    const docs = [turn('a', 'c1')]
    await assert.rejects(fakeDatabase(docs, method => { if (method === 'create') docs.length = 0 }).append(USER, reply('c1')), /supprimée/)
    assert.deepEqual([gone, docs], [[], []])
  })
})

describe('discussions de l\'assistant : suppression pendant une réponse', () => {
  it('l\'échange écrit au milieu de la suppression est supprimé aussi, pour une discussion comme pour un compte', async () => {
    for (const remove of [(s: ReturnType<typeof fakeDatabase>) => s.remove('u1', 'c1'), (s: ReturnType<typeof fakeDatabase>) => s.deleteForUser('u1')]) {
      const docs = Array.from({ length: 5 }, (_, i) => turn(`t${i}`, 'c1', { savedAt: daysAgo(1), groupName: 'Java' }))
      let answer: Promise<void> | null = null
      const store: ReturnType<typeof fakeDatabase> = fakeDatabase(docs, method => { if (method === 'delete' && !answer) answer = store.append(USER, reply('c1')).catch(() => undefined) })
      await remove(store)
      await answer
      assert.deepEqual(docs, [])
    }
  })
})

describe('discussions de l\'assistant : lecture', () => {
  it('parcourt toutes les pages, seulement les échanges de l\'utilisateur', async () => {
    const docs = Array.from({ length: 450 }, (_, i) => turn(`t${i}`, `c${i % 7}`, i % 10 === 0 ? { userId: 'u2' } : {}))
    const seen: string[] = []
    await fakeDatabase(docs).scan('u1', true, t => seen.push(t.question))
    assert.equal(new Set(seen).size, 405)
  })
})
