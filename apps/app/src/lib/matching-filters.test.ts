import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_MATCHING_FILTERS, filterPeople, isFilteringMatches, matchingFiltersFromSearchParams, withMatchingFilters,
  type FilterablePerson, type MatchingFilters, type MatchRow,
} from './matching-filters'

// Candidats fictifs, une notation chacun.
const person = (id: string, source: FilterablePerson['source'], main: Omit<MatchRow, 'source'>, inFunnel = source === 'application') => {
  const r: MatchRow = { source: source === 'mbcSearch' ? 'vivier' : source, ...main }
  return { id, source, inFunnel, main: r, rows: [r] }
}
const people = [
  person('a', 'application', { name: 'Élodie Martin', email: 'elodie.martin@exemple.fr', score: 82 }),
  person('b', 'pool', { name: 'Jean Dupont', email: 'jean.dupont@exemple.fr', score: 65, review: 'retenu', city: 'Lyon', skills: ['NestJS', 'PostgreSQL'] }, true),
  person('c', 'pool', { name: 'Karim Benali', email: 'k.benali@exemple.fr', score: 64 }),
  person('d', 'vivier', { name: 'Sophie Leroy', email: '', score: 40 }),
  person('e', 'application', { name: 'Paul Morel', email: 'paul.morel@exemple.fr', score: null }),
]
const ids = (f: Partial<MatchingFilters>) => filterPeople(people, { ...EMPTY_MATCHING_FILTERS, ...f }).map(p => p.id)

describe('filtres du Matching IA', () => {
  it('garde tout sans filtre, dans l’ordre de la page', () => {
    assert.deepEqual(ids({}), ['a', 'b', 'c', 'd', 'e'])
    assert.equal(isFilteringMatches(EMPTY_MATCHING_FILTERS), false)
  })

  it('filtre par type de candidat', () => {
    assert.deepEqual(ids({ source: 'application' }), ['a', 'e'])
    assert.deepEqual(ids({ source: 'pool' }), ['b', 'c'])
    assert.deepEqual(ids({ source: 'vivier' }), ['d'])
    assert.deepEqual(ids({ source: 'mbcSearch' }), [])
  })

  it('retrouve toute personne qui a une candidature, quelle que soit sa source', () => {
    assert.deepEqual(ids({ source: 'funnel' }), ['a', 'b', 'e'])
  })

  it('cherche et filtre par revue dans toutes les notations d’une personne', () => {
    const [main, other]: MatchRow[] = [
      { source: 'vivier', name: 'A. Durand', email: 'ana@exemple.fr', score: 70 },
      { source: 'pool', name: 'Ana Durand', email: 'ana@exemple.fr', score: 60, review: 'ecarte', city: 'Nantes' },
    ]
    const ana = { source: 'vivier' as const, inFunnel: false, main, rows: [main, other] }
    const kept = (f: Partial<MatchingFilters>) => filterPeople([ana], { ...EMPTY_MATCHING_FILTERS, ...f }).length
    assert.deepEqual([kept({ q: 'nantes' }), kept({ review: 'ecarte' }), kept({ review: 'nouveau' })], [1, 1, 0])
    // Son score est celui de sa notation principale : elle n'est pas comptée des deux côtés du seuil.
    assert.deepEqual([kept({ score: 'match' }), kept({ score: 'below' })], [1, 0])
  })

  it('sépare au seuil « correspond » de 65, et les candidats pas encore notés', () => {
    assert.deepEqual(ids({ score: 'match' }), ['a', 'b'])
    assert.deepEqual(ids({ score: 'below' }), ['c', 'd'])
    assert.deepEqual(ids({ score: 'pending' }), ['e'])
  })

  it('cherche dans le nom et l’e-mail, sans casse ni accents', () => {
    assert.deepEqual(ids({ q: 'elodie' }), ['a'])
    assert.deepEqual(ids({ q: '  DUPONT ' }), ['b'])
    assert.deepEqual(ids({ q: 'k.benali@' }), ['c'])
    assert.deepEqual(ids({ q: 'inconnu' }), [])
  })

  it('cherche aussi dans la ville et les compétences des candidats de la base', () => {
    assert.deepEqual(ids({ q: 'lyon' }), ['b'])
    assert.deepEqual(ids({ q: 'nestjs' }), ['b'])
  })

  it('filtre par revue, la base candidats seulement ; sans statut enregistré, « nouveau »', () => {
    assert.deepEqual(ids({ review: 'retenu' }), ['b'])
    assert.deepEqual(ids({ review: 'nouveau' }), ['c'])
    assert.deepEqual(ids({ review: 'ecarte' }), [])
    assert.equal(isFilteringMatches({ ...EMPTY_MATCHING_FILTERS, review: 'nouveau' }), true)
  })

  it('combine les filtres', () => {
    assert.deepEqual(ids({ source: 'application', score: 'match' }), ['a'])
    assert.deepEqual(ids({ source: 'pool', score: 'match', q: 'karim' }), [])
  })
})

describe('filtres du Matching IA dans l’adresse', () => {
  it('relit à l’identique les filtres écrits', () => {
    const f: MatchingFilters = { q: 'dupont', source: 'pool', score: 'match', review: 'retenu' }
    const params = withMatchingFilters(new URLSearchParams(), f)
    assert.equal(params.toString(), 'q=dupont&type=pool&score=match&revue=retenu')
    assert.deepEqual(matchingFiltersFromSearchParams(params), f)
  })

  it('n’écrit pas les valeurs par défaut et garde les autres paramètres', () => {
    assert.equal(withMatchingFilters(new URLSearchParams('autre=1&type=pool'), EMPTY_MATCHING_FILTERS).toString(), 'autre=1')
  })

  it('relit chaque source proposée par la page', () => {
    for (const source of ['vivier', 'mbcSearch', 'pool', 'application', 'funnel'] as const) {
      assert.equal(matchingFiltersFromSearchParams(withMatchingFilters(new URLSearchParams(), { ...EMPTY_MATCHING_FILTERS, source })).source, source)
    }
  })

  it('ignore une valeur inconnue et borne la recherche', () => {
    assert.deepEqual(matchingFiltersFromSearchParams(new URLSearchParams('type=chasseur&score=90&revue=supprime')), EMPTY_MATCHING_FILTERS)
    assert.equal(matchingFiltersFromSearchParams(new URLSearchParams({ q: 'x'.repeat(500) })).q.length, 200)
  })
})
