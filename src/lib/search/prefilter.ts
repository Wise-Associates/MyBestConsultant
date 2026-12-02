import type { OfferCriteriaSet } from '@/lib/offer-criteria'
import { poolFilter, type OfferForSearch } from './cv-search'
import { statsFilter } from './cv-stats'
import { cvIndexUid, isSearchConfigured, multiSearch } from './meili'
import { profileQueries, searchProfileOf, selectHits, type FilterResult } from './offer-filter'

// Préfiltre de la base candidats avant l'IA (ADR 0044 phase 2) : au lieu des 30 candidats inscrits le plus récemment,
// les CV de toute la base les plus proches de l'offre (index Meilisearch), puis le filtre des critères de l'offre (ADR
// 0061 phase 2, offer-filter.ts : ★ requis, assouplis pas à pas, pré-score aux poids de l'offre) : PREFILTER_KEEP au plus.

/**
 * CV notés par l'IA par passage quand le préfiltre répond (30 sans lui) : 10 depuis le filtre des critères (choix de
 * l'utilisateur du 2026-11-24 ; 15 avant).
 */
export const PREFILTER_KEEP = 10
/** Identifiants exclus envoyés à Meilisearch au plus ; au-delà, ils sont écartés après coup (scorableCandidates). */
const MAX_EXCLUDED_IN_FILTER = 1000

/**
 * Candidats de la base à noter pour cette offre (`ids`, les plus proches d'abord, hors `exclude` : candidats qui ont
 * postulé, déjà notés), avec le nombre de CV trouvés par les recherches et écartés faute d'une technologie ★ ; null si le
 * préfiltre n'est pas configuré ou ne répond pas (l'appelant fait comme avant). `criteria` : ceux de l'offre (ADR 0061),
 * sinon ses critères par défaut.
 */
export async function prefilterPool(offer: OfferForSearch, exclude: Set<string>, criteria?: OfferCriteriaSet | null): Promise<FilterResult | null> {
  if (!isSearchConfigured()) return null
  try {
    const filter = poolFilter([...exclude].slice(0, MAX_EXCLUDED_IN_FILTER))
    const profile = searchProfileOf(offer, criteria)
    const lists = await multiSearch(profileQueries(profile, filter, cvIndexUid()))
    const result = selectHits(profile, lists.map(l => l.filter(hit => !exclude.has(hit.sourceId))), PREFILTER_KEEP)
    // Rien trouvé alors que des candidats sont exclus (déjà notés, ont postulé : « Rafraîchir ») : l'index connaît-il des
    // CV pour l'offre ? Oui : il n'y a personne de nouveau, les plus récents ne doivent pas compléter (des CV jamais
    // passés par le filtre) ; non (index vide, CV pas encore classés) : ils complètent, comme sans préfiltre.
    const indexed = result.found > 0 || (exclude.size > 0 && (await multiSearch([
      { indexUid: cvIndexUid(), q: profile.titles[0] ?? '', filter: poolFilter([]), limit: 1, attributesToRetrieve: ['id'], matchingStrategy: 'last' },
    ]))[0].length > 0)
    return { ...result, indexed }
  } catch (err) {
    console.error('[recherche] préfiltre indisponible : candidats les plus récents', err instanceof Error ? err.message : err)
    return null
  }
}

/** Viviers lus par le préfiltre d'une offre : celui d'un recruteur, ou ceux de tous les recruteurs d'une organisation. */
export type VivierSearchScope = { tenantId: string; ownerId?: string }

/**
 * CV des viviers les plus proches de l'offre (ADR 0065), par les mêmes recherches et le même filtre des critères que la
 * base candidats, sur les CV des viviers de `scope` : filtre des statistiques des CV (« Mon vivier », ou les viviers de
 * l'organisation), cv-stats.ts. Tous les CV retenus, dans l'ordre ; l'appelant revérifie chacun dans Appwrite et garde
 * ceux qui restent à noter (vivier-offer-scoring.ts). null si le préfiltre n'est pas configuré ou ne répond pas.
 */
export async function prefilterVivier(offer: OfferForSearch, scope: VivierSearchScope, criteria?: OfferCriteriaSet | null): Promise<Omit<FilterResult, 'indexed'> | null> {
  if (!isSearchConfigured()) return null
  const filter = statsFilter(scope.ownerId ? { kind: 'vivier', tenantId: scope.tenantId, ownerId: scope.ownerId } : { kind: 'tenant', tenantId: scope.tenantId })
  // Organisation ou recruteur qui ne sont pas des identifiants : aucun CV (jamais tout l'index).
  if (!filter) return { ids: [], found: 0, excluded: 0 }
  try {
    const profile = searchProfileOf(offer, criteria)
    const lists = await multiSearch(profileQueries(profile, filter, cvIndexUid()))
    return selectHits(profile, lists, Number.MAX_SAFE_INTEGER)
  } catch (err) {
    console.error('[recherche] préfiltre des viviers indisponible : CV les plus récents', err instanceof Error ? err.message : err)
    return null
  }
}

/** Lieu de l'offre tel que la notation le reçoit (« Lieu : Paris », offerDetails) ; '' sans lieu. */
export const offerLocation = (details: string[] = []) => details.find(line => line.startsWith('Lieu : '))?.slice('Lieu : '.length) ?? ''
