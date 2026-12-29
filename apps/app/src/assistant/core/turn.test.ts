import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { handoffToSupport, loadLatest, runTurn } from './turn'
import { DISPLAY_TURNS } from './rules'
import { fakeHost, turnOf } from './fake-host'
import type { AnswerCard } from './types'

const NOW = new Date('2026-10-22T10:00:00Z')

describe('assistant : envoi d\'un message', () => {
  it('répond, crée la conversation et enregistre la question avec sa réponse', async () => {
    const { host, saved, calls } = fakeHost()
    const r = await runTurn(host, { conversationId: null, text: ' Comment postuler ? ' }, NOW)
    assert.deepEqual(r, { ok: true, conversationId: 'conv1', answer: 'Réponse.', saved: true })
    assert.equal(saved.length, 1)
    const { userId, conversationId, question, answer, provider } = saved[0]
    assert.deepEqual({ userId, conversationId, question, answer, provider },
      { userId: 'u1', conversationId: 'conv1', question: 'Comment postuler ?', answer: 'Réponse.', provider: 'fake' })
    assert.deepEqual(calls.answer, [{ user: { id: 'u1', role: 'candidate' }, question: 'Comment postuler ?', history: [] }])
  })

  it('envoie l\'historique de la conversation avec la question', async () => {
    const { host, calls } = fakeHost({ saved: [turnOf('u1', 'c9', 1, { question: 'q1', answer: 'r1' })] })
    const r = await runTurn(host, { conversationId: 'c9', text: 'q2' }, NOW)
    assert.equal(r.ok, true)
    assert.equal(calls.answer[0].question, 'q2')
    assert.deepEqual(calls.answer[0].history.map(m => m.content), ['q1', 'r1'])
  })

  it('refuse un visiteur sans droit à l\'assistant, sans appeler le modèle ni compter de quota', async () => {
    const { host, calls } = fakeHost({ user: null })
    const r = await runTurn(host, { conversationId: null, text: 'Bonjour' }, NOW)
    assert.equal(r.ok === false && r.code, 'unauthorized')
    assert.equal(calls.answer.length + calls.quota, 0)
  })

  it('traite la conversation d\'un autre utilisateur comme introuvable', async () => {
    const { host, saved, calls } = fakeHost({ saved: [turnOf('u2', 'c9', 1, { question: 'secret', answer: 'r' })] })
    const r = await runTurn(host, { conversationId: 'c9', text: 'Et alors ?' }, NOW)
    assert.equal(r.ok === false && r.code, 'not_found')
    assert.equal(calls.answer.length + calls.quota, 0)
    assert.equal(saved.length, 1)
  })

  it('refuse une saisie invalide sans compter de quota', async () => {
    for (const input of [{ conversationId: null, text: '' }, { conversationId: '../x', text: 'a' }, { text: 'a' }, 'texte', null]) {
      const { host, calls } = fakeHost()
      const r = await runTurn(host, input, NOW)
      assert.equal(r.ok === false && r.code, 'invalid', JSON.stringify(input))
      assert.equal(calls.quota, 0)
    }
  })

  it('refuse au-delà du quota du jour, sans appeler le modèle, en disant quelle limite est atteinte', async () => {
    const user = fakeHost({ quota: 'user-limit' })
    const r = await runTurn(user.host, { conversationId: null, text: 'Bonjour' }, NOW)
    assert.equal(r.ok === false && r.code, 'quota')
    assert.ok(r.ok === false && /Vous avez atteint/.test(r.error))
    assert.equal(user.calls.answer.length, 0)

    const site = fakeHost({ quota: 'site-limit' })
    const s = await runTurn(site.host, { conversationId: null, text: 'Bonjour' }, NOW)
    assert.equal(s.ok === false && s.code, 'quota')
    assert.ok(s.ok === false && /L’assistant a atteint/.test(s.error), 'pas « vous avez atteint » quand c’est la limite du site')
    assert.equal(site.calls.answer.length, 0)
  })

  it('modèle en échec : erreur explicite, rien d\'enregistré', async () => {
    const { host, saved } = fakeHost({ answer: new Error('LLM API error 529: overloaded') })
    const r = await runTurn(host, { conversationId: null, text: 'Bonjour' }, NOW)
    assert.equal(r.ok === false && r.code, 'unavailable')
    assert.ok(r.ok === false && /réessayez/i.test(r.error))
    assert.equal(saved.length, 0)
  })

  it('modèle sans réponse (refus, texte vide) : invite à reformuler plutôt qu\'à réessayer plus tard', async () => {
    const { host, saved } = fakeHost({ answer: '   ' })
    const r = await runTurn(host, { conversationId: null, text: 'Bonjour' }, NOW)
    assert.equal(r.ok === false && r.code, 'unavailable')
    assert.ok(r.ok === false && /reformulez/i.test(r.error))
    assert.equal(saved.length, 0)
  })

  it('enregistrement impossible après la réponse : la réponse (déjà facturée) est affichée, marquée non enregistrée', async () => {
    const created = fakeHost({ appendFails: true })
    assert.deepEqual(await runTurn(created.host, { conversationId: null, text: 'Bonjour' }, NOW),
      { ok: true, conversationId: null, answer: 'Réponse.', saved: false }, 'nouvelle conversation : aucun identifiant, elle n’existe pas en base')

    const existing = fakeHost({ appendFails: true, saved: [turnOf('u1', 'c9', 1, { question: 'q1', answer: 'r1' })] })
    assert.deepEqual(await runTurn(existing.host, { conversationId: 'c9', text: 'q2' }, NOW),
      { ok: true, conversationId: 'c9', answer: 'Réponse.', saved: false })
  })

  it('discussion supprimée pendant la réponse : elle ne réapparaît pas', async () => {
    const { host, saved } = fakeHost({ saved: [turnOf('u1', 'c9', 1)] })
    const answer = host.answer
    host.answer = async (...args) => { await host.store.remove('u1', 'c9'); return answer(...args) }
    assert.deepEqual(await runTurn(host, { conversationId: 'c9', text: 'q2' }, NOW), { ok: true, conversationId: 'c9', answer: 'Réponse.', saved: false })
    assert.equal(saved.length, 0)
  })

  it('discussion enregistrée pendant la réponse : le nouvel échange est enregistré avec elle', async () => {
    const { host, saved } = fakeHost({ saved: [turnOf('u1', 'c9', 1)] })
    const answer = host.answer
    host.answer = async (...args) => { await host.store.file('u1', 'c9', { saved: true, group: 'Java' }, NOW); return answer(...args) }
    await runTurn(host, { conversationId: 'c9', text: 'q2' }, NOW)
    assert.deepEqual(saved.map(s => [s.saved, s.group]), [[true, 'Java'], [true, 'Java']])
  })
})

describe('assistant : reprise de la dernière conversation', () => {
  it('renvoie la dernière conversation de l\'utilisateur, jamais celle d\'un autre', async () => {
    const { host } = fakeHost({ saved: [
      turnOf('u1', 'c1', 1, { question: 'q1', answer: 'r1' }),
      turnOf('u2', 'c2', 1, { question: 'q2', answer: 'r2' }),
    ] })
    assert.deepEqual(await loadLatest(host), { ok: true, conversation: {
      conversationId: 'c1', messages: [{ role: 'user', content: 'q1' }, { role: 'assistant', content: 'r1' }], omitted: false, saved: false, group: null,
    } })
  })

  it('discussion plus longue que l\'affichage : les derniers échanges, en le disant', async () => {
    const turns = Array.from({ length: DISPLAY_TURNS + 3 }, (_, i) => turnOf('u1', 'c1', i))
    const long = await loadLatest(fakeHost({ saved: turns }).host)
    assert.ok(long.ok && long.conversation)
    assert.equal(long.conversation.messages.length, DISPLAY_TURNS * 2)
    assert.equal(long.conversation.messages[0].content, 'q3')
    assert.equal(long.conversation.omitted, true)
    const exact = await loadLatest(fakeHost({ saved: turns.slice(0, DISPLAY_TURNS) }).host)
    assert.equal(exact.ok && exact.conversation?.omitted, false)
  })

  it('aucune conversation : null ; visiteur sans droit : refusé', async () => {
    assert.deepEqual(await loadLatest(fakeHost().host), { ok: true, conversation: null })
    const r = await loadLatest(fakeHost({ user: null }).host)
    assert.equal(r.ok === false && r.code, 'unauthorized')
  })
})

describe('assistant : fiches des éléments cités', () => {
  const card = (label: string): AnswerCard => ({ label, title: 'Marie Exemple', facts: [], details: null, links: [] })

  it('accompagne la réponse, avec l\'utilisateur de la session', async () => {
    const { host } = fakeHost({ answer: 'Voir CV 1.' })
    const asked: unknown[] = []
    host.cards = async (user, answers) => { asked.push([user, answers]); return answers.map(() => [card('CV 1')]) }
    assert.deepEqual(await runTurn(host, { conversationId: null, text: 'Qui ?' }, NOW),
      { ok: true, conversationId: 'conv1', answer: 'Voir CV 1.', saved: true, cards: [card('CV 1')] })
    assert.deepEqual(asked, [[{ id: 'u1', role: 'candidate' }, ['Voir CV 1.']]])
  })

  it('relues à chaque ouverture, une par réponse, jamais enregistrées', async () => {
    const { host, saved } = fakeHost({ saved: [turnOf('u1', 'c1', 1), turnOf('u1', 'c1', 2)] })
    host.cards = async (_user, answers) => answers.map(answer => (answer === 'r2' ? [card('CV 4')] : []))
    const r = await loadLatest(host)
    assert.deepEqual(r.ok && r.conversation?.messages, [
      { role: 'user', content: 'q1' }, { role: 'assistant', content: 'r1', cards: [] },
      { role: 'user', content: 'q2' }, { role: 'assistant', content: 'r2', cards: [card('CV 4')] },
    ])
    assert.equal(JSON.stringify(saved).includes('Marie'), false)
  })

  it('illisibles : la réponse et la discussion s\'affichent quand même, en le disant (null)', async () => {
    const { host, saved } = fakeHost({ saved: [turnOf('u1', 'c1', 1)] })
    host.cards = async () => { throw new Error('Appwrite indisponible') }
    assert.deepEqual(await runTurn(host, { conversationId: 'c1', text: 'Qui ?' }, NOW),
      { ok: true, conversationId: 'c1', answer: 'Réponse.', saved: true, cards: null })
    assert.equal(saved.length, 2)
    const r = await loadLatest(host)
    assert.deepEqual(r.ok && r.conversation?.messages.map(m => m.cards), [undefined, null, undefined, null])
  })
})

describe('assistant : transmission au support', () => {
  it('transmet la conversation de l\'utilisateur', async () => {
    const { host, calls } = fakeHost({ saved: [turnOf('u1', 'c1', 1, { question: 'Ma question', answer: 'Ma réponse' })] })
    assert.deepEqual(await handoffToSupport(host, 'c1'), { ok: true, url: '/support/t1' })
    assert.match(calls.handoff[0], /Utilisateur : Ma question/)
  })

  it('refuse la conversation d\'un autre, un identifiant invalide ou un visiteur sans droit', async () => {
    const saved = [turnOf('u2', 'c1', 1, { question: 'q', answer: 'r' })]
    const other = fakeHost({ saved })
    assert.equal((await handoffToSupport(other.host, 'c1')).ok, false)
    assert.equal(other.calls.handoff.length, 0)
    assert.equal((await handoffToSupport(fakeHost().host, '../x')).ok, false)
    assert.equal((await handoffToSupport(fakeHost({ user: null }).host, 'c1')).ok, false)
  })
})
