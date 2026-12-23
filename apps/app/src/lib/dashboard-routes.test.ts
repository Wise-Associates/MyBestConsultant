import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { afterAuthPath, afterSignUpPath, authReturnPath, dashboardPathFor, offerReturnPath } from './dashboard-routes'

describe('tableau de bord d\'arrivée après connexion', () => {
  it('envoie chaque rôle vers son propre espace', () => {
    assert.equal(dashboardPathFor('hunter'), '/hunter/dashboard')
    assert.equal(dashboardPathFor('recruiter'), '/recruiter/mbc-search')
    assert.equal(dashboardPathFor('admin'), '/admin/dashboard')
    assert.equal(dashboardPathFor('candidate'), '/candidate/dashboard')
  })

  it('envoie un rôle absent ou inconnu vers l\'espace candidat', () => {
    assert.equal(dashboardPathFor(null), '/candidate/dashboard')
    assert.equal(dashboardPathFor(undefined), '/candidate/dashboard')
    assert.equal(dashboardPathFor('toString'), '/candidate/dashboard')
  })
})

describe('retour à l\'offre après connexion ou inscription', () => {
  it('ramène sur la page de l\'offre d\'où vient le candidat', () => {
    assert.equal(afterAuthPath('candidate', '/jobs/6b000c5a000be9fde91f'), '/jobs/6b000c5a000be9fde91f')
    assert.equal(afterAuthPath('hunter', '/jobs/ao123'), '/jobs/ao123')
  })

  it('va au tableau de bord sans adresse de retour, ou pour une autre page', () => {
    assert.equal(afterAuthPath('candidate', null), '/candidate/dashboard')
    assert.equal(afterAuthPath('candidate', ''), '/candidate/dashboard')
    assert.equal(afterAuthPath('recruiter', '/recruiter/dashboard'), '/recruiter/mbc-search')
    assert.equal(afterAuthPath('candidate', '/jobs'), '/candidate/dashboard')
  })

  it('refuse toute adresse qui sortirait du site ou d\'une page d\'offre', () => {
    for (const raw of ['//exemple.test/jobs/abc', 'https://exemple.test/jobs/abc', '/\exemple.test', '/jobs/abc/../../admin',
      '/jobs/abc?x=1', '/jobs/abc#x', '/jobs/', '/jobs/' + 'a'.repeat(37), ['/jobs/abc']]) {
      assert.equal(offerReturnPath(raw), null, String(raw))
    }
  })
})

describe('retour à un lien de l\'API RAG après connexion (CV, page d\'un AO)', () => {
  const cv = '/cv/vivier/6a1b2c3d4e5f60718293'

  it('ramène sur le CV ou l\'AO demandé', () => {
    for (const path of [cv, '/cv/candidate/6a1b2c3d4e5f60718293', '/admin/candidats/6a1b2c3d4e5f60718293a4b5', '/recruiter/parametres/boites-ao/6a1b2c3d4e5f60718293a4b5']) {
      assert.equal(afterAuthPath('recruiter', path), path)
    }
  })

  it('l\'inscription n\'y ramène pas : seulement à une offre', () => {
    assert.equal(offerReturnPath(cv), null)
    assert.equal(afterSignUpPath('candidate', cv), '/candidate/dashboard')
    assert.equal(afterSignUpPath('candidate', '/jobs/ao123'), '/jobs/ao123')
    assert.equal(offerReturnPath('/admin/candidats/6a1b2c3d4e5f60718293a4b5'), null)
  })

  it('refuse toute autre adresse', () => {
    for (const raw of [`//exemple.test${cv}`, `https://exemple.test${cv}`, `${cv}/x`, `${cv}?x=1`, '/cv/autre/6a1b2c3d4e5f60718293', '/cv/vivier/../../admin', '/cv/',
      '/admin/candidats', '/admin/candidats/abc/../../llm-config', '/admin/candidats/abc?x=1', '/admin/tenants/abc',
      '/recruiter/parametres/boites-ao/', '/recruiter/parametres/organisation', [cv]]) {
      assert.equal(authReturnPath(raw), null, String(raw))
    }
  })
})
