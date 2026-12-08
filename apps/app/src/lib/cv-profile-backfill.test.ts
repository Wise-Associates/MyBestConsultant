import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { CvProfile } from './cv-profile-extract'
import { mergeBackfilledProfile, needsProfileExtraction, storedProfileUnreadable } from './cv-profile-backfill'

const EXTRACTED: CvProfile = {
  skills: ['Java', 'Spring'],
  experienceSummary: 'Développeur Java depuis 6 ans.',
  experiences: [{ title: 'Développeur Java', company: 'Entreprise fictive', period: '2020 - 2026', missions: ['API Spring'] }],
  education: [{ degree: 'Master', school: 'École fictive', year: '2019' }],
  languages: [{ name: 'Anglais', level: 'B2' }],
  yearsOfExperience: 6,
  candidateName: null,
  candidateEmail: null,
  candidatePhone: null,
  extractedAt: '2026-12-09T10:00:00.000Z',
}

describe('needsProfileExtraction', () => {
  it('extrait un profil absent, illisible, saisi à la main ou d\'avant les expériences', () => {
    assert.equal(needsProfileExtraction(''), true)
    assert.equal(needsProfileExtraction(null), true)
    assert.equal(needsProfileExtraction('pas du json'), true)
    assert.equal(needsProfileExtraction(JSON.stringify({ skills: ['Java'], experienceSummary: 'saisi par le candidat' })), true)
    assert.equal(needsProfileExtraction(JSON.stringify({ skills: ['Java'], extractedAt: '2026-01-01T00:00:00Z' })), true)
  })

  it('ne refait pas un profil déjà extrait, même sans expérience (le CV n\'en mentionne pas)', () => {
    assert.equal(needsProfileExtraction(JSON.stringify(EXTRACTED)), false)
    assert.equal(needsProfileExtraction(JSON.stringify({ ...EXTRACTED, experiences: [] })), false)
  })
})

describe('mergeBackfilledProfile', () => {
  it('garde ce que le candidat a saisi et prend le reste de l\'extraction', () => {
    const stored = JSON.stringify({ skills: ['Kotlin'], experienceSummary: 'Mon résumé', experiences: [] })
    const merged = JSON.parse(mergeBackfilledProfile(stored, EXTRACTED))
    assert.deepEqual(merged.skills, ['Kotlin'])
    assert.equal(merged.experienceSummary, 'Mon résumé')
    assert.deepEqual(merged.experiences, EXTRACTED.experiences)
    assert.deepEqual(merged.education, EXTRACTED.education)
    assert.equal(merged.yearsOfExperience, 6)
    assert.equal(merged.extractedAt, EXTRACTED.extractedAt)
    assert.equal(needsProfileExtraction(JSON.stringify(merged)), false)
  })

  it('laisse vides les champs que le candidat a effacés', () => {
    const merged = JSON.parse(mergeBackfilledProfile(JSON.stringify({ skills: [], experienceSummary: '' }), EXTRACTED))
    assert.deepEqual(merged.skills, [])
    assert.equal(merged.experienceSummary, '')
    assert.deepEqual(merged.experiences, EXTRACTED.experiences)
  })

  it('reprend tout le reste de l\'extraction, même un champ d\'une extraction plus ancienne', () => {
    const merged = JSON.parse(mergeBackfilledProfile(JSON.stringify({ education: [{ degree: 'ancien' }], candidateName: 'Ancien nom' }), EXTRACTED))
    assert.deepEqual(merged.education, EXTRACTED.education)
    assert.equal(merged.candidateName, null)
  })

  it('prend toute l\'extraction quand rien n\'est enregistré ou que le profil est illisible', () => {
    assert.deepEqual(JSON.parse(mergeBackfilledProfile('', EXTRACTED)), EXTRACTED)
    assert.deepEqual(JSON.parse(mergeBackfilledProfile('{abîmé', EXTRACTED)), EXTRACTED)
  })

  it('garde une date d\'extraction et une liste d\'expériences même si l\'extraction n\'en trouve aucune', () => {
    const merged = JSON.parse(mergeBackfilledProfile(JSON.stringify({ skills: ['SQL'] }), { ...EXTRACTED, experiences: [] }))
    assert.deepEqual(merged.experiences, [])
    assert.equal(needsProfileExtraction(JSON.stringify(merged)), false)
  })
})

describe('storedProfileUnreadable', () => {
  it('signale un profil présent mais illisible, pas un profil absent', () => {
    assert.equal(storedProfileUnreadable('{abîmé'), true)
    assert.equal(storedProfileUnreadable('[1]'), true)
    assert.equal(storedProfileUnreadable(''), false)
    assert.equal(storedProfileUnreadable(null), false)
    assert.equal(storedProfileUnreadable(JSON.stringify(EXTRACTED)), false)
  })
})
