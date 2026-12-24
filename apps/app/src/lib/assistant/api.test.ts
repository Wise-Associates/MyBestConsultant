import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { outcomeOf } from '@/lib/ai/usage'
import {
  AssistantApiError, answerText, apiProviderName, apiRequestBody, askAssistantApi, assistantApiConfig, usesAssistantApi, withoutApiExchanges,
  type AssistantApiAnswer,
} from './api'
import { splitLinks } from '@/assistant/core/links'

const TOKEN = 'jeton-fictif-de-test-0123456789abcdef'
const URL_OK = 'https://assistant.exemple.fr'
const ORIGINS = ['https://app.exemple.fr', 'https://www.exemple.fr']
const recruiter = { id: 'u1', role: 'recruiter', tenantId: 'org1' }

describe('API de l\'assistant : réglages', () => {
  it('n\'est utilisée que si ses deux variables sont remplies', () => {
    assert.equal(usesAssistantApi({ ASSISTANT_API_URL: URL_OK, ASSISTANT_API_TOKEN: TOKEN }), true)
    for (const env of [{}, { ASSISTANT_API_URL: '', ASSISTANT_API_TOKEN: '' }, { ASSISTANT_API_URL: URL_OK }, { ASSISTANT_API_TOKEN: TOKEN }]) {
      assert.equal(usesAssistantApi(env), false)
    }
  })

  it('donne l\'adresse de la route', () => {
    for (const url of [URL_OK, `${URL_OK}/`]) {
      assert.deepEqual(assistantApiConfig({ ASSISTANT_API_URL: url, ASSISTANT_API_TOKEN: TOKEN }), { endpoint: `${URL_OK}/v1/reponses`, token: TOKEN })
    }
    assert.equal(assistantApiConfig({ ASSISTANT_API_URL: 'http://127.0.0.1:8000', ASSISTANT_API_TOKEN: TOKEN }).endpoint, 'http://127.0.0.1:8000/v1/reponses')
  })

  it('refuse une adresse en clair, avec un chemin ou illisible, et un jeton trop court, sans citer leur valeur', () => {
    for (const url of ['http://assistant.exemple.fr', `${URL_OK}/v1/reponses`, 'assistant.exemple.fr', 'https://u:secret@assistant.exemple.fr', 'ftp://localhost']) {
      assert.throws(() => assistantApiConfig({ ASSISTANT_API_URL: url, ASSISTANT_API_TOKEN: TOKEN }), (err: Error) => /^ASSISTANT_API_URL/.test(err.message) && !err.message.includes('secret'), url)
    }
    assert.throws(() => assistantApiConfig({ ASSISTANT_API_URL: URL_OK, ASSISTANT_API_TOKEN: 'court' }), (err: Error) => /^ASSISTANT_API_TOKEN/.test(err.message) && !err.message.includes('court'))
  })
})

describe('API de l\'assistant : demande', () => {
  it('transmet l\'utilisateur de la session ; l\'organisation, pour un recruteur seulement', () => {
    assert.deepEqual(apiRequestBody(recruiter, 'Q ?', []), {
      question: 'Q ?', utilisateur: { id: 'u1', role: 'recruiter', organisation_id: 'org1', langue: 'fr' }, historique: [],
    })
    assert.deepEqual(apiRequestBody({ id: 'u2', role: 'candidate', tenantId: 'org1' }, 'Q ?', []).utilisateur, { id: 'u2', role: 'candidate', langue: 'fr' })
  })

  it('envoie les échanges passés par paires, sans les liens des réponses', () => {
    const body = apiRequestBody(recruiter, 'q3', [
      { role: 'user', content: 'q1' }, { role: 'assistant', content: 'r1 [CV 1](https://app.exemple.fr/cv/vivier/a1).' },
      { role: 'user', content: 'q2' }, { role: 'assistant', content: 'r2' },
    ])
    assert.deepEqual(body.historique, [{ question: 'q1', reponse: 'r1.' }, { question: 'q2', reponse: 'r2' }])
  })
})

describe('API de l\'assistant : retour au modèle de Config IA', () => {
  it('ne lui envoie pas les échanges auxquels l\'API a répondu', () => {
    assert.deepEqual(withoutApiExchanges([
      { role: 'user', content: 'Un profil Java ?' }, { role: 'assistant', content: 'Extrait de CV', provider: apiProviderName('m1') },
      { role: 'user', content: 'Et ensuite ?' }, { role: 'assistant', content: 'Autre extrait', provider: apiProviderName(null) },
      { role: 'user', content: 'Comment publier ?' }, { role: 'assistant', content: 'Ouvrez…', provider: 'claude' },
    ]).map(m => m.content), ['Comment publier ?', 'Ouvrez…'])
  })
})

describe('API de l\'assistant : texte affiché', () => {
  const answer = (texte: string, over: Partial<AssistantApiAnswer> = {}): AssistantApiAnswer => ({
    texte, modele: 'm', coupee: false, sources: [
      { etiquette: 'C1', url: 'https://app.exemple.fr/cv/vivier/a1' }, { etiquette: 'C2', url: null },
      { etiquette: 'O1', url: 'https://www.exemple.fr/jobs/j1' }, { etiquette: 'O2', url: 'https://pirate.example/jobs/j2' },
      { etiquette: 'D1', url: null }, { etiquette: 'N1', url: null },
    ], ...over,
  })

  it('change les références de CV et d\'offres en liens et retire celles de l\'aide et des comptages', () => {
    assert.deepEqual(answerText(answer('Deux profils [C1][C2], une offre [C1][O1]. Il y a 12 CV [N1]. Ouvrez « Viviers » [D1].'), ORIGINS), {
      text: 'Deux profils [CV 1](https://app.exemple.fr/cv/vivier/a1), CV 2, une offre [CV 1](https://app.exemple.fr/cv/vivier/a1), [Offre 1](https://www.exemple.fr/jobs/j1). Il y a 12 CV. Ouvrez « Viviers ».',
      droppedLinks: 0,
    })
  })

  it('ne laisse ni virgule orpheline ni mot collé autour d\'une référence', () => {
    const cv1 = '[CV 1](https://app.exemple.fr/cv/vivier/a1)'
    for (const [texte, expected] of [
      ['Voir [C1], [C2].', `Voir ${cv1}, CV 2.`],
      ['- [C2] Développeur Java\n- [C1] Data engineer', `- CV 2 Développeur Java\n- ${cv1} Data engineer`],
      ['Ouvrez « Viviers » [D1], [N1].', 'Ouvrez « Viviers ».'],
      ['Un profil[C1].', `Un profil ${cv1}.`],
      ['Un profil [D1][C1] ([C2])', `Un profil ${cv1} (CV 2)`],
      ['[D1]', ''],
    ]) assert.equal(answerText(answer(texte), ORIGINS).text, expected, texte)
  })

  it('n\'ouvre pas une adresse qui n\'est pas du site, et la compte', () => {
    assert.deepEqual(answerText(answer('Une offre [O2].'), ORIGINS), { text: 'Une offre Offre 2.', droppedLinks: 1 })
  })

  it('ne laisse pas passer un lien écrit par le modèle', () => {
    const { text } = answerText(answer('Voyez [CV 9](https://app.exemple.fr/piege) et [C1](https://pirate.example).'), ORIGINS)
    assert.equal(text, 'Voyez [CV 9] (https://app.exemple.fr/piege) et [CV 1](https://app.exemple.fr/cv/vivier/a1) (https://pirate.example).')
    // Un lien coupé par ce que l'on retire (gras, référence) ne se reforme pas.
    for (const between of ['**', '****', '[D1]', '**[D1]**', ' [N1]']) {
      const kept = answerText(answer(`[Voir]${between}(https://app.exemple.fr/piege)`), ORIGINS).text
      assert.ok(splitLinks(kept, ORIGINS).every(part => !part.href), `${between} → ${kept}`)
    }
  })

  it('retire les marques de gras et de titre, garde les listes', () => {
    assert.equal(answerText(answer('## Étapes\n1. Ouvrez **Mes offres**\n- puis **Publier**'), ORIGINS).text, 'Étapes\n1. Ouvrez Mes offres\n- puis Publier')
  })

  it('signale une réponse coupée', () => {
    assert.equal(answerText(answer('Début de rép', { coupee: true }), ORIGINS).text, 'Début de rép…')
  })
})

describe('API de l\'assistant : appel', () => {
  let server: Server
  let respond: (req: IncomingMessage, body: string, res: ServerResponse) => void
  const config = () => ({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/reponses`, token: TOKEN })
  const body = apiRequestBody(recruiter, 'Question confidentielle ?', [])
  const json = (res: ServerResponse, status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)) }
  const failure = async (timeoutMs?: number): Promise<AssistantApiError> => {
    const err: unknown = await askAssistantApi(config(), body, timeoutMs).then(() => assert.fail('erreur attendue'), e => e)
    assert.ok(err instanceof AssistantApiError)
    assert.ok(!err.message.includes('confidentielle') && !err.message.includes(TOKEN), 'ni la question ni le jeton dans le message')
    return err
  }

  before(async () => {
    server = createServer((req, res) => {
      let data = ''
      req.on('data', chunk => { data += chunk })
      req.on('end', () => respond(req, data, res))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  })
  after(() => { server.closeAllConnections(); server.close() })

  it('envoie le jeton, la question et un identifiant de requête, puis lit la réponse', async () => {
    let seen: { method?: string; url?: string; auth?: string; id?: unknown; body?: unknown } = {}
    respond = (req, data, res) => {
      seen = { method: req.method, url: req.url, auth: req.headers.authorization, id: req.headers['x-request-id'], body: JSON.parse(data) }
      json(res, 200, { texte: 'Bonjour.', sources: [{ etiquette: 'D1', source: 'documents', identifiant: 'x', url: null }], modele: 'm1', coupee: false })
    }
    assert.deepEqual(await askAssistantApi(config(), body), { texte: 'Bonjour.', sources: [{ etiquette: 'D1', url: null }], modele: 'm1', coupee: false })
    assert.deepEqual([seen.method, seen.url, seen.auth, seen.body], ['POST', '/v1/reponses', `Bearer ${TOKEN}`, body])
    assert.match(String(seen.id), /^[A-Za-z0-9_-]{8,64}$/, 'format accepté par l’API')
  })

  it('erreur de l\'API : statut, code et identifiant de requête, jamais le reste du corps', async () => {
    respond = (_req, _data, res) => json(res, 503, { erreur: 'modele_indisponible', message: 'Question confidentielle ?', details: [], requete_id: 'r' })
    const err = await failure()
    assert.match(err.message, /HTTP 503 modele_indisponible, requête [0-9a-f-]{36}$/)
    assert.equal(outcomeOf(err), 'http-503')

    respond = (_req, _data, res) => { res.writeHead(502, { 'Content-Type': 'text/html' }); res.end('<h1>Question confidentielle ?</h1>') }
    assert.match((await failure()).message, /HTTP 502, requête/)
  })

  it('réponse hors format, redirection, délai dépassé, serveur injoignable : des erreurs', async () => {
    respond = (_req, _data, res) => json(res, 200, { texte: 42 })
    assert.match((await failure()).message, /hors format/)

    let redirected = false
    respond = (req, _data, res) => {
      if (req.url === '/ailleurs') redirected = true
      res.writeHead(307, { Location: '/ailleurs' }); res.end()
    }
    await failure()
    assert.equal(redirected, false, 'la question ne suit pas une redirection')

    respond = () => undefined
    assert.equal(outcomeOf(await failure(50)), 'timeout')

    const closed: unknown = await askAssistantApi({ endpoint: 'http://127.0.0.1:1/v1/reponses', token: TOKEN }, body).then(() => null, e => e)
    assert.equal(outcomeOf(closed), 'unreachable')
  })
})
