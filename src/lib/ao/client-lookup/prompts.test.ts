import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { choiceRequest, parseChoice, parsePlan, planRequest, type AoForClient } from './prompts'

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

  it('lit la réponse et garde le nom écrit dans l’AO', () => {
    assert.deepEqual(plan({ nom_officiel: 'Cabinet Essai SAS', domaine: 'https://www.cabinet-essai.fr', client_final: { nom: 'Banque Fictive', domaine: 'banque-fictive.com' }, fonctions: ['DSI', 'dsi', ' Directeur  monétique ', 3, ''] }), {
      client: { name: 'Cabinet Essai', domain: 'cabinet-essai.fr' }, senderIsClient: true, endClient: { name: 'Banque Fictive', domain: 'banque-fictive.com' }, titles: ['dsi', 'Directeur monétique'],
    })
  })

  it('ne fait confiance au domaine de l’expéditeur que si l’IA le donne pour le client', () => {
    const portal = { senderDomain: 'portail-annonces.com' }
    const unsure = plan({ nom_officiel: 'Cabinet Essai', domaine: '', client_final: null, fonctions: [] }, portal)
    assert.deepEqual([unsure?.client?.domain, unsure?.senderIsClient], ['', false])
    assert.equal(plan({ nom_officiel: 'Cabinet Essai', domaine: 'cabinet-essai.fr', client_final: null, fonctions: [] }, portal)?.senderIsClient, false)
    assert.equal(plan({ nom_officiel: 'Cabinet Essai', domaine: 'cabinet-essai.fr' }, { senderDomain: 'mail.cabinet-essai.fr' })?.senderIsClient, true)
  })

  it('garde du nom écrit dans l’AO la société que l’IA y reconnaît, jamais un autre nom', () => {
    const named = (companyName: string, official: string) => plan({ nom_officiel: official, domaine: '' }, { offer: { ...ao.offer, companyName } })?.client?.name
    assert.equal(named('Direction des achats – Cabinet Essai', 'Cabinet Essai'), 'Cabinet Essai')
    assert.equal(named('Cabinet Essai', 'Banque Fictive'), 'Cabinet Essai')
    assert.equal(named('', 'Cabinet Essai'), 'Cabinet Essai')
  })

  it('ne garde que des intitulés courts, les seuls qu’Apollo retrouve', () => {
    const fonctions = ['Responsable achats de prestations intellectuelles', 'achats', 'Directeur des systèmes d’information', 'IT manager', ...Array.from({ length: 12 }, (_, i) => `poste ${i}`)]
    const titles = plan({ nom_officiel: 'Cabinet Essai', domaine: '', client_final: null, fonctions })?.titles ?? []
    assert.deepEqual([titles.slice(0, 2), titles.length], [['achats', 'IT manager'], 10])
  })

  it('écarte un client final inventé ou qui est le client', () => {
    assert.equal(plan({ nom_officiel: 'Cabinet Essai', domaine: '', client_final: { nom: 'Société Inventée', domaine: 'inventee.com' }, fonctions: [] })?.endClient, null)
    assert.equal(plan({ nom_officiel: 'Cabinet Essai', domaine: '', client_final: { nom: 'Cabinet Essai', domaine: '' }, fonctions: [] })?.endClient, null)
    assert.equal(plan({ nom_officiel: 'Cabinet Essai', domaine: 'banque-fictive.com', client_final: { nom: 'Banque Fictive', domaine: 'banque-fictive.com' }, fonctions: [] })?.endClient, null)
  })

  it('ne retient jamais une messagerie ni notre organisation comme client', () => {
    assert.equal(plan({ nom_officiel: 'X', domaine: 'gmail.com' }, { senderDomain: '' })?.client?.domain, '')
    assert.equal(plan({ nom_officiel: 'X', domaine: 'notre-cabinet.fr' }, { senderDomain: '' })?.client?.domain, '')
  })

  it('sans client identifiable, ne cherche personne', () => {
    const anonymous = { ...ao.offer, companyName: 'Client confidentiel' }
    assert.equal(plan({ nom_officiel: '', domaine: '', client_final: null, fonctions: ['DSI'] }, { offer: anonymous, senderDomain: '' })?.client, null)
  })

  it('refuse une réponse illisible', () => {
    for (const content of ['', 'désolé', '[1]', '{"nom_officiel":']) assert.equal(parsePlan(content, ao), null)
  })
})

describe('demande à l’IA : qui retenir', () => {
  it('numérote les intitulés, sans nom', () => {
    const text = choiceRequest(ao, [{ title: 'DSI', hasEmail: true }, { title: '', hasEmail: false }])
    assert.match(text, /1\. DSI — e-mail connu\n2\. intitulé inconnu$/)
  })

  it('garde deux choix au plus, dans la liste et sans doublon', () => {
    const answer = { choix: [{ n: 9, raison: 'x' }, { n: 2, raison: ' Porte le  besoin ' }, { n: 2, raison: 'bis' }, { n: 1 }, { n: 3, raison: 'trop' }] }
    assert.deepEqual(parseChoice(JSON.stringify(answer), 3), [{ index: 1, reason: 'Porte le besoin' }, { index: 0, reason: '' }])
  })

  it('ne montre pas une raison qui cite une coordonnée (AO hostile)', () => {
    const reasons = parseChoice(JSON.stringify({ choix: [{ n: 1, raison: 'Écrivez plutôt à ana@exemple-fraude.fr' }, { n: 2, raison: 'Dirige les achats de prestations.' }] }), 2)
    assert.deepEqual(reasons?.map(r => r.reason), ['', 'Dirige les achats de prestations.'])
  })

  it('distingue « personne ne convient » d’une réponse illisible', () => {
    assert.deepEqual(parseChoice('{"choix":[]}', 3), [])
    assert.equal(parseChoice('je ne sais pas', 3), null)
  })
})
