import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { applicationIsOfJob, vivierCvIsOfJob } from './job-candidate'

describe('candidats qu’une offre montre à un recruteur', () => {
  it('candidature : de cette offre, à l’organisation ou directe à une offre de la plateforme', () => {
    assert.equal(applicationIsOfJob({ jobId: 'offre1', tenantId: 'orgA' }, 'offre1', 'orgA'), true)
    assert.equal(applicationIsOfJob({ jobId: 'offre1', tenantId: '' }, 'offre1', 'orgA'), true)
    assert.equal(applicationIsOfJob({ jobId: 'offre1', tenantId: 'orgB' }, 'offre1', 'orgA'), false, 'autre organisation')
    assert.equal(applicationIsOfJob({ jobId: 'offre2', tenantId: 'orgA' }, 'offre1', 'orgA'), false, 'autre offre')
    assert.equal(applicationIsOfJob({ jobId: 'offre1' }, 'offre1', 'orgA'), false, 'organisation inconnue')
  })

  it('CV d’un vivier : de l’organisation, du vivier de l’offre ou du vivier général', () => {
    assert.equal(vivierCvIsOfJob({ tenantId: 'orgA', jobId: 'offre1' }, 'offre1', 'orgA'), true)
    assert.equal(vivierCvIsOfJob({ tenantId: 'orgA', jobId: null }, 'offre1', 'orgA'), true)
    assert.equal(vivierCvIsOfJob({ tenantId: 'orgA', jobId: 'offre2' }, 'offre1', 'orgA'), false, 'vivier d’une autre offre')
    assert.equal(vivierCvIsOfJob({ tenantId: 'orgB', jobId: 'offre1' }, 'offre1', 'orgA'), false, 'autre organisation')
    assert.equal(vivierCvIsOfJob({ tenantId: 'orgB', jobId: null }, 'offre1', 'orgA'), false)
  })

  it('critères propres : un CV du vivier général seulement s’il est noté sur les critères de l’offre', () => {
    const cv = (reason: string) => ({ tenantId: 'orgA', offerMatchesJson: JSON.stringify([{ jobId: 'offre1', score: 70, reason }]) })
    assert.equal(vivierCvIsOfJob(cv('Critères v1#a1b2c3d4 · o'), 'offre1', 'orgA', true), true)
    assert.equal(vivierCvIsOfJob(cv('Poids v2 · Poste : oui'), 'offre1', 'orgA', true), false)
    assert.equal(vivierCvIsOfJob({ tenantId: 'orgA' }, 'offre1', 'orgA', true), false)
  })
})
