import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { NextRequest } from 'next/server'
import { startFakeAppwrite, type FakeDocument } from '@/lib/appwrite/fake-appwrite'

// Recherche par nom de bout en bout : jeton, périmètre, réponse et journaux. Noms, organisations et jetons fictifs.

const TOKEN = 'jeton-fictif-de-la-recherche-par-nom-1'
const candidate = (id: string, firstName: string, lastName: string, fields: Partial<FakeDocument> = {}): FakeDocument =>
  ({ $id: id, userId: `compte-${id}`, email: `${id}@example.test`, role: 'candidate', firstName, lastName, cvFileId: `f-${id}`, ...fields })
const vivierCv = (id: string, tenantId: string, candidateName: string, fields: Partial<FakeDocument> = {}): FakeDocument =>
  ({ $id: id, tenantId, candidateName, candidateEmail: `${id}@example.test`, cvFileId: `f-${id}`, ...fields })

const USERS = [
  candidate('c1', 'Marie', 'Exemple'), candidate('c2', 'Marie', 'Refus', { optedOutOfOutreach: true }), candidate('c3', 'Marie', 'Copie'),
  candidate('c4', 'Marie', 'Recruteuse', { role: 'recruiter' }), candidate('c5', 'Marie', 'SansCv', { cvFileId: '' }),
  candidate('c6', 'Zoé', 'Exemple', { cvFileId: '', cvProfileJson: '{}' }),
]
const VIVIER_CVS = [
  vivierCv('v1', 'org1', 'Marie Dupré'), vivierCv('v2', 'org2', 'Marie Dupré'), vivierCv('v3', 'org1', 'Rosemarie Test'),
  vivierCv('v4', 'org3', 'Paul Homonyme', { $createdAt: '2026-01-01T00:00:00.000+00:00' }),
  vivierCv('v5', 'org3', 'Paul Homonyme', { $createdAt: '2026-06-01T00:00:00.000+00:00' }),
]
// « c3 » : profil copié du vivier d'une organisation, compte sans mot de passe.
const ACCOUNTS = USERS.map(u => ({ $id: String(u.userId), email: u.email, passwordUpdate: u.$id === 'c3' ? '' : '2026-01-01T00:00:00Z' }))

describe('POST /api/rag/personnes', () => {
  let appwrite: Awaited<ReturnType<typeof startFakeAppwrite>>
  let route: typeof import('./route')
  const logged: string[] = []
  const console_ = { info: console.info, warn: console.warn, error: console.error }

  before(async () => {
    appwrite = await startFakeAppwrite({ USERS, VIVIER_CVS }, ACCOUNTS)
    route = await import('./route')
    for (const level of ['info', 'warn', 'error'] as const) console[level] = (...args) => { logged.push(args.join(' ')) }
  })
  after(() => { Object.assign(console, console_); appwrite.close() })
  beforeEach(() => {
    process.env.RAG_PERSONNES_TOKEN = TOKEN
    delete process.env.RAG_API_TOKEN
    appwrite.state.failure = null
    logged.length = 0
  })

  const ask = async (body: unknown, token = TOKEN) => {
    const res = await route.POST(new Request('https://app.example.test/api/rag/personnes', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: typeof body === 'string' ? body : JSON.stringify(body),
    }) as NextRequest)
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    return { status: res.status, body: await res.json() as { documents: { id: string }[]; more: boolean } }
  }
  const idsFor = async (nom: string, organisationId = 'org1') => (await ask({ nom, organisationId, limite: 10 })).body.documents.map(d => d.id)

  it('rend les CV que ce recruteur peut ouvrir : son organisation, et les candidats inscrits qui acceptent le contact', async () => {
    assert.deepEqual(await ask({ nom: 'Marie', organisationId: 'org1', limite: 5 }), { status: 200, body: {
      documents: [
        { id: 'v1', kind: 'vivier', url: 'https://app.example.test/cv/vivier/v1' },
        { id: 'c1', kind: 'candidate', url: 'https://app.example.test/cv/candidate/c1' },
      ],
      more: false,
    } })
    assert.deepEqual(await idsFor('Marie', 'org2'), ['v2', 'c1'])
    assert.deepEqual(await idsFor('Marie', 'org-inconnue'), ['c1'])
  })

  it('cherche chaque mot, sans casse ni accents ; un profil sans fichier n\'a pas de lien', async () => {
    assert.deepEqual(await idsFor('exemple marie'), ['c1'])
    assert.deepEqual(await idsFor('dupre'), ['v1'])
    assert.deepEqual((await ask({ nom: 'Zoe Exemple', organisationId: 'org1', limite: 5 })).body.documents, [{ id: 'c6', kind: 'candidate', url: null }])
    assert.deepEqual(await idsFor('Marie Inconnue'), [])
  })

  it('donne les homonymes du plus récent au plus ancien, et dit quand il en reste', async () => {
    assert.deepEqual(await idsFor('Paul Homonyme', 'org3'), ['v5', 'v4'])
    const { body } = await ask({ nom: 'Paul Homonyme', organisationId: 'org3', limite: 1 })
    assert.deepEqual([body.documents.map(d => d.id), body.more], [['v5'], true])
  })

  it('refuse sans le bon jeton, et un jeton partagé avec une autre intégration', async () => {
    const body = { nom: 'Marie', organisationId: 'org1', limite: 5 }
    assert.equal((await ask(body, 'autre-jeton')).status, 401)
    process.env.RAG_API_TOKEN = TOKEN
    assert.equal((await ask(body)).status, 503)
    for (const bad of ['', 'trop-court']) {
      process.env.RAG_PERSONNES_TOKEN = bad
      assert.equal((await ask(body, bad)).status, 401)
    }
  })

  it('un jeton partagé n\'ouvre pas non plus la lecture de tous les CV', async () => {
    const { ragAccessRefusal } = await import('@/lib/rag/rag-auth')
    process.env.RAG_API_TOKEN = TOKEN
    const req = new Request('https://app.example.test/api/rag/cvs', { headers: { Authorization: `Bearer ${TOKEN}` } }) as NextRequest
    assert.equal(ragAccessRefusal(req, { requireIdKey: false })?.status, 503)
    process.env.RAG_PERSONNES_TOKEN = `${TOKEN}-autre`
    assert.equal(ragAccessRefusal(req, { requireIdKey: false }), null)
  })

  it('un bout de nom porté par trop de personnes demande de préciser, même sans résultat', async () => {
    VIVIER_CVS.push(...Array.from({ length: 501 }, (_, i) => vivierCv(`julie-${i}`, 'org4', `Julie Fictive ${i}`)))
    assert.deepEqual((await ask({ nom: 'li', organisationId: 'org4', limite: 5 })).body, { documents: [], more: true })
  })

  it('limite chaque organisation sans bloquer les autres', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await ask({ nom: 'Marie', organisationId: 'org-pressee', limite: 1 })).status)
    assert.deepEqual([statuses.slice(0, 20).every(status => status === 200), statuses[20]], [true, 429])
    assert.equal((await ask({ nom: 'Marie', organisationId: 'org-calme', limite: 1 })).status, 200)
  })

  it('refuse un corps illisible, incomplet ou trop gros', async () => {
    for (const bad of ['', '{', '[]', { nom: 'Marie', limite: 5 }, { nom: 'Marie', organisationId: 'org1', limite: 5, suite: 'x'.repeat(3000) }]) {
      assert.equal((await ask(bad)).status, 400)
    }
  })

  it('n\'écrit jamais le nom cherché dans les journaux, même quand la base le recopie dans son erreur', async () => {
    await ask({ nom: 'Marie', organisationId: 'org1', limite: 5 })
    appwrite.state.failure = 'Invalid query: contains("firstName", ["Marie"])'
    assert.equal((await ask({ nom: 'Marie', organisationId: 'org1', limite: 5 })).status, 500)
    assert.equal(logged.length, 2)
    assert.match(logged[1], /Appwrite 400 general_query_invalid/)
    assert.doesNotMatch(logged.join('\n'), /marie/i)
  })
})
