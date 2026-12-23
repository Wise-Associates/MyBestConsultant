import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { criteriaBreakdown, criteriaSummary, parseCriteriaJudgements } from './criteria-scoring'
import {
  QUOTE_MAX, ScoreEvidenceSchema, criteriaEvidence, cvWords, evidenceBasis, evidenceNote, evidenceRows, explainsScore, highlightCv, locateQuote,
  replacedEvidence, scaleEvidence,
} from './cv-evidence'
import { judgementSummary, offerCriteria, parseJudgements, withTitleRelations } from './match-scoring'
import { CRITERIA_LIMITS, criteriaFingerprint, type OfferCriteriaSet } from './offer-criteria'

// Offre, critères et CV fictifs.
const label = (text: string, weight: number) => ({ label: text, weight, required: false })
const SET: OfferCriteriaSet = {
  version: 1,
  criteria: [
    { id: 'poste', name: 'Intitulé', weight: 40, labels: [label('Développeur Java', 70), label('Architecte', 30)] },
    { id: 'competences', name: 'Compétences', weight: 30, labels: [label('Java', 40), label('Kafka', 30), label('Terraform', 30)] },
    { id: 'localisation', name: 'Lieu', weight: 10, labels: [label('Paris', 100)] },
    { id: 'niveau', name: 'Séniorité', weight: 10, labels: [] },
    { id: 'x1', name: 'Paiement', weight: 10, labels: [] },
  ],
  alternativeTitles: [],
}

const CV = `Développeur Java sénior — Banque Fictive (2019-2024)
Développement des services de paiement en Java et
Spring Boot pour la banque de détail
Compétences : Java, Spring, Kafka, Angular
Lyon, mobile en Île-de-France`

const ANSWER = {
  poste: [
    { metier: 'Développeur Java', exerce: 'oui', intitule: 'Développeur Java Senior' },
    { metier: 'Architecte', exerce: 'partiel', intitule: 'Développeur Java senior' },
  ],
  competences: [
    { jugement: 'oui', citation: 'Développement des services de paiement en Java et Spring Boot pour la banque de détail' },
    { jugement: 'oui', citation: '' },
    { jugement: 'non', citation: 'Compétences : Java, Spring' },
  ],
  localisation: [{ jugement: 'partiel', citation: 'mobile en Ile de France' }],
  niveau: { jugement: 'non précisé', citation: '' },
  x1: { jugement: 'oui', citation: 'Développement des services de paiement en Java pour la banque de détail' },
}

const evidenceFor = (answer: unknown, relations: ('meme' | 'famille' | 'autre' | null)[] = ['meme', 'autre']) => {
  const parsed = parseCriteriaJudgements(answer, SET, CV)
  assert.ok(parsed)
  const judgements = withTitleRelations(parsed, relations)
  return { judgements, evidence: criteriaEvidence(judgements, SET, answer, CV) }
}

describe('retrouver une citation dans le CV', () => {
  const words = cvWords(CV)
  const at = (quote: string) => {
    const range = locateQuote(words, quote)
    return range && CV.slice(range.start, range.end)
  }

  it('ignore casse, accents, ponctuation et retours à la ligne, et rend le texte du CV', () => {
    assert.equal(at('developpeur java SENIOR'), 'Développeur Java sénior')
    assert.equal(at('en Java et Spring Boot'), 'en Java et\nSpring Boot')
    assert.equal(at('Lyon'), 'Lyon')
  })

  it('retrouve une citation abrégée par sa plus longue partie, si elle suffit à la reconnaître', () => {
    assert.equal(at('Développement des services de paiement […] banque'), 'Développement des services de paiement')
    assert.equal(at('services de paiement innovants'), 'services de paiement')
    assert.equal(at('de la banque centrale européenne'), null, 'un ou deux mots communs ne suffisent pas')
    assert.equal(at('Chef de projet à Nantes'), null)
    assert.equal(at(''), null)
  })

  it('ne trouve qu’un mot entier', () => {
    assert.equal(locateQuote(cvWords('Expérience JavaScript'), 'Java'), null)
  })
})

describe('passages d’une notation sur les critères de l’offre', () => {
  const { judgements, evidence } = evidenceFor(ANSWER)
  const items = (id: string) => evidence.criteria.find(c => c.id === id)?.items ?? []

  it('donne à chaque libellé son jugement vérifié et la ligne du CV, telle qu’elle y est écrite', () => {
    assert.deepEqual(items('competences')[0], {
      label: 'Java', fit: 'oui', quote: 'Développement des services de paiement en Java et Spring Boot pour la banque de détail',
    })
    assert.deepEqual(items('localisation'), [{ label: 'Paris', fit: 'partiel', quote: 'mobile en Île-de-France' }])
    assert.deepEqual(items('niveau'), [{ label: '', fit: 'non précisé' }])
  })

  it('dit quand un jugement a été abaissé, et montre l’intitulé le plus proche d’un métier non exercé', () => {
    assert.deepEqual(items('poste'), [
      { label: 'Développeur Java', fit: 'oui', quote: 'Développeur Java sénior' },
      { label: 'Architecte', fit: 'non', quote: 'Développeur Java sénior', lowered: true },
    ])
  })

  it('compétence sans preuve : montre la ligne du CV qui la nomme, signalée comme une simple mention', () => {
    assert.deepEqual(items('competences')[1], {
      label: 'Kafka', fit: 'partiel', lowered: true, quote: 'Compétences : Java, Spring, Kafka, Angular', from: 'mention',
    })
  })

  it('compétence absente : aucune citation, même si l’IA en donne une', () => {
    assert.deepEqual(items('competences')[2], { label: 'Terraform', fit: 'non' })
  })

  it('preuve recomposée par l’IA mais dont tous les mots sont au CV : montrée, sans pouvoir être surlignée', () => {
    const quote = 'Banque détail paiement services Java Spring'
    const { evidence: e } = evidenceFor({ ...ANSWER, x1: { jugement: 'oui', citation: quote } })
    assert.deepEqual(e.criteria[4].items, [{ label: 'Paiement', fit: 'oui', quote, scattered: true }])
  })

  it('une citation inventée n’est jamais montrée', () => {
    const { evidence: e } = evidenceFor({
      ...ANSWER, localisation: [{ jugement: 'oui', citation: 'Habite à Paris 11e' }], x1: { jugement: 'partiel', citation: 'Direction du pôle monétique de Paris' },
    })
    assert.deepEqual(e.criteria[2].items, [{ label: 'Paris', fit: 'oui' }])
    assert.deepEqual(e.criteria[4].items, [{ label: 'Paiement', fit: 'partiel' }])
    assert.ok(!JSON.stringify(e).includes('monétique'))
  })

  it('lit encore une réponse sans citation pour le lieu ou la séniorité (modèle affiné avant la consigne)', () => {
    const { evidence: e, judgements: j } = evidenceFor({ ...ANSWER, localisation: ['partiel'], niveau: 'non précisé' })
    assert.deepEqual(e.criteria[2].items, [{ label: 'Paris', fit: 'partiel' }])
    assert.equal(criteriaSummary(j), criteriaSummary(judgements), 'citer le CV ne change aucun jugement')
  })

  it('les parts de chaque libellé viennent des critères, dans le même ordre que les passages', () => {
    const parts = criteriaBreakdown(criteriaSummary(judgements), SET)?.parts
    assert.deepEqual(parts?.map(p => p.shares), [[0.7, 0.3], [0.4, 0.3, 0.3], [1], [1], [1]])
    assert.deepEqual(parts?.map(p => p.shares.length), evidence.criteria.map(c => c.items.length))
  })
})

describe('passages d’une notation sur un barème', () => {
  const offer = offerCriteria(['Java', 'Terraform'], '### Profil recherché\n- Expérience de la banque de détail\n- Anglais courant')
  const answer = {
    poste: [{ metier: 'Développeur Java', exerce: 'oui', intitule: 'Développeur Java senior' }],
    exigences: [{ jugement: 'oui', citation: ANSWER.competences[0].citation }, { jugement: 'non', citation: '' }],
    projet: { jugement: 'oui', citation: 'Développement des services de paiement' },
    competences: ANSWER.competences.slice(0, 2),
    client: { jugement: 'partiel', citation: 'Banque Fictive' }, localisation: 'oui', niveau: { jugement: 'oui', citation: '2019-2024' },
  }
  const parsed = parseJudgements(answer, offer, CV, 'final')

  it('nomme les exigences et les compétences de l’offre, et cite le CV pour les critères à une seule valeur', () => {
    assert.ok(parsed)
    const e = scaleEvidence(parsed, offer, answer, CV)
    assert.equal(e.basis, 'final')
    assert.equal(e.summary, judgementSummary(parsed))
    const of = (id: string) => e.criteria.find(c => c.id === id)?.items
    assert.deepEqual(of('exigences')?.map(i => [i.label, i.fit]), [['Expérience de la banque de détail', 'oui'], ['Anglais courant', 'non']])
    assert.deepEqual(of('client'), [{ label: '', fit: 'partiel', quote: 'Banque Fictive' }])
    assert.deepEqual(of('niveau'), [{ label: '', fit: 'oui', quote: '2019-2024' }])
    assert.deepEqual(of('localisation'), [{ label: '', fit: 'oui' }])
  })
})

describe('passages enregistrés', () => {
  it('une citation très longue est coupée à un mot entier, et se retrouve encore', () => {
    const long = Array.from({ length: 90 }, (_, i) => `mission${i}`).join(' ')
    const answer = { ...ANSWER, x1: { jugement: 'oui', citation: long } }
    const parsed = parseCriteriaJudgements(answer, SET, long)
    assert.ok(parsed)
    const quote = criteriaEvidence(parsed, SET, answer, long).criteria[4].items[0].quote ?? ''
    assert.ok([...quote].length <= QUOTE_MAX + 1 && quote.endsWith('…'))
    assert.ok(locateQuote(cvWords(long), quote))
  })

  it('le format relu accepte ce qui est produit, même aux limites des critères, et refuse une autre origine', () => {
    const labels = Array.from({ length: CRITERIA_LIMITS.labels }, (_, i) => label(`${i}`.padEnd(CRITERIA_LIMITS.label, '"'), 1))
    const set: OfferCriteriaSet = { version: 1, alternativeTitles: [], criteria: Array.from({ length: CRITERIA_LIMITS.criteria }, (_, i) => ({ id: `x${i + 1}`, name: 'n'.repeat(CRITERIA_LIMITS.name), weight: 5, labels })) }
    const cv = `début ${'mot" '.repeat(200)}`
    const answer = Object.fromEntries(set.criteria.map(c => [c.id, labels.map(() => ({ jugement: 'oui', citation: cv }))]))
    const parsed = parseCriteriaJudgements(answer, set, cv)
    assert.ok(parsed)
    const evidence = criteriaEvidence(parsed, set, answer, cv)
    assert.deepEqual(ScoreEvidenceSchema.parse(JSON.parse(JSON.stringify(evidence))), evidence)
    assert.ok(JSON.stringify(evidence).length < 200_000, 'tient dans l’attribut score_evidence.evidence')
    assert.equal(ScoreEvidenceSchema.safeParse({ ...evidence, basis: '../x' }).success, false)
  })

  it('une ligne longue pleine d’emojis se relit : ils comptent double dans une chaîne', () => {
    const cv = `${CV}\nProjet ${'🚀 '.repeat(140)}livré`
    const answer = { ...ANSWER, localisation: [{ jugement: 'partiel', citation: 'Projet livré' }] }
    const parsed = parseCriteriaJudgements(answer, SET, cv)
    assert.ok(parsed)
    const evidence = criteriaEvidence(withTitleRelations(parsed, ['meme', 'autre']), SET, answer, cv)
    assert.ok((evidence.criteria[2].items[0].quote?.length ?? 0) > QUOTE_MAX + 1)
    assert.ok(ScoreEvidenceSchema.safeParse(evidence).success)
  })

  it('après une renotation, ne remplace que les passages des candidats renotés, jamais ceux des critères propres', () => {
    const stored = [
      { candidate: 'p:renote', basis: 'aaaaaaaa' }, { candidate: 'p:renote', basis: 'bbbbbbbb' },
      { candidate: 'p:pasEncore', basis: 'aaaaaaaa' },
      { candidate: 'p:propre', basis: 'aaaaaaaa' }, { candidate: 'p:propre', basis: 'bbbbbbbb' },
      { candidate: 'v:import', basis: 'matching' }, { candidate: 'a:candidature', basis: 'final' },
    ]
    const replaced = replacedEvidence(stored, 'bbbbbbbb', (basis, candidate) => basis === 'aaaaaaaa' && candidate === 'p:propre')
    assert.deepEqual(replaced, [{ candidate: 'p:renote', basis: 'aaaaaaaa' }])
  })

  it('reconnaît la notation d’un score affiché', () => {
    const { evidence, judgements } = evidenceFor(ANSWER)
    const reason = `${criteriaSummary(judgements)} — Pas de Terraform.`
    assert.equal(evidenceBasis(reason, 'pool'), criteriaFingerprint(SET))
    assert.equal(evidenceBasis('Poids v2 · Poste : oui', 'application'), 'final')
    assert.equal(evidenceBasis('Poids v2 · Poste : oui', 'vivier'), 'matching')
    assert.equal(explainsScore(evidence, reason), true)
    assert.equal(explainsScore(evidence, reason.replace(' · on', ' · oo')), false, 'autres jugements : autre notation')
    assert.equal(explainsScore(evidence, ''), false)
  })

  it('reconnaît une raison coupée par son stockage', () => {
    const summary = `Poids v2 · Poste : ${'Métier long oui, '.repeat(30)}`
    assert.equal(explainsScore({ summary }, summary.slice(0, 300)), true)
    assert.equal(explainsScore({ summary }, summary.slice(0, 40)), false)
  })
})

describe('éléments d’un critère à montrer', () => {
  const { evidence } = evidenceFor(ANSWER)

  it('points de chaque libellé selon sa part et son jugement ; libellés absents du CV réunis', () => {
    const { rows, missing } = evidenceRows(evidence.criteria[1], 30, [0.4, 0.3, 0.3])
    assert.deepEqual(rows.map(r => [r.index, r.item.label, r.points, r.max]), [[0, 'Java', 12, 12], [1, 'Kafka', 4.5, 9]])
    assert.deepEqual(missing, ['Terraform'])
  })

  it('la note d’un passage ne dit que ce que le code sait', () => {
    // « partiel » faute de comparaison des intitulés (IA muette) : jamais présenté comme un métier voisin.
    const role = evidenceFor(ANSWER, [null, null]).evidence.criteria[0].items[0]
    assert.deepEqual([role.fit, role.lowered], ['partiel', true])
    assert.match(evidenceNote('poste', role) ?? '', /aucun intitulé du CV n’a été confirmé/)
    assert.match(evidenceNote('competences', { label: 'Kafka', fit: 'partiel', quote: 'Java, Kafka', from: 'mention', lowered: true }) ?? '', /Citée dans le CV/)
    assert.match(evidenceNote('poste', { label: 'Architecte', fit: 'non', quote: 'Développeur Java' }) ?? '', /un autre métier/)
    assert.equal(evidenceNote('localisation', { label: 'Paris', fit: 'non', quote: 'Lyon' }), null)
  })

  it('métier non exercé : montré avec l’intitulé le plus proche ; sans parts, des parts égales', () => {
    const { rows, missing } = evidenceRows(evidence.criteria[0], 40)
    assert.deepEqual(rows.map(r => [r.item.fit, r.points, r.max]), [['oui', 20, 20], ['non', 0, 20]])
    assert.deepEqual(missing, [])
  })
})

describe('texte du CV surligné', () => {
  const { evidence } = evidenceFor(ANSWER)
  const segments = highlightCv(CV, evidence.criteria)

  it('rend tout le texte du CV, sans rien perdre ni répéter', () => {
    assert.equal(segments.map(s => s.text).join(''), CV)
  })

  it('réunit les passages qui se chevauchent et dit à quoi chacun répond', () => {
    const marked = segments.filter(s => s.refs.length > 0).map(s => [s.text, s.refs.map(r => r.label)])
    assert.deepEqual(marked, [
      ['Développeur Java sénior', ['Développeur Java', 'Architecte']],
      ['Développement des services de paiement en Java et\nSpring Boot pour la banque de détail', ['Java', 'Paiement']],
      ['Compétences : Java, Spring, Kafka, Angular', ['Kafka']],
      ['mobile en Île-de-France', ['Paris']],
    ])
    assert.equal(segments.flatMap(s => s.refs).find(r => r.label === 'Kafka')?.key, '1.1')
  })

  it('garde le jugement de chaque libellé, même quand un « oui » et un « non » citent la même ligne', () => {
    const shared = highlightCv('Développeur Java', [{ id: 'poste', name: 'Intitulé', items: [
      { label: 'Développeur Java', fit: 'oui', quote: 'Développeur Java' }, { label: 'Développeur Angular', fit: 'non', quote: 'Développeur Java' },
    ] }])
    assert.deepEqual(shared.map(s => s.refs.map(r => [r.label, r.fit])), [[['Développeur Java', 'oui'], ['Développeur Angular', 'non']]])
  })

  it('garde la parenthèse fermante d’un passage, sans prendre celle d’une autre phrase', () => {
    const seniority = (quote: string) => highlightCv(CV, [{ id: 'niveau', name: 'Séniorité', items: [{ label: '', fit: 'oui', quote }] }]).find(s => s.refs.length > 0)?.text
    assert.equal(seniority('Développeur Java sénior — Banque Fictive (2019-2024'), 'Développeur Java sénior — Banque Fictive (2019-2024)')
    assert.equal(seniority('2019-2024'), '2019-2024')
  })

  it('surligne l’intitulé sur la ligne du poste, pas en titre du CV ni au début d’un autre intitulé', () => {
    const cv = [
      'Camille Exemple', 'Développeur Java senior', '',
      'Développeur Java senior — Banque Fictive (2019-2024)', 'Développeur Java — Éditeur Inventé (2015-2019)', '',
      'Mars 2012 - juin 2014', 'Analyste programmeur', 'Société Imaginaire',
    ].join('\n')
    const placeOf = (id: string, quote: string) => {
      const segments = highlightCv(cv, [{ id, name: 'Intitulé', items: [{ label: 'Développeur', fit: 'oui', quote }] }])
      const at = segments.findIndex(seg => seg.refs.length > 0)
      return segments.slice(0, at).map(seg => seg.text).join('').split('\n').length
    }
    assert.equal(placeOf('poste', 'Développeur Java senior'), 4)
    assert.equal(placeOf('poste', 'Développeur Java'), 5)
    assert.equal(placeOf('poste', 'Analyste programmeur'), 8)
    // Les autres critères gardent la première : un lieu en tête du CV est celui du candidat.
    assert.equal(placeOf('localisation', 'Développeur Java'), 2)
  })

  it('CV remplacé depuis la notation : aucun passage inventé', () => {
    assert.deepEqual(highlightCv('Un tout autre CV.', evidence.criteria), [{ text: 'Un tout autre CV.', refs: [] }])
    assert.deepEqual(highlightCv('', evidence.criteria), [])
  })
})
