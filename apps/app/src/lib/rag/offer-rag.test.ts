import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AoOffer } from '../ao/types'
import type { OfferCriteriaSet } from '../offer-criteria'
import {
  buildAoRagDocument, buildJobRagDocument, descriptionChunks, isPublicJob, parseOfferPageParams, personNames,
  type AoRagSource, type JobRagSource,
} from './offer-rag'

const NOW = new Date('2026-12-09T10:00:00Z')
const URLS = { web: 'https://www.example.test', app: 'https://app.example.test' }

const CRITERIA: OfferCriteriaSet = {
  version: 1,
  criteria: [
    { id: 'poste', name: 'Intitulé', weight: 60, labels: [{ label: 'Chef de projet data', weight: 100, required: true }] },
    { id: 'competences', name: 'Compétences', weight: 40, labels: [{ label: 'Python', weight: 70, required: false }, { label: 'Airflow', weight: 30, required: false }] },
  ],
  alternativeTitles: ['Data project manager'],
}

const DESCRIPTION = `### Contexte
Banque Exemple lance la refonte de son entrepôt de données, avec Jeanne Durand (jeanne.durand@banque-exemple.fr, 06 12 34 56 78).

### Missions
- Piloter la migration vers Airflow
- Animer les ateliers avec les métiers

### Profil recherché
- 8 ans d'expérience en pilotage data
- Python, Airflow`

const OFFER: AoOffer = {
  $id: '6a1b2c3d4e5f60718293a4b5',
  createdAt: '2026-11-20T08:00:00.000Z',
  fingerprint: 'f'.repeat(40),
  emailId: 'email1',
  status: 'to_review',
  jobId: null,
  sourceCount: 1,
  title: 'Chef de projet data (H/F)',
  companyName: 'Banque Exemple',
  location: 'Paris',
  contractType: 'freelance',
  remote: 'hybrid',
  salary: 700,
  skills: ['Python', 'Airflow'],
  description: DESCRIPTION,
  duration: '12 mois',
  startDate: 'ASAP',
  experience: '8 ans',
} as AoOffer

function ao(overrides: Partial<AoRagSource> = {}, offer: Partial<AoOffer> = {}): AoRagSource {
  return {
    offer: { ...OFFER, ...offer },
    email: { receivedAt: '2026-11-20T07:59:00.000Z', deadline: '27/11/2026 à 12:00', citedClients: ['Groupe Exemple'] },
    details: { engagement: 'assistance', technologies: ['Snowflake'], channel: 'email', sourceUrl: '' },
    criteria: CRITERIA,
    organisationId: 'org1',
    senderNames: ['Jeanne Durand', 'Paul Martin'],
    updatedAt: '2026-11-21T00:00:00.000Z',
    ...overrides,
  }
}

const JOB: JobRagSource = {
  $id: 'ao6a1b2c3d4e5f60718293a4b5',
  tenantId: 'admin',
  title: 'Chef de projet data (H/F)',
  description: DESCRIPTION.replace(', avec Jeanne Durand (jeanne.durand@banque-exemple.fr, 06 12 34 56 78)', '. Postulez sur https://www.exemple.fr/offre ou à rh@exemple.fr'),
  skills: ['Python', 'Airflow'],
  location: 'Paris',
  contractType: 'freelance',
  remote: 'hybrid',
  salary: 700,
  companyName: 'Grand groupe bancaire',
  createdAt: '2026-11-22T00:00:00.000Z',
  updatedAt: '2026-11-23T00:00:00.000Z',
  expiresAt: '2027-01-22T00:00:00.000Z',
}

const aoDoc = (source: AoRagSource) => buildAoRagDocument(source, URLS)
const jobDoc = (source: JobRagSource) => buildJobRagDocument(source, URLS)
const allText = (doc: unknown) => JSON.stringify(doc)

describe('buildAoRagDocument', () => {
  const doc = aoDoc(ao())

  it('garde le client et les clients cités, retire les coordonnées et les noms des personnes', () => {
    assert.equal(doc.metadata.client, 'Banque Exemple')
    assert.deepEqual(doc.metadata.citedClients, ['Groupe Exemple'])
    assert.match(allText(doc), /Banque Exemple lance la refonte/)
    assert.doesNotMatch(allText(doc), /Jeanne|Durand|jeanne\.durand@|06 12 34 56 78/)
  })

  it('retire un nom écrit autrement : nom en tête, nom ou prénom seul', () => {
    const description = '### Contexte\nRépondre à DURAND Jeanne. Réponses à Mme Durand. Cordialement, Jeanne. Interlocuteur métier : MARTIN Paul.'
    const text = allText(aoDoc(ao({}, { description })))
    assert.doesNotMatch(text, /Jeanne|Durand|Martin|Paul/i)
  })

  it('retire les lignes de contact, les e-mails déguisés et les liens sans « http », même sans nom connu', () => {
    const description = `### Contexte
Refonte du SI.
Interlocuteur : Pierre Lefort, DSI adjoint
Candidatures : pierre.lefort [at] banque-exemple [dot] fr ou calendly.com/plefort ; careers.banque-exemple.fr/offres/123`
    const text = allText(aoDoc(ao({ senderNames: [] }, { description })))
    assert.doesNotMatch(text, /Lefort|\[at\]|calendly|careers\.banque/i)
    assert.match(text, /Refonte du SI/)
  })

  it('garde le client quand l\'expéditeur affiché porte son nom', () => {
    const d = aoDoc(ao({ senderNames: ['Banque Exemple'] }, { title: 'Banque Exemple - Chef de projet' }))
    assert.match(d.metadata.title, /^Banque Exemple - Chef de projet$/)
    assert.match(allText(d), /Banque Exemple lance la refonte/)
    assert.doesNotMatch(allText(d), /\[nom\]/)
  })

  it('ne retire pas les mots d\'une boîte générique (« Service Recrutement »)', () => {
    assert.deepEqual(personNames(['Service Recrutement'], []), [['service', 'recrutement'], ['recrutement', 'service']])
    assert.deepEqual(personNames(['Jeanne Durand'], []).map(n => n.join(' ')), ['jeanne durand', 'durand jeanne', 'jeanne', 'durand'])
  })

  it('masque les coordonnées de la date limite et du client', () => {
    const d = aoDoc(ao({ email: { receivedAt: '2026-10-20T08:00:00Z', deadline: '27/11/2026 12h à Jeanne Durand 06 12 34 56 78', citedClients: [] } }, { companyName: 'Client SAS (rh@client.fr)' }))
    assert.doesNotMatch(allText(d), /Jeanne|06 12 34 56 78|rh@client\.fr/)
    assert.equal(d.deadlineDate, '2026-11-27')
    assert.match(d.metadata.client, /^Client SAS/)
  })

  it('donne l\'organisation, le statut, la date limite lue comme l\'application et la date de réception', () => {
    assert.equal(doc.kind, 'ao')
    assert.equal(doc.id, OFFER.$id)
    assert.equal(doc.organisationId, 'org1')
    assert.equal(doc.status, 'to_review')
    assert.equal(doc.deadline, '27/11/2026 à 12:00')
    assert.equal(doc.deadlineDate, '2026-11-27')
    assert.equal(doc.receivedAt, '2026-11-20T07:59:00.000Z')
    const at = (deadline: string) => aoDoc(ao({ email: { receivedAt: '2026-10-20T08:00:00Z', deadline, citedClients: [] } })).deadlineDate
    assert.equal(at('02/11'), '2026-11-02')
    assert.equal(at('30.10.26'), '2026-10-30')
    assert.equal(at('lundi 2 novembre'), '2026-11-02')
    assert.equal(at('fin du mois'), null)
  })

  it('résume l\'AO puis découpe sa description par section', () => {
    assert.equal(doc.chunks[0].type, 'summary')
    assert.match(doc.chunks[0].text, /Appel d'offres : Chef de projet data \(H\/F\)\. Client : Banque Exemple\./)
    assert.match(doc.chunks[0].text, /TJM : 700 €\/jour/)
    assert.match(doc.chunks[0].text, /Technologies : Snowflake/)
    assert.match(doc.chunks[0].text, /Mode : Assistance technique/)
    assert.deepEqual(doc.chunks.slice(1).map(c => c.metadata.section), ['context', 'tasks', 'profile'])
    assert.match(doc.chunks[2].text, /^Missions : - Piloter la migration vers Airflow/)
    assert.equal(doc.chunks[1].id, `${doc.id}:section:1`)
  })

  it('reprend les critères de matching de l\'AO', () => {
    assert.deepEqual(doc.metadata.criteria?.criteria[1], { name: 'Compétences', weight: 40, labels: [{ label: 'Python', weight: 70, required: false }, { label: 'Airflow', weight: 30, required: false }] })
    assert.deepEqual(doc.metadata.criteria?.alternativeTitles, ['Data project manager'])
    assert.equal(aoDoc(ao({ criteria: null })).metadata.criteria, null)
  })

  it('donne la page de l\'AO dans MBC et l\'annonce d\'origine quand l\'e-mail en cite une', () => {
    assert.equal(doc.url, `https://app.example.test/recruiter/parametres/boites-ao/${OFFER.$id}`)
    assert.equal(doc.sourceUrl, null)
    assert.equal(aoDoc(ao({ details: null })).sourceUrl, null)
    const details = (sourceUrl: string) => ({ engagement: 'assistance' as const, technologies: [], channel: 'email', sourceUrl })
    const cited = aoDoc(ao({ organisationId: 'admin', details: details('https://www.exemple.fr/offres/123') }))
    assert.equal(cited.url, `https://app.example.test/admin/candidats/${OFFER.$id}`)
    assert.equal(cited.sourceUrl, 'https://www.exemple.fr/offres/123')
    assert.equal(aoDoc(ao({ details: details('https://www.linkedin.com/in/jeanne-durand') })).sourceUrl, null)
    // Annonce retrouvée après coup : le lecteur relit le document, sans revectoriser les textes.
    const same = (sourceUrl: string) => aoDoc(ao({ details: details(sourceUrl) }))
    assert.notEqual(same('https://www.exemple.fr/offres/123').hash, same('').hash)
    assert.deepEqual(same('https://www.exemple.fr/offres/123').chunks, same('').chunks)
  })

  it('relie un AO publié à son offre publique', () => {
    assert.equal(aoDoc(ao({}, { status: 'published', jobId: 'ao' + OFFER.$id })).jobId, 'ao' + OFFER.$id)
  })

  it('reste lisible sans e-mail ni détails, ne dépend que des données, change d\'empreinte avec le statut', () => {
    const bare = aoDoc(ao({ email: null, details: null }))
    assert.equal(bare.deadline, '')
    assert.equal(bare.deadlineDate, null)
    assert.equal(bare.receivedAt, null)
    assert.deepEqual(aoDoc(ao()), doc)
    assert.notEqual(aoDoc(ao({}, { status: 'ignored' })).hash, doc.hash)
  })
})

describe('buildJobRagDocument', () => {
  const doc = jobDoc(JOB)

  it('expose ce que montre l\'offre publique, relie l\'AO d\'origine, retire coordonnées et liens', () => {
    assert.equal(doc.kind, 'offre')
    assert.equal(doc.id, JOB.$id)
    assert.equal(doc.url, `https://www.example.test/jobs/${JOB.$id}`)
    assert.equal(doc.aoId, OFFER.$id)
    assert.equal(doc.organisationId, 'admin')
    assert.equal(doc.metadata.company, 'Grand groupe bancaire')
    assert.equal('criteria' in doc.metadata, false)
    assert.doesNotMatch(allText(doc), /rh@exemple\.fr|www\.exemple\.fr/)
    assert.match(doc.chunks[0].text, /^Offre : Chef de projet data \(H\/F\)\. Entreprise : Grand groupe bancaire\./)
    assert.equal(jobDoc({ ...JOB, $id: '6a1b2c3d4e5f60718293a4b6' }).aoId, null)
  })
})

describe('isPublicJob', () => {
  it('suit la liste publique : active et non expirée', () => {
    assert.equal(isPublicJob({ isActive: true, expiresAt: '2027-01-01T00:00:00Z' }, NOW), true)
    assert.equal(isPublicJob({ isActive: true }, NOW), true)
    assert.equal(isPublicJob({ isActive: true, expiresAt: '2026-12-01T00:00:00Z' }, NOW), false)
    assert.equal(isPublicJob({ isActive: false }, NOW), false)
  })
})

describe('descriptionChunks', () => {
  it('coupe une section trop longue en textes de 1 500 caractères au plus, titre compris', () => {
    const long = `### Missions\n${Array.from({ length: 40 }, (_, i) => `- Mission numéro ${i + 1} avec un descriptif assez long pour remplir le texte`).join('\n')}`
    const chunks = descriptionChunks('doc', long, t => t)
    assert.ok(chunks.length >= 2)
    assert.ok(chunks.every(c => c.text.length <= 1500 && c.text.startsWith('Missions : ')))
    assert.ok(chunks.every(c => c.metadata.section === 'tasks'))
  })

  it('nettoie avant de couper : un téléphone ou un e-mail à la limite reste masqué, un emoji reste entier', () => {
    const mask = (t: string) => aoDoc(ao({ senderNames: [] }, { description: t })).chunks.slice(1).map(c => c.text).join(' | ')
    assert.doesNotMatch(mask(`### Missions\n- ${'b '.repeat(745)}tel 06 12 34 56 78 fin`), /06 12|12 34 56 78/)
    assert.doesNotMatch(mask(`### Missions\n- ${'a'.repeat(1490)} jeanne.durand@banque-exemple.fr fin`), /jeanne\.|banque-exemple\.fr/)
    const emoji = descriptionChunks('doc', `### Missions\n- ${'😀'.repeat(900)}`, t => t)
    assert.ok(emoji.every(c => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(c.text)))
  })

  it('reste rapide sur un texte hostile (une offre de 65 535 caractères, un AO de 20 000)', () => {
    const hostile = (n: number) => `### ${'a'.repeat(Math.floor(n / 2))}\n${Array.from({ length: 300 }, () => `- ${'b '.repeat(40)}`).join('\n')}`.slice(0, n)
    const t0 = Date.now()
    jobDoc({ ...JOB, description: hostile(65535) })
    aoDoc(ao({}, { description: hostile(20000) }))
    jobDoc({ ...JOB, description: `- a${' '.repeat(65000)}b` })
    assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`)
  })

  it('ne rend rien pour une description vide', () => {
    assert.deepEqual(descriptionChunks('doc', '', t => t), [])
  })
})

describe('parseOfferPageParams', () => {
  const params = (q: string) => parseOfferPageParams(new URLSearchParams(q))
  it('lit le curseur (identifiant de document) et la taille de page', () => {
    assert.deepEqual(params(''), { cursor: null, limit: 50 })
    assert.deepEqual(params('curseur=6a1b2c3d4e5f&limite=10'), { cursor: '6a1b2c3d4e5f', limit: 10 })
    assert.ok('error' in params('curseur=../x'))
    assert.ok('error' in params('limite=500'))
  })
})
