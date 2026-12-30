import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TOO_BROAD_MIN, searchAction, searchSummary } from './previous-searches'
import { EMPTY_CRITERIA } from './rules'

describe('MBC Search : recherches précédentes de l\'accueil', () => {
  const criteria = { ...EMPTY_CRITERIA, titles: ['Monetary Manager'], locations: ['Paris, France'] }

  it('résume les critères sans répéter le nom de la recherche', () => {
    assert.equal(searchSummary({ name: 'Monetary Manager · Paris', criteria: { ...criteria, skills: ['Trésorerie', 'Bloomberg'], seniorities: ['senior'], sectors: ['Banking'] } }),
      'Trésorerie, Bloomberg, confirmé / senior, Banking')
    // Nom donné par le recruteur : l'intitulé et le lieu n'y sont pas, ils sont dits.
    assert.equal(searchSummary({ name: 'Mission fictive', criteria }), 'Monetary Manager, Paris')
    assert.equal(searchSummary({ name: 'Monetary Manager · Paris', criteria: { ...criteria, emailOnly: true } }), 'e-mail disponible')
  })

  it('dit quand la recherche n\'a rien de plus que son nom', () => {
    assert.equal(searchSummary({ name: 'monetary manager · Paris v1', criteria }), 'Intitulé et lieu seulement')
    assert.equal(searchSummary({ name: 'Monetary Manager', criteria: { ...criteria, locations: [] } }), 'Intitulé seulement')
    assert.equal(searchSummary({ name: 'Exemple Assurances', criteria: { ...EMPTY_CRITERIA, skills: ['Exemple Assurances'] } }), 'Compétence seulement')
  })

  it('propose de reprendre, de relancer, ou d\'ouvrir les critères d\'une recherche sans résultat ou trop large', () => {
    assert.deepEqual(searchAction({ pinned: true, total: 19 }), { label: 'Reprendre', note: null, edit: false })
    assert.deepEqual(searchAction({ pinned: false, total: 1342 }), { label: 'Relancer', note: null, edit: false })
    assert.deepEqual(searchAction({ pinned: true, total: 0 }), { label: 'Modifier', note: 'Aucun résultat', edit: true })
    assert.deepEqual(searchAction({ pinned: false, total: TOO_BROAD_MIN }), { label: 'Préciser', note: 'Trop large', edit: true })
  })
})
