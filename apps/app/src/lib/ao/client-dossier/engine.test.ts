import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { MbcProfile } from '@/lib/mbc-search/rules'
import { ClientLookupError, type Dated } from '../client-lookup/engine'
import type { AoForClient, ClientPlan } from '../client-lookup/prompts'
import type { ClientCompany, ClientLookup, ClientPerson, KnownPerson } from '../client-lookup/rules'
import { buildDossier, type DossierDeps, type DossierInput } from './engine'
import type { CompanyTarget } from './prompts'
import { MAX_DOSSIER_CREDITS, type FoundDirection, type CompanyResearch, type StoredDossier, type TenderReason } from './rules'

// Sociétés et personnes fictives ; chaque appel est compté : ce qui coûte ne doit partir que si c'est utile.
const now = new Date('2026-12-28T10:00:00Z')
const group = { parent: null, ultimateParent: null, subsidiaries: [], subsidiariesTotal: 0 }
const company = (id: string, name: string, domain: string, over: Partial<ClientCompany> = {}): ClientCompany =>
  ({ id, name, domain, website: '', linkedinUrl: '', industry: 'insurance', employees: null, revenueUsd: null, address: '', phone: '', foundedYear: null, group, ...over })
const person = (id: string, name: string): ClientPerson => ({ id, name, title: 'DSI', company: 'Client Test', location: '', linkedinUrl: '', email: '', emailStatus: '' })
const employee = (id: string, title = 'DSI'): MbcProfile => ({ id, firstName: `P${id}`, lastNameMasked: 'Fi***f', title, company: '', hasEmail: true, hasPhone: false, refreshedAt: '' })
const research = (domain = 'client-test.fr'): CompanyResearch =>
  ({ at: now.toISOString(), by: 'claude', domain, activity: '', headquarters: '', source: null, history: [], group: [], projects: [], painPoints: [], sources: [], dropped: 0 })
const reason: TenderReason = { at: now.toISOString(), by: 'claude', kind: 'project', confidence: 'low', summary: 'Refonte.', quotes: [], painPoints: [], facts: [], hypotheses: [], sources: [] }
const direction = (company = 'Client Test'): FoundDirection =>
  ({ at: now.toISOString(), by: 'claude', name: 'Direction des risques', inTender: true, company, area: '75', projects: [], painPoints: [], sources: [], dropped: 0 })
const source = { url: 'https://presse-fictive.fr/a', title: 'A' }

const ao: AoForClient = {
  offer: { title: 'Chef de projet', companyName: 'Client Test', location: 'Paris', skills: [], description: '' }, citedClients: [], senderDomain: '', ownDomains: [], people: [],
}
const plan: ClientPlan = { clients: [{ name: 'Client Test', domain: 'devine.fr' }], senderIsClient: false, endClient: null, titles: ['directeur des risques'] }
const lookup = (over: Partial<ClientLookup> = {}): ClientLookup =>
  ({ at: now.toISOString(), status: 'found', company: company('o1', 'Client Test', 'client-test.fr'), endClient: null, contacts: [], warning: '', notes: [], ...over })
const input = (over: Partial<ClientLookup> = {}, previous: Dated<StoredDossier> | null = null, scope: DossierInput['scope'] = 'missing'): DossierInput =>
  ({ ao, contact: null, lookup: { value: lookup(over), fetchedAt: now }, previous, scope })

function fake(over: Partial<DossierDeps> = {}) {
  const calls: { name: string; args: unknown[] }[] = []
  const deps: DossierDeps = {
    now, plan: async () => plan, research: async t => ({ value: research(t.domain || 'client-test.fr'), fetchedAt: now }), reason: async () => reason, direction: async t => direction(t.name), webPeople: async () => [],
    company: async () => ({ value: company('o1', 'Client Test', 'client-test.fr'), fetchedAt: now }),
    employees: async (_id, titles) => (titles.includes('achats') ? [employee('1', 'Acheteur'), employee('2', 'Acheteur')] : titles.includes('DSI') ? [employee('3'), employee('1')] : [employee('4', 'Risques')]),
    choose: async (people, max) => people.slice(0, max).map((_, index) => ({ index, reason: `raison ${index}` })),
    people: async (known, ids) => [...(known ? [person('w', known.name)] : []), ...ids.map(id => person(id, `Personne ${id}`))].map(value => ({ value, fetchedAt: now })),
    failed: () => {}, ...over,
  }
  const traced = Object.fromEntries(Object.entries(deps).map(([name, fn]) => [name, typeof fn === 'function'
    ? (...args: unknown[]) => { calls.push({ name, args }); return (fn as (...a: unknown[]) => unknown)(...args) } : fn])) as unknown as DossierDeps
  return { deps: traced, called: (name: string) => calls.filter(c => c.name === name).map(c => c.args) }
}
const fails = (message: string) => async () => { throw new ClientLookupError(message) }

describe('dossier du client d’un AO', () => {
  it('ajoute les points de douleur à un dossier d’avant eux sans rien redemander à Apollo', async () => {
    const { dossier: complete } = await buildDossier(input(), fake().deps)
    const old = { value: { ...complete, reason: { ...reason, summary: 'Ancienne raison.', painPoints: null } }, fetchedAt: now }
    const { deps, called } = fake()
    const { dossier } = await buildDossier(input({}, old), deps)
    assert.deepEqual([dossier.reason?.summary, dossier.contacts, called('research').length], ['Refonte.', complete.contacts, 1])
    for (const paid of ['plan', 'company', 'employees', 'choose', 'people', 'webPeople']) assert.equal(called(paid).length, 0, paid)
    // En échec : l'ancienne raison reste, à compléter.
    const { dossier: kept } = await buildDossier(input({}, old), fake({ reason: fails('panne') }).deps)
    assert.deepEqual([kept.reason?.summary, kept.missing], ['Ancienne raison.', ['reason']])
    // Dossier déjà à jour : la raison n'est pas payée une seconde fois.
    const again = fake()
    await buildDossier(input({}, { value: complete, fetchedAt: now }), again.deps)
    assert.equal(again.called('reason').length, 0)
  })

  it('ajoute les projets de la direction à un dossier d’avant eux sans rien repayer d’autre', async () => {
    const { dossier: complete } = await buildDossier(input(), fake().deps)
    const old = { value: { ...complete, direction: null }, fetchedAt: now }
    const { deps, called } = fake()
    const { dossier } = await buildDossier(input({}, old), deps)
    assert.deepEqual([dossier.direction?.name, dossier.contacts, dossier.missing], ['Direction des risques', complete.contacts, []])
    for (const paid of ['plan', 'reason', 'company', 'employees', 'choose', 'people', 'webPeople']) assert.equal(called(paid).length, 0, paid)
    // Déjà cherchée : pas payée une seconde fois.
    const again = fake()
    await buildDossier(input({}, { value: dossier, fetchedAt: now }), again.deps)
    assert.equal(again.called('direction').length, 0)
  })

  it('direction en échec : dite à compléter, sans perdre celle déjà trouvée quand tout est refait', async () => {
    const down = fake({ direction: fails('La recherche web n’a pas abouti.') }).deps
    const first = await buildDossier(input(), down)
    assert.deepEqual([first.dossier.direction, first.dossier.missing], [null, ['direction']])
    assert.match(first.dossier.notes.join(), /Projets de la direction : La recherche web/)
    const before = { value: (await buildDossier(input(), fake().deps)).dossier, fetchedAt: new Date('2026-12-20T00:00:00Z') }
    const { dossier, keptSince } = await buildDossier(input({}, before, 'all'), down)
    assert.deepEqual([dossier.direction?.name, dossier.missing, keptSince.toISOString()], ['Direction des risques', ['direction'], '2026-12-20T00:00:00.000Z'])
  })

  it('réunit société, raison et contacts d’Apollo, une fonction après l’autre', async () => {
    const { deps, called } = fake()
    const { dossier, researches } = await buildDossier(input(), deps)
    assert.deepEqual(dossier.contacts.map(c => [c.id, c.origin, c.reason]), [['1', 'ai', 'raison 0'], ['3', 'ai', 'raison 1'], ['4', 'ai', 'raison 2'], ['2', 'ai', 'raison 3']])
    assert.deepEqual([dossier.missing, dossier.reason?.summary, researches.length, dossier.companies[0].company?.id], [[], 'Refonte.', 1, 'o1'])
    // Société déjà complète et assez de contacts : ni nouvelle demande de société, ni recherche de personnes sur le web.
    assert.deepEqual([called('company').length, called('webPeople').length], [0, 0])
  })

  it('fiche d’Apollo au site d’un autre organisme : le web et Apollo sont interrogés sur le site cherché', async () => {
    const wrong = company('o1', 'Client Test', 'syndicat-fictif.fr', { searchedDomain: 'client-test.fr' })
    const people = async (known: KnownPerson | null, ids: string[]) => [...(known ? [{ ...person('w', known.name), email: 'w@client-test.fr' }] : []), ...ids.map(id => ({ ...person(id, `Personne ${id}`), email: `${id}@syndicat-fictif.fr` }))].map(value => ({ value, fetchedAt: now }))
    const { deps, called } = fake({ people, employees: async () => [employee('1')], webPeople: async () => [{ name: 'Léo Fictif', title: 'DSI', source }] })
    const { dossier } = await buildDossier(input({ company: wrong }), deps)
    assert.deepEqual([(called('research')[0][0] as CompanyTarget).domain, dossier.companies[0].key.domain], ['client-test.fr', 'client-test.fr'])
    assert.equal((called('people').at(-1)?.[0] as KnownPerson).domain, 'client-test.fr')
    assert.deepEqual(dossier.contacts.map(c => [c.id, c.email]), [['1', ''], ['w', 'w@client-test.fr']])

    // Dossier enregistré avant ce contrôle : complété sur le bon site, adresses déjà enregistrées masquées, rien de repayé.
    const before = { ...dossier, missing: ['client' as const], companies: [{ ...dossier.companies[0], company: { ...wrong, searchedDomain: undefined }, key: { name: 'Client Test', domain: 'syndicat-fictif.fr' } }], contacts: [{ ...dossier.contacts[0], email: '1@syndicat-fictif.fr', emailStatus: 'verified' }] }
    const again = fake()
    const { dossier: completed } = await buildDossier(input({ company: wrong }, { value: before, fetchedAt: now }), again.deps)
    assert.deepEqual([(again.called('research')[0][0] as CompanyTarget).domain, completed.companies[0].key.domain, completed.companies[0].company?.searchedDomain], ['client-test.fr', 'client-test.fr', 'client-test.fr'])
    assert.deepEqual([completed.contacts.map(c => c.email), again.called('people').length], [[''], 0])
  })

  it('ne dépense pas plus de crédits que prévu, société redemandée comprise, ni plus de 10 contacts', async () => {
    const many = Array.from({ length: 40 }, (_, i) => employee(`e${i}`))
    const { deps, called } = fake({ employees: async () => many })
    const old = company('o1', 'Client Test', 'client-test.fr', { group: undefined })
    const { dossier } = await buildDossier(input({ company: old }), deps)
    assert.equal(called('company').length, 1)
    assert.deepEqual([(called('people')[0][1] as string[]).length, dossier.contacts.length], [MAX_DOSSIER_CREDITS - 1, MAX_DOSSIER_CREDITS - 1])
    assert.deepEqual(dossier.companies[0].company?.group, group)

    const known = Array.from({ length: 3 }, (_, i) => ({ ...person(`e${i}`, `Connu ${i}`), origin: 'ai' as const, reason: '' }))
    const again = await buildDossier(input({ contacts: known }), fake({ employees: async () => many }).deps)
    assert.equal(again.dossier.contacts.length, 7)
    assert.equal(again.dossier.contacts.some(c => known.some(k => k.id === c.id)), false)
  })

  it('Apollo ne connaît pas la société : la recherche web donne son site, et Apollo est redemandé', async () => {
    const { deps, called } = fake()
    const { dossier } = await buildDossier(input({ status: 'not_found', company: null }), deps)
    // Le domaine deviné par l'IA n'est qu'une piste pour la recherche : seul celui de la page officielle va chez Apollo.
    assert.deepEqual(called('research')[0], [{ name: 'Client Test', domain: '', sector: '', guess: 'devine.fr' }])
    assert.deepEqual(called('company'), [[{ name: 'Client Test', domain: 'client-test.fr' }]])
    assert.equal(dossier.companies[0].company?.id, 'o1')
    assert.ok(dossier.contacts.length > 0)
  })

  it('ne montre pas une autre société trouvée par ce site, ni ses employés', async () => {
    const { deps, called } = fake({ company: async () => ({ value: company('o9', 'Tout Autre', 'ailleurs.com'), fetchedAt: now }) })
    const { dossier } = await buildDossier(input({ status: 'not_found', company: null }), deps)
    assert.deepEqual([dossier.companies[0].company, called('employees').length], [null, 0])
  })

  it('presque personne chez Apollo : personnes citées sur le web, coordonnées demandées à Apollo', async () => {
    const web = [{ name: 'Léo Fictif', title: 'Directeur des risques', source }, { name: 'Zoé Test', title: 'Achats', source }]
    const { deps, called } = fake({ employees: async () => [], webPeople: async () => web, people: async known => (known?.name === 'Léo Fictif' ? [{ value: person('k1', 'Léo Fictif'), fetchedAt: now }] : []) })
    const { dossier } = await buildDossier(input(), deps)
    assert.deepEqual(dossier.contacts.map(c => [c.id, c.name, c.origin, c.source?.url, c.email]), [['k1', 'Léo Fictif', 'web', source.url, ''], ['web-zoé test', 'Zoé Test', 'web', source.url, '']])
    assert.deepEqual(called('people'), [[{ name: 'Léo Fictif', email: '', domain: 'client-test.fr' }, []], [{ name: 'Zoé Test', email: '', domain: 'client-test.fr' }, []]])
  })

  it('ne propose pas deux fois une personne déjà sur la fiche', async () => {
    const known = [{ ...person('k', 'Léo Fictif'), origin: 'email' as const, reason: '' }]
    const { deps, called } = fake({ employees: async () => [], webPeople: async () => [{ name: 'Léo Fictif', title: 'DSI', source }] })
    const { dossier } = await buildDossier(input({ contacts: known }), deps)
    assert.deepEqual([dossier.contacts, called('people')], [[], []])
  })

  it('Apollo en panne : noms du web sans coordonnée, partie à compléter', async () => {
    const { deps, called } = fake({ employees: fails('Crédits Apollo de la plateforme épuisés.'), webPeople: async () => [{ name: 'Léo Fictif', title: 'DSI', source }] })
    const { dossier } = await buildDossier(input(), deps)
    assert.deepEqual([dossier.contacts.map(c => c.name), dossier.missing, called('people')], [['Léo Fictif'], ['contacts'], []])
    assert.match(dossier.notes.join(), /Contacts : Crédits Apollo/)
  })

  it('un échec de la recherche de personnes ne perd pas les contacts déjà payés', async () => {
    const one = { employees: async (_id: string, titles: string[]) => (titles.includes('achats') ? [employee('1', 'Acheteur')] : []) }
    const down = await buildDossier(input(), fake({ ...one, webPeople: fails('La recherche web n’a pas abouti.') }).deps)
    assert.deepEqual([down.dossier.contacts.map(c => c.id), down.dossier.missing], [['1'], ['contacts']])

    // Apollo s'arrête en route : la personne du web est montrée sans coordonnée, et Apollo n'est plus demandé pour les suivantes.
    const web = [{ name: 'Léo Fictif', title: 'DSI', source }, { name: 'Zoé Test', title: 'Achats', source }]
    const { deps, called } = fake({ ...one, webPeople: async () => web, people: async known => {
      if (known) throw new ClientLookupError('Apollo ne répond pas.')
      return [{ value: person('1', 'Ada Payée'), fetchedAt: now }]
    } })
    const { dossier } = await buildDossier(input(), deps)
    assert.deepEqual([dossier.contacts.map(c => c.name), dossier.missing, called('people').length], [['Ada Payée', 'Léo Fictif', 'Zoé Test'], ['contacts'], 2])
  })

  it('sans fiche simple (Apollo en panne) : la recherche web remplit quand même le dossier', async () => {
    const down = fails('Apollo ne répond pas pour le moment.')
    const { deps } = fake({ company: down, employees: down, people: down, webPeople: async () => [{ name: 'Léo Fictif', title: 'DSI', source }] })
    const { dossier, researches } = await buildDossier({ ...input(), lookup: null }, deps)
    assert.deepEqual([dossier.companies[0].name, dossier.reason?.summary, researches[0]?.domain], ['Client Test', 'Refonte.', 'client-test.fr'])
    assert.deepEqual([dossier.contacts.map(c => c.name), dossier.missing], [['Léo Fictif'], ['contacts']])
  })

  it('société trouvée après la fiche : l’AO venu d’un autre domaine est signalé', async () => {
    const elsewhere = { ...input({ status: 'not_found', company: null }), ao: { ...ao, senderDomain: 'client-test-achats.com' } }
    assert.match((await buildDossier(elsewhere, fake().deps)).dossier.warning, /client-test-achats\.com/)
    // Site connu par la recherche web seulement.
    assert.match((await buildDossier(elsewhere, fake({ company: async () => null }).deps)).dossier.warning, /client-test-achats\.com/)
    assert.equal((await buildDossier(input(), fake().deps)).dossier.warning, '')
  })

  it('refait en entier : ce qui échoue garde le résultat précédent, avec son âge', async () => {
    const before = { value: (await buildDossier(input(), fake().deps)).dossier, fetchedAt: new Date('2026-12-20T00:00:00Z') }
    const down = fails('La recherche web n’a pas abouti.')
    const { deps, called } = fake({ reason: down, employees: down, webPeople: down })
    const { dossier, keptSince } = await buildDossier(input({}, before, 'all'), deps)
    assert.deepEqual([dossier.reason?.summary, dossier.contacts.map(c => c.id), dossier.missing], ['Refonte.', ['1', '3', '4', '2'], ['reason', 'contacts']])
    assert.equal(keptSince.toISOString(), '2026-12-20T00:00:00.000Z')
    assert.equal(called('research').length, 1)

    // Tout a abouti : rien de l'ancien dossier, la conservation repart d'aujourd'hui.
    const fresh = await buildDossier(input({}, before, 'all'), fake({ employees: async () => [employee('9'), employee('8'), employee('7')] }).deps)
    assert.deepEqual([fresh.dossier.contacts.map(c => c.id), fresh.keptSince.getTime()], [['9', '8', '7'], now.getTime()])
  })

  it('compléter les contacts garde ceux déjà payés et n’ajoute pas deux fois une personne', async () => {
    const web = [{ name: 'Léo Fictif', title: 'DSI', source }]
    const first = await buildDossier(input(), fake({
      employees: async (_id, titles) => (titles.includes('achats') ? [employee('1', 'Acheteur')] : []), webPeople: async () => web, people: async known => {
        if (known) throw new ClientLookupError('Apollo ne répond pas.')
        return [{ value: person('1', 'Ada Payée'), fetchedAt: now }]
      },
    }).deps)
    const { deps, called } = fake({ people: async (_known, ids) => ids.map(id => ({ value: person(id, id === '3' ? 'Léo Fictif' : `Personne ${id}`), fetchedAt: now })) })
    const { dossier } = await buildDossier(input({}, { value: first.dossier, fetchedAt: now }), deps)
    assert.equal((called('people')[0][1] as string[]).includes('1'), false)
    assert.deepEqual(dossier.contacts.map(c => c.name).toSorted(), ['Ada Payée', 'Léo Fictif', 'Personne 2', 'Personne 4'])
  })

  it('client final : sa société seulement, jamais de contact', async () => {
    const { deps, called } = fake({ plan: async () => ({ ...plan, endClient: { name: 'Banque Fictive', domain: 'bf.com' } }) })
    const { dossier, researches } = await buildDossier(input(), deps)
    assert.deepEqual([dossier.companies.map(c => [c.part, c.name]), researches.length], [[['client', 'Client Test'], ['endClient', 'Banque Fictive']], 2])
    assert.equal(called('employees').every(([id]) => id === 'o1'), true)
    assert.equal(called('webPeople').length, 0)
    assert.equal(called('company').length, 0)
    // La direction qui a le besoin est chez lui, pas chez l'intermédiaire.
    assert.deepEqual([called('direction').map(([t]) => (t as CompanyTarget).name), dossier.direction?.company, dossier.direction?.part], [['Banque Fictive'], 'Banque Fictive', 'endClient'])
  })

  it('direction d’un client final : gardée si son nom est complété, jamais prêtée au client quand il n’y en a plus, ni à un autre', async () => {
    const ending = (name: string) => async () => ({ ...plan, endClient: { name, domain: '' } })
    const before = { value: (await buildDossier(input(), fake({ plan: ending('Banque Fictive') }).deps)).dossier, fetchedAt: now }
    const down = { direction: fails('La recherche web n’a pas abouti.') }
    const redone = async (over: Partial<DossierDeps>) => (await buildDossier(input({}, before, 'all'), fake({ ...down, ...over }).deps)).dossier
    assert.equal((await redone({ plan: ending('Banque Fictive Group') })).direction?.part, 'endClient')
    for (const dossier of [await redone({}), await redone({ plan: ending('Mutuelle Imaginaire') })]) assert.deepEqual([dossier.direction, dossier.missing], [null, ['direction']])
  })

  it('l’échec d’une partie laisse les autres ; compléter ne refait qu’elle, sur les mêmes sociétés', async () => {
    const first = await buildDossier(input(), fake({ reason: fails('La recherche web n’a pas abouti.') }).deps)
    assert.deepEqual([first.dossier.missing, first.dossier.reason, first.dossier.contacts.length], [['reason'], null, 4])

    const previous = { value: first.dossier, fetchedAt: new Date('2026-12-20T00:00:00Z') }
    const { deps, called } = fake({ plan: async () => ({ ...plan, clients: [{ name: 'Autre nom', domain: '' }] }) })
    const second = await buildDossier(input({}, previous), deps)
    assert.deepEqual([second.dossier.missing, second.dossier.reason?.summary, second.dossier.contacts.length], [[], 'Refonte.', 4])
    assert.deepEqual([called('plan'), called('employees'), called('people')], [[], [], []])
    assert.equal(second.dossier.companies[0].name, 'Client Test')
    assert.equal(second.keptSince.toISOString(), '2026-12-20T00:00:00.000Z')
  })

  it('rien n’a abouti : erreur, aucun dossier', async () => {
    const down = fails('La recherche web n’a pas abouti.')
    const { deps } = fake({ research: down, reason: down, direction: down, webPeople: down, employees: async () => [] })
    await assert.rejects(buildDossier(input(), deps), /n’a pas abouti/)
    await assert.rejects(buildDossier({ ...input({ company: null }), ao: { ...ao, offer: { ...ao.offer, companyName: ' ' } } }, fake({ plan: async () => null }).deps), ClientLookupError)
  })

  it('part de la plus ancienne donnée relue pour la durée de conservation', async () => {
    const old = new Date('2026-10-20T00:00:00Z')
    const { deps } = fake({ research: async () => ({ value: research(), fetchedAt: old }) })
    assert.equal((await buildDossier(input(), deps)).keptSince.getTime(), old.getTime())
  })
})
