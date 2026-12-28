import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_GROUPS, MAX_GROUP_NAME_LENGTH, MAX_SAVED_CONVERSATIONS, createSearch, groupsOf, parseGroupName, planFiling, searchTerms, summarizeTurns,
} from './conversations'
import { turnOf } from './fake-host'
import type { ConversationSummary } from './types'

const summary = (id: string, fields: Partial<ConversationSummary> = {}): ConversationSummary =>
  ({ id, title: id, lastAt: '2026-10-01T00:00:00.000Z', saved: false, group: null, ...fields })

describe('discussions : liste', () => {
  it('une ligne par discussion, la plus récente d\'abord, avec sa première question pour titre, quel que soit l\'ordre de lecture', () => {
    const list = summarizeTurns([
      turnOf('u1', 'c1', 5), turnOf('u1', 'c2', 9, { question: 'Des offres\n  Java ?' }), turnOf('u1', 'c1', 1, { question: 'Combien de CV ?' }), turnOf('u1', 'c1', 3),
    ])
    assert.deepEqual(list.map(c => [c.id, c.title, c.lastAt]), [
      ['c2', 'Des offres Java ?', '2026-10-01T00:09:00.000Z'], ['c1', 'Combien de CV ?', '2026-10-01T00:05:00.000Z'],
    ])
  })

  it('coupe un long titre sans couper un emoji', () => {
    const [{ title }] = summarizeTurns([turnOf('u1', 'c1', 1, { question: `${'a'.repeat(88)}😀 fin` })])
    assert.equal(title, `${'a'.repeat(88)}…`)
  })

  it('rangement interrompu : l\'état du dernier échange, écrit en dernier, donc l\'ancien', () => {
    const [c] = summarizeTurns([turnOf('u1', 'c1', 1, { saved: true, group: 'Java' }), turnOf('u1', 'c1', 2)])
    assert.deepEqual([c.saved, c.group], [false, null])
  })
})

describe('discussions : groupes', () => {
  it('nom : espaces réduits, caractères de contrôle retirés, longueur bornée', () => {
    assert.deepEqual(parseGroupName('  Client \n Dupont\u0000 '), { ok: true, name: 'Client Dupont' })
    assert.equal(parseGroupName('é'.normalize('NFD').repeat(MAX_GROUP_NAME_LENGTH)).ok, true, 'accents décomposés comptés une fois')
    for (const bad of ['', '  ', 'a'.repeat(MAX_GROUP_NAME_LENGTH + 1), 3, null]) assert.equal(parseGroupName(bad).ok, false)
  })

  it('nom démesuré refusé avant tout traitement : normaliser des milliers d\'accents bloquerait le serveur', () => {
    const started = performance.now()
    assert.equal(parseGroupName(`a${'\u0301'.repeat(20_000)}${'\u0316'.repeat(20_000)}`).ok, false)
    assert.ok(performance.now() - started < 100)
  })

  it('même groupe malgré la casse, les accents et les espaces ; ordre alphabétique', () => {
    assert.deepEqual(groupsOf([
      summary('a', { saved: true, group: 'Sécurité' }), summary('b', { saved: true, group: 'securite' }), summary('c', { saved: true, group: 'Data' }), summary('d'),
    ]), ['Data', 'Sécurité'])
  })

  it('ranger dans un groupe enregistre aussi la discussion, avec l\'écriture du groupe existant', () => {
    const list = [summary('a'), summary('b', { saved: true, group: 'Java' })]
    assert.deepEqual(planFiling(list, 'a', { saved: false, group: 'JAVA' }), { ok: true, filing: { saved: true, group: 'Java' } })
    assert.deepEqual(planFiling(list, 'b', { saved: false, group: null }), { ok: true, filing: { saved: false, group: null } })
  })

  it('refuse au-delà du nombre de discussions enregistrées, mais laisse déplacer ou retirer celles qui le sont', () => {
    const full = Array.from({ length: MAX_SAVED_CONVERSATIONS }, (_, i) => summary(`s${i}`, { saved: true }))
    const list = [...full, summary('new')]
    assert.equal(planFiling(list, 'new', { saved: true, group: null }).ok, false)
    assert.equal(planFiling(list, 'new', { saved: true, group: 'Java' }).ok, false)
    assert.equal(planFiling(list, 's0', { saved: true, group: 'Java' }).ok, true)
    assert.equal(planFiling(list, 's0', { saved: false, group: null }).ok, true)
    assert.equal(planFiling(list.slice(1), 'new', { saved: true, group: null }).ok, true)
  })

  it('refuse un groupe de trop, sauf si la discussion était seule dans le sien', () => {
    const list = Array.from({ length: MAX_GROUPS }, (_, i) => summary(`g${i}`, { saved: true, group: `Groupe ${i}` }))
    assert.equal(planFiling([...list, summary('new')], 'new', { saved: true, group: 'De trop' }).ok, false)
    assert.equal(planFiling([...list, summary('new')], 'new', { saved: true, group: 'groupe 3' }).ok, true)
    assert.equal(planFiling(list, 'g0', { saved: true, group: 'Nouveau nom' }).ok, true)
  })
})

describe('discussions : recherche', () => {
  const run = (text: string, turns: ReturnType<typeof turnOf>[]) => {
    const search = createSearch(searchTerms(text))
    turns.forEach(search.visit)
    return search.hits()
  }

  it('trouve un mot sans tenir compte de la casse, des accents ni de l\'apostrophe', () => {
    const turns = [turnOf('u1', 'c1', 1, { question: 'CV d’un DÉVELOPPEUR à Orléans' }), turnOf('u1', 'c2', 2)]
    for (const text of ['developpeur', 'Développeur', 'orleans', 'd\'un', 'de\u0301veloppeur']) assert.deepEqual(run(text, turns).map(h => h.id), ['c1'], text)
    assert.deepEqual(run('absent', turns), [])
  })

  it('exige tous les mots, répartis au besoin entre les échanges d\'une même discussion', () => {
    const turns = [
      turnOf('u1', 'c1', 1, { question: 'Java' }), turnOf('u1', 'c1', 2, { answer: 'Trois CV à Lyon' }), turnOf('u1', 'c2', 3, { question: 'Java à Paris' }),
    ]
    assert.deepEqual(run('java lyon', turns).map(h => h.id), ['c1'])
  })

  it('lit ce qui est affiché : ni l\'adresse d\'un lien ni les marques de gras', () => {
    const turns = [turnOf('u1', 'c1', 1, { answer: 'Voir **Java** : [CV 1](https://app.exemple.fr/api/cv/abc123)' })]
    assert.deepEqual(run('abc123', turns), [])
    assert.deepEqual(run('cv java', turns), [{ id: 'c1', excerpt: 'Voir Java : CV 1' }])
  })

  it('extrait centré sur le mot trouvé, coupé des deux côtés', () => {
    const [{ excerpt }] = run('kafka', [turnOf('u1', 'c1', 1, { answer: `${'avant '.repeat(40)}Kafka${' après'.repeat(40)}` })])
    assert.match(excerpt, /^….*Kafka.*…$/)
    assert.ok(excerpt.length < 140)
  })

  it('les caractères spéciaux sont cherchés tels quels ; rien à chercher dans des espaces', () => {
    assert.deepEqual(run('c++', [turnOf('u1', 'c1', 1, { question: 'C++ embarqué' }), turnOf('u1', 'c2', 2, { question: 'C#' })]).map(h => h.id), ['c1'])
    assert.deepEqual(searchTerms('   '), [])
  })
})
