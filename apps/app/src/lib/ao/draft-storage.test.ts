import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { defaultCriteriaSet } from '@/lib/offer-criteria'
import { DEFAULT_SOCIAL_CONFIG } from '@/lib/social-content'
import type { PublicationDraft } from './dashboard-types'
import { DRAFT_MAX_AGE_MS, parseDrafts, serializeDrafts, type SavedDraft } from './draft-storage'
import { readRubrics } from './offer-rubrics'

// Version en cours de relecture gardée dans l'onglet (demande du 2026-12-18).

const NOW = Date.UTC(2026, 11, 18, 10)
const description = '### Contexte de la mission\nUn grand groupe bancaire modernise son socle.\n\n### Profil attendu\n- 5 ans en Java'
const draft: PublicationDraft = {
  title: 'Développeur Java', companyName: 'Grand groupe bancaire', description, location: 'Paris', contractType: 'freelance', remote: 'hybrid',
  salary: null, skills: ['Java'], reviewed: true, maskTerms: ['Banque Exemple'], anonymized: true,
  social: { context: 'Socle de paiement.', pole: '', hashtags: ['Java'] },
  criteria: defaultCriteriaSet({ title: 'Développeur Java', location: 'Paris', skills: ['Java'], experience: '5 ans' } as Parameters<typeof defaultCriteriaSet>[0]),
}
const saved: SavedDraft = {
  mode: 'anonymized', draft, skillsText: 'Java, Kaf', rubrics: readRubrics(description),
  preview: {
    draft: { ...draft, reviewed: false }, similarJobs: [{ id: 'j1', title: 'Développeur Java', location: 'Paris' }], rewrite: 'ai', notice: '',
    watchNames: [['banque', 'exemple']], maskedNames: ['Banque Exemple'], hiddenNames: [['banque', 'exemple']], recruiter: 'Altrion',
    social: { settings: { config: DEFAULT_SOCIAL_CONFIG, baseUrl: 'https://www.exemple.test', calendlyUrl: '', jobId: 'ao1', tenantName: 'Altrion', publisherAbout: '', fromPlatform: false }, off: '', notice: '' },
    criteriaSource: 'ai', criteriaNotice: '',
  },
}
const empty = { mode: 'anonymized' as const, preview: null, draft: null, skillsText: '', rubrics: null }

describe('version à publier gardée dans l’onglet', () => {
  it('revient à l’identique après un rechargement, relecture et saisie en cours comprises', () => {
    assert.deepEqual(parseDrafts(serializeDrafts({ o1: saved }, NOW), NOW + 60_000), { o1: saved })
  })

  it('n’enregistre ni une offre sans version ni une opération en cours', () => {
    assert.equal(serializeDrafts({ o1: empty }, NOW), null)
    const running = { ...saved, running: 'publishing', error: 'x', jobId: 'ao1' }
    assert.deepEqual(parseDrafts(serializeDrafts({ o1: running, o2: empty }, NOW), NOW), { o1: saved })
  })

  it('est oubliée au bout d’un jour', () => {
    const raw = serializeDrafts({ o1: saved }, NOW)
    assert.deepEqual(Object.keys(parseDrafts(raw, NOW + DRAFT_MAX_AGE_MS)), ['o1'])
    assert.deepEqual(parseDrafts(raw, NOW + DRAFT_MAX_AGE_MS + 1), {})
  })

  it('écarte un texte abîmé, et une version d’une autre forme sans perdre les autres', () => {
    assert.deepEqual(parseDrafts(null, NOW), {})
    assert.deepEqual(parseDrafts('{"at":', NOW), {})
    assert.deepEqual(parseDrafts('[]', NOW), {})
    const older = { ...saved, rubrics: undefined }
    assert.deepEqual(parseDrafts(JSON.stringify({ at: NOW, offers: { o1: older, o2: saved } }), NOW), { o2: saved })
  })
})
