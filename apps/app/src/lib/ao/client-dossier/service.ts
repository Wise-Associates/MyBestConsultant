import 'server-only'
import { createHash } from 'node:crypto'
import { ApolloSearchError } from '@/lib/mbc-search/apollo'
import { ClientLookupError, type Dated } from '../client-lookup/engine'
import type { AoForClient } from '../client-lookup/prompts'
import { canRefresh, startsAlone, type ClientLookup } from '../client-lookup/rules'
import { APOLLO_DOWN, OFFER_NOT_FOUND, causeOf, depsFor, readAoForClient, runClientLookup } from '../client-lookup/service'
import { datedLookup, deleteLookup, saveDossier, saveResearch, storedDossier, storedResearch } from '../client-lookup/store'
import { aoAccessFor } from '../platform-view'
import { acquireSyncLock, isLockHeld, releaseSyncLock } from '../state'
import { buildDossier, type DossierDeps } from './engine'
import {
  DIRECTION_PROMPT, PEOPLE_PROMPT, REASON_PROMPT, RESEARCH_PROMPT, directionRequest, parseDirection, parseReason, parseResearch, parseWebPeople, peopleSearchRequest,
  reasonRequest, researchRequest, type CompanyTarget,
} from './prompts'
import {
  dossierView, isForSameClient, lacksPainPoints, redoesLookup, searchToRun, type ClientDossier, type ClientDossierResponse, type CompanyResearch, type StoredDossier,
} from './rules'
import { searchWeb } from './web-search'

// Dossier complet du client d'un AO (ADR 0089) : lecture, et recherche par Apollo et sur le web. Il part de la fiche simple
// de l'offre (ADR 0080), cherchée d'abord si elle manque. La route vérifie l'appelant et passe SON organisation. Journaux
// sans nom ni coordonnée.

const NOT_FOUND: ClientDossierResponse = { error: OFFER_NOT_FOUND }
const lockIdOf = (offerId: string) => `cd_${createHash('sha256').update(offerId).digest('hex').slice(0, 30)}`
/** Heure limite des recherches web, fiche simple comprise : sous la durée d'une route (300 s) et du verrou (6 min). */
const MAX_DURATION_MS = 270_000
/** Dernier appel d'Apollo ou de l'IA avant l'heure limite : le plus long (30 s) doit finir, puis le dossier être enregistré. */
const LAST_CALL_MS = 30_000
/** Recherches web au plus par question : chacune est facturée, et ses pages sont lues par le modèle. */
const SEARCHES = { research: 8, reason: 4, direction: 6, people: 4 } as const

/** Dossier affiché, avec les recherches enregistrées sur ses sociétés ; `fresh` : celles qui viennent d'être faites. */
async function viewOf(tenantId: string, dossier: StoredDossier, lookup: ClientLookup | null, now: Date, fresh: (CompanyResearch | null)[] = []): Promise<ClientDossier> {
  const researches = await Promise.all(dossier.companies.map(async (c, i) => fresh[i] ?? (await storedResearch(tenantId, c.key, now))?.value ?? null))
  return dossierView(dossier, lookup, researches)
}

/** Dossier enregistré (sans frais) ; aucun : `auto` dit si la page peut lancer la recherche d'elle-même. */
export async function readClientDossier(tenantId: string, offerId: string, now = new Date()): Promise<ClientDossierResponse> {
  const access = aoAccessFor(tenantId)
  const offer = await access.offer(offerId)
  if (!offer) return NOT_FOUND
  const [lookup, stored, running] = await Promise.all([
    datedLookup(tenantId, offer.$id, now), storedDossier(tenantId, offer.$id, now), isLockHeld(lockIdOf(offer.$id), now),
  ])
  if (lookup?.value.status === 'no_client') return { noClient: true, retry: canRefresh(lookup.value, now.getTime()), ...(running ? { running } : {}) }
  // Sans fiche simple : Apollo était en panne, le dossier s'est fait avec le web.
  const dossier = stored && (!lookup || isForSameClient(stored.value, lookup.value))
    ? await viewOf(tenantId, stored.value, lookup?.value ?? null, now) : undefined
  if (dossier || running) return { ...(dossier ? { dossier } : {}), ...(running ? { running } : {}) }
  const email = await access.email(offer.emailId)
  return { auto: startsAlone({ status: offer.status, receivedAt: email?.email.receivedAt ?? offer.createdAt }, now) }
}

/**
 * Cherche le dossier du client et l'enregistre. Une seule recherche à la fois par offre. `refresh` : complète un dossier dont
 * une partie a échoué, ou le refait après un jour (searchToRun), identification du client comprise (redoesLookup) ; sinon il
 * est rendu tel quel, sans frais.
 */
export async function runClientDossier(
  tenantId: string, offerId: string, { refresh, holder }: { refresh: boolean; holder: string },
): Promise<ClientDossierResponse> {
  const now = new Date()
  const access = aoAccessFor(tenantId)
  const offer = await access.offer(offerId)
  if (!offer) return NOT_FOUND
  const lock = await acquireSyncLock(lockIdOf(offer.$id), holder, now)
  if (!lock) return { running: true }
  try {
    const [known, stored] = await Promise.all([datedLookup(tenantId, offer.$id, now), storedDossier(tenantId, offer.$id, now)])
    /** Dossier enregistré, s'il est bien celui du client de cette fiche, et ce que la page en montre. */
    const dossierFor = async (lookup: Dated<ClientLookup> | null) => {
      const current = stored && (!lookup || isForSameClient(stored.value, lookup.value)) ? stored : null
      return { current, view: current && await viewOf(tenantId, current.value, lookup?.value ?? null, now) }
    }
    let lookup = known
    if (!known || redoesLookup(known.value, (await dossierFor(known)).view, refresh, now.getTime())) {
      const res = await runClientLookup(tenantId, offer, known, now)
      if ('lookup' in res) {
        lookup = res.lookup
      } else if (known && known.value.status !== 'no_client') {
        // Le client est déjà connu : le dossier se refait avec l'ancienne fiche.
        console.warn('[ao-dossier] fiche du client non refaite, ancienne gardée', offer.$id)
      } else if (known || !res.apolloFailed) {
        return { error: res.error }
      }
      // Sinon, Apollo en panne ou sans crédit : la recherche web se fait quand même, la fiche simple sera cherchée une autre fois.
    }
    if (lookup?.value.status === 'no_client') return { noClient: true }

    const { current, view } = await dossierFor(lookup)
    const search = searchToRun(view, refresh, now.getTime())
    if (view && !search) return { dossier: view }

    const { ao, contact } = await readAoForClient(access, offer)
    const deps = dossierDeps(tenantId, offer.$id, ao, now, { fresh: !!search?.fresh })
    const { dossier, researches, keptSince } = await buildDossier({ ao, contact, lookup, previous: current, scope: search?.scope ?? 'all' }, deps)
    const shown = await viewOf(tenantId, dossier, lookup?.value ?? null, now, researches)
    try {
      await saveDossier(tenantId, offer.$id, dossier, keptSince)
      // Offre supprimée pendant la recherche : son dossier (contacts) ne doit pas rester après elle.
      if (!(await access.offer(offer.$id))) {
        await deleteLookup(offer.$id)
        return NOT_FOUND
      }
    } catch (err) {
      // Déjà payé : montré quand même, en le disant.
      console.error('[ao-dossier] dossier non enregistré', offer.$id, causeOf(err))
      return { dossier: { ...shown, notes: [...shown.notes, 'Dossier non enregistré : il sera cherché de nouveau à la prochaine ouverture.'] } }
    }
    return { dossier: shown }
  } catch (err) {
    if (err instanceof ClientLookupError) return { error: err.message }
    console.error('[ao-dossier] recherche du dossier en échec', offer.$id, causeOf(err))
    return { error: 'Recherche du dossier impossible pour le moment : réessayez dans quelques instants.' }
  } finally {
    await releaseSyncLock(lock)
  }
}

/** Appels réels : ceux de la fiche simple (Apollo, IA, caches), et la recherche web. `fresh` : recherches sur les sociétés refaites. */
function dossierDeps(tenantId: string, offerId: string, ao: AoForClient, now: Date, { fresh }: { fresh: boolean }): DossierDeps {
  const base = depsFor(tenantId, ao, now)
  const limits = { tenantId, deadline: now.getTime() + MAX_DURATION_MS }
  /** Pas commencé trop tard : ce qui est trouvé doit être enregistré avant la fin de la route. */
  const inTime = <T>(call: () => Promise<T>): Promise<T> => {
    if (Date.now() > limits.deadline - LAST_CALL_MS) throw new ClientLookupError('la recherche a pris trop de temps.')
    return call()
  }
  /** Échec d'Apollo dit au recruteur avec son message ; il est déjà journalisé par apollo.ts. */
  const viaApollo = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await inTime(call)
    } catch (err) {
      throw err instanceof ApolloSearchError ? new ClientLookupError(err.blocking ? err.message : APOLLO_DOWN) : err
    }
  }
  /** `other` : le modèle a étudié une société du même nom ou voisine ; rien n'en est montré. */
  const sameCompany = <T>(found: T | 'other', target: CompanyTarget): T => {
    if (found === 'other') throw new ClientLookupError(`la recherche web a trouvé une autre société que « ${target.name} » : rien n’est affiché.`)
    return found
  }
  return {
    now,
    plan: base.plan,
    choose: async (people, max) => inTime(() => base.choose(people, max)),
    company: query => viaApollo(() => base.company(query, true)),
    employees: (id, titles, inFrance) => viaApollo(() => base.employees(id, titles, inFrance)),
    people: (known, ids) => viaApollo(() => base.people(known, ids)),
    research: async target => {
      const stored = fresh ? null : await storedResearch(tenantId, target, now)
      if (stored && !lacksPainPoints(stored.value)) return stored
      const found = sameCompany(await searchWeb(
        { system: RESEARCH_PROMPT, user: researchRequest(target, now), maxSearches: SEARCHES.research }, answer => parseResearch(answer, target, now), limits,
      ), target)
      // Payée mais pas gardée : montrée quand même, la prochaine ouverture proposera de la compléter (dossierView).
      await saveResearch(tenantId, target, found, now).catch(err => console.error('[ao-dossier] recherche sur une société non gardée', causeOf(err)))
      return { value: found, fetchedAt: now }
    },
    reason: (client, endClient) => searchWeb(
      { system: REASON_PROMPT, user: reasonRequest(ao, client, endClient, now), maxSearches: SEARCHES.reason }, answer => parseReason(answer, ao, now), limits,
    ),
    direction: async target => sameCompany(await searchWeb(
      { system: DIRECTION_PROMPT, user: directionRequest(ao, target, now), maxSearches: SEARCHES.direction }, answer => parseDirection(answer, ao, target, now), limits,
    ), target),
    webPeople: client => searchWeb({ system: PEOPLE_PROMPT, user: peopleSearchRequest(ao, client), maxSearches: SEARCHES.people }, parseWebPeople, limits),
    // Message d'une ClientLookupError : pour le recruteur, il peut nommer le client.
    failed: (part, err) => console.error('[ao-dossier] partie en échec', offerId, part, err instanceof ClientLookupError ? 'sans résultat' : causeOf(err)),
  }
}
