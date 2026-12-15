import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RECRUITMENT_STEPS, recruitmentProgress, stepIndex, type StepApp } from './recruitment-steps'
import type { StageLite } from './funnel-stage-utils'

const stage = (slug: string, label: string, order: number, autoAction?: string): StageLite => ({ slug, label, color: '#000', order, autoAction })
const stages = [
  stage('pending', 'Candidats sélectionnés', 0), stage('s1', 'Tri', 1, 'screening'), stage('visio', 'Entretien visio', 2),
  stage('accepted', 'Embauchés', 3), stage('on_hold', 'Vivier', 4), stage('rejected', 'Refusé', 5),
]
const app = (status: string, atClient = false): StepApp => ({ status, atClient })
const stepOf = (apps: StepApp[], found = 0) => RECRUITMENT_STEPS[recruitmentProgress(apps, stages, found).reached].key

describe('étape d\'un recrutement', () => {
  it('commence par trouver un candidat une fois l\'annonce publiée', () => {
    assert.equal(stepOf([]), 'trouver')
  })

  it('passe à l\'analyse dès qu\'une personne est trouvée ou a postulé', () => {
    assert.equal(stepOf([], 4), 'analyser')
    assert.equal(stepOf([app('pending')]), 'analyser')
  })

  it('passe au funnel quand un candidat a quitté la colonne d\'arrivée, ancien statut compris', () => {
    assert.equal(stepOf([app('pending'), app('visio')]), 'funnel')
    assert.equal(stepOf([app('screening')]), 'funnel')
  })

  it('revient à l\'analyse quand tous les candidats avancés sont sortis', () => {
    assert.equal(stepOf([app('rejected'), app('on_hold')], 3), 'analyser')
  })

  it('passe au CV quand un candidat encore en course est chez le client', () => {
    assert.equal(stepOf([app('visio', true)]), 'cv')
    assert.equal(stepOf([app('rejected', true), app('visio')]), 'funnel')
  })

  it('est terminé avec une recrue validée', () => {
    const p = recruitmentProgress([app('accepted', true), app('visio')], stages, 0)
    assert.deepEqual(p, { reached: stepIndex('cv'), finished: true, inFunnel: 1, atClient: 0 })
  })

  it('compte les candidats en course, sans embauchés, refusés ni vivier', () => {
    const p = recruitmentProgress([app('pending'), app('visio', true), app('rejected'), app('on_hold'), app('accepted')], stages, 0)
    assert.equal(p.inFunnel, 2)
    assert.equal(p.atClient, 1)
    assert.equal(recruitmentProgress([app('visio', true)], stages, 0).finished, false)
  })
})
