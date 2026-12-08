import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { expiresInDays, jobFacts, jobState, summarize, type DashboardApp, type IndicatorApp } from './recruiter-dashboard'

const now = new Date('2026-11-02T10:00:00Z')
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString()
const inDays = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()
const keys = { newStatus: 'pending', acceptedStatus: 'accepted', outStatuses: ['rejected', 'on_hold'] }
const app = (status: string, aiScore?: number): DashboardApp => ({ status, aiScore })

describe('état d\'une offre', () => {
  it('distingue en ligne, expirée et archivée', () => {
    assert.equal(jobState({ isActive: true }, now), 'online')
    assert.equal(jobState({ isActive: true, expiresAt: inDays(3) }, now), 'online')
    assert.equal(jobState({ isActive: true, expiresAt: daysAgo(1) }, now), 'expired')
    assert.equal(jobState({ isActive: false, expiresAt: inDays(3) }, now), 'archived')
  })

  it('signale une offre en ligne qui expire dans 7 jours ou moins', () => {
    assert.equal(expiresInDays({ isActive: true, expiresAt: inDays(3) }, now), 3)
    assert.equal(expiresInDays({ isActive: true, expiresAt: inDays(0.2) }, now), 1)
    assert.equal(expiresInDays({ isActive: true, expiresAt: inDays(7) }, now), 7)
    assert.equal(expiresInDays({ isActive: true, expiresAt: inDays(8) }, now), null)
    assert.equal(expiresInDays({ isActive: true }, now), null)
    assert.equal(expiresInDays({ isActive: true, expiresAt: daysAgo(1) }, now), null, 'déjà expirée')
    assert.equal(expiresInDays({ isActive: false, expiresAt: inDays(2) }, now), null, 'archivée')
  })
})

describe('faits d\'une ligne de « Mes offres »', () => {
  it('compte candidatures, nouvelles et score moyen', () => {
    const facts = jobFacts({ isActive: true }, [app('pending', 80), app('pending'), app('interview', 61)], keys, undefined, now)
    assert.deepEqual(facts, { state: 'online', expiresInDays: null, applications: 3, newApplications: 2, avgScore: 71, diffusionFailed: false })
  })

  it('ne signale une diffusion en échec que pour une offre en ligne', () => {
    assert.equal(jobFacts({ isActive: true }, [], keys, 'failed', now).diffusionFailed, true)
    assert.equal(jobFacts({ isActive: false }, [], keys, 'failed', now).diffusionFailed, false)
    assert.equal(jobFacts({ isActive: true }, [], keys, 'published', now).diffusionFailed, false)
  })

  it('n\'a pas de score sans candidature notée', () => {
    assert.equal(jobFacts({ isActive: true }, [app('pending')], keys, undefined, now).avgScore, null)
  })
})

describe('indicateurs du tableau de bord', () => {
  const online = (id: string) => ({ $id: id, isActive: true })
  const person = (candidateId: string, status: string, sentToClient = false): IndicatorApp => ({ candidateId, status, sentToClient, retained: status === 'accepted' })

  it('compte les AO ouverts sans les offres archivées ni expirées', () => {
    const jobs = [...Array.from({ length: 140 }, (_, i) => online(`o${i}`)), { $id: 'exp', isActive: true, expiresAt: daysAgo(2) }, { $id: 'arc', isActive: false }]
    assert.equal(summarize(jobs, {}, keys, new Set(), now).openJobs, 140)
  })

  it('compte les personnes du funnel une fois, sans embauchés, refusés ni vivier', () => {
    const { funnel } = summarize([online('a'), online('b'), online('c')], {
      a: [person('c1', 'pending'), person('c2', 'interview'), person('c3', 'rejected'), person('c4', 'on_hold')],
      b: [person('c1', 'screening')],
      c: [person('c5', 'accepted')],
    }, keys, new Set(), now)
    assert.equal(funnel.people, 2)
    assert.equal(funnel.jobs, 2)
  })

  it('ne compte pas dans le funnel les candidats d\'une offre archivée ou expirée', () => {
    const jobs = [{ $id: 'arc', isActive: false }, { $id: 'exp', isActive: true, expiresAt: daysAgo(1) }]
    const { funnel } = summarize(jobs, { arc: [person('c1', 'interview')], exp: [person('c2', 'interview')] }, keys, new Set(['c1', 'c2']), now)
    assert.deepEqual(funnel, { people: 0, jobs: 0, readyAnswers: 0 })
  })

  it('compte une réponse prête : candidat retenu, CV format cabinet enregistré, pas encore envoyé, offre en ligne', () => {
    const { funnel } = summarize([online('a'), online('b'), { $id: 'arc', isActive: false }], {
      a: [person('pret', 'accepted'), person('envoye', 'accepted', true), person('sansCv', 'accepted'), person('enEntretien', 'interview')],
      b: [person('envoye', 'accepted')],
      arc: [person('pret', 'accepted')],
    }, keys, new Set(['pret', 'envoye', 'enEntretien']), now)
    assert.equal(funnel.readyAnswers, 2, '« pret » pour a, « envoye » pour b seulement')
  })

  it('compte le candidat retenu qui n\'a plus d\'entretien à passer, pas celui sorti en échec ensuite', () => {
    const { funnel } = summarize([online('a')], {
      a: [{ ...person('fini', 'onsite_interview'), retained: true }, { ...person('ko', 'rejected'), retained: true }],
    }, keys, new Set(['fini', 'ko']), now)
    assert.equal(funnel.readyAnswers, 1)
  })

  it('ne donne aucun chiffre de réponses prêtes quand les CV n\'ont pas pu être lus', () => {
    assert.equal(summarize([online('a')], { a: [person('c1', 'interview')] }, keys, null, now).funnel.readyAnswers, null)
  })

  it('compte les recrues de toutes les offres, archivées comprises, et les offres avec une nouvelle candidature', () => {
    const { applications } = summarize([online('a'), { $id: 'arc', isActive: false }], {
      a: [person('c1', 'pending'), person('c2', 'pending')],
      arc: [person('c3', 'accepted'), person('c4', 'rejected')],
    }, keys, new Set(), now)
    assert.deepEqual(applications, { total: 4, accepted: 1, jobsWithNew: 1 })
  })
})
