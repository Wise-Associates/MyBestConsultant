import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { kindOf } from '@/lib/description-sections'
import {
  EMPTY_RUBRICS, RUBRIC_TITLES, presentationProblem, readRubrics, withAoTerms, writeRubrics, type OfferRubrics,
} from './offer-rubrics'

// Rubriques de la version à publier d'un AO (ADR 0083, tranche 2). Offres fictives.

const rubrics: OfferRubrics = {
  context: 'Wise Associates recrute pour un grand groupe bancaire un ingénieur Java.\n\nLe projet modernise les paiements.',
  tasks: ['Développer des microservices', 'Livrables : code revu, documentation'],
  profile: ['5 ans de Java', 'Kafka'],
  terms: { start: '05/01/2027', duration: '12 mois', engagement: 'Assistance technique', experience: '', other: ['Astreintes ponctuelles'] },
}
const written = [
  '### Contexte de la mission',
  'Wise Associates recrute pour un grand groupe bancaire un ingénieur Java.',
  '',
  'Le projet modernise les paiements.',
  '',
  '### Tâches et livrables attendus',
  '- Développer des microservices',
  '- Livrables : code revu, documentation',
  '',
  '### Profil attendu',
  '- 5 ans de Java',
  '- Kafka',
  '',
  '### Objet et modalités',
  '- Démarrage : 05/01/2027',
  '- Durée : 12 mois',
  '- Type de mission : Assistance technique',
  '- Astreintes ponctuelles',
].join('\n')

describe('rubriques de la version à publier (ADR 0083)', () => {
  it('écrit les rubriques 2 à 5 sous leurs titres fixes, dans l’ordre de la maquette', () => {
    assert.equal(writeRubrics(rubrics), written)
  })

  it('relit telle quelle une description qu’elle a écrite, sans la redécouper', () => {
    assert.deepEqual(readRubrics(written), rubrics)
    assert.equal(writeRubrics(readRubrics(written)), written)
  })

  it('omet les lignes et les rubriques vides, et un « # » qui ouvrirait un titre dans le contexte', () => {
    const description = writeRubrics({ ...EMPTY_RUBRICS, context: '### Titre glissé\nTexte', tasks: ['', '  Coder  ', ''] })
    assert.equal(description, '### Contexte de la mission\nTitre glissé\nTexte\n\n### Tâches et livrables attendus\n- Coder')
    assert.equal(writeRubrics(EMPTY_RUBRICS), '')
  })

  it('découpe une version d’avant (accroche, « Le contexte », « Au programme », « Modalités ») sans rien perdre', () => {
    const old = [
      'Pilotez la refonte des paiements.',
      '',
      '### Le contexte',
      'Un grand groupe bancaire modernise ses paiements.',
      '',
      '### Au programme',
      '- Développer des microservices',
      '',
      '### Profil recherché',
      '- 5 ans de Java',
      '',
      '### Modalités',
      '- Durée : 12 mois',
      '- Démarrage : ASAP',
      '- Expérience : 5 ans et plus',
    ].join('\n')
    const read = readRubrics(old)
    assert.equal(read.context, 'Pilotez la refonte des paiements.\n\nUn grand groupe bancaire modernise ses paiements.')
    assert.deepEqual(read.tasks, ['Développer des microservices'])
    assert.deepEqual(read.profile, ['5 ans de Java'])
    assert.deepEqual(read.terms, { start: 'ASAP', duration: '12 mois', engagement: '', experience: '5 ans et plus', other: [] })
  })

  it('garde dans le contexte, sous leur titre, les sections qui n’entrent dans aucune rubrique', () => {
    const raw = '## Contexte\nLe ministère modernise son SI.\n\n## Avantages\n- Tickets restaurant\n\n## Missions\n- Recetter les livraisons'
    const read = readRubrics(raw)
    assert.equal(read.context, 'Le ministère modernise son SI.\n\nAvantages :\n- Tickets restaurant')
    assert.deepEqual(read.tasks, ['Recetter les livraisons'])
  })

  it('a des titres que la page publique et le post LinkedIn rangent dans la bonne section', () => {
    assert.equal(kindOf(RUBRIC_TITLES.context), 'context')
    assert.equal(kindOf(RUBRIC_TITLES.tasks), 'tasks')
    assert.equal(kindOf(RUBRIC_TITLES.profile), 'profile')
    assert.equal(kindOf(RUBRIC_TITLES.terms), 'terms')
  })
})

describe('modalités complétées par celles de l’AO', () => {
  it('remplit les champs vides et garde ceux déjà écrits', () => {
    const r = { ...EMPTY_RUBRICS, terms: { ...EMPTY_RUBRICS.terms, duration: '6 mois' } }
    const filled = withAoTerms(r, { start: ' ASAP ', duration: '12 mois', engagement: 'Forfait', experience: '' })
    assert.deepEqual(filled.terms, { start: 'ASAP', duration: '6 mois', engagement: 'Forfait', experience: '', other: [] })
  })
})

describe('rubrique 1 : présentation de la société', () => {
  it('signale une présentation insuffisante, dit où la compléter et que la publication reste possible', () => {
    assert.equal(presentationProblem({ about: 'Cabinet de conseil en management des institutions financières.', platform: false }), null)
    assert.match(presentationProblem({ about: '  Conseil  ', platform: false })!, /marque employeur.*publier sans elle/)
    assert.match(presentationProblem({ about: '', platform: true })!, /Wise Associates.*publier sans elle/)
  })
})
