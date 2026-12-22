import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  AUTO_LOOKUP_DAYS, LookupSchema, canRefresh, cleanDomain, domainWarning, employeesQuery, formatRevenue, industryLabel, isExpectedCompany, isSamePerson, knownPersonOf, looksLikeKnown,
  parseApolloCompany, peopleRequest, sameCompanyName, startsAlone, toClientPerson,
} from './rules'

// Personnes fictives.
const contact = { name: 'Ana Exemple', role: 'Acheteuse', email: 'ana.exemple@client-test.fr', phone: '' }

describe('lancement automatique de la recherche', () => {
  const now = new Date('2026-12-16T10:00:00Z')
  it('part seul pour une offre récente, jamais pour une offre écartée, ancienne ou sans date', () => {
    assert.equal(startsAlone({ status: 'to_review', receivedAt: '2026-12-10T08:00:00Z' }, now), true)
    assert.equal(startsAlone({ status: 'published', receivedAt: '2026-12-10T08:00:00Z' }, now), true)
    assert.equal(startsAlone({ status: 'ignored', receivedAt: '2026-12-10T08:00:00Z' }, now), false)
    const old = new Date(now.getTime() - (AUTO_LOOKUP_DAYS + 1) * 86_400_000).toISOString()
    assert.equal(startsAlone({ status: 'to_review', receivedAt: old }, now), false)
    assert.equal(startsAlone({ status: 'to_review', receivedAt: '' }, now), false)
  })
})

describe('« Rechercher à nouveau »', () => {
  const at = '2026-12-16T10:00:00Z'
  const after = (hours: number) => Date.parse(at) + hours * 3_600_000
  it('attend un jour pour une fiche complète, pas s’il y manque quelque chose', () => {
    assert.equal(canRefresh({ at, status: 'found', notes: [] }, after(23)), false)
    assert.equal(canRefresh({ at, status: 'found', notes: [] }, after(25)), true)
    assert.equal(canRefresh({ at, status: 'found', notes: ['choix non abouti'] }, after(1)), true)
    // Sans client, la même réponse reviendrait : pas de quoi vider les places du jour.
    assert.equal(canRefresh({ at, status: 'no_client', notes: ['x'] }, after(1)), false)
    // Société introuvable : rien n'est payé tant qu'Apollo ne trouve rien, la recherche peut être refaite tout de suite.
    assert.equal(canRefresh({ at, status: 'not_found', notes: [] }, after(1)), true)
  })
})

describe('AO venu d’un autre domaine', () => {
  const client = { name: 'Client Test', domain: 'client-test.fr' }
  it('avertit pour un domaine imité, une autre extension ou une messagerie', () => {
    for (const host of ['client-test-achats.com', 'client-test.com', 'gmail.com', 'xclient-test.fr']) assert.match(domainWarning(client, '', `ana@${host}`), new RegExp(host))
    assert.match(domainWarning(client, 'autre.fr', ''), /autre\.fr/)
  })
  it('ne dit rien pour le domaine de la société, un sous-domaine, ou sans rien à comparer', () => {
    for (const [sender, email] of [['client-test.fr', 'ana@client-test.fr'], ['mail.client-test.fr', ''], ['', '']]) assert.equal(domainWarning(client, sender, email), '')
    assert.equal(domainWarning(null, 'autre.fr', ''), '')
  })
})

describe('société d’Apollo', () => {
  it('lit la fiche, en https et sans valeur absurde', () => {
    const c = parseApolloCompany({ organization: {
      id: 'o1', name: ' Client Test ', primary_domain: 'www.client-test.fr', website_url: 'http://www.client-test.fr', linkedin_url: 'http://www.linkedin.com/company/client-test',
      industry: 'insurance', estimated_num_employees: 1200, annual_revenue: 450_000_000, raw_address: '1 rue de l’Essai, Paris, France', primary_phone: { number: '+33 1 00 00 00 00' }, founded_year: 1990,
    } })
    assert.deepEqual(c, {
      id: 'o1', name: 'Client Test', domain: 'client-test.fr', website: 'https://www.client-test.fr', linkedinUrl: 'https://www.linkedin.com/company/client-test',
      industry: 'insurance', employees: 1200, revenueUsd: 450_000_000, address: '1 rue de l’Essai, Paris, France', phone: '+33 1 00 00 00 00', foundedYear: 1990,
    })
  })

  it('accepte une fiche presque vide, refuse une réponse sans société', () => {
    const c = parseApolloCompany({ organization: { id: 'o1', name: 'Client', website_url: 'javascript:alert(1)', estimated_num_employees: 0, primary_phone: 'x', phone: '<b>01</b>' } })
    assert.deepEqual([c?.website, c?.employees, c?.domain, c?.phone], ['', null, '', '01'])
    for (const json of [null, {}, { organization: null }, { organization: { id: 'o1' } }]) assert.equal(parseApolloCompany(json), null)
  })

  it('ne garde qu’un vrai domaine', () => {
    assert.equal(cleanDomain('https://www.Client-Test.fr/contact?x=1'), 'client-test.fr')
    for (const bad of ['client', 'a b.fr', '-x.fr', '', null, 'client.fr@evil', `${'a'.repeat(260)}.fr`]) assert.equal(cleanDomain(bad), '')
  })
})

describe('la société trouvée est celle de l’AO', () => {
  it('reconnaît le même nom, une filiale ou un sigle', () => {
    for (const [a, b] of [['Sopra Steria', 'Sopra Steria Group SA'], ['Capgemini', 'Capgemini France'], ['Orange', 'Orange Business'], ['L’Oréal', 'LOreal'],
      ['Groupe BPCE', 'BPCE'], ['EDF', 'Électricité de France'], ['SNCF', 'Société nationale des chemins de fer français'], ['Ville de Lyon', 'VILLE LYON']]) {
      assert.equal(sameCompanyName(a, b) && sameCompanyName(b, a), true, `${a} / ${b}`)
    }
  })

  it('ne confond pas deux sociétés au nom voisin', () => {
    for (const [a, b] of [['Air France', 'Air Liquide'], ['La Poste', 'La Banque Postale'], ['Ville de Lyon', 'Ville de Paris'], ['Crédit Agricole', 'Crédit Mutuel'],
      ['Banque Populaire', 'Crédit Populaire'], ['AB', 'AB Tasty'], ['', 'Client']]) {
      assert.equal(sameCompanyName(a, b) || sameCompanyName(b, a), false, `${a} / ${b}`)
    }
  })

  it('cherchée par son nom seul, demande le même nom', () => {
    for (const [a, b, same] of [['Orange', 'Orange County', false], ['Atos', 'Atos Medical', false], ['Capgemini', 'Capgemini France', true], ['Orange', 'Orange SA', true], ['SNCF', 'Société nationale des chemins de fer français', true]] as const) {
      assert.equal(sameCompanyName(a, b, true), same, `${a} / ${b}`)
    }
  })

  it('accepte le domaine de l’expéditeur ou le nom collé dans le domaine, sinon refuse', () => {
    assert.equal(isExpectedCompany({ name: 'Nom Commercial', domain: 'client-test.fr' }, { name: 'Direction des achats', senderDomain: 'client-test.fr' }), true)
    assert.equal(isExpectedCompany({ name: 'Nom Commercial', domain: 'client-test.fr' }, { name: 'X', senderDomain: 'mail.client-test.fr' }), true)
    assert.equal(isExpectedCompany({ name: 'SSG', domain: 'soprasteria.com' }, { name: 'Sopra Steria', senderDomain: '' }), true)
    assert.equal(isExpectedCompany({ name: 'Autre', domain: 'autre.com' }, { name: 'Client Test', senderDomain: 'client-test.fr' }), false)
    assert.equal(isExpectedCompany({ name: 'Autre', domain: '' }, { name: '', senderDomain: '' }), false)
  })
})

describe('contacts du client', () => {
  it('ne demande qu’une personne nommée', () => {
    assert.deepEqual(knownPersonOf(contact, 'Client Test', 'client-test.fr'), { name: 'Ana Exemple', email: 'ana.exemple@client-test.fr', domain: 'client-test.fr' })
    assert.equal(knownPersonOf({ ...contact, name: 'Ana' }, 'Client Test', 'client-test.fr'), null)
    assert.equal(knownPersonOf({ ...contact, name: 'Client Test' }, 'Client Test', 'client-test.fr'), null)
    assert.equal(knownPersonOf(null, 'Client Test', 'client-test.fr'), null)
    for (const name of ['Service Achats', 'Direction des SI', 'Équipe recrutement']) assert.equal(knownPersonOf({ ...contact, name }, 'Client Test', 'client-test.fr'), null, name)
  })

  it('n’envoie pas l’adresse d’une boîte de service ; sans adresse ni domaine, ne demande rien', () => {
    assert.equal(knownPersonOf({ ...contact, email: 'achats@client-test.fr' }, '', 'client-test.fr')?.email, '')
    assert.equal(knownPersonOf({ ...contact, email: 'no-reply@client-test.fr' }, '', ''), null)
    assert.equal(knownPersonOf({ ...contact, email: 'achatsana@client-test.fr' }, '', '')?.email, 'achatsana@client-test.fr')
    assert.equal(knownPersonOf({ ...contact, email: 'a?bcc=b@client-test.fr' }, '', ''), null)
  })

  it('vérifie que la personne rendue est celle demandée', () => {
    const known = { name: 'Ana Exemple', email: 'ana.exemple@client-test.fr' }
    assert.equal(isSamePerson(known, { name: 'A. E.', email: 'Ana.Exemple@client-test.fr' }), true)
    assert.equal(isSamePerson(known, { name: 'EXEMPLE Ana Maria', email: '' }), true)
    assert.equal(isSamePerson(known, { name: 'Ana Autre', email: 'ana.autre@client-test.fr' }), false)
    assert.equal(isSamePerson(known, { name: 'Ana', email: '' }), false)
  })

  it('reconnaît l’interlocuteur dans une liste aux noms masqués', () => {
    assert.equal(looksLikeKnown({ firstName: 'Ana', lastNameMasked: 'Ex***e' }, contact), true)
    assert.equal(looksLikeKnown({ firstName: 'Ana', lastNameMasked: 'E.' }, contact), true)
    assert.equal(looksLikeKnown({ firstName: 'Ana', lastNameMasked: 'Au***e' }, contact), false)
    assert.equal(looksLikeKnown({ firstName: 'Ana', lastNameMasked: 'A.' }, contact), false)
    assert.equal(looksLikeKnown({ firstName: '', lastNameMasked: '' }, contact), false)
    assert.equal(looksLikeKnown({ firstName: 'Ana', lastNameMasked: 'Ex***e' }, null), false)
  })

  it('écrit les demandes à Apollo : ni téléphone, ni autre champ', () => {
    assert.deepEqual(employeesQuery('o1', ['DSI'], true), { organization_ids: ['o1'], person_titles: ['DSI'], include_similar_titles: true, person_locations: ['France'], page: 1, per_page: 50 })
    assert.equal('person_locations' in employeesQuery('o1', ['DSI'], false), false)
    assert.deepEqual(peopleRequest({ name: 'Ana Exemple', email: '', domain: 'client-test.fr' }, ['a1']), { details: [{ name: 'Ana Exemple', domain: 'client-test.fr' }, { id: 'a1' }] })
    assert.deepEqual(peopleRequest(null, ['a1']), { details: [{ id: 'a1' }] })
  })

  it('ne garde d’un profil que les coordonnées professionnelles utiles', () => {
    const person = toClientPerson({
      id: 'a1', name: 'Ana Exemple', title: 'DSI', headline: 'x', company: 'Client Test', companyWebsite: '', location: 'Paris', linkedinUrl: 'javascript:x', email: 'a?bcc=b@x.fr',
      emailStatus: 'verified', photoUrl: 'https://x.fr/p.jpg', experiences: [],
    })
    assert.deepEqual(person, { id: 'a1', name: 'Ana Exemple', title: 'DSI', company: 'Client Test', location: 'Paris', linkedinUrl: '', email: '', emailStatus: 'verified' })
    assert.equal(LookupSchema.safeParse({ at: 'x', status: 'found', company: null, endClient: null, contacts: [{ ...person, origin: 'ai', reason: '' }], warning: '', notes: [] }).success, true)
  })
})

it('affiche secteur et chiffre d’affaires en français', () => {
  assert.equal(industryLabel('Insurance'), 'Assurance')
  assert.equal(industryLabel('horology'), 'horology')
  assert.match(formatRevenue(4_480_000_000), /^4,5\sMd\s\$$/)
})
