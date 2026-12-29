import { after, afterEach, before, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { signalMatching } from './matching-signal'

// Clé et identifiants fictifs.
const KEY = 'cle-fictive-des-signaux-0123456789ab'

describe('signaux au moteur de matching', () => {
  let server: Server
  let url: string
  let calls: string[] = []
  let logged: string[] = []
  let reply: (res: ServerResponse) => void
  const accept = (res: ServerResponse) => { res.writeHead(202, { 'Content-Type': 'application/json' }).end('{"evenement":1}') }

  const configure = (address: string | undefined, key: string | undefined) => {
    for (const [name, value] of [['MATCHING_SYNC_API_URL', address], ['MATCHING_SYNC_API_TOKEN', key]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  /** Un signal n'est jamais attendu : l'essai guette son effet, une seconde au plus. */
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5))
    assert.ok(done(), `effet attendu absent ; appels : ${calls.join(', ')} ; journal : ${logged.join(' | ')}`)
  }

  before(async () => {
    server = createServer((req, res) => {
      calls.push(`${req.method} ${req.url} ${req.headers.authorization}`)
      reply(res)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    mock.method(console, 'error', (...args: unknown[]) => { logged.push(args.map(String).join(' ')) })
  })
  after(() => {
    configure(undefined, undefined)
    mock.restoreAll()
    server.closeAllConnections()
    server.close()
  })
  afterEach(() => {
    calls = []
    logged = []
  })

  it('PUT pour un document enregistré, DELETE pour un document supprimé, avec la clé', async () => {
    configure(url, KEY)
    reply = accept
    signalMatching('cvs', 'cv1', 'saved')
    signalMatching('offres', 'aoo2', 'deleted')
    signalMatching('appels-d-offres', 'ao.3_x-y', 'saved')
    await until(() => calls.length === 3)
    assert.deepEqual([...calls].sort(), [
      `DELETE /v1/offres/aoo2 Bearer ${KEY}`, `PUT /v1/appels-d-offres/ao.3_x-y Bearer ${KEY}`, `PUT /v1/cvs/cv1 Bearer ${KEY}`,
    ])
    assert.deepEqual(logged, [])
  })

  it('quatre envois à la fois au plus ; un document signalé plusieurs fois en attente part une fois, dans son dernier état', async () => {
    configure(url, KEY)
    const held: ServerResponse[] = []
    reply = res => { held.push(res) }
    for (let i = 1; i <= 4; i++) signalMatching('offres', `o${i}`, 'saved')
    signalMatching('offres', 'o5', 'saved')
    signalMatching('offres', 'o5', 'saved')
    signalMatching('offres', 'o5', 'deleted')
    await until(() => calls.length === 4)
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(calls.length, 4)
    reply = accept
    held.forEach(accept)
    await until(() => calls.length === 5)
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(calls.filter(c => c.includes('/o5 ')), [`DELETE /v1/offres/o5 Bearer ${KEY}`])
  })

  it('moteur en échec : les enregistrements en attente sont abandonnés et comptés, sans la clé dans le journal ; le suivant part', async () => {
    configure(url, KEY)
    const held: ServerResponse[] = []
    reply = res => { held.push(res) }
    for (let i = 1; i <= 10; i++) signalMatching('cvs', `c${i}`, 'saved')
    await until(() => held.length === 4)
    held.forEach(res => res.writeHead(503).end())
    await until(() => logged.length === 4)
    assert.equal(calls.length, 4)
    assert.equal(logged.filter(l => l.includes('7 signal(aux) abandonné(s)') && l.includes('0 suppression(s) gardée(s)') && l.includes('HTTP 503')).length, 1)
    assert.ok(logged.every(l => !l.includes(KEY)))
    reply = accept
    signalMatching('cvs', 'c11', 'saved')
    await until(() => calls.length === 5)
  })

  it('moteur en échec : les suppressions sont gardées, puis renvoyées après le délai', async t => {
    configure(url, KEY)
    // `until` attend par setTimeout : le vrai, gardé avant de simuler l'horloge du module.
    const realSetTimeout = globalThis.setTimeout
    const wait = (ms: number) => new Promise(resolve => realSetTimeout(resolve, ms))
    /** Attend ces nombres d'appels et de lignes au journal (5 secondes au plus), puis vérifie qu'il n'en vient pas d'autres. */
    const settledAt = async (callCount: number, logCount: number) => {
      for (let i = 0; i < 1000 && (calls.length < callCount || logged.length < logCount); i++) await wait(5)
      await wait(50)
      assert.deepEqual([calls.length, logged.length], [callCount, logCount])
    }
    t.mock.timers.enable({ apis: ['setTimeout'] })
    reply = res => { res.writeHead(503).end() }
    signalMatching('cvs', 'efface1', 'deleted')
    signalMatching('cvs', 'efface2', 'deleted')
    signalMatching('cvs', 'modifie', 'saved')
    await settledAt(3, 3)
    reply = accept
    calls = []
    t.mock.timers.tick(4 * 60_000)
    await settledAt(0, 3)
    t.mock.timers.tick(60_000)
    await settledAt(2, 3)
    assert.deepEqual([...calls].sort(), [`DELETE /v1/cvs/efface1 Bearer ${KEY}`, `DELETE /v1/cvs/efface2 Bearer ${KEY}`])
    t.mock.timers.tick(10 * 60_000)
    await settledAt(2, 3)
  })

  it('variables vides : aucun appel, rien au journal', async () => {
    configure(undefined, undefined)
    signalMatching('cvs', 'cv1', 'saved')
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual([calls, logged], [[], []])
  })

  it('réglage incomplet, adresse sans https, clé trop courte ou avec un retour à la ligne : aucun appel, la variable en cause est nommée', async () => {
    for (const [address, key, variable] of [
      [undefined, KEY, 'MATCHING_SYNC_API_URL'], ['http://moteur.exemple.fr', KEY, 'MATCHING_SYNC_API_URL'],
      [url, undefined, 'MATCHING_SYNC_API_TOKEN'], [url, 'courte', 'MATCHING_SYNC_API_TOKEN'], [url, `${KEY}\nx`, 'MATCHING_SYNC_API_TOKEN'],
    ] as const) {
      logged = []
      configure(address, key)
      signalMatching('cvs', 'cv1', 'saved')
      await until(() => logged.length === 1)
      assert.ok(logged[0].includes(variable), logged[0])
      assert.ok(!key || !logged[0].includes(key))
    }
    assert.deepEqual(calls, [])
  })

  it('redirection jamais suivie : la clé ne part pas ailleurs', async () => {
    configure(url, KEY)
    reply = res => { res.writeHead(307, { Location: `${url}/ailleurs` }).end() }
    signalMatching('cvs', 'cv1', 'saved')
    await until(() => logged.length === 1)
    assert.equal(calls.length, 1)
  })

  it('identifiant qui sortirait de l\'adresse : refusé, sans être recopié au journal', async () => {
    configure(url, KEY)
    for (const id of ['../offres/o1', 'a/b', 'a?b', '']) signalMatching('cvs', id, 'saved')
    await until(() => logged.length === 4)
    assert.deepEqual(calls, [])
    assert.ok(logged.every(l => !l.includes('..')))
  })
})
