import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { dossierDocumentId } from './document-id'
import {
  MAX_DOSSIER_CONTACTS, ResearchSchema, StoredDossierSchema, citations, contactsByRole, dossierView, fitDossier, fitResearch, formatGrowth, formatHistoryDate, groupTree, isForSameClient, isQuoted, lacksPainPoints,
  numberedSources, redoesLookup, refreshScope, roleOf, searchToRun, urlKey, type CompanyResearch, type DossierContact, type ShownContact, type StoredDossier, type TenderReason, type WebSource,
} from './rules'

// Sociétés et personnes fictives.
const page = (n: number): WebSource => ({ url: `https://presse-fictive.fr/article-${n}`, title: `Article ${n}` })
const research = (over: Partial<CompanyResearch> = {}): CompanyResearch => ({
  at: '2026-12-28T10:00:00Z', by: 'claude', domain: 'client-test.fr', activity: 'Assureur fictif.', headquarters: 'Paris, France', source: 0,
  history: [{ date: '2024', fact: 'Rachat de Filiale Une', source: 1 }], group: [{ name: 'Mère Fictive', link: 'parent', detail: '', source: 0 }],
  projects: [{ name: 'Refonte du SI', detail: '', period: '2025', source: 2 }], painPoints: [], sources: [page(0), page(1), page(2)], dropped: 0, ...over,
})
const reason: TenderReason = {
  at: '2026-12-28T10:00:00Z', by: 'claude', kind: 'project', confidence: 'low', summary: 'Refonte.', quotes: [], painPoints: [], facts: [], hypotheses: [], sources: [],
}
const contact = (id: string, title = 'DSI', over: Partial<DossierContact> = {}): DossierContact =>
  ({ id, name: `Personne ${id}`, title, company: '', location: '', linkedinUrl: '', email: '', emailStatus: '', origin: 'ai', reason: '', source: null, ...over })
const stored = (over: Partial<StoredDossier> = {}): StoredDossier => ({
  at: '2026-12-28T10:00:00Z', companies: [{ part: 'client', name: 'Client Test', company: null, key: { name: 'Client Test', domain: '' } }],
  contacts: [], reason: null, missing: [], notes: [], warning: '', ...over,
})

describe('sources du dossier', () => {
  it('compare deux liens sans www, ancre, barre finale ni suivi', () => {
    assert.equal(urlKey('https://www.Exemple.fr/a/?utm_source=openai&id=2#x'), urlKey('http://exemple.fr/a?id=2'))
    assert.notEqual(urlKey('https://exemple.fr/a?id=1'), urlKey('https://exemple.fr/a?id=2'))
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'exemple.fr', 'https://a:b@exemple.fr/', '', 'ftp://exemple.fr']) assert.equal(urlKey(bad), '', bad)
  })

  it('ne cite qu’une page rendue par la recherche, une seule fois, sous l’adresse de la recherche', () => {
    const { sources, cite } = citations(new Map([page(1), page(2)].map(s => [urlKey(s.url), s])))
    assert.deepEqual([cite(`${page(2).url}#titre`), cite(page(1).url), cite(page(2).url)], [0, 1, 0])
    for (const invented of ['https://presse-fictive.fr/article-9', 'https://presse-fictive.fr', '', null, 3]) assert.equal(cite(invented), null)
    assert.deepEqual(sources, [page(2), page(1)])
  })

  it('numérote de 1, sans doublon entre raison, contacts et sociétés', () => {
    const webContact = contact('w', 'DSI', { origin: 'web', source: page(5) })
    const { list, numberOf } = numberedSources({ reason: null, contacts: [webContact], companies: [
      { part: 'client', name: 'A', company: null, research: research() }, { part: 'endClient', name: 'B', company: null, research: research({ sources: [page(5), page(9)] }) },
    ] })
    assert.deepEqual(list.map(s => s.url), [5, 0, 1, 2, 9].map(n => page(n).url))
    assert.deepEqual([numberOf(page(5)), numberOf(page(9))], [1, 5])
  })
})

describe('passage de l’AO', () => {
  const tender = 'Contexte : dans le cadre de la refonte de son système d’information,\nle client recherche un chef de projet.'
  it('est reconnu mot pour mot, à la casse et à la ponctuation près', () => {
    assert.equal(isQuoted('Dans le cadre de la refonte de son systeme d\'information, le client recherche', tender), true)
    for (const quote of ['dans le cadre du remplacement de son système', 'chef de', '', 'client recherche un chef de projets']) assert.equal(isQuoted(quote, tender), false, quote)
  })
})

describe('contacts du dossier', () => {
  it('classe d’après l’intitulé, sans l’IA', () => {
    const roles: [string, string][] = [
      ['Responsable achats IT', 'purchasing'], ['Procurement Manager', 'purchasing'], ['DSI', 'it'], ['Directrice des systèmes d’information', 'it'], ['Head of Data', 'it'],
      ['Président', 'leadership'], ['Directeur général', 'leadership'], ['Vice President, Risk', 'business'], ['Directeur des risques', 'business'], ['', 'business'],
    ]
    for (const [title, role] of roles) assert.equal(roleOf({ origin: 'ai', title }), role, title)
    assert.equal(roleOf({ origin: 'email', title: 'Acheteuse' }), 'known')
  })

  it('groupe sans rôle vide, l’interlocuteur d’abord', () => {
    const groups = contactsByRole([contact('1', 'Directeur des risques'), contact('2', 'Acheteur'), { ...contact('3'), origin: 'email' } as ShownContact])
    assert.deepEqual(groups.map(g => [g.role, g.contacts.map(c => c.id)]), [['known', ['3']], ['purchasing', ['2']], ['business', ['1']]])
  })
})

describe('dossier affiché', () => {
  it('ajoute les contacts à ceux de la fiche, sans doublon, 10 au plus', () => {
    const lookup = { contacts: [{ ...contact('a'), origin: 'ai' as const }], warning: 'Vérifiez' }
    const view = dossierView(stored({ contacts: Array.from({ length: 10 }, (_, i) => contact(i === 0 ? 'a' : `p${i}`)) }), lookup, [research()])
    assert.equal(view.contacts.length, MAX_DOSSIER_CONTACTS)
    assert.equal(view.contacts.filter(c => c.id === 'a').length, 1)
    assert.deepEqual([view.warning, view.missing], ['Vérifiez', []])
  })

  it('dit manquante une société dont la recherche web n’est plus là', () => {
    assert.deepEqual(dossierView(stored({ missing: ['reason'] }), { contacts: [], warning: '' }, [null]).missing, ['client', 'reason'])
  })

  it('se lit sans la fiche simple, avec son propre avertissement', () => {
    const view = dossierView(stored({ contacts: [contact('p')], warning: 'Autre domaine' }), null, [research()])
    assert.deepEqual([view.contacts.map(c => c.id), view.warning], [['p'], 'Autre domaine'])
    // Domaine étranger découvert par le dossier : l'adresse écrite dans l'AO n'est plus montrée, celle d'Apollo si.
    const known = { ...contact('k'), origin: 'email' as const, email: 'k@ailleurs.fr' }
    const emails = (over: object) => dossierView(stored({ warning: 'Autre domaine' }), { contacts: [{ ...known, ...over }], warning: '' }, [research()]).contacts.map(c => c.email)
    assert.deepEqual([emails({}), emails({ emailStatus: 'verified' })], [[''], ['k@ailleurs.fr']])
    // Fiche d'Apollo au site d'un autre organisme : l'adresse d'Apollo est masquée, celle écrite dans l'AO reste.
    const company = { id: 'o1', name: 'Client Test', domain: 'syndicat-fictif.fr', searchedDomain: 'client-test.fr' } as never
    const wrong = stored({ companies: [{ part: 'client', name: 'Client Test', company, key: { name: 'Client Test', domain: '' } }] })
    assert.deepEqual(['', 'verified'].map(emailStatus => dossierView(wrong, { contacts: [{ ...known, emailStatus }], warning: '' }, [research()]).contacts[0].email), ['k@ailleurs.fr', ''])
  })

  it('tient dans la base : filiales d’abord, contacts en dernier', () => {
    const relative = { name: 'F'.repeat(100), domain: `${'f'.repeat(60)}.fr`, country: 'France', employees: 10 }
    const company = { id: 'o1', name: 'Client Test', domain: 'client-test.fr', website: '', linkedinUrl: '', industry: '', employees: null, revenueUsd: null, address: '', phone: '', foundedYear: null,
      group: { parent: null, ultimateParent: null, subsidiaries: Array.from({ length: 12 }, () => relative), subsidiariesTotal: 40 } }
    const long = 'x'.repeat(290)
    const full = stored({
      companies: (['client', 'endClient'] as const).map(part => ({ part, name: 'Client Test', company, key: { name: 'Client Test', domain: '' } })),
      contacts: Array.from({ length: 10 }, (_, i) => contact(`p${i}`, long, { reason: long, source: { url: `https://presse-fictive.fr/${'a'.repeat(300)}${i}`, title: long.slice(0, 150) } })),
      reason: { at: '', by: 'claude', kind: 'project', confidence: 'high', summary: long, quotes: Array(5).fill(long), painPoints: Array(4).fill({ kind: 'legacy', problem: long.slice(0, 200), quote: long }), facts: Array.from({ length: 5 }, (_, source) => ({ fact: long, source })), hypotheses: Array(4).fill(long), sources: [0, 1, 2, 3, 4].map(page) },
    })
    const fitted = fitDossier(full)
    assert.deepEqual([JSON.stringify(full).length > 20_000, JSON.stringify(fitted).length <= 19_500], [true, true], `${JSON.stringify(full).length} → ${JSON.stringify(fitted).length}`)
    assert.deepEqual([fitted.contacts.length, fitted.companies[0].company?.group?.subsidiariesTotal], [10, 40])
    assert.equal(fitted.reason?.sources.length, fitted.reason?.facts.length)
    assert.ok(StoredDossierSchema.safeParse(fitted).success)
    // Même vidé de tout le reste, un dossier de contacts trop longs passe sous la limite.
    assert.ok(JSON.stringify(fitDossier(full, 9_000)).length <= 9_000)
    assert.equal(full.contacts.length, 10)
    assert.equal(fitDossier(stored()).at, stored().at)
  })

  it('n’est pas celui d’une autre société', () => {
    const company = { id: 'o1' } as never
    const dossier = stored({ companies: [{ part: 'client', name: 'Client Test', company, key: { name: 'Client Test', domain: '' } }] })
    assert.equal(isForSameClient(dossier, { company }), true)
    assert.equal(isForSameClient(dossier, { company: { id: 'o2' } as never }), false)
    // Société trouvée par le dossier seulement : la fiche n'en a pas.
    assert.equal(isForSameClient(dossier, { company: null }), true)
    assert.equal(isForSameClient(stored(), { company }), true)
  })

  it('ne refait les recherches sur les sociétés que pour un dossier refait en entier', () => {
    const [at, dayLater] = ['2026-12-28T10:00:00Z', Date.parse('2026-12-29T11:00:00Z')]
    // Premier dossier : ce qu'un autre AO du même client a déjà payé est relu.
    assert.deepEqual(searchToRun(null, false, dayLater), { scope: 'all', fresh: false })
    assert.deepEqual(searchToRun({ at, missing: [] }, true, dayLater), { scope: 'all', fresh: true })
    assert.deepEqual(searchToRun({ at, missing: ['reason'] }, true, dayLater), { scope: 'missing', fresh: false })
    for (const [missing, refresh, when] of [[['reason'], false, dayLater], [[], false, dayLater], [[], true, Date.parse(at)]] as const) assert.equal(searchToRun({ at, missing: [...missing] }, refresh, when), null)
  })

  it('refait aussi l’identification du client quand tout est refait, ou que l’AO n’en donnait pas', () => {
    const at = '2026-12-28T10:00:00Z'
    const [sameDay, dayLater] = [Date.parse('2026-12-28T12:00:00Z'), Date.parse('2026-12-29T11:00:00Z')]
    const lookup = (status: 'found' | 'not_found' | 'no_client') => ({ at, status, notes: [], company: null })
    const complete = { at, missing: [] }
    assert.equal(redoesLookup(lookup('found'), complete, true, dayLater), true)
    assert.equal(redoesLookup(lookup('no_client'), null, true, dayLater), true)
    // Sans clic, trop tôt, ou pour compléter seulement : gardée.
    assert.equal(redoesLookup(lookup('found'), complete, false, dayLater), false)
    assert.equal(redoesLookup(lookup('no_client'), null, false, dayLater), false)
    for (const status of ['found', 'not_found'] as const) assert.equal(redoesLookup(lookup(status), complete, true, sameDay), false)
    assert.equal(redoesLookup(lookup('no_client'), null, true, sameDay), false)
    assert.equal(redoesLookup(lookup('not_found'), { at, missing: ['contacts'] }, true, dayLater), false)
    // Site d'Apollo jamais comparé au site cherché (fiche d'avant ce contrôle) : comparé à la prochaine recherche, pas sans elle.
    const unchecked = { ...lookup('found'), company: { domain: 'syndicat-fictif.fr' } as never }
    assert.deepEqual([redoesLookup(unchecked, null, false, sameDay), redoesLookup(unchecked, { at, missing: ['client'] }, true, sameDay)], [true, true])
    assert.deepEqual([redoesLookup(unchecked, complete, false, sameDay), redoesLookup(unchecked, complete, true, sameDay)], [false, false])
    const checked = { ...unchecked, company: { domain: 'client-test.fr', searchedDomain: 'client-test.fr' } as never }
    assert.equal(redoesLookup(checked, { at, missing: ['client'] }, true, sameDay), false)
  })

  it('ne se refait que s’il manque une partie, ou après un jour', () => {
    const at = '2026-12-28T10:00:00Z'
    const hours = (n: number) => Date.parse(at) + n * 3_600_000
    assert.equal(refreshScope({ at, missing: [] }, hours(23)), null)
    assert.equal(refreshScope({ at, missing: [] }, hours(25)), 'all')
    assert.equal(refreshScope({ at, missing: ['contacts'] }, hours(0)), 'missing')
    assert.equal(refreshScope({ at, missing: ['contacts'] }, hours(48)), 'missing')
  })

  it('écrit dates et évolutions en français', () => {
    assert.deepEqual(['2019', '2019-05', '2019-05-12'].map(formatHistoryDate), ['2019', '05/2019', '12/05/2019'])
    assert.equal(formatGrowth(0.05).replace(/\s/g, ' '), '+5 %')
  })
})

describe('groupe de la société', () => {
  const relative = (name: string, employees: number | null = null) => ({ name, domain: '', country: 'France', employees })
  it('complète Apollo par le web, sans doublon', () => {
    const company = { group: { ultimateParent: relative('Tête Fictive'), parent: relative('Mère Fictive', 1200), subsidiaries: [relative('Filiale Une')], subsidiariesTotal: 31 } } as never
    const tree = groupTree({ company, research: research({ group: [
      { name: 'Mère Fictive SA', link: 'parent', detail: '60 %', source: 1 }, { name: 'Fonds Fictif', link: 'shareholder', detail: '40 %', source: 0 },
      { name: 'Filiale Deux', link: 'subsidiary', detail: '', source: 2 }, { name: 'Sœur Fictive', link: 'sister', detail: '', source: 2 },
    ] }) })
    assert.deepEqual([tree.head?.name, tree.hiddenSubsidiaries], ['Tête Fictive', 30])
    assert.deepEqual(tree.owners.map(n => [n.name, n.label, n.source?.url]), [['Mère Fictive', 'Maison mère', page(1).url], ['Fonds Fictif', 'Actionnaire', page(0).url]])
    assert.match(tree.owners[0].detail, /^France · 1\s200 personnes$/)
    assert.deepEqual([tree.subsidiaries.map(n => n.name), tree.sisters.map(n => n.name)], [['Filiale Une', 'Filiale Deux'], ['Sœur Fictive']])
  })

  it('vaut sans Apollo comme sans recherche web', () => {
    assert.deepEqual(groupTree({ company: null, research: null }), { head: null, owners: [], sisters: [], subsidiaries: [], hiddenSubsidiaries: 0 })
    assert.equal(groupTree({ company: null, research: research() }).owners[0].name, 'Mère Fictive')
  })
})

describe('enregistrement', () => {
  it('donne au dossier un identifiant accepté par Appwrite, propre à l’offre', () => {
    assert.match(dossierDocumentId('offre-1'), /^d[0-9a-f]{35}$/)
    assert.notEqual(dossierDocumentId('offre-1'), dossierDocumentId('offre-2'))
  })

  it('relit ce qui a été enregistré avant les points de douleur, et propose de les chercher', () => {
    const saved = <T extends object>(value: T): unknown => JSON.parse(JSON.stringify({ ...value, painPoints: undefined }))
    const oldResearch = ResearchSchema.parse(saved(research()))
    assert.deepEqual(oldResearch, { ...research(), painPoints: null })
    const oldReason = StoredDossierSchema.parse(stored({ reason: saved(reason) as TenderReason }))
    assert.deepEqual(oldReason.reason, { ...reason, painPoints: null })
    // Rien n'a échoué, mais « Compléter la recherche » est proposé tout de suite.
    const missing = (dossier: StoredDossier, r: CompanyResearch) => dossierView(dossier, null, [r]).missing
    assert.deepEqual(missing(stored({ reason }), research()), [])
    assert.deepEqual(missing(stored({ reason }), oldResearch), ['client'])
    assert.deepEqual(missing(oldReason, research()), ['reason'])
    // Liste vide : cherchés, aucun trouvé.
    assert.deepEqual([lacksPainPoints(null), lacksPainPoints(research()), lacksPainPoints(oldResearch)], [false, false, true])
  })

  it('ramène une recherche trop longue à la taille acceptée, sources renumérotées', () => {
    const projects = Array.from({ length: 8 }, (_, i) => ({ name: `Projet ${i}`, detail: 'x'.repeat(300), period: '', source: i }))
    const full = research({ source: 9, history: [{ date: '2024', fact: 'Fait', source: 8 }], group: [], projects, sources: Array.from({ length: 10 }, (_, i) => page(i)) })
    const fitted = fitResearch(full, 2000)
    assert.ok(JSON.stringify(fitted).length <= 2000)
    assert.ok(fitted.projects.length > 0 && fitted.projects.length < 8)
    assert.deepEqual([fitted.sources[fitted.source!], fitted.sources[fitted.history[0].source], fitted.sources[fitted.projects[0].source]], [page(9), page(8), page(0)])
    assert.equal(fitted.sources.length, fitted.projects.length + 2)
    assert.equal(fitResearch(full), full)
    const late = Array.from({ length: 6 }, (_, i) => ({ kind: 'delay' as const, problem: `Retard ${i}`, project: '', detail: 'x'.repeat(300), period: '', source: i }))
    const shorter = fitResearch(research({ source: null, history: [], group: [], projects: [], painPoints: late, sources: Array.from({ length: 6 }, (_, i) => page(i)) }), 1200)
    assert.ok(shorter.painPoints && shorter.painPoints.length > 0 && shorter.painPoints.length < 6)
    assert.deepEqual(shorter.painPoints.map(d => shorter.sources[d.source]), shorter.painPoints.map((_, i) => page(i)))
    assert.equal(shorter.sources.length, shorter.painPoints.length)
    assert.equal(ResearchSchema.safeParse(fitted).success, true)
  })

  it('refuse un lien qui n’est pas du web', () => {
    const bad = { url: 'javascript:alert(1)', title: '' }
    assert.equal(ResearchSchema.safeParse(research({ sources: [bad] })).success, false)
    assert.equal(StoredDossierSchema.safeParse(stored({ contacts: [contact('w', 'DSI', { source: bad })] })).success, false)
    assert.equal(StoredDossierSchema.safeParse(stored({ contacts: [contact('w', 'DSI', { source: page(1) })] })).success, true)
  })
})
