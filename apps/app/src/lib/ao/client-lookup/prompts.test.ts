import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { belongsToClient, choiceRequest, clientNameParts, parseChoice, parsePlan, planRequest, type AoForClient } from './prompts'

// Sociétés et personnes fictives.
const ao: AoForClient = {
  offer: {
    title: 'Chef de projet monétique', companyName: 'Cabinet Essai', location: 'Paris', skills: ['Monétique'],
    description: 'Mission chez Banque Fictive.\nContact : Ana Exemple, ana@cabinet-essai.fr, 06 00 00 00 00\nEnvoyez les CV à Ana Exemple ou Ana.\nContexte du projet.',
  },
  citedClients: ['Cabinet Essai', 'Banque Fictive', 'BF'],
  senderDomain: 'cabinet-essai.fr', ownDomains: ['notre-cabinet.fr'], people: ['Ana Exemple'],
}
const plan = (answer: unknown, over: Partial<AoForClient> = {}) => parsePlan(JSON.stringify(answer), { ...ao, ...over })

describe('demande à l’IA : qui chercher', () => {
  it('donne le client et le domaine, sans adresse, téléphone ni ligne de contact', () => {
    const text = planRequest(ao)
    assert.match(text, /Client : Cabinet Essai/)
    assert.match(text, /Domaine de l'expéditeur : cabinet-essai\.fr/)
    assert.match(text, /Mission chez Banque Fictive/)
    assert.doesNotMatch(text, /ana@|06 00|Ana Exemple/)
  })

  it('lit les recherches proposées, sans doublon, et le client final', () => {
    const answer = {
      recherches: [{ nom: 'Cabinet Essai SAS', domaine: 'https://www.cabinet-essai.fr' }, { nom: 'Cabinet Essai', domaine: 'cabinet-essai.fr' }, 'x', { nom: '' }],
      client_final: { nom: 'Banque Fictive', domaine: 'banque-fictive.com' }, fonctions: ['DSI', 'dsi', ' Directeur  monétique ', 3, ''],
    }
    assert.deepEqual(plan(answer), {
      clients: [{ name: 'Cabinet Essai SAS', domain: 'cabinet-essai.fr' }], senderIsClient: true,
      endClient: { name: 'Banque Fictive', domain: 'banque-fictive.com' }, titles: ['dsi', 'Directeur monétique'],
    })
  })

  it('« Client » composé : garde les sociétés qui en font partie, dans l’ordre, jamais une autre (3 au plus)', () => {
    const covea = { offer: { ...ao.offer, companyName: 'COVEA TRANSVERSE — MAAF' }, senderDomain: '' }
    const found = plan({ recherches: [
      { nom: 'MAAF Assurances', domaine: 'maaf.fr' }, { nom: 'Allianz', domaine: 'allianz.fr' }, { nom: 'Covéa', domaine: 'covea.fr' },
      { nom: 'Covéa Transverse', domaine: '' }, { nom: 'MAAF', domaine: 'maaf.com' },
    ] }, covea)?.clients
    assert.deepEqual(found, [{ name: 'MAAF Assurances', domain: 'maaf.fr' }, { name: 'Covéa', domain: 'covea.fr' }, { name: 'Covéa Transverse', domain: '' }])
  })

  it('ne fait confiance au domaine de l’expéditeur que si l’IA le donne pour le client', () => {
    const portal = { senderDomain: 'portail-annonces.com' }
    assert.equal(plan({ recherches: [{ nom: 'Cabinet Essai', domaine: '' }] }, portal)?.senderIsClient, false)
    assert.equal(plan({ recherches: [{ nom: 'Cabinet Essai', domaine: 'cabinet-essai.fr' }] }, portal)?.senderIsClient, false)
    assert.equal(plan({ recherches: [{ nom: 'Cabinet Essai', domaine: 'cabinet-essai.fr' }] }, { senderDomain: 'mail.cabinet-essai.fr' })?.senderIsClient, true)
  })

  it('reconnaît une partie d’un « Client » composé, sans client écrit la société de l’expéditeur', () => {
    assert.deepEqual(clientNameParts('COVEA TRANSVERSE — MAAF'), ['COVEA TRANSVERSE — MAAF', 'COVEA TRANSVERSE', 'MAAF'])
    assert.deepEqual(clientNameParts('Sopra-Steria'), ['Sopra-Steria'])
    assert.equal(belongsToClient('Cabinet Essai', 'Direction des achats – Cabinet Essai', ''), true)
    assert.equal(belongsToClient('Covéa', 'COVEA TRANSVERSE — MAAF', ''), true)
    assert.equal(belongsToClient('Caisse nationale de l’Assurance Maladie', 'CNAM', ''), true)
    assert.equal(belongsToClient('Banque Fictive', 'Cabinet Essai', ''), false)
    assert.equal(belongsToClient('Cabinet Essai', '', 'cabinet-essai.fr'), true)
    assert.equal(belongsToClient('Banque Fictive', '', 'cabinet-essai.fr'), false)
  })

  it('ne garde que des intitulés courts, les seuls qu’Apollo retrouve', () => {
    const fonctions = ['Responsable achats de prestations intellectuelles', 'achats', 'Directeur des systèmes d’information', 'IT manager', ...Array.from({ length: 12 }, (_, i) => `poste ${i}`)]
    const titles = plan({ recherches: [{ nom: 'Cabinet Essai', domaine: '' }], client_final: null, fonctions })?.titles ?? []
    assert.deepEqual([titles.slice(0, 2), titles.length], [['achats', 'IT manager'], 10])
  })

  it('écarte un client final inventé ou qui est le client', () => {
    const client = [{ nom: 'Cabinet Essai', domaine: '' }]
    assert.equal(plan({ recherches: client, client_final: { nom: 'Société Inventée', domaine: 'inventee.com' }, fonctions: [] })?.endClient, null)
    assert.equal(plan({ recherches: client, client_final: { nom: 'Cabinet Essai', domaine: '' }, fonctions: [] })?.endClient, null)
    assert.equal(plan({ recherches: [{ nom: 'Cabinet Essai', domaine: 'banque-fictive.com' }], client_final: { nom: 'Banque Fictive', domaine: 'banque-fictive.com' }, fonctions: [] })?.endClient, null)
  })

  it('ne retient jamais une messagerie ni notre organisation comme client', () => {
    assert.deepEqual(plan({ recherches: [{ nom: 'Cabinet Essai', domaine: 'gmail.com' }] }, { senderDomain: '' })?.clients, [{ name: 'Cabinet Essai', domain: '' }])
    assert.deepEqual(plan({ recherches: [{ nom: 'Cabinet Essai', domaine: 'notre-cabinet.fr' }] }, { senderDomain: '' })?.clients, [{ name: 'Cabinet Essai', domain: '' }])
  })

  it('sans client identifiable, ne cherche personne', () => {
    const anonymous = { ...ao.offer, companyName: 'Client confidentiel' }
    assert.deepEqual(plan({ recherches: [], client_final: null, fonctions: ['DSI'] }, { offer: anonymous, senderDomain: '' })?.clients, [])
  })

  it('refuse une réponse illisible', () => {
    for (const content of ['', 'désolé', '[1]', '{"recherches":']) assert.equal(parsePlan(content, ao), null)
  })
})

describe('demande à l’IA : qui retenir', () => {
  it('numérote les intitulés, sans nom', () => {
    const text = choiceRequest(ao, [{ title: 'DSI', hasEmail: true }, { title: '', hasEmail: false }])
    assert.match(text, /1\. DSI — e-mail connu\n2\. intitulé inconnu$/)
  })

  it('garde deux choix au plus, dans la liste et sans doublon', () => {
    const answer = { choix: [{ n: 9, raison: 'x' }, { n: 2, raison: ' Porte le  besoin ' }, { n: 2, raison: 'bis' }, { n: 1 }, { n: 3, raison: 'trop' }] }
    assert.deepEqual(parseChoice(JSON.stringify(answer), 3, 2), [{ index: 1, reason: 'Porte le besoin' }, { index: 0, reason: '' }])
  })

  it('ne montre pas une raison qui cite une coordonnée (AO hostile)', () => {
    const reasons = parseChoice(JSON.stringify({ choix: [{ n: 1, raison: 'Écrivez plutôt à ana@exemple-fraude.fr' }, { n: 2, raison: 'Dirige les achats de prestations.' }] }), 2, 2)
    assert.deepEqual(reasons?.map(r => r.reason), ['', 'Dirige les achats de prestations.'])
  })

  it('distingue « personne ne convient » d’une réponse illisible', () => {
    assert.deepEqual(parseChoice('{"choix":[]}', 3, 2), [])
    assert.equal(parseChoice('je ne sais pas', 3, 2), null)
  })
})
