import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import * as nodeModule from 'node:module'
import type { AddressInfo } from 'node:net'
import { clientDocumentIds } from '../client-dossier/document-id'
import type { ClientDirection, StoredDossier } from '../client-dossier/rules'

// Dossier et direction d'un AO, chacun dans son document (ADR 0089) : enregistrés, relus, remplacés et supprimés ensemble.
// Appwrite est un serveur local ; identifiants, clés et sociétés fictifs.
// `server-only` n'existe que dans le build de Next : remplacé ici par un module sans effet, pour charger store.ts.
type Resolve = (name: string, context: object) => { url: string; format?: string; shortCircuit?: boolean }
// Dans Node 24, mais pas dans la version de @types/node du projet.
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: (name: string, context: object, next: Resolve) => ReturnType<Resolve> }) => void }
registerHooks({ resolve: (name, context, next) => (name === 'server-only' ? { url: 'node:util', format: 'builtin', shortCircuit: true } : next(name, context)) })

type Doc = Record<string, unknown>
const docs = new Map<string, Doc>()

const server = createServer((req, res) => {
  const id = (req.url ?? '').split('?')[0].split('/documents/')[1]
  const send = (status: number, body: object) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  let sent = ''
  req.on('data', chunk => { sent += chunk })
  req.on('end', () => {
    const body = (sent ? JSON.parse(sent) : {}) as { documentId?: string; data?: Doc }
    if (req.method === 'POST' && body.documentId) {
      if (docs.has(body.documentId)) return send(409, { message: 'Existe déjà', code: 409, type: 'document_already_exists' })
      docs.set(body.documentId, body.data ?? {})
      return send(201, { $id: body.documentId, ...body.data })
    }
    const doc = docs.get(id)
    if (!doc) return send(404, { message: 'Document introuvable', code: 404, type: 'document_not_found' })
    if (req.method === 'PATCH') docs.set(id, { ...doc, ...body.data })
    if (req.method === 'DELETE') docs.delete(id)
    send(200, { $id: id, ...docs.get(id) })
  })
})

const now = new Date('2026-12-29T10:00:00Z')
const direction: ClientDirection = {
  at: now.toISOString(), by: 'claude', name: 'Direction des risques', inTender: true, company: 'Client Test', part: 'client', area: '75',
  projects: [{ name: 'Refonte', detail: '', period: '2026', place: '', area: '', link: 'Direction des risques', source: 0 }], painPoints: [],
  sources: [{ url: 'https://presse-fictive.fr/a', title: 'A' }], dropped: 0,
}
const dossier = (over: Partial<StoredDossier> = {}): StoredDossier => ({
  at: now.toISOString(), companies: [{ part: 'client', name: 'Client Test', company: null, key: { name: 'Client Test', domain: '' } }],
  contacts: [], reason: null, direction, missing: [], notes: [], warning: '', ...over,
})

describe('dossier et direction d’un AO en base', () => {
  let store: typeof import('./store')
  const [, dossierId, directionId] = clientDocumentIds('offre-1')

  before(async () => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    Object.assign(process.env, {
      APPWRITE_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, APPWRITE_PROJECT_ID: 'projet', APPWRITE_API_KEY: 'cle', APPWRITE_DB_ID: 'base',
      APPWRITE_COLLECTION_AO_CLIENT_PROFILES: 'ao_client_profiles',
    })
    // Après les variables : l'identifiant de la collection est lu au chargement.
    store = await import('./store')
  })
  beforeEach(() => docs.clear())
  after(() => {
    server.closeAllConnections()
    server.close()
  })

  it('range la direction à part et la rend avec le dossier, à la seule organisation qui l’a cherchée', async () => {
    await store.saveDossier('org-1', 'offre-1', dossier(), now)
    assert.deepEqual([...docs.keys()].toSorted(), [dossierId, directionId].toSorted())
    assert.equal((JSON.parse(String(docs.get(dossierId)?.dataJson)) as StoredDossier).direction, null)
    // Attribut `kind` : 10 caractères ; un genre plus long serait refusé par Appwrite.
    for (const doc of docs.values()) assert.ok(String(doc.kind).length <= 10 && doc.tenantId === 'org-1' && doc.fetchedAt === now.toISOString())
    assert.deepEqual((await store.storedDossier('org-1', 'offre-1', now))?.value, dossier())
    assert.equal(await store.storedDossier('org-2', 'offre-1', now), null)
  })

  it('un dossier refait sans direction ne reprend pas l’ancienne', async () => {
    await store.saveDossier('org-1', 'offre-1', dossier(), now)
    await store.saveDossier('org-1', 'offre-1', dossier({ direction: null, missing: ['direction'] }), now)
    assert.deepEqual([[...docs.keys()], (await store.storedDossier('org-1', 'offre-1', now))?.value.direction], [[dossierId], null])
  })

  it('direction périmée ou illisible : le dossier reste, à compléter', async () => {
    await store.saveDossier('org-1', 'offre-1', dossier(), now)
    for (const broken of [{ dataJson: '{' }, { fetchedAt: '2026-08-01T00:00:00.000Z' }]) {
      docs.set(directionId, { ...docs.get(directionId), ...broken })
      assert.deepEqual((await store.storedDossier('org-1', 'offre-1', now))?.value, dossier({ direction: null }))
    }
  })

  it('offre supprimée : fiche, dossier et direction partent', async () => {
    docs.set('offre-1', {})
    await store.saveDossier('org-1', 'offre-1', dossier(), now)
    await store.saveDossier('org-1', 'offre-2', dossier(), now)
    await store.deleteLookup('offre-1')
    assert.deepEqual([...docs.keys()].toSorted(), clientDocumentIds('offre-2').slice(1).toSorted())
  })
})
