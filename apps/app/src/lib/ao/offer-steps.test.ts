import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AO_STEPS, SUMMARY_MAX, canOpenStep, clientNeedSummary, initialStep, stepFromParam, stepResult, type AoStep, type AoStepState } from './offer-steps'

// Page d'un appel d'offres en 5 étapes (ADR 0083).

const fresh: AoStepState = { status: 'to_review', published: false, running: null, hasDraft: false, reviewed: false, anonymized: null }
const drafted: AoStepState = { ...fresh, hasDraft: true, anonymized: true }
const published: AoStepState = { ...fresh, status: 'published', published: true }
const ALL: AoStep[] = [1, 2, 3, 4, 5]

describe('page d’un AO en étapes', () => {
  it('a cinq étapes, dans l’ordre de la maquette', () => {
    assert.deepEqual(AO_STEPS.map(s => s.label), ['Importer l’AO', 'Qualifier l’AO', 'Préparer l’offre', 'Publier l’offre', 'Suivre l’offre'])
  })

  it('s’ouvre là où en est l’offre', () => {
    assert.equal(initialStep(fresh), 1)
    assert.equal(initialStep({ ...fresh, status: 'ignored' }), 2)
    assert.equal(initialStep({ ...fresh, running: 'preparing' }), 3)
    assert.equal(initialStep(drafted), 3)
    assert.equal(initialStep({ ...drafted, reviewed: true }), 4)
    assert.equal(initialStep({ ...drafted, reviewed: true, running: 'publishing' }), 4)
    assert.equal(initialStep(published), 5)
  })

  it('relit l’étape gardée dans l’adresse', () => {
    assert.deepEqual(['1', '4', '5'].map(stepFromParam), [1, 4, 5])
    assert.deepEqual([null, '', '0', '6', '3.0', 'trois'].map(stepFromParam), [null, null, null, null, null, null])
  })

  it('n’ouvre vérifier qu’avec une version, et le suivi qu’une fois publiée', () => {
    const open = (s: AoStepState) => ALL.filter(step => canOpenStep(step, s))
    assert.deepEqual(open(fresh), [1, 2, 3])
    assert.deepEqual(open({ ...fresh, running: 'preparing' }), [1, 2, 3])
    assert.deepEqual(open(drafted), [1, 2, 3, 4])
    assert.deepEqual(open({ ...drafted, running: 'publishing' }), [1, 2, 3, 4])
    // Publiée : plus de version à rédiger ni à vérifier.
    assert.deepEqual(open(published), [1, 2, 5])
  })

  it('montre le résultat des étapes faites', () => {
    const results = (s: AoStepState, current: AoStep) => ALL.map(step => stepResult(step, s, current))
    assert.deepEqual(results(fresh, 1), [null, null, null, null, null])
    assert.deepEqual(results(fresh, 2), ['Importé', null, null, null, null])
    assert.deepEqual(results({ ...fresh, status: 'ignored' }, 2), ['Importé', 'Ignoré', null, null, null])
    assert.deepEqual(results(drafted, 3), ['Importé', 'Publier', 'Anonymisée', null, null])
    assert.deepEqual(results({ ...drafted, anonymized: false, reviewed: true }, 4), ['Importé', 'Publier', 'Telle que reçue', 'Relue', null])
    assert.deepEqual(results(published, 5), ['Importé', 'Publier', null, null, 'Publiée'])
  })
})

describe('résumé « Ce que demande le client » (étape 1)', () => {
  it('prend le contexte de l’AO, sans mise en forme', () => {
    const description = '### Contexte\nLa banque fait **évoluer** ses API de paiement.\n\n### Missions\n- Développer des microservices'
    assert.equal(clientNeedSummary(description), 'La banque fait évoluer ses API de paiement.')
  })

  it('sans contexte, prend le premier paragraphe ; sans paragraphe, rien', () => {
    assert.equal(clientNeedSummary('### Missions\nPiloter l’équipe.\n- Coder'), 'Piloter l’équipe.')
    assert.equal(clientNeedSummary('- Coder\n- Tester'), '')
  })

  it('garde des phrases entières dans la longueur du résumé', () => {
    const sentence = 'Une phrase de contexte assez longue pour remplir le résumé de l’étape. '
    const summary = clientNeedSummary(`### Contexte\n${sentence.repeat(20)}`)
    assert.ok(summary.length <= SUMMARY_MAX && summary.endsWith('.'), summary)
    const long = clientNeedSummary(`### Contexte\n${'mot '.repeat(400)}`)
    assert.ok(long.length <= SUMMARY_MAX + 1 && long.endsWith('…'))
  })
})
