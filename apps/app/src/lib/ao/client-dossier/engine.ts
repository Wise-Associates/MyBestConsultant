import type { MbcProfile } from '@/lib/mbc-search/rules'
import { ClientLookupError, type Dated } from '../client-lookup/engine'
import type { AoForClient, ClientPlan } from '../client-lookup/prompts'
import {
  domainWarning, isExpectedCompany, isSamePerson, looksLikeKnown, sameCompanyName, siteOf, withoutForeignEmail, type ClientCompany, type ClientLookup, type ClientPerson, type KnownPerson,
} from '../client-lookup/rules'
import type { AoContact } from '../types'
import type { CompanyTarget, WebPerson } from './prompts'
import {
  DOSSIER_PARTS, MAX_DOSSIER_CONTACTS, MAX_DOSSIER_CREDITS, MIN_CONTACTS, fitDossier, formatHistoryDate, lacksPainPoints,
  type ClientDirection, type CompanyResearch, type DossierContact, type DossierPart, type FoundDirection, type StoredDossier, type TenderReason,
} from './rules'

// Déroulé du dossier d'un client (ADR 0089), appels externes injectés (service.ts) : testé sans Apollo ni IA dans
// engine.test.ts, surtout pour ce qui coûte. Chaque partie est cherchée à part : l'échec d'une partie est dit et laisse les
// autres. Jamais de contact chez le client final (décision du 2026-12-16 : ne pas contourner l'intermédiaire).

export interface DossierDeps {
  now: Date
  /** Client final et fonctions à chercher, lus dans l'AO par l'IA (question de la fiche simple) ; null : réponse illisible. */
  plan(ao: AoForClient): Promise<ClientPlan | null>
  /** Recherche web sur une société, relue si elle a déjà été faite pour l'organisation. */
  research(target: CompanyTarget): Promise<Dated<CompanyResearch>>
  /** Recherche web de la raison de l'AO. */
  reason(client: CompanyTarget, endClient: CompanyTarget | null): Promise<TenderReason>
  /** Recherche web des projets de la direction qui a le besoin, dans la société donnée. */
  direction(company: CompanyTarget): Promise<FoundDirection>
  /** Recherche web de personnes en poste. */
  webPeople(client: CompanyTarget): Promise<WebPerson[]>
  /** Société d'Apollo avec son groupe (1 crédit si elle est trouvée et n'est pas en cache). */
  company(query: { domain: string; name: string }): Promise<Dated<ClientCompany> | null>
  /** Employés aux fonctions demandées (sans crédit). */
  employees(companyId: string, titles: string[], inFrance: boolean): Promise<MbcProfile[]>
  /** Personnes à retenir, `max` au plus ; null : réponse illisible. */
  choose(people: MbcProfile[], max: number): Promise<{ index: number; reason: string }[] | null>
  /** Coordonnées professionnelles (1 crédit par personne trouvée qui n'est pas en cache). */
  people(known: KnownPerson | null, ids: string[]): Promise<Dated<ClientPerson>[]>
  /** Échec d'une partie, pour les journaux. */
  failed(part: DossierPart, err: unknown): void
}

export interface DossierInput {
  ao: AoForClient
  /** Interlocuteur de l'AO : pas proposé une seconde fois. */
  contact: AoContact | null
  /** Fiche simple ; null : Apollo n'a pas répondu, le dossier se fait avec le web. */
  lookup: Dated<ClientLookup> | null
  /** Dossier précédent : ce qu'il a déjà trouvé remplace une partie qui échoue. */
  previous: Dated<StoredDossier> | null
  /** missing : seules les parties manquantes de `previous` sont refaites ; all : tout. */
  scope: 'missing' | 'all'
}

// Intitulés courts, français et anglais : ceux qu'Apollo trouve (essais du 2026-12-16, client-lookup/prompts.ts). Fixes, pour
// que ces deux recherches ne dépendent pas de l'IA ; celle du métier de la mission vient du plan.
const PURCHASING_TITLES = ['achats', 'acheteur', 'responsable achats', 'directeur achats', 'procurement', 'purchasing', 'buyer', 'sourcing manager']
const IT_TITLES = ['DSI', 'directeur informatique', 'responsable informatique', 'CIO', 'CTO', 'IT manager', 'IT director', 'responsable applications']
/** Personnes lues par l'IA pour en choisir quelques-unes. */
const MAX_CANDIDATES = 120

/** Une personne de chaque liste à tour de rôle : couper la suite n'écarte pas toute une fonction. */
function interleave(lists: MbcProfile[][]): MbcProfile[] {
  const mixed = new Map<string, MbcProfile>()
  for (let i = 0; i < Math.max(0, ...lists.map(l => l.length)); i++) for (const list of lists) if (list[i] && !mixed.has(list[i].id)) mixed.set(list[i].id, list[i])
  return [...mixed.values()]
}

/** Contacts de `more` ajoutés à la suite, sauf une personne déjà là. */
const mergeContacts = (contacts: DossierContact[], more: DossierContact[]) => more.reduce(
  (list, c) => (list.some(k => k.id === c.id || isSamePerson({ name: c.name, email: c.email }, k)) ? list : [...list, c]), contacts,
)
/** Citée sur le web, pas trouvée chez Apollo. */
const WEB_ID = 'web-'

const PART_LABEL: Record<DossierPart, string> = { client: 'Société', endClient: 'Client final', reason: 'Raison de l’appel d’offres', direction: 'Projets de la direction', contacts: 'Contacts' }

/**
 * Cherche le dossier. `keptSince` : date de la plus ancienne donnée utilisée, d'où part sa conservation (90 jours). Lève si
 * rien n'a abouti : rien n'est alors enregistré.
 */
export async function buildDossier({ ao, contact, lookup, previous, scope }: DossierInput, deps: DossierDeps): Promise<{ dossier: StoredDossier; researches: (CompanyResearch | null)[]; keptSince: Date }> {
  /** Dossier dont on garde ce qui a abouti. */
  const completed = scope === 'missing' ? previous : null
  const dates = [deps.now, ...(lookup ? [lookup.fetchedAt] : []), ...(completed ? [completed.fetchedAt] : [])]
  const keep = <T>(dated: Dated<T>): T => {
    dates.push(dated.fetchedAt)
    return dated.value
  }
  const failures = new Map<DossierPart, string>()
  /** Une partie en échec rend null ; sa cause est dite au recruteur et journalisée. */
  const attempt = async <T>(part: DossierPart, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run()
    } catch (err) {
      deps.failed(part, err)
      if (!failures.has(part)) failures.set(part, `${PART_LABEL[part]} : ${err instanceof ClientLookupError ? err.message : 'recherche impossible pour le moment.'}`.slice(0, 300))
      return null
    }
  }
  const redo = (part: DossierPart) => !completed || completed.value.missing.includes(part)
    || (part === 'reason' && lacksPainPoints(completed.value.reason)) || (part === 'direction' && !completed.value.direction)

  const found = lookup?.value.company ?? null
  const foundEnd = lookup?.value.endClient ?? null
  const plan = redo('contacts') ? await deps.plan(ao) : null
  const target = ({ name, domain }: { name: string; domain: string }, sector = '', guess = ''): CompanyTarget => ({ name, domain, sector, guess })
  // Dossier à compléter : les mêmes sociétés que la première fois, même si l'IA les nomme aujourd'hui autrement.
  const previousKey = (part: 'client' | 'endClient') => completed?.value.companies.find(c => c.part === part)?.key
  const clientKey = previousKey('client')
  // Fiche d'Apollo au site d'un autre organisme (hasOtherSite) : la recherche web part du site cherché, pas de celui-là.
  const client = clientKey ? target({ name: clientKey.name, domain: found && clientKey.domain === found.domain ? siteOf(found) : clientKey.domain }, found?.industry)
    : found ? target({ name: found.name, domain: siteOf(found) }, found.industry)
      : target({ name: plan?.clients[0]?.name || ao.offer.companyName.trim(), domain: '' }, '', plan?.clients.find(c => c.domain)?.domain)
  if (!client.name) throw new ClientLookupError('L’IA n’a pas su lire cet appel d’offres pour la recherche du client : réessayez dans quelques instants.')
  const plannedEnd = completed ? previousKey('endClient') : plan?.endClient && { name: plan.endClient.name, domain: '' }
  const endClient = foundEnd ? target({ name: foundEnd.name, domain: siteOf(foundEnd) }, foundEnd.industry) : plannedEnd ? target(plannedEnd, '', plan?.endClient?.domain) : null

  // Recherches sur les sociétés : partagées par les autres AO de l'organisation, donc relues sans frais quand elles existent.
  const clientResearch = attempt('client', async () => keep(await deps.research(client)))
  const previousClient = previous?.value.companies.find(c => c.part === 'client')?.company
  let company = completed && previousClient ? { ...previousClient, searchedDomain: found?.searchedDomain ?? previousClient.searchedDomain } : found

  /** Société d'Apollo avec son groupe ; sinon, celle dont la recherche web a trouvé le site. Rend les crédits dépensés. */
  async function completeCompany(): Promise<number> {
    if (company?.group) return 0
    const domain = company ? company.searchedDomain || company.domain : (await clientResearch)?.domain
    const answer = domain ? await deps.company({ name: client.name, domain }) : null
    if (!answer) return 0
    const { value } = answer
    // Même vérification que la fiche simple : une autre société n'est jamais montrée.
    if (company ? value.id === company.id : isExpectedCompany(value, { name: client.name, senderDomain: '' })) company = { ...keep(answer), searchedDomain: domain }
    return answer.fetchedAt.getTime() === deps.now.getTime() ? 1 : 0
  }

  /** Déjà payés par la fiche simple ou le dossier à compléter ; les personnes du web sans fiche Apollo sont redemandées. */
  const kept = (completed?.value.contacts ?? []).filter(c => !c.id.startsWith(WEB_ID))
  const known = [...(lookup?.value.contacts ?? []), ...kept]
  /** Employés d'Apollo choisis par l'IA, et crédits restants. */
  async function fromApollo(): Promise<{ contacts: DossierContact[]; credits: number }> {
    let credits = MAX_DOSSIER_CREDITS - await completeCompany()
    const contacts: DossierContact[] = []
    const room = Math.min(credits, MAX_DOSSIER_CONTACTS - known.length)
    if (company && room > 0) {
      const { id } = company
      const search = async (titles: string[]) => {
        if (titles.length === 0) return []
        const inFrance = await deps.employees(id, titles, true)
        return inFrance.length > 0 ? inFrance : deps.employees(id, titles, false)
      }
      const candidates = interleave(await Promise.all([PURCHASING_TITLES, IT_TITLES, plan?.titles ?? []].map(search)))
        .filter(p => !known.some(k => k.id === p.id) && !looksLikeKnown(p, contact)).slice(0, MAX_CANDIDATES)
      const choice = candidates.length > 0 ? await deps.choose(candidates, room) : []
      if (!choice) throw new ClientLookupError('le choix des personnes par l’IA n’a pas abouti.')
      const reasons = new Map(choice.slice(0, room).map(c => [candidates[c.index].id, c.reason]))
      const people = reasons.size > 0 ? await deps.people(null, [...reasons.keys()]) : []
      for (const person of people) {
        if (person.fetchedAt.getTime() === deps.now.getTime()) credits--
        contacts.push({ ...keep(person), origin: 'ai', reason: reasons.get(person.value.id) ?? '', source: null })
      }
    }
    return { contacts, credits }
  }

  async function findContacts(): Promise<DossierContact[]> {
    // Apollo en panne ou sans crédit : la recherche web donne au moins des noms et des fonctions, sans demander Apollo.
    const apollo = await attempt('contacts', fromApollo) ?? { contacts: [], credits: 0 }
    const contacts = [...apollo.contacts]
    let { credits } = apollo
    if (known.length + contacts.length >= MIN_CONTACTS) return contacts

    // Presque personne chez Apollo : qui est publiquement en poste ? Ses coordonnées sont demandées à Apollo, jamais devinées,
    // et seulement au domaine d'une société vérifiée : celui que donne le web pourrait être celui d'un usurpateur.
    const domain = company ? siteOf(company) : ''
    for (const { name, title, source } of await attempt('contacts', () => deps.webPeople(client)) ?? []) {
      if (known.length + contacts.length >= MAX_DOSSIER_CONTACTS) break
      if ([...known, ...contacts].some(c => isSamePerson({ name, email: '' }, c))) continue
      const asked = domain && credits > 0 ? await attempt('contacts', () => deps.people({ name, email: '', domain }, [])) : []
      // Apollo ne répond plus : les personnes suivantes sont montrées sans coordonnée, à compléter plus tard.
      if (!asked) credits = 0
      const answer = asked ?? []
      credits -= answer.filter(p => p.fetchedAt.getTime() === deps.now.getTime()).length
      const match = answer.find(p => isSamePerson({ name, email: '' }, p.value))
      contacts.push({
        ...(match ? keep(match) : { id: `${WEB_ID}${name.toLowerCase()}`.slice(0, 40), name, company: '', location: '', linkedinUrl: '', email: '', emailStatus: '' }),
        title: match?.value.title || title, origin: 'web', reason: '', source,
      })
    }
    return contacts
  }

  // Client final cité : c'est chez lui que se trouve la direction qui a le besoin, pas chez l'intermédiaire.
  const [directionPart, directionTarget] = endClient ? ['endClient' as const, endClient] : ['client' as const, client]
  const [clientFacts, endFacts, reason, direction, contacts] = await Promise.all([
    clientResearch,
    endClient && attempt('endClient', async () => keep(await deps.research(endClient))),
    redo('reason') ? attempt('reason', () => deps.reason(client, endClient)) : null,
    redo('direction') ? attempt('direction', async (): Promise<ClientDirection> => ({ ...await deps.direction(directionTarget), part: directionPart })) : null,
    redo('contacts') ? findContacts() : [],
  ])
  if (!clientFacts && !endFacts && !reason && !direction && contacts.length === 0) throw new ClientLookupError([...failures.values()][0] ?? 'Aucune information trouvée sur ce client : réessayez dans quelques instants.')

  const missing = DOSSIER_PARTS.filter(part => failures.has(part))
  const notes = missing.map(part => failures.get(part) ?? '')
  /** Résultat du dossier précédent, pour une partie qui n'est pas refaite ou qui vient d'échouer. */
  const before = (part: DossierPart) => (previous && (completed || failures.has(part)) ? previous.value : null)
  const [oldReason, oldContacts] = [reason ? null : before('reason')?.reason ?? null, before('contacts')?.contacts ?? []]
  const lastDirection = direction ? null : before('direction')?.direction ?? null
  // Celle d'un client final que l'AO n'a plus, ou d'un autre : ses projets passeraient pour ceux du client.
  const oldDirection = lastDirection?.part === directionPart && sameCompanyName(lastDirection.company, directionTarget.name) ? lastDirection : null
  // Société demandée à Apollo avec les contacts : même panne, même reprise.
  const oldCompany = !company && before('contacts') ? previousClient ?? null : null
  company ??= oldCompany
  if (previous && !completed && (oldReason || oldDirection || oldCompany || oldContacts.length > 0)) {
    dates.push(previous.fetchedAt)
    notes.push(`Ce qui n’a pas abouti cette fois est repris de la recherche du ${formatHistoryDate(previous.value.at.slice(0, 10))}.`)
  }
  const site = (company && siteOf(company)) || clientFacts?.domain
  return {
    dossier: fitDossier({
      at: deps.now.toISOString(),
      companies: [
        { part: 'client' as const, name: client.name, company, key: { name: client.name, domain: client.domain } },
        ...(endClient ? [{ part: 'endClient' as const, name: endClient.name, company: foundEnd, key: { name: endClient.name, domain: endClient.domain } }] : []),
      ],
      contacts: mergeContacts([...kept, ...contacts], oldContacts).slice(0, MAX_DOSSIER_CONTACTS).map(c => withoutForeignEmail(c, company)), reason: reason ?? oldReason, direction: direction ?? oldDirection,
      missing, notes,
      // La société a pu être trouvée après la fiche simple, qui n'avait alors rien à comparer.
      warning: site ? domainWarning({ name: company?.name ?? client.name, domain: site }, ao.senderDomain, contact?.email ?? '') : previous?.value.warning ?? '',
    }),
    researches: endClient ? [clientFacts, endFacts] : [clientFacts],
    keptSince: new Date(Math.min(...dates.map(d => d.getTime()))),
  }
}
