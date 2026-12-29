import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readClassification } from '@/lib/rag/cv-rag'
import { MAX_CARD_CVS, citedCvs, cvCard, type CvCardSource, type CvRef } from './cv-cards'

const URLS = { web: 'https://www.example.test', app: 'https://app.example.test' }
const link = (label: string, path: string, origin = URLS.app) => `[${label}](${origin}${path})`
const CLASSIFICATION = readClassification(JSON.stringify({
  roles: ['Data engineer', 'Architecte data', 'Chef de projet'], seniority: 'senior', yearsOfExperience: 9, city: 'Lyon', summary: ' Neuf ans de data. ',
}))

describe('citedCvs', () => {
  it('relève les CV de chaque réponse, une fois chacun, avec leur premier libellé', () => {
    const answers = [
      `Voir ${link('CV 1', '/cv/candidate/u1')} et ${link('CV 2', '/cv/vivier/v2')}, surtout ${link('CV 1 (Paris)', '/cv/candidate/u1')}.`,
      'Aucun CV.',
      `Encore ${link('CV 1', '/cv/vivier/v2')}.`,
    ]
    assert.deepEqual(citedCvs(answers, URLS), [
      [{ kind: 'candidate', id: 'u1', label: 'CV 1' }, { kind: 'vivier', id: 'v2', label: 'CV 2' }],
      [],
      [{ kind: 'vivier', id: 'v2', label: 'CV 1' }],
    ])
  })

  it('ignore tout autre lien : autre site, autre page, identifiant qui ferait lire un autre document', () => {
    const answers = [
      link('CV 1', '/cv/candidate/u1', 'https://ailleurs.test'), link('CV 1', '/cv/candidate/u1', URLS.web), link('Offre 1', '/jobs/j1'),
      link('CV 1', '/cv/admin/u1'), link('CV 1', '/cv/candidate/u1/x'), link('CV 1', '/cv/candidate/..%2F..%2Fusers'), link('CV 1', '/cv/candidate/'),
    ]
    assert.deepEqual(citedCvs(answers, URLS).flat(), [])
  })

  it('borne la lecture en gardant les fiches des réponses les plus récentes', () => {
    const answers = Array.from({ length: MAX_CARD_CVS + 5 }, (_, i) => link('CV 1', `/cv/vivier/v${i}`))
    const cited = citedCvs(answers, URLS)
    assert.equal(cited.length, answers.length)
    assert.deepEqual(cited.map(refs => refs.length), [...Array(5).fill(0), ...Array(MAX_CARD_CVS).fill(1)])
    // Un CV déjà lu ne prend pas d'autre place.
    const again = citedCvs([link('CV 9', '/cv/vivier/v7'), ...answers.slice(5)], URLS)
    assert.equal(again[0].length, 1)
  })
})

describe('cvCard', () => {
  const vivierRef: CvRef = { kind: 'vivier', id: 'v2', label: 'CV 2' }
  const vivierCv: CvCardSource = { link: { kind: 'vivier', tenantId: 'org1', fileId: 'f2' }, name: 'Marie Exemple', classification: CLASSIFICATION }
  const recruiter = { role: 'recruiter', tenantId: 'org1' }

  it('nom, métiers, résumé, lien vers la fiche et vers le CV', () => {
    assert.deepEqual(cvCard(vivierRef, vivierCv, recruiter, URLS), {
      label: 'CV 2', title: 'Marie Exemple',
      facts: ['Data engineer, Architecte data', 'Senior', '9 ans d’expérience', 'Lyon'],
      details: { label: 'Résumé du profil', text: 'Neuf ans de data.' },
      links: [
        { label: 'Voir la fiche', href: 'https://app.example.test/recruiter/candidate-preview/vivier/v2' },
        { label: 'Ouvrir le CV', href: 'https://app.example.test/cv/vivier/v2' },
      ],
    })
  })

  it('un candidat de la base s\'ouvre dans sa fiche « pool »', () => {
    const cv: CvCardSource = { link: { kind: 'candidate', role: 'candidate', optedOut: false, fileId: 'f1' }, name: '', classification: null }
    const card = cvCard({ kind: 'candidate', id: 'u1', label: 'CV 1' }, cv, recruiter, URLS)
    assert.equal(card?.links[0].href, 'https://app.example.test/recruiter/candidate-preview/pool/u1')
    assert.equal(card?.title, 'Nom non renseigné')
    assert.deepEqual(card?.facts, [])
    assert.equal(card?.details?.text, 'Pas encore disponible pour ce CV.')
  })

  it('aucune fiche sans le droit d\'ouvrir le CV', () => {
    const optedOut: CvCardSource = { ...vivierCv, link: { kind: 'candidate', role: 'candidate', optedOut: true, fileId: 'f1' } }
    const candidateRef: CvRef = { kind: 'candidate', id: 'u1', label: 'CV 1' }
    assert.equal(cvCard(vivierRef, vivierCv, { role: 'recruiter', tenantId: 'org2' }, URLS), null)
    assert.equal(cvCard(vivierRef, vivierCv, { role: 'recruiter' }, URLS), null)
    assert.equal(cvCard(vivierRef, vivierCv, { role: 'candidate', tenantId: 'org1' }, URLS), null)
    assert.equal(cvCard(candidateRef, optedOut, recruiter, URLS), null)
  })
})
