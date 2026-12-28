import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { MbcProfile } from '@/lib/mbc-search/rules'
import { ClientLookupError, lookUpClient, namesSomeone, type LookupDeps } from './engine'
import type { AoForClient, ClientPlan } from './prompts'
import type { ClientCompany, ClientPerson } from './rules'

// Sociétés et personnes fictives ; chaque appel est compté : ce qui coûte ne doit partir que si c'est utile.
const now = new Date('2026-12-16T10:00:00Z')
const ao: AoForClient = {
  offer: { title: 'Chef de projet', companyName: 'Client Test', location: 'Paris', skills: [], description: '' },
  citedClients: ['Client Test', 'Banque Fictive'], senderDomain: 'client-test.fr', ownDomains: [], people: [],
}
const contact = { name: 'Ana Exemple', role: '', email: 'ana.exemple@client-test.fr', phone: '' }
const company = (id: string, name: string, domain: string): ClientCompany =>
  ({ id, name, domain, website: '', linkedinUrl: '', industry: '', employees: null, revenueUsd: null, address: '', phone: '', foundedYear: null })
const employee = (id: string, firstName: string, lastNameMasked: string): MbcProfile =>
  ({ id, firstName, lastNameMasked, title: 'DSI', company: '', hasEmail: true, hasPhone: false, refreshedAt: '' })
const person = (id: string, name: string, email = ''): ClientPerson => ({ id, name, title: 'DSI', company: 'Client Test', location: '', linkedinUrl: '', email, emailStatus: email ? 'verified' : '' })
const basePlan: ClientPlan = { clients: [{ name: 'Client Test', domain: 'client-test.fr' }], senderIsClient: true, endClient: null, titles: ['DSI'] }

function fake(over: Partial<LookupDeps> = {}) {
  const calls: string[] = []
  const deps: LookupDeps = {
    now,
    plan: async () => basePlan,
    company: async q => ({ value: q.name === 'Banque Fictive' ? company('o2', 'Banque Fictive', 'bf.com') : company('o1', 'Client Test', 'client-test.fr'), fetchedAt: now }),
    employees: async () => [employee('a0', 'Ana', 'Ex***e'), employee('a1', 'Léo', 'Fi***f'), employee('a2', 'Zoé', 'Te***t')],
    choose: async people => people.slice(0, 2).map((_, index) => ({ index, reason: `raison ${index}` })),
    people: async () => [person('k1', 'Ana Exemple', 'autre@client-test.fr'), person('a1', 'Léo Fictif', 'leo@client-test.fr'), person('a2', 'Zoé Test')].map(value => ({ value, fetchedAt: now })),
    ...over,
  }
  const traced = Object.fromEntries(Object.entries(deps).map(([name, fn]) => [name, typeof fn === 'function'
    ? (...args: unknown[]) => { calls.push(`${name}:${JSON.stringify(args.filter(a => typeof a !== 'function'))}`); return (fn as (...a: unknown[]) => unknown)(...args) } : fn])) as unknown as LookupDeps
  return { deps: traced, calls, called: (name: string) => calls.filter(c => c.startsWith(`${name}:`)) }
}

describe('recherche du client d’un AO', () => {
  it('rend la société, l’interlocuteur complété et les décideurs choisis', async () => {
    const { deps, called } = fake()
    const { lookup } = await lookUpClient(ao, contact, deps)
    assert.equal(lookup.status, 'found')
    assert.equal(lookup.company?.name, 'Client Test')
    assert.deepEqual(lookup.contacts.map(c => [c.id, c.origin, c.reason, c.email]), [
      ['k1', 'email', '', 'ana.exemple@client-test.fr'], ['a1', 'ai', 'raison 0', 'leo@client-test.fr'], ['a2', 'ai', 'raison 1', ''],
    ])
    // L'interlocuteur déjà connu n'est ni proposé à l'IA ni payé une seconde fois.
    assert.deepEqual(called('people'), [`people:${JSON.stringify([{ name: 'Ana Exemple', email: 'ana.exemple@client-test.fr', domain: 'client-test.fr' }, ['a1', 'a2']])}`])
  })

  it('fiche d’Apollo au bon nom mais au site d’un autre organisme : adresses de cet autre organisme masquées', async () => {
    const { deps, called } = fake({
      company: async () => ({ value: company('o1', 'Client Test', 'syndicat-fictif.fr'), fetchedAt: now }),
      people: async () => [person('a1', 'Léo Fictif', 'leo@syndicat-fictif.fr'), person('a2', 'Zoé Test', 'zoe@client-test.fr')].map(value => ({ value, fetchedAt: now })),
    })
    const { lookup } = await lookUpClient(ao, contact, deps)
    assert.deepEqual([lookup.company?.domain, lookup.company?.searchedDomain], ['syndicat-fictif.fr', 'client-test.fr'])
    assert.deepEqual(lookup.contacts.map(c => [c.id, c.email]), [['a1', ''], ['a2', 'zoe@client-test.fr']])
    // L'AO vient bien du client : pas pris pour un usurpateur à cause du site d'Apollo, et l'interlocuteur est cherché chez lui.
    assert.equal(lookup.warning, '')
    assert.match(called('people')[0], /"domain":"client-test\.fr"/)
  })

  it('ne demande rien, pas même à l’IA, sans nom ni domaine', async () => {
    const { deps, calls } = fake()
    const nobody = { ...ao, senderDomain: '', offer: { ...ao.offer, companyName: ' ' } }
    const { lookup } = await lookUpClient(nobody, contact, deps)
    assert.deepEqual([lookup.status, calls], ['no_client', []])
    assert.deepEqual([namesSomeone(nobody), namesSomeone(ao)], [false, true])
  })

  it('ne paie rien quand l’AO ne dit pas qui est le client', async () => {
    const { deps, called } = fake({ plan: async () => ({ clients: [], senderIsClient: false, endClient: null, titles: ['DSI'] }) })
    const { lookup } = await lookUpClient(ao, contact, deps)
    assert.equal(lookup.status, 'no_client')
    assert.deepEqual([...called('company'), ...called('employees'), ...called('people')], [])
  })

  it('ne montre jamais une autre société, ni ses employés', async () => {
    const { deps, called } = fake({
      plan: async () => ({ ...basePlan, senderIsClient: false, clients: [{ name: 'Client Test', domain: 'ailleurs.com' }] }),
      company: async () => ({ value: company('o9', 'Tout Autre', 'ailleurs.com'), fetchedAt: now }),
    })
    const { lookup } = await lookUpClient({ ...ao, senderDomain: '' }, { ...contact, email: '' }, deps)
    assert.deepEqual([lookup.status, lookup.company, lookup.contacts], ['not_found', null, []])
    assert.deepEqual([...called('employees'), ...called('people')], [])
  })

  it('ne prend pas un portail d’annonces, expéditeur de l’AO, pour le client', async () => {
    const { deps, called } = fake({
      plan: async () => ({ ...basePlan, senderIsClient: false, clients: [{ name: 'Société X', domain: 'portail-annonces.com' }] }),
      company: async () => ({ value: company('o7', 'Portail Annonces', 'portail-annonces.com'), fetchedAt: now }),
    })
    const { lookup } = await lookUpClient({ ...ao, senderDomain: 'portail-annonces.com' }, { ...contact, email: '' }, deps)
    assert.deepEqual([lookup.status, lookup.company, called('people')], ['not_found', null, []])
  })

  it('« Client » composé : essaie les recherches de l’IA dans l’ordre, la première société reconnue l’emporte', async () => {
    // « COVEA TRANSVERSE — MAAF » : rien sous le domaine supposé de l'entité interne, MAAF Assurances sous maaf.fr.
    const byDomain: Record<string, ClientCompany> = { 'maaf.fr': company('o5', 'MAAF Assurances', 'maaf.fr'), 'covea.fr': company('o6', 'Covéa', 'covea.fr') }
    const { deps, called } = fake({
      plan: async () => ({ ...basePlan, senderIsClient: false, clients: [{ name: 'Covea Transverse', domain: 'covea-transverse.fr' }, { name: 'MAAF Assurances', domain: 'maaf.fr' }, { name: 'Covéa', domain: 'covea.fr' }] }),
      company: async q => (byDomain[q.domain] ? { value: byDomain[q.domain], fetchedAt: now } : null),
    })
    const { lookup } = await lookUpClient({ ...ao, senderDomain: '' }, null, deps)
    assert.equal(lookup.company?.name, 'MAAF Assurances')
    assert.deepEqual(called('company').map(c => JSON.parse(c.slice('company:'.length))[0].domain), ['covea-transverse.fr', 'maaf.fr'])
    assert.equal(called('employees').every(c => c.includes('"o5"')), true)
  })

  it('ne paie pas plus de deux demandes de société, et passe à la suivante quand l’une donne une autre société', async () => {
    const { deps, called } = fake({
      plan: async () => ({ ...basePlan, senderIsClient: false, clients: [{ name: 'Client Test', domain: 'a.com' }, { name: 'Client Test', domain: 'b.com' }, { name: 'Client Test', domain: 'client-test.fr' }] }),
      company: async () => ({ value: company('o9', 'Tout Autre', 'ailleurs.com'), fetchedAt: now }),
    })
    const { lookup } = await lookUpClient({ ...ao, senderDomain: '' }, null, deps)
    assert.equal(lookup.status, 'not_found')
    assert.equal(called('company').length, 2)
  })

  it('sans domaine, ne demande rien à Apollo (il ne cherche une société que par son domaine) et le dit', async () => {
    const { deps, called } = fake({ plan: async () => ({ ...basePlan, senderIsClient: false, clients: [{ name: 'Client Test', domain: '' }] }) })
    const { lookup } = await lookUpClient({ ...ao, senderDomain: '' }, null, deps)
    assert.deepEqual([lookup.status, called('company')], ['not_found', []])
    assert.match(lookup.notes.join(), /Site de « Client Test » inconnu/)
  })

  it('un fraudeur qui signe du nom d’un vrai acheteur : avertissement, et jamais son adresse sur la fiche', async () => {
    const { deps } = fake({ plan: async () => ({ ...basePlan, senderIsClient: false }) })
    const spoofed = { ...contact, email: 'ana.exemple@client-test-achats.com' }
    const { lookup } = await lookUpClient({ ...ao, senderDomain: 'client-test-achats.com' }, spoofed, deps)
    assert.match(lookup.warning, /client-test-achats\.com, qui n’est pas le domaine connu de Client Test \(client-test\.fr\)/)
    assert.equal(lookup.contacts[0].email, 'autre@client-test.fr')
    assert.equal((await lookUpClient(ao, contact, fake().deps)).lookup.warning, '')
  })

  it('complète quand même l’interlocuteur d’une société introuvable, par son adresse', async () => {
    const { deps, called } = fake({ company: async () => null })
    const { lookup } = await lookUpClient(ao, contact, deps)
    assert.deepEqual([lookup.status, lookup.contacts.map(c => c.origin)], ['not_found', ['email']])
    assert.deepEqual(called('employees'), [])
  })

  it('donne la société du client final, sans y chercher de contact', async () => {
    const { deps, called } = fake({ plan: async () => ({ ...basePlan, endClient: { name: 'Banque Fictive', domain: 'bf.com' } }) })
    const { lookup } = await lookUpClient(ao, contact, deps)
    assert.equal(lookup.endClient?.name, 'Banque Fictive')
    assert.equal(called('employees').every(c => c.includes('"o1"')), true)
  })

  it('cherche hors de France seulement si personne n’y est trouvé', async () => {
    const first = fake()
    await lookUpClient(ao, contact, first.deps)
    assert.equal(first.called('employees').length, 1)
    const { deps, called } = fake({ employees: async (_id, _titles, inFrance) => (inFrance ? [] : [employee('a1', 'Léo', 'Fi***f')]) })
    const { lookup } = await lookUpClient(ao, null, deps)
    assert.equal(called('employees').length, 2)
    assert.deepEqual(lookup.contacts.map(c => c.id), ['a1'])
  })

  it('garde la société quand le choix de l’IA échoue, et le dit', async () => {
    const { deps, called } = fake({ choose: async () => null })
    const { lookup } = await lookUpClient(ao, null, deps)
    assert.equal(lookup.company?.id, 'o1')
    assert.match(lookup.notes.join(), /n’a pas abouti/)
    assert.deepEqual(called('people'), [])
  })

  it('n’affiche pas un homonyme à la place de l’interlocuteur', async () => {
    const { deps } = fake({ choose: async () => [], people: async () => [{ value: person('x', 'Ana Autre', 'ana.autre@client-test.fr'), fetchedAt: now }] })
    const { lookup } = await lookUpClient(ao, contact, deps)
    assert.deepEqual(lookup.contacts, [])
    assert.match(lookup.notes.join(), /interlocuteur .* introuvable/)
  })

  it('une réponse illisible de l’IA ou une panne d’Apollo ne laisse pas de fiche', async () => {
    await assert.rejects(lookUpClient(ao, contact, fake({ plan: async () => null }).deps), ClientLookupError)
    await assert.rejects(lookUpClient(ao, contact, fake({ people: async () => { throw new Error('panne') } }).deps), /panne/)
  })

  it('part de la plus ancienne donnée relue pour la durée de conservation', async () => {
    const old = new Date('2026-10-01T00:00:00Z')
    const { deps } = fake({ company: async () => ({ value: company('o1', 'Client Test', 'client-test.fr'), fetchedAt: old }) })
    assert.equal((await lookUpClient(ao, contact, deps)).keptSince.getTime(), old.getTime())
  })
})
