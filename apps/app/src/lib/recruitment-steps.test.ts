import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RECRUITMENT_STEPS, recruitmentProgress, stepApp, stepIndex, type StepApp } from './recruitment-steps'
import type { StageLite } from './funnel-stage-utils'

const stage = (slug: string, label: string, order: number, autoAction?: string): StageLite => ({ slug, label, color: '#000', order, autoAction })
const stages = [
  stage('pending', 'Candidats sélectionnés', 0), stage('s1', 'Tri', 1, 'screening'), stage('visio', 'Entretien visio', 2),
  stage('accepted', 'Embauchés', 3), stage('on_hold', 'Vivier', 4), stage('rejected', 'Refusé', 5),
]
const app = (status: string, atClient = false, more: Partial<StepApp> = {}): StepApp => ({ status, atClient, retained: false, closed: false, ...more })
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

  it('passe au CV dès qu\'un candidat est retenu au bout de ses entretiens', () => {
    assert.equal(stepOf([app('visio', false, { retained: true })]), 'cv')
    assert.equal(stepOf([app('on_hold', false, { retained: true }), app('visio')]), 'funnel', 'sorti du funnel')
  })

  it('n\'est terminé qu\'avec une recrue dont le CV est prêt, ou que le client a retenue', () => {
    const hired = recruitmentProgress([app('accepted', false, { retained: true }), app('visio')], stages, 0)
    assert.deepEqual(hired, { reached: stepIndex('cv'), hired: true, finished: false, inFunnel: 1, atClient: 0 })
    assert.equal(recruitmentProgress([app('accepted', true, { closed: true, retained: true })], stages, 0).finished, true)
    assert.equal(recruitmentProgress([app('visio', true, { closed: true, retained: true })], stages, 0).finished, false, 'CV prêt, pas encore de recrue')
  })

  it('revient au funnel quand le client refuse la recrue, même au CV prêt', () => {
    const refused = recruitmentProgress([app('accepted', false, { closed: true })], stages, 0)
    assert.deepEqual(refused, { reached: stepIndex('funnel'), hired: false, finished: false, inFunnel: 0, atClient: 0 })
  })

  it('lit une candidature : envoi au client, entretiens finis, CV prêt', () => {
    const client = (response: string) => JSON.stringify({ sentAt: '2026-12-10T09:00:00Z', sentBy: 'Test', stepIds: [], response })
    const read = (a: { status: string; clientJson?: string }, ready: Set<string> | null) => stepApp({ candidateId: 'c1', ...a } as Parameters<typeof stepApp>[0], stages, ready)
    assert.deepEqual(read({ status: 'accepted' }, new Set()), { status: 'accepted', atClient: false, retained: true, closed: false })
    assert.equal(read({ status: 'accepted' }, new Set(['c1'])).closed, true)
    assert.equal(read({ status: 'accepted' }, null).closed, true, 'versions non enregistrées sur ce site')
    assert.equal(read({ status: 'accepted', clientJson: client('retained') }, new Set()).closed, true)
    assert.deepEqual(read({ status: 'accepted', clientJson: client('rejected') }, new Set()), { status: 'accepted', atClient: false, retained: false, closed: false })
    assert.equal(read({ status: 'visio' }, new Set(['c1'])).retained, false)
  })

  it('compte les candidats en course, sans embauchés, refusés ni vivier', () => {
    const p = recruitmentProgress([app('pending'), app('visio', true), app('rejected'), app('on_hold'), app('accepted')], stages, 0)
    assert.equal(p.inFunnel, 2)
    assert.equal(p.atClient, 1)
    assert.equal(recruitmentProgress([app('visio', true)], stages, 0).finished, false)
  })
})
