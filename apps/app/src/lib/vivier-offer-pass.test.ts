import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { IMPORT_SETTLE_MS, VIVIER_PASS_MAX, isSettled, vivierPassReport } from './vivier-offer-pass'
import { PREFILTER_KEEP } from './search/prefilter'

const NOW = new Date('2026-12-02T10:00:00Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

describe('viviers dans le matching d\'une offre (ADR 0065)', () => {
  it('note autant de CV par passage que la base candidats après son préfiltre', () => {
    assert.equal(VIVIER_PASS_MAX, PREFILTER_KEEP)
  })

  it('laisse un CV importé il y a moins de 5 minutes à la notation de son import', () => {
    assert.equal(isSettled(ago(IMPORT_SETTLE_MS - 1), NOW), false)
    assert.equal(isSettled(ago(IMPORT_SETTLE_MS), NOW), true)
    assert.equal(isSettled('pas une date', NOW), false)
  })
})

describe('compte rendu du passage des viviers', () => {
  it('dit combien de CV ont été notés et combien atteignent 65', () => {
    assert.deepEqual(vivierPassReport({ scored: 4, matching: 1, failed: 0 }), { done: '4 CV du vivier notés (1 à 65 ou plus)', problem: '' })
    assert.deepEqual(vivierPassReport({ scored: 1, matching: 0, failed: 0 }), { done: '1 CV du vivier noté (0 à 65 ou plus)', problem: '' })
    assert.deepEqual(vivierPassReport({ scored: 0, matching: 0, failed: 0 }), { done: '', problem: '' })
  })

  it('explique un refus du quota et les CV non notés, sans renvoyer au bouton « Synchroniser » du vivier', () => {
    const { problem } = vivierPassReport({ scored: 2, matching: 1, failed: 1, refused: { kind: 'organisation', limit: 200 } })
    assert.match(problem, /Limite de 200 CV du vivier notés par jour/)
    assert.match(problem, /1 CV du vivier non noté/)
    assert.doesNotMatch(problem, /Synchroniser/)
    assert.match(vivierPassReport({ scored: 0, matching: 0, failed: 0, refused: { kind: 'unverified' } }).problem, /adresse e-mail/)
  })

  it('offre partagée par la plateforme ou fermée : le dit au lieu de ne rien afficher', () => {
    assert.match(vivierPassReport({ scored: 0, matching: 0, failed: 0, skipped: 'not-own-open-offer' }).problem, /offres ouvertes de votre organisation/)
  })
})
