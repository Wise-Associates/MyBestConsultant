import 'server-only'
import { LLMChainError, callLLM } from '@/lib/ai/llm-router'
import { SCORING_AI } from '@/lib/ai/models'
import { outcomeOf } from '@/lib/ai/usage'
import { COLLECTIONS } from '@mbc/core/appwrite/config'
import { ApolloSearchError, findApolloCompany, findApolloContacts, isApolloConfigured, searchApolloEmployees } from '@/lib/mbc-search/apollo'
import type { MbcProfile } from '@/lib/mbc-search/rules'
import { senderOf } from '../offer-index'
import { identifyingLabel, isOwn } from '../origin'
import { aoAccessFor } from '../platform-view'
import { listAoOfferDetails } from '../repo'
import type { AoContact, AoOffer } from '../types'
import { ClientLookupError, lookUpClient, type Dated, type LookupDeps } from './engine'
import { PLAN_PROMPT, choicePrompt, choiceRequest, parseChoice, parsePlan, planRequest, type AoForClient } from './prompts'
import { MAX_CHOSEN, isSamePerson, keepsPrevious, toClientPerson, type ClientLookup, type ClientPerson, type KnownPerson } from './rules'
import { deleteLookup, personKey, saveCompany, saveLookup, savePerson, storedCompany, storedPerson } from './store'

// Fiche du client d'un AO (ADR 0080) : recherche par l'IA et Apollo, première étape du dossier complet (ADR 0089). La route
// du dossier vérifie l'appelant et passe SON organisation. Journaux sans nom ni coordonnée.

const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
/** Cause d'un échec pour les journaux, sans la demande envoyée à Apollo. */
export const causeOf = (err: unknown) => (err instanceof ApolloSearchError ? `Apollo ${err.status ?? ''}` : errorOf(err))
export const APOLLO_DOWN = 'Apollo ne répond pas pour le moment : réessayez dans quelques instants.'
export const OFFER_NOT_FOUND = 'Offre introuvable : rechargez la page.'
const AI_TIMEOUT_MS = 30_000

/** Clé Apollo et collection présentes ; sinon la page de l'offre n'affiche pas « Dossier client complet ». */
export const isClientLookupConfigured = () => isApolloConfigured() && !!COLLECTIONS.AO_CLIENT_PROFILES

/**
 * Cherche le client de l'offre et enregistre sa fiche. Appelée par la recherche du dossier (client-dossier/service.ts), sous
 * son verrou : une seule à la fois par offre. `before` : fiche refaite, gardée si la nouvelle ne trouve plus la société.
 */
export async function runClientLookup(
  tenantId: string, offer: AoOffer, before: Dated<ClientLookup> | null, now: Date,
): Promise<{ lookup: Dated<ClientLookup> } | { error: string; apolloFailed?: boolean }> {
  const access = aoAccessFor(tenantId)
  try {
    const { ao, contact } = await readAoForClient(access, offer)
    const { lookup, keptSince } = await lookUpClient(ao, contact, depsFor(tenantId, ao, now))
    if (before && keepsPrevious(before.value, lookup)) return { lookup: before }
    try {
      await saveLookup(tenantId, offer.$id, lookup, keptSince)
      // Offre supprimée pendant la recherche : sa fiche (contacts) ne doit pas rester après elle.
      if (!(await access.offer(offer.$id))) {
        await deleteLookup(offer.$id)
        return { error: OFFER_NOT_FOUND }
      }
    } catch (err) {
      // Déjà payée : le dossier s'en sert quand même.
      console.error('[ao-client] fiche non enregistrée', offer.$id, errorOf(err))
    }
    return { lookup: { value: lookup, fetchedAt: keptSince } }
  } catch (err) {
    if (err instanceof ClientLookupError) return { error: err.message }
    if (!(err instanceof ApolloSearchError && err.blocking)) console.error('[ao-client] recherche du client en échec', offer.$id, causeOf(err))
    if (err instanceof ApolloSearchError) return { error: err.blocking ? err.message : APOLLO_DOWN, apolloFailed: true }
    return { error: 'Recherche du client impossible pour le moment : réessayez dans quelques instants.' }
  }
}

/** L'AO tel que la recherche du client le lit, et son interlocuteur. */
export async function readAoForClient(access: ReturnType<typeof aoAccessFor>, offer: AoOffer): Promise<{ ao: AoForClient; contact: AoContact | null }> {
  const [mail, details] = await Promise.all([access.email(offer.emailId), listAoOfferDetails([offer.$id])])
  const ownDomains = mail?.source.ownDomains ?? []
  const detail = details.get(offer.$id)
  // Veille des sites publics : l'expéditeur est notre scanner, pas le client.
  const sender = detail?.channel === 'scraping' ? null : senderOf(mail?.email)
  const senderDomain = sender && identifyingLabel(sender.address, ownDomains) ? sender.address.split('@')[1].toLowerCase() : ''
  const contact: AoContact | null = detail?.contact
    ?? (sender?.address && !isOwn(sender.address, ownDomains) ? { name: sender.name, role: '', email: sender.address, phone: '' } : null)
  const people = [contact?.name, sender?.name].filter((name): name is string => !!name)
  return { ao: { offer, citedClients: mail?.email.citedClients ?? [], senderDomain, ownDomains, people }, contact }
}

/** Appels réels : IA, Apollo, et données déjà trouvées par l'organisation (90 jours) relues avant de payer. Le dossier (ADR 0089) les reprend. */
export function depsFor(tenantId: string, ao: AoForClient, now: Date) {
  const ask = async (system: string, user: string, maxTokens = 700) => {
    try {
      const { content } = await callLLM([{ role: 'user', content: user }], system, {
        ...SCORING_AI, maxTokens, timeoutMs: AI_TIMEOUT_MS, usage: { feature: 'ao-client-lookup', tenantId },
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
    plan: async (input: AoForClient) => parsePlan(await ask(PLAN_PROMPT, planRequest(input)), input),
    /** `withGroup` : une société enregistrée avant le dossier, sans son groupe, est redemandée. */
    company: async (query: { domain: string; name: string }, withGroup = false) => {
      const stored = await storedCompany(tenantId, query, now)
      if (stored && (stored.value.group || !withGroup)) return stored
      const found = await findApolloCompany(query)
      if (found) await cache('société', saveCompany(tenantId, query, found, now))
      return found && { value: found, fetchedAt: now }
    },
    employees: searchApolloEmployees,
    choose: async (people: MbcProfile[], max = MAX_CHOSEN) => parseChoice(
      // Une phrase par personne retenue.
      await ask(choicePrompt(max), choiceRequest(ao, people), 700 + 120 * Math.max(0, max - MAX_CHOSEN)), people.length, max,
    ),
    people: async (known: KnownPerson | null, ids: string[]) => {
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
  } satisfies LookupDeps
}
