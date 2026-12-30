import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_CRITERIA, CRITERIA_LIMITS, type MbcCriteria } from './rules'
import {
  BRIEF_MIN, briefWithCriteria, criterionValues, launchProblem, readBrief, withoutRemovedCriteria, type CriterionValues,
} from './brief-reading'

const none: CriterionValues = { title: '', place: '', level: '', skills: '', sector: '' }

describe('MBC Search : lecture du besoin pendant la saisie', () => {
  it('lit les cinq critères d\'un besoin écrit en une phrase', () => {
    assert.deepEqual(readBrief('Data engineer senior à Lyon, Spark et Kafka, passé par la banque'),
      { title: 'Data engineer', place: 'Lyon', level: 'Senior', skills: 'Spark, Kafka', sector: 'Banque' })
    assert.deepEqual(readBrief('Chef de projet SAP FI/CO confirmé en Île-de-France'),
      { title: 'Chef de projet', place: 'Île-de-France', level: 'Confirmé', skills: 'SAP FI/CO', sector: '' })
    assert.deepEqual(readBrief('Consultant AMOA assurance à Nantes, Solvabilité II'),
      { title: 'Consultant AMOA', place: 'Nantes', level: '', skills: 'AMOA, Solvabilité II', sector: 'Assurance' })
  })

  it('ne lit rien d\'un texte vide ou sans rapport', () => {
    assert.deepEqual(readBrief(''), none)
    assert.deepEqual(readBrief('Bonjour, merci de votre aide'), none)
  })

  it('lit un intitulé absent du dictionnaire au début du besoin', () => {
    assert.equal(readBrief('Monetary Manager, Paris').title, 'Monetary Manager')
    assert.equal(readBrief('Monetary manager Paris').title, 'Monetary manager')
    assert.equal(readBrief('Nous recherchons un consultant monétique senior pour une banque').title, 'Consultant monétique')
    assert.equal(readBrief('Je cherche une juriste en droit des affaires').title, 'Juriste')
    assert.equal(readBrief('Pour notre client à Paris, nous recherchons une chargée de conformité bancaire.').title, 'Chargée de conformité bancaire')
    assert.equal(readBrief('Chargé de recherche à Lyon').title, 'Chargé de recherche')
    // Rien d'un début de phrase sans nom de métier.
    assert.equal(readBrief('Une mission de six mois à Lyon').title, '')
  })

  it('préfère un métier précis au mot général, et garde l\'écriture du recruteur', () => {
    assert.equal(readBrief('Consultant ou business analyst à Paris').title, 'Business analyst')
    assert.equal(readBrief('cheffe de projet à Rennes').title, 'Cheffe de projet')
    assert.equal(readBrief('Architecte').title, 'Architecte')
  })

  it('lit plusieurs lieux, une ville avant sa région ou son pays, et pas un mot courant', () => {
    assert.equal(readBrief('Développeur React à Nantes ou Rennes').place, 'Nantes, Rennes')
    assert.equal(readBrief('Développeur à Lyon, France').place, 'Lyon')
    assert.equal(readBrief('Acheteur en PACA').place, 'Provence-Alpes-Côte d\'Azur')
    assert.equal(readBrief('Acheteur à Nice').place, 'Nice')
    assert.equal(readBrief('Business analyst, gap analysis et tours de table').place, '')
  })

  it('lit la séniorité par son mot, sinon par les années, jamais dans l\'intitulé', () => {
    assert.equal(readBrief('Développeur Java, 3 à 5 ans d\'expérience').level, '3 à 5 ans d\'expérience')
    assert.equal(readBrief('Développeuse Java confirmée, 5 ans').level, 'Confirmé')
    assert.equal(readBrief('Tech lead à Lille').level, '')
  })

  it('lit les lignes « Libellé : valeur » d\'une fiche de poste collée', () => {
    const sheet = 'Société fictive\nPoste : Gestionnaire middle office\nLieu : Courbevoie-les-Exemples\nSecteur : Banque privée\nMissions : suivi des opérations à Paris'
    const read = readBrief(sheet)
    assert.equal(read.title, 'Gestionnaire middle office')
    assert.equal(read.place, 'Courbevoie-les-Exemples')
    assert.equal(read.sector, 'Banque privée')
  })

  it('ne prend pas le recrutement en cours pour une compétence', () => {
    assert.equal(readBrief('Processus de recrutement : comptable à Lyon').skills, '')
  })

  it('reste rapide sur un texte long ou hostile (lu à chaque frappe)', () => {
    const samples = ['Data engineer à Lyon, Spark. '.repeat(140), '- '.repeat(2000), 'a'.repeat(4000), 'un '.repeat(1300), '1 '.repeat(2000), 'poste : '.repeat(500)]
    readBrief('mise en place des listes')
    for (const s of samples) {
      const from = performance.now()
      readBrief(s.slice(0, CRITERIA_LIMITS.brief))
      const ms = performance.now() - from
      assert.ok(ms < 200, `${Math.round(ms)} ms pour « ${s.slice(0, 20)}… »`)
    }
  })
})

describe('MBC Search : critères écrits ou retirés par le recruteur', () => {
  const text = 'Data engineer senior à Lyon, Spark et Kafka'
  const read = readBrief(text)

  it('garde la valeur du recruteur, et masque celle qu\'il a retirée jusqu\'à ce que le texte en donne une autre', () => {
    assert.equal(criterionValues(read, { place: 'Grenoble' }, {}).place, 'Grenoble')
    assert.equal(criterionValues(read, {}, { place: 'Lyon' }).place, '')
    assert.equal(criterionValues(readBrief('Data engineer à Paris'), {}, { place: 'Lyon' }).place, 'Paris')
  })

  it('envoie le texte seul quand le recruteur n\'a rien changé', () => {
    assert.equal(briefWithCriteria(` ${text} `, read, {}, {}), text)
  })

  it('ajoute au besoin les critères écrits ou retirés, et eux seuls', () => {
    assert.equal(briefWithCriteria(text, read, { sector: 'Banque' }, { place: 'Lyon' }),
      `${text}\n\nCritères du recruteur :\nLieu : peu importe\nSecteur : Banque`)
  })

  it('part des critères seuls, ou d\'un texte court complété par ce qui y est reconnu, assez long pour l\'IA', () => {
    const only = briefWithCriteria('', none, { title: 'SAP' }, {})
    assert.equal(only, 'Critères du recruteur :\nIntitulé : SAP')
    assert.ok(only.length >= BRIEF_MIN)
    assert.equal(briefWithCriteria('Data engineer', readBrief('Data engineer'), {}, {}), 'Data engineer\n\nCritères du recruteur :\nIntitulé : Data engineer')
  })

  it('dit pourquoi la recherche ne peut pas partir', () => {
    assert.equal(launchProblem('', none, ''), '')
    assert.equal(launchProblem(text, read, text), null)
    assert.equal(launchProblem('', { ...none, skills: 'Kafka' }, 'Compétences : Kafka'), null)
    assert.match(launchProblem('Lyon', { ...none, place: 'Lyon' }, 'Lyon') ?? '', /intitulé ou une compétence/)
    assert.match(launchProblem('', { ...none, sector: 'Banque' }, 'Secteur : Banque') ?? '', /intitulé ou une compétence/)
    assert.match(launchProblem(text, read, 'x'.repeat(CRITERIA_LIMITS.brief + 1)) ?? '', /retirez 1 caractère\.$/)
  })

  it('retire des critères de l\'IA ceux que le recruteur a retirés, jamais les autres', () => {
    const criteria: MbcCriteria = { ...EMPTY_CRITERIA, titles: ['Data Engineer'], locations: ['Lyon, France'], skills: ['Spark'], sectors: ['Banking'] }
    assert.deepEqual(withoutRemovedCriteria(criteria, briefWithCriteria(text, read, {}, { place: 'Lyon' })), { ...criteria, locations: [] })
    assert.deepEqual(withoutRemovedCriteria(criteria, text), criteria)
    // Ni intitulé ni compétence restants : la recherche renverrait n'importe qui.
    assert.equal(withoutRemovedCriteria({ ...criteria, skills: [] }, 'Intitulé : peu importe'), null)
  })
})
