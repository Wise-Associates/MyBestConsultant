import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BEST_PEOPLE, foundPeople, groupByPerson, rowToAdd, type PersonSource } from './found-people'
import { EMPTY_MATCHING_FILTERS, filterPeople } from './matching-filters'

type Row = Parameters<typeof foundPeople>[0][number]
const row = (source: Row['source'], id: string, score: number | null, more: Partial<Row> = {}): Row =>
  ({ source, id, score, name: `Personne ${id}`, email: `${id}@exemple.fr`, cvFileId: 'cv', alreadyInFunnel: source === 'application', ...more })

describe('personnes trouvées pour une offre', () => {
  it('sans ligne, ne compte personne', () => {
    assert.deepEqual(foundPeople([]), { total: 0, bySource: { vivier: 0, mbcSearch: 0, pool: 0, application: 0 }, top: 0, good: 0, scored: 0, bestScore: null, best: [] })
  })

  it('compte plus de 90, et 65 ou plus', () => {
    const r = foundPeople([row('vivier', 'a', 91), row('vivier', 'b', 90), row('pool', 'c', 65), row('pool', 'd', 64), row('application', 'e', null)])
    assert.deepEqual([r.total, r.top, r.good], [5, 1, 3])
  })

  it('compte une fois une personne de la base ajoutée au funnel, avec son score de matching', () => {
    const r = foundPeople([
      row('application', 'app1', 70, { candidateId: 'c1', applicationId: 'app1', email: 'ana@exemple.fr' }),
      row('pool', 'm1', 82, { candidateId: 'c1', email: 'ana@exemple.fr', alreadyInFunnel: true }),
    ])
    assert.equal(r.total, 1)
    assert.deepEqual(r.best[0], { id: 'm1', name: 'Personne m1', source: 'pool', score: 82, inFunnel: true, href: '/recruiter/candidate-preview/pool/c1' })
  })

  it('rapproche un CV du vivier de la candidature par l\'adresse, sans tenir compte de la casse', () => {
    const r = foundPeople([
      row('vivier', 'cv1', 88, { email: 'Ana@Exemple.fr' }),
      row('application', 'app1', 70, { candidateId: 'c1', applicationId: 'app1', email: 'ana@exemple.fr' }),
    ])
    assert.deepEqual([r.total, r.bySource.vivier, r.bySource.application], [1, 1, 0])
    assert.equal(r.best[0].inFunnel, true)
  })

  it('ne confond pas deux personnes sans adresse', () => {
    assert.equal(foundPeople([row('vivier', 'a', 80, { email: '' }), row('vivier', 'b', 80, { email: '' })]).total, 2)
    assert.equal(foundPeople([row('pool', 'a', 80, { email: '', candidateId: 'c1' }), row('vivier', 'b', 80, { email: '' })]).total, 2)
  })

  it('distingue les profils MBC Search (sans fichier de CV) des CV importés', () => {
    const r = foundPeople([row('vivier', 'a', 80), row('vivier', 'b', 70, { cvFileId: '' })])
    assert.deepEqual([r.bySource.vivier, r.bySource.mbcSearch], [1, 1])
  })

  it('montre les meilleurs, jamais un profil sous 65', () => {
    const r = foundPeople([...Array.from({ length: 6 }, (_, i) => row('pool', `p${i}`, 70 + i)), row('pool', 'bas', 40)])
    assert.deepEqual(r.best.map(p => p.score), [75, 74, 73, 72])
    assert.equal(r.best.length, BEST_PEOPLE)
    const low = foundPeople([row('pool', 'bas', 40)])
    assert.deepEqual([low.best, low.scored, low.bestScore], [[], 1, 40])
  })
})

describe('une ligne par personne (« Analyser »)', () => {
  // Cas signalé le 2026-12-16 (personnes fictives) : deux candidats de la base ajoutés au funnel avaient deux lignes.
  const rows = [
    row('pool', 'm1', 72, { candidateId: 'c1', email: 'ana@exemple.fr', alreadyInFunnel: true }),
    row('application', 'app2', 66, { candidateId: 'c2', applicationId: 'app2', email: 'leo@exemple.fr' }),
    row('pool', 'm2', 64, { candidateId: 'c2', email: 'leo@exemple.fr', alreadyInFunnel: true }),
    row('application', 'app1', 59, { candidateId: 'c1', applicationId: 'app1', email: 'ana@exemple.fr' }),
    row('vivier', 'cv1', 53), row('vivier', 'cv2', 40, { cvFileId: '' }),
    row('application', 'app3', null, { candidateId: 'c3', applicationId: 'app3' }),
  ]

  it('réunit les notations d\'une personne, celle du matching d\'abord', () => {
    assert.deepEqual(groupByPerson(rows).map(p => [p.source, p.inFunnel, ...p.rows.map(r => r.id)]), [
      ['pool', true, 'm1', 'app1'], ['pool', true, 'm2', 'app2'], ['vivier', false, 'cv1'], ['mbcSearch', false, 'cv2'], ['application', true, 'app3'],
    ])
  })

  it('garde la meilleure notation de deux CV de la même personne dans les viviers', () => {
    const [p] = groupByPerson([row('vivier', 'ancien', 50, { email: 'ana@exemple.fr' }), row('vivier', 'nouveau', 80, { email: 'ana@exemple.fr' })])
    assert.deepEqual(p.rows.map(r => r.id), ['nouveau', 'ancien'])
    assert.equal(p.main.score, 80)
  })

  it('ajoute au funnel la notation affichée, sinon une autre qui a un CV', () => {
    const [p] = groupByPerson([row('vivier', 'mbc', 80, { email: 'ana@exemple.fr', cvFileId: '' }), row('pool', 'm1', 70, { candidateId: 'c1', email: 'ana@exemple.fr' })])
    assert.deepEqual([p.source, rowToAdd(p).id, rowToAdd(p, p.rows[1]).id], ['mbcSearch', 'm1', 'm1'])
    const [both] = groupByPerson([row('vivier', 'cv1', 80, { email: 'ana@exemple.fr' }), row('pool', 'm1', 70, { candidateId: 'c1', email: 'ana@exemple.fr' })])
    assert.deepEqual([rowToAdd(both).id, rowToAdd(both, both.rows[1]).id], ['cv1', 'm1'])
    // Aucun CV : la ligne elle-même, refusée par le serveur avec sa raison.
    const [none] = groupByPerson([row('vivier', 'mbc', 80, { cvFileId: '' })])
    assert.equal(rowToAdd(none).id, 'mbc')
  })

  it('affiche les mêmes nombres que « Trouver un candidat »', () => {
    const found = foundPeople(rows)
    const people = groupByPerson(rows)
    const count = (f: Partial<typeof EMPTY_MATCHING_FILTERS>) => filterPeople(people, { ...EMPTY_MATCHING_FILTERS, ...f }).length
    assert.deepEqual([count({}), count({ score: 'match' })], [found.total, found.good])
    for (const source of Object.keys(found.bySource) as PersonSource[]) assert.equal(count({ source }), found.bySource[source], source)
  })
})
