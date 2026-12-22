import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_VIVIER_FILTERS, VIVIER_SEARCH_MAX, generalVivierStats, isDefaultVivierView, orderVivierIds, pageCountOf, pageWindow, paramsOf, searchesProfile, unreadImports, vivierFiltersFrom,
  vivierFiltersToParams,
} from './vivier-page'

const params = (query: string) => new URLSearchParams(query)

describe('filtres de la page des viviers dans l’adresse', () => {
  it('lit les filtres, et rien d’autre que des identifiants Appwrite', () => {
    assert.deepEqual(vivierFiltersFrom(params('q=%20Java%20%20senior%20&offre=job1&importe=prof_2&tri=score&page=3'), true),
      { q: 'Java senior', offer: 'job1', importer: 'prof_2', sort: 'score', page: 3 })
    assert.deepEqual(vivierFiltersFrom(params('offre=../users&importe=a%20b&tri=autre&page=-2'), true), DEFAULT_VIVIER_FILTERS)
    assert.equal(vivierFiltersFrom(params('page=2.5'), true).page, 1)
    assert.equal(vivierFiltersFrom(params(`q=${'x'.repeat(300)}`), true).q.length, VIVIER_SEARCH_MAX)
  })

  it('lit les paramètres donnés par Next, première valeur d’un paramètre répété', () => {
    assert.deepEqual(vivierFiltersFrom(paramsOf({ q: ['a', 'b'], page: '2', tri: undefined }), true), { ...DEFAULT_VIVIER_FILTERS, q: 'a', page: 2 })
  })

  it('vivier d’une offre : pas de filtre par offre', () => {
    assert.equal(vivierFiltersFrom(params('offre=job1'), false).offer, '')
  })

  it('écrit une adresse sans les valeurs par défaut, en gardant les autres paramètres (onglet)', () => {
    assert.equal(vivierFiltersToParams({ ...DEFAULT_VIVIER_FILTERS, q: 'data', page: 2 }, 'vue=offres&page=9&q=old').toString(), 'vue=offres&q=data&page=2')
    assert.equal(vivierFiltersToParams(DEFAULT_VIVIER_FILTERS, 'tri=score').toString(), '')
    // Aller-retour.
    const f = { q: 'react', offer: 'job1', importer: 'p1', sort: 'score' as const, page: 4 }
    assert.deepEqual(vivierFiltersFrom(vivierFiltersToParams(f), true), f)
  })

  it('reconnaît la vue par défaut, où s’ajoutent les CV importés', () => {
    assert.equal(isDefaultVivierView(DEFAULT_VIVIER_FILTERS), true)
    for (const change of [{ page: 2 }, { q: 'x' }, { offer: 'j' }, { importer: 'p' }, { sort: 'score' as const }]) {
      assert.equal(isDefaultVivierView({ ...DEFAULT_VIVIER_FILTERS, ...change }), false)
    }
  })
})

describe('pages proposées', () => {
  it('première, dernière, actuelle et ses voisines, avec des trous', () => {
    assert.deepEqual(pageWindow(1, 1), [1])
    assert.deepEqual(pageWindow(1, 3), [1, 2, 3])
    assert.deepEqual(pageWindow(6, 20), [1, 'gap', 5, 6, 7, 'gap', 20])
    assert.deepEqual(pageWindow(2, 20), [1, 2, 3, 'gap', 20])
    assert.deepEqual(pageWindow(20, 20), [1, 'gap', 19, 20])
  })

  it('compte les pages, une au moins', () => {
    assert.deepEqual([pageCountOf(0), pageCountOf(24), pageCountOf(25)], [1, 1, 2])
  })
})

describe('ordre des CV', () => {
  const ids = ['c1', 'c2', 'c3', 'c4'] // du plus récent au plus ancien

  it('plus récents d’abord par défaut', () => {
    assert.deepEqual(orderVivierIds({ ids, sort: 'recent', scores: new Map([['c4', 90]]) }), ids)
  })

  it('meilleur matching : score décroissant, les CV sans score ensuite, plus récent d’abord à égalité', () => {
    assert.deepEqual(orderVivierIds({ ids, sort: 'score', scores: new Map([['c3', 80], ['c4', 80], ['c1', null], ['c2', 95]]) }), ['c2', 'c3', 'c4', 'c1'])
  })

  it('offre choisie : ses CV seulement, du meilleur au moins bon', () => {
    assert.deepEqual(orderVivierIds({ ids, sort: 'recent', offerScores: new Map([['c4', 70], ['c2', 88], ['x', 99]]) }), ['c2', 'c4'])
  })
})

describe('chiffres du vivier général', () => {
  const cvs = [
    { $id: 'c1', recruiterId: 'p1', profileStatus: null },
    { $id: 'c2', recruiterId: 'p1', profileStatus: null },
    { $id: 'c3', recruiterId: 'p2', profileStatus: 'pending' },
    { $id: 'c4', recruiterId: 'p2', profileStatus: 'processing' },
    { $id: 'c5', recruiterId: 'p2', profileStatus: 'failed' },
  ]
  const matches = [
    { vivierCvId: 'c1', jobId: 'j1', score: 70 }, { vivierCvId: 'c1', jobId: 'j2', score: 85 },
    { vivierCvId: 'c2', jobId: 'j1', score: 60 }, { vivierCvId: 'supprimé', jobId: 'j1', score: 99 },
  ]

  it('meilleur score par CV et CV par offre, à 65 ou plus, sans les CV supprimés', () => {
    const stats = generalVivierStats(cvs, matches)
    assert.deepEqual([...stats.bestScores], [['c1', 85]])
    assert.deepEqual(stats.offerCounts, { j1: 1, j2: 1 })
  })

  it('« sans offre correspondante » : profil créé et aucune offre à 65 ou plus ; profils en attente comptés à part', () => {
    const stats = generalVivierStats(cvs, matches)
    assert.deepEqual(stats.unmatchedIds, ['c2'])
    assert.equal(stats.awaiting, 2)
  })
})

describe('CV importés depuis la page', () => {
  const imported = [
    { $id: 'n2', createdAt: '2026-12-22T10:00:05.000+00:00' },
    { $id: 'n1', createdAt: '2026-12-22T10:00:01.000+00:00' },
  ]

  it('ne garde que ceux créés après le plus récent lu par le serveur (aucun double compte après la relecture)', () => {
    assert.deepEqual(unreadImports(imported, '2026-12-22T10:00:03.000+00:00').map(c => c.$id), ['n2'])
    assert.deepEqual(unreadImports(imported, '2026-12-22T10:00:05.000+00:00'), [])
  })

  it('vivier vide à la lecture : tous', () => {
    assert.equal(unreadImports(imported, null).length, 2)
    assert.equal(unreadImports(imported, '').length, 2)
  })
})

describe('recherche dans le profil', () => {
  it('cherche dans le profil un mot ordinaire', () => {
    for (const q of ['java', 'Data analyst', 'Société Générale', '2019']) assert.equal(searchesProfile(q), true, q)
  })

  it('pas un nom de champ du JSON (il trouverait tous les CV), ni un caractère échappé dans le JSON', () => {
    for (const q of ['skills', 'Title', 'name', 'skil', 'null', 'mission', 'a"b', 'c\\d', ' ']) assert.equal(searchesProfile(q), false, q)
  })
})
