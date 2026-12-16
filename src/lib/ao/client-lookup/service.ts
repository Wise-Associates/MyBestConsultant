import 'server-only'
import { createHash } from 'node:crypto'
import { LLMChainError, callLLM } from '@/lib/ai/llm-router'
import { SCORING_AI } from '@/lib/ai/models'
import { outcomeOf } from '@/lib/ai/usage'
import { COLLECTIONS } from '@/lib/appwrite/config'
import { ApolloSearchError, findApolloCompany, findApolloContacts, isApolloConfigured, searchApolloEmployees } from '@/lib/mbc-search/apollo'
import { senderOf } from '../offer-index'
import { identifyingLabel, isOwn } from '../origin'
import { aoAccessFor } from '../platform-view'
import { listAoOfferDetails } from '../repo'
import { acquireSyncLock, isLockHeld, releaseDailySlot, releaseSyncLock, takeDailySlotId } from '../state'
import type { AoContact } from '../types'
import { CLIENT_LOOKUP_DAILY_LIMITS, CLIENT_LOOKUP_QUOTA_MESSAGE } from './access'
import { ClientLookupError, lookUpClient, namesSomeone, type Dated, type LookupDeps } from './engine'
import { CHOICE_PROMPT, PLAN_PROMPT, choiceRequest, parseChoice, parsePlan, planRequest, type AoForClient } from './prompts'
import { canRefresh, isSamePerson, startsAlone, toClientPerson, type ClientLookupResponse, type ClientPerson } from './rules'
import { deleteLookup, personKey, saveCompany, saveLookup, savePerson, storedCompany, storedLookup, storedPerson } from './store'

// Fiche du client d'un AO (ADR 0080) : lecture, et recherche par l'IA et Apollo. Les routes vérifient l'appelant et passent
// SON organisation ; une offre d'une autre organisation est « introuvable ». Journaux sans nom ni coordonnée.

const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
const NOT_FOUND: ClientLookupResponse = { error: 'Offre introuvable : rechargez la page.' }
const AI_TIMEOUT_MS = 30_000
const lockIdOf = (offerId: string) => `cl_${createHash('sha256').update(offerId).digest('hex').slice(0, 30)}`

/** Clé Apollo et collection présentes ; sinon la page n'affiche pas la section. */
export const isClientLookupConfigured = () => isApolloConfigured() && !!COLLECTIONS.AO_CLIENT_PROFILES

/** Fiche enregistrée (sans frais) ; `running` : une recherche de cette offre est en cours ailleurs ; aucune : `auto` dit si la page peut lancer la recherche d'elle-même. */
export async function readClientLookup(tenantId: string, offerId: string, now = new Date()): Promise<ClientLookupResponse> {
  const access = aoAccessFor(tenantId)
  const offer = await access.offer(offerId)
  if (!offer) return NOT_FOUND
  const [lookup, running] = await Promise.all([storedLookup(tenantId, offer.$id, now), isLockHeld(lockIdOf(offer.$id), now)])
  if (lookup || running) return { ...(lookup ? { lookup } : {}), ...(running ? { running } : {}) }
  const email = await access.email(offer.emailId)
  return { auto: startsAlone({ status: offer.status, receivedAt: email?.email.receivedAt ?? offer.createdAt }, now) }
}

/** Place du jour de l'organisation, puis de la plateforme ; un message si l'une est atteinte. Une recherche en échec compte (IA et Apollo ont pu être facturés). */
async function takeSlot(tenantId: string, limit: number, now: Date): Promise<string | null> {
  const own = await takeDailySlotId('aoClientOrg', tenantId, now, limit)
  if (!own) return CLIENT_LOOKUP_QUOTA_MESSAGE.organisation(limit)
  if (await takeDailySlotId('aoClientAll', 'platform', now, CLIENT_LOOKUP_DAILY_LIMITS.allOrganisations)) return null
  console.warn('[ao-client] plafond quotidien des recherches de clients atteint pour toutes les organisations')
  await releaseDailySlot(own)
  return CLIENT_LOOKUP_QUOTA_MESSAGE.platform
}

/**
 * Cherche le client de l'offre et enregistre sa fiche. Une seule recherche à la fois par offre (verrou : deux onglets ou
 * deux collègues paieraient deux fois). `refresh` : refait une fiche existante si elle le mérite (canRefresh) ; sinon elle
 * est rendue telle quelle. `limit` : recherches par jour de la formule de l'organisation.
 */
export async function runClientLookup(
  tenantId: string, offerId: string, { refresh, holder, limit }: { refresh: boolean; holder: string; limit: number },
): Promise<ClientLookupResponse> {
  const now = new Date()
  const access = aoAccessFor(tenantId)
  const offer = await access.offer(offerId)
  if (!offer) return NOT_FOUND
  const lock = await acquireSyncLock(lockIdOf(offer.$id), holder, now)
  if (!lock) return { running: true }
  try {
    // Relue sous le verrou : la recherche d'un autre onglet a pu finir entre-temps.
    const done = await storedLookup(tenantId, offer.$id, now)
    if (done && !(refresh && canRefresh(done, now.getTime()))) return { lookup: done }

    const [mail, details] = await Promise.all([access.email(offer.emailId), listAoOfferDetails([offer.$id])])
    const ownDomains = mail?.source.ownDomains ?? []
    const detail = details.get(offer.$id)
    // Veille des sites publics : l'expéditeur est notre scanner, pas le client.
    const sender = detail?.channel === 'scraping' ? null : senderOf(mail?.email)
    const senderDomain = sender && identifyingLabel(sender.address, ownDomains) ? sender.address.split('@')[1].toLowerCase() : ''
    const contact: AoContact | null = detail?.contact
      ?? (sender?.address && !isOwn(sender.address, ownDomains) ? { name: sender.name, role: '', email: sender.address, phone: '' } : null)
    const people = [contact?.name, sender?.name].filter((name): name is string => !!name)
    const ao: AoForClient = { offer, citedClients: mail?.email.citedClients ?? [], senderDomain, ownDomains, people }
    if (namesSomeone(ao)) {
      const refused = await takeSlot(tenantId, limit, now)
      if (refused) return { error: refused }
    }

    const { lookup, keptSince } = await lookUpClient(ao, contact, depsFor(tenantId, ao, now))
    try {
      await saveLookup(tenantId, offer.$id, lookup, keptSince)
      // Offre supprimée pendant la recherche : sa fiche (contacts) ne doit pas rester après elle.
      if (!(await access.offer(offer.$id))) {
        await deleteLookup(offer.$id)
        return NOT_FOUND
      }
    } catch (err) {
      // Déjà payée : montrée quand même, en le disant.
      console.error('[ao-client] fiche non enregistrée', offer.$id, errorOf(err))
      return { lookup: { ...lookup, notes: [...lookup.notes.slice(0, 5), 'Fiche non enregistrée : elle sera cherchée de nouveau à la prochaine ouverture.'] } }
    }
    return { lookup }
  } catch (err) {
    if (err instanceof ClientLookupError || (err instanceof ApolloSearchError && err.blocking)) return { error: err.message }
    console.error('[ao-client] recherche du client en échec', offer.$id, err instanceof ApolloSearchError ? `Apollo ${err.status ?? ''}` : errorOf(err))
    return { error: err instanceof ApolloSearchError ? 'Apollo ne répond pas pour le moment : réessayez dans quelques instants.' : 'Recherche du client impossible pour le moment : réessayez dans quelques instants.' }
  } finally {
    await releaseSyncLock(lock)
  }
}

/** Appels réels : IA, Apollo, et données déjà trouvées par l'organisation (90 jours) relues avant de payer. */
function depsFor(tenantId: string, ao: AoForClient, now: Date): LookupDeps {
  const ask = async (system: string, user: string) => {
    try {
      const { content } = await callLLM([{ role: 'user', content: user }], system, {
        ...SCORING_AI, maxTokens: 700, timeoutMs: AI_TIMEOUT_MS, usage: { feature: 'ao-client-lookup', tenantId },
      })
      return content
    } catch (err) {
      // Nature de l'échec seulement : le message du fournisseur peut citer la demande.
      console.error('[ao-client] IA indisponible', outcomeOf(err instanceof LLMChainError ? err.cause : err))
      throw new ClientLookupError('L’IA n’est pas disponible pour chercher le client : réessayez dans quelques instants.')
    }
  }
  // Payé mais pas gardé : la fiche s'affiche quand même, la prochaine offre de ce client le paiera de nouveau.
  const cache = (what: string, saving: Promise<void>) => saving.catch(err => console.error(`[ao-client] ${what} non gardée`, errorOf(err)))
  return {
    now,
    plan: async input => parsePlan(await ask(PLAN_PROMPT, planRequest(input)), input),
    company: async query => {
      const stored = await storedCompany(tenantId, query, now)
      if (stored) return stored
      const found = await findApolloCompany(query)
      if (found) await cache('société', saveCompany(tenantId, query, found, now))
      return found && { value: found, fetchedAt: now }
    },
    employees: searchApolloEmployees,
    choose: async people => parseChoice(await ask(CHOICE_PROMPT, choiceRequest(ao, people)), people.length),
    people: async (known, ids) => {
      const wanted = [...(known ? [known] : []), ...ids]
      const stored = await Promise.all(wanted.map(w => storedPerson(tenantId, personKey(w), now)))
      const missing = wanted.filter((_, i) => !stored[i])
      const kept = stored.filter((p): p is Dated<ClientPerson> => p !== null)
      if (missing.length === 0) return kept
      const missingIds = missing.filter(w => typeof w === 'string')
      const asked = missing.find(w => typeof w !== 'string') ?? null
      const fresh = (await findApolloContacts(asked, missingIds)).map(toClientPerson)
      for (const person of fresh) {
        const key = missingIds.includes(person.id) ? personKey(person.id) : asked && isSamePerson(asked, person) ? personKey(asked) : null
        if (key) await cache('personne', savePerson(tenantId, key, person, now))
      }
      return [...kept, ...fresh.map(value => ({ value, fetchedAt: now }))]
    },
  }
}
