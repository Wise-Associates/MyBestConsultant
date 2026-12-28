import { after, afterEach, before, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { matchingOfferIds, rankCvsForOffer, rankOffersForCv, rankedFirst, rankingNotice, ranksOffers, type Ranking } from './matching-api'

// Données fictives.
const CV_KEY = 'cle-fictive-des-cv-0123456789abcdef'
const OFFERS_KEY = 'cle-fictive-des-offres-0123456789ab'
const CV_TEXT = 'Texte confidentiel du CV fictif'

describe('moteur de matching : appels', () => {
  let server: Server
  let env: Record<string, string>
  let reply: (req: IncomingMessage, res: ServerResponse) => void
  let calls: { url: string; auth: string | undefined }[] = []
  let logged: string[] = []
  // Un classement est réutilisé 10 minutes : chaque essai pose sa propre question.
  let asked = 0
  const newOffer = () => `offre${++asked}`

  before(async () => {
    server = createServer((req, res) => {
      calls.push({ url: req.url ?? '', auth: req.headers.authorization })
      reply(req, res)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    env = {
      MATCHING_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      MATCHING_API_KEY: CV_KEY, MATCHING_API_OFFRES_KEY: OFFERS_KEY,
    }
    const keep = (...args: unknown[]) => { logged.push(args.map(String).join(' ')) }
    mock.method(console, 'error', keep)
    mock.method(console, 'info', keep)
    mock.method(console, 'warn', keep)
  })
  after(() => {
    mock.restoreAll()
    server.closeAllConnections()
    server.close()
  })
  afterEach(() => {
    calls = []
    logged = []
  })

  const json = (status: number, body: unknown) => (_req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
  }
  const cvs = (...ids: string[]) => ({ candidats: ids.map((cv_id, i) => ({ rang: i + 1, cv_id, cv: { profil: CV_TEXT } })) })

  it('donne les CV d\'une offre dans l\'ordre du moteur, avec la clé des CV', async () => {
    reply = json(200, cvs('c2', 'c1', 'c2'))
    assert.deepEqual(await rankCvsForOffer(['off1'], env), { status: 'ranked', ids: ['c2', 'c1'] })
    assert.deepEqual(calls, [{ url: '/v1/offres/off1/candidats?nombre=50', auth: `Bearer ${CV_KEY}` }])
  })

  it('donne les offres publiées d\'un CV, avec la clé des offres', async () => {
    reply = json(200, { offres: [{ rang: 1, offre_id: 'o1' }, { rang: 2, offre_id: 'aoo2' }] })
    assert.deepEqual(await rankOffersForCv('cv1', env), { status: 'ranked', ids: ['o1', 'aoo2'] })
    assert.deepEqual(calls, [{ url: '/v1/cvs/cv1/offres?nombre=50&genre=offre', auth: `Bearer ${OFFERS_KEY}` }])
  })

  it('offre tout juste publiée : passe par son appel d\'offres, déjà connu du moteur', async () => {
    reply = (req, res) => (req.url?.includes('/aoabc/') ? json(404, { detail: 'Offre inconnue' }) : json(200, cvs('c1')))(req, res)
    assert.deepEqual(await rankCvsForOffer(matchingOfferIds('aoabc'), env), { status: 'ranked', ids: ['c1'] })
    assert.deepEqual(calls.map(c => c.url.split('?')[0]), ['/v1/offres/aoabc/candidats', '/v1/offres/abc/candidats'])
  })

  it('n\'essaie pas l\'appel d\'offres quand le moteur est en panne', async () => {
    reply = json(503, { detail: 'Recherche momentanément indisponible' })
    assert.deepEqual(await rankCvsForOffer(['aoabc', 'abc'], env), { status: 'unavailable' })
    assert.equal(calls.length, 1)
  })

  it('distingue offre inconnue, offre sans organisation et panne', async () => {
    for (const [status, expected] of [[404, 'unknown'], [422, 'unsupported'], [401, 'unavailable'], [500, 'unavailable']] as const) {
      reply = json(status, { detail: 'x' })
      assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: expected }, String(status))
    }
  })

  it('réponse hors format, coupée ou trop lente : indisponible, sans texte de CV ni clé dans les journaux', async () => {
    reply = json(200, { candidats: [{ cv_id: '../autre', cv: { profil: CV_TEXT } }] })
    assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: 'unavailable' })
    reply = (_req, res) => { res.writeHead(200).end(`{"candidats": [{"cv_id": "c1", "cv": "${CV_TEXT}`) }
    assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: 'unavailable' })
    reply = (_req, res) => { res.writeHead(200).end(`${CV_TEXT} au lieu de JSON`) }
    assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: 'unavailable' })
    reply = () => undefined
    assert.deepEqual(await rankCvsForOffer([newOffer()], env, 50), { status: 'unavailable' })
    assert.equal(logged.length, 4)
    for (const line of logged) assert.doesNotMatch(line, /confidentiel|Texte|cle-fictive/)
  })

  it('ne suit pas une redirection, qui emmènerait la clé ailleurs', async () => {
    reply = (req, res) => { res.writeHead(302, { Location: `${env.MATCHING_API_URL}/ailleurs` }).end() }
    assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: 'unavailable' })
    assert.equal(calls.length, 1)
  })

  it('serveur injoignable : la cause est journalisée', async () => {
    const closed = createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const { port } = closed.address() as AddressInfo
    await new Promise(resolve => closed.close(resolve))
    assert.deepEqual(await rankCvsForOffer([newOffer()], { ...env, MATCHING_API_URL: `http://127.0.0.1:${port}` }), { status: 'unavailable' })
    assert.match(logged.join(' '), /ECONNREFUSED/)
    assert.doesNotMatch(logged.join(' '), /cle-fictive/)
  })

  it('choisit les offres des nouveaux candidats seulement avec son adresse et la clé des offres', () => {
    assert.equal(ranksOffers(env), true)
    assert.equal(ranksOffers({ ...env, MATCHING_API_URL: '' }), false)
    assert.equal(ranksOffers({ ...env, MATCHING_API_OFFRES_KEY: '' }), false)
  })

  it('n\'appelle rien sans adresse ou sans la clé du sens demandé', async () => {
    assert.deepEqual(await rankCvsForOffer(['off1'], {}), { status: 'off' })
    assert.deepEqual(await rankCvsForOffer(['off1'], { ...env, MATCHING_API_KEY: '' }), { status: 'off' })
    assert.deepEqual(await rankOffersForCv('cv1', { ...env, MATCHING_API_OFFRES_KEY: '' }), { status: 'off' })
    assert.equal(calls.length, 0)
  })

  it('refuse une adresse en clair ou une clé mal copiée, sans rien envoyer ni citer leur valeur', async () => {
    const refused = [
      { MATCHING_API_URL: 'http://matching.exemple.fr' }, { MATCHING_API_KEY: 'courte' },
      { MATCHING_API_KEY: `${CV_KEY}\n${CV_KEY}` }, { MATCHING_API_KEY: `${CV_KEY} ${CV_KEY}` },
    ]
    for (const wrong of refused) assert.deepEqual(await rankCvsForOffer([newOffer()], { ...env, ...wrong }), { status: 'unavailable' })
    assert.equal(calls.length, 0)
    assert.match(logged[0], /MATCHING_API_URL : https attendu/)
    assert.match(logged[1], /MATCHING_API_KEY : 32 caractères/)
    assert.equal(logged.length, refused.length)
    assert.doesNotMatch(logged.join(' '), /exemple|courte|cle-fictive/)
  })

  it('réutilise un classement 10 minutes, et partage un appel identique déjà en cours', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) })
    try {
      reply = json(200, cvs('c1'))
      const offer = newOffer()
      // Base candidats et viviers d'une même offre, notés en même temps.
      const both = await Promise.all([rankCvsForOffer([offer], env), rankCvsForOffer([offer], env)])
      assert.deepEqual(both, [{ status: 'ranked', ids: ['c1'] }, { status: 'ranked', ids: ['c1'] }])
      mock.timers.tick(10 * 60_000 - 1)
      await rankCvsForOffer([offer], env)
      assert.equal(calls.length, 1)
      mock.timers.tick(1)
      await rankCvsForOffer([offer], env)
      assert.equal(calls.length, 2)
    } finally {
      mock.timers.reset()
    }
  })

  it('ne garde pas un échec : l\'essai suivant interroge de nouveau le moteur', async () => {
    const offer = newOffer()
    for (const status of [503, 404]) {
      reply = json(status, {})
      await rankCvsForOffer([offer], env)
    }
    reply = json(200, cvs('c1'))
    assert.deepEqual(await rankCvsForOffer([offer], env), { status: 'ranked', ids: ['c1'] })
  })

  it('trois appels à la fois au plus ; les suivants se passent du moteur, puis la place se libère', async () => {
    const waiting: ServerResponse[] = []
    const allArrived = new Promise<void>(resolve => {
      reply = (_req, res) => { if (waiting.push(res) === 3) resolve() }
    })
    const three = [1, 2, 3].map(() => rankCvsForOffer([newOffer()], env))
    await allArrived
    assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: 'unavailable' })
    assert.equal(calls.length, 3)
    for (const res of waiting) res.writeHead(200).end(JSON.stringify(cvs('c1')))
    assert.deepEqual((await Promise.all(three)).map(r => r.status), ['ranked', 'ranked', 'ranked'])
    reply = json(200, cvs('c2'))
    assert.deepEqual(await rankCvsForOffer([newOffer()], env), { status: 'ranked', ids: ['c2'] })
  })
})

describe('moteur de matching : ordre de notation et message', () => {
  const ranked: Ranking = { status: 'ranked', ids: ['m1', 'm2'] }

  it('place les choix du moteur avant ceux du filtre habituel, chacun une fois', () => {
    assert.deepEqual(rankedFirst(ranked, ['f1', 'm2', 'f2']), ['m1', 'm2', 'f1', 'f2'])
    assert.deepEqual(rankedFirst({ status: 'unavailable' }, ['f1']), ['f1'])
  })

  it('dit au recruteur pourquoi le moteur n\'a pas choisi, et se tait quand il a répondu ou n\'est pas réglé', () => {
    assert.equal(rankingNotice(ranked), undefined)
    assert.equal(rankingNotice({ status: 'off' }), undefined)
    assert.match(rankingNotice({ status: 'unknown' }) ?? '', /ne connaît pas encore cette offre/)
    assert.match(rankingNotice({ status: 'unsupported' }) ?? '', /partagées par la plateforme/)
    assert.match(rankingNotice({ status: 'unavailable' }) ?? '', /ne répond pas/)
  })

  it('une offre qui ne vient pas d\'un appel d\'offres n\'a qu\'un identifiant', () => {
    assert.deepEqual(matchingOfferIds('6745a1b2c3d4e5f6a7b8'), ['6745a1b2c3d4e5f6a7b8'])
  })
})
