import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ClassificationRecord } from './appwrite/cv-classifications'

// Quel document chaque écriture signale au moteur de matching (ADR 0090), et quand elle se tait. Appwrite et le moteur sont
// un seul serveur local ; identifiants et clés fictifs.
let calls: string[] = []
/** Réponses d'Appwrite par « MÉTHODE document » ; les autres écritures et lectures réussissent. */
let replies: Record<string, { status: number; body: object }> = {}

const server = createServer((req, res) => {
  const path = (req.url ?? '').split('?')[0]
  const isEngine = !path.startsWith('/v1/databases/')
  const documentId = path.split('/documents/')[1]
  calls.push(isEngine ? `moteur ${req.method} ${path}` : `appwrite ${req.method}`)
  req.resume()
  const reply = isEngine ? undefined : replies[`${req.method} ${documentId}`]
  res.writeHead(reply?.status ?? (isEngine ? 202 : 200), { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(reply?.body ?? { $id: documentId ?? 'offre-creee' }))
})

const missing = { status: 404, body: { message: 'Document introuvable', code: 404, type: 'document_not_found' } }
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
/** Le moteur reçoit ces signaux et aucun autre. L'appelant ne les attend pas : ils ont 5 secondes pour arriver. */
const expectSignals = async (...expected: string[]) => {
  const received = () => calls.filter(c => c.startsWith('moteur '))
  for (let i = 0; i < 1000 && received().length < expected.length; i++) await wait(5)
  await wait(50) // un signal de trop arriverait juste après
  assert.deepEqual(received(), expected.map(e => `moteur ${e}`))
}
const record = (kind: 'candidate' | 'vivier', ownerId: string) =>
  ({ kind, sourceId: 'cv-1', tenantId: 'org-1', ownerId, sourceKey: 'fichier-1', model: 'essai', classification: { version: 1 } }) as unknown as ClassificationRecord

describe('document signalé par chaque écriture', () => {
  let classifications: typeof import('./appwrite/cv-classifications')
  let jobs: typeof import('@mbc/core/appwrite/jobs')
  let unsubscribeFromOutreach: typeof import('../app/(public)/desabonnement/actions').unsubscribeFromOutreach

  before(async () => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    Object.assign(process.env, {
      APPWRITE_ENDPOINT: `${origin}/v1`, APPWRITE_PROJECT_ID: 'projet', APPWRITE_API_KEY: 'cle', APPWRITE_DB_ID: 'base',
      APPWRITE_COLLECTION_USERS: 'users', APPWRITE_COLLECTION_JOBS: 'jobs', APPWRITE_COLLECTION_CV_CLASSIFICATIONS: 'cv_classifications',
      MATCHING_SYNC_API_URL: origin, MATCHING_SYNC_API_TOKEN: 'cle-fictive-des-signaux-0123456789ab',
    })
    // Après les variables : les identifiants des collections sont lus au chargement.
    classifications = await import('./appwrite/cv-classifications')
    jobs = await import('@mbc/core/appwrite/jobs')
    unsubscribeFromOutreach = (await import('../app/(public)/desabonnement/actions')).unsubscribeFromOutreach
  })
  beforeEach(() => {
    calls = []
    replies = {}
  })
  after(() => {
    server.closeAllConnections()
    server.close()
  })

  it('offre créée, désactivée, supprimée : son identifiant', async () => {
    await jobs.createJob({ title: 'Offre fictive' } as Parameters<typeof jobs.createJob>[0])
    await expectSignals('PUT /v1/offres/offre-creee')
    calls = []
    await jobs.updateJobStatus('offre-1', false)
    await expectSignals('PUT /v1/offres/offre-1')
    calls = []
    await jobs.deleteJob('offre-1')
    await expectSignals('DELETE /v1/offres/offre-1')
  })

  it('écriture refusée par Appwrite : aucun signal', async () => {
    replies['DELETE offre-1'] = missing
    await assert.rejects(jobs.deleteJob('offre-1'))
    await expectSignals()
  })

  it('CV classé : le CV, jamais sa classification', async () => {
    await classifications.saveClassification(record('candidate', ''))
    await expectSignals('PUT /v1/cvs/cv-1')
    calls = []
    await classifications.saveClassification(record('vivier', 'recruteur-1'))
    await expectSignals('PUT /v1/cvs/cv-1')
  })

  it('profil de chasseur classé : aucun signal', async () => {
    await classifications.saveClassification(record('candidate', 'chasseur-1'))
    await expectSignals()
  })

  it('CV supprimé : signalé, même si sa classification n\'existait plus', async () => {
    await classifications.deleteClassification('vivier', 'cv-1')
    await expectSignals('DELETE /v1/cvs/cv-1')
    calls = []
    replies[`DELETE ${classifications.classificationId('vivier', 'cv-1')}`] = missing
    await classifications.deleteClassification('vivier', 'cv-1')
    await expectSignals('DELETE /v1/cvs/cv-1')
  })

  it('désinscription : signalée une fois ; répétée ou d\'identifiant invalide, ni écriture ni signal', async () => {
    assert.deepEqual(await unsubscribeFromOutreach('candidat-1'), { ok: true })
    await expectSignals('PUT /v1/cvs/candidat-1')
    calls = []
    replies['GET candidat-1'] = { status: 200, body: { $id: 'candidat-1', optedOutOfOutreach: true } }
    assert.deepEqual(await unsubscribeFromOutreach('candidat-1'), { ok: true })
    await expectSignals()
    assert.deepEqual(calls, ['appwrite GET'])
    calls = []
    assert.ok((await unsubscribeFromOutreach('../candidat-1')).error)
    await expectSignals()
    assert.deepEqual(calls, [])
  })
})
