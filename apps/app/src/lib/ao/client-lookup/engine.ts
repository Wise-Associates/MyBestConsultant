import type { MbcProfile } from '@/lib/mbc-search/rules'
import type { AoContact } from '../types'
import type { AoForClient, ClientPlan } from './prompts'
import { MAX_COMPANY_TRIES, domainWarning, isExpectedCompany, isSamePerson, knownPersonOf, looksLikeKnown, siteOf, withoutForeignEmail, type ClientCompany, type ClientContact, type ClientLookup, type ClientPerson, type KnownPerson } from './rules'

// Déroulé d'une recherche de client (ADR 0080), appels externes injectés (service.ts) : testé sans Apollo ni IA dans
// engine.test.ts, surtout pour ce qui coûte (rien de payé pour un client inconnu, une société différente ou déjà lue).

/** Donnée d'Apollo et date où elle a été obtenue : une donnée relue en cache ne rajeunit pas (90 jours, RGPD). */
export interface Dated<T> { value: T; fetchedAt: Date }

export interface LookupDeps {
  /** Question 1 à l'IA : société et fonctions à chercher ; null : réponse illisible. */
  plan(ao: AoForClient): Promise<ClientPlan | null>
  /**
   * Société par son domaine (1 crédit si elle est trouvée et n'est pas en cache) ; pas forcément celle de l'AO : vérifiée ici.
   * Apollo ne cherche une société que par son domaine (organizations/enrich) : une recherche sans domaine n'est pas demandée.
   */
  company(query: { domain: string; name: string }): Promise<Dated<ClientCompany> | null>
  /** Employés de la société (sans crédit). */
  employees(companyId: string, titles: string[], inFrance: boolean): Promise<MbcProfile[]>
  /** Question 2 à l'IA : personnes à retenir ; null : réponse illisible. */
  choose(people: MbcProfile[]): Promise<{ index: number; reason: string }[] | null>
  /** Coordonnées professionnelles (1 crédit par personne trouvée qui n'est pas en cache). */
  people(known: KnownPerson | null, ids: string[]): Promise<Dated<ClientPerson>[]>
  now: Date
}

/** L'AO donne un nom ou un domaine ; sinon rien à demander, pas même à l'IA (ni place du jour à prendre). */
export const namesSomeone = (ao: AoForClient) => !!ao.offer.companyName.trim() || !!ao.senderDomain

/** Erreur à montrer telle quelle au recruteur ; rien n'est enregistré, la recherche pourra être relancée. */
export class ClientLookupError extends Error {}

/**
 * Cherche le client de l'AO. `keptSince` : date de la plus ancienne donnée d'Apollo de la fiche, d'où part sa durée de
 * conservation. Une panne lève (rien d'enregistré) ; ce qui n'existe pas chez Apollo est dit dans `notes`.
 */
export async function lookUpClient(ao: AoForClient, contact: AoContact | null, deps: LookupDeps): Promise<{ lookup: ClientLookup; keptSince: Date }> {
  const dates: Date[] = [deps.now]
  const notes: string[] = []
  const result = (status: ClientLookup['status'], found: Partial<Pick<ClientLookup, 'company' | 'endClient' | 'contacts' | 'warning'>> = {}) => ({
    lookup: { at: deps.now.toISOString(), status, company: null, endClient: null, contacts: [], warning: '', notes, ...found },
    keptSince: new Date(Math.min(...dates.map(d => d.getTime()))),
  })
  const keep = <T>(dated: Dated<T>): T => {
    dates.push(dated.fetchedAt)
    return dated.value
  }
  if (!namesSomeone(ao)) return result('no_client')

  const plan = await deps.plan(ao)
  if (!plan) throw new ClientLookupError('L’IA n’a pas su lire cet appel d’offres pour la recherche du client : réessayez dans quelques instants.')
  if (plan.clients.length === 0) return result('no_client')

  const find = async (wanted: { name: string; domain: string }, senderDomain: string): Promise<ClientCompany | null> => {
    if (!wanted.domain) return null
    const found = await deps.company(wanted)
    return found && isExpectedCompany(found.value, { name: wanted.name, senderDomain, exactName: false }) ? { ...keep(found), searchedDomain: wanted.domain } : null
  }
  const senderDomain = plan.senderIsClient ? ao.senderDomain : ''
  /** Recherches proposées par l'IA, l'une après l'autre (la plus probable d'abord) : la première société reconnue l'emporte. */
  const findClient = async (): Promise<ClientCompany | null> => {
    for (const wanted of plan.clients.filter(c => c.domain).slice(0, MAX_COMPANY_TRIES)) {
      const found = await find(wanted, senderDomain)
      if (found) return found
    }
    return null
  }
  const [company, endClient] = await Promise.all([
    findClient(),
    plan.endClient ? find(plan.endClient, '') : null,
  ])
  if (!company && !plan.clients.some(c => c.domain)) notes.push(`Site de « ${plan.clients[0].name} » inconnu : Apollo ne trouve une société que par son domaine.`.slice(0, 300))
  if (plan.endClient && !endClient) notes.push(`Client final « ${plan.endClient.name} » introuvable chez Apollo.`.slice(0, 300))

  // Domaine vérifié seulement (société reconnue, ou adresse qui a envoyé l'AO) : avec un domaine supposé par l'IA, un nom
  // courant ferait payer et montrer un homonyme d'une autre société.
  const known = knownPersonOf(contact, company?.name ?? plan.clients[0].name, (company && siteOf(company)) || senderDomain)
  const chosen = company ? await chooseEmployees(company, plan.titles, known, deps, notes) : []
  const warning = domainWarning(company && { name: company.name, domain: siteOf(company) }, ao.senderDomain, contact?.email ?? '')
  if (!known && chosen.length === 0) return result(company ? 'found' : 'not_found', { company, endClient, warning })

  const people = (await deps.people(known, chosen.map(c => c.id))).map(keep)
  const contacts: ClientContact[] = []
  const found = known ? people.find(p => isSamePerson(known, p)) : undefined
  const interlocutor = found && withoutForeignEmail(found, company)
  // L'adresse écrite dans l'AO l'emporte : c'est celle où le client attend la réponse. Pas celle d'un autre domaine que le
  // sien : la fiche d'un vrai acheteur ne doit pas mener à l'adresse de quelqu'un qui signe de son nom.
  const written = known && !warning ? known.email : ''
  if (known && interlocutor) contacts.push({ ...interlocutor, email: written || interlocutor.email, emailStatus: written ? '' : interlocutor.emailStatus, origin: 'email', reason: '' })
  else if (known) notes.push('L’interlocuteur de l’e-mail est introuvable chez Apollo.')
  for (const { id, reason } of chosen) {
    const person = people.find(p => p.id === id)
    if (person && !contacts.some(c => c.id === person.id)) contacts.push({ ...withoutForeignEmail(person, company), origin: 'ai', reason })
  }
  return result(company ? 'found' : 'not_found', { company, endClient, contacts, warning })
}

/** Décideurs de la société choisis par l'IA. Son échec n'annule pas la fiche : la société est payée, la note le dit. */
async function chooseEmployees(
  company: ClientCompany, titles: string[], known: KnownPerson | null, deps: LookupDeps, notes: string[],
): Promise<{ id: string; reason: string }[]> {
  if (titles.length === 0) return []
  // En France d'abord ; un client étranger, ou une fonction tenue au siège, est cherché partout.
  let found = await deps.employees(company.id, titles, true)
  if (found.length === 0) found = await deps.employees(company.id, titles, false)
  const candidates = found.filter(p => !looksLikeKnown(p, known))
  if (candidates.length === 0) {
    notes.push('Aucun décideur trouvé chez Apollo pour cette société.')
    return []
  }
  const choice = await deps.choose(candidates)
  if (!choice) notes.push('Le choix des décideurs par l’IA n’a pas abouti : relancez la recherche.')
  else if (choice.length === 0) notes.push('Aucun décideur adapté à cette mission parmi les personnes connues d’Apollo.')
  return (choice ?? []).map(({ index, reason }) => ({ id: candidates[index].id, reason }))
}
