// Viviers dans le matching d'une offre (ADR 0065, demande du 2026-12-02 : « quand on lance le matching, les viviers
// aussi, pas seulement la base candidats »). Règles pures, testées dans vivier-offer-pass.test.ts ; le passage lui-même :
// vivier-offer-scoring.ts.

/**
 * CV des viviers notés au plus par passage : autant que la base candidats après son préfiltre (PREFILTER_KEEP, prefilter.ts),
 * choix de l'utilisateur du 2026-12-02 ; « Rafraîchir » de nouveau passe aux suivants.
 */
export const VIVIER_PASS_MAX = 10

/**
 * Un CV importé depuis moins longtemps est laissé à la notation de son import (vivier de l'offre : matchVivierCvAgainstJob ;
 * vivier général : comparaison aux offres ouvertes), qui tourne encore en arrière-plan : le noter aussi paierait deux fois.
 */
export const IMPORT_SETTLE_MS = 5 * 60_000

/** CV importé depuis au moins IMPORT_SETTLE_MS (date d'import illisible : laissé à son import). */
export function isSettled(createdAt: string, now: Date): boolean {
  const at = Date.parse(createdAt)
  return Number.isFinite(at) && now.getTime() - at >= IMPORT_SETTLE_MS
}

/** Raison d'un refus du quota des comparaisons du vivier (vivier-matching-quota.ts). */
export type VivierSlotRefusal = { kind: 'unverified' } | { kind: 'organisation'; limit: number } | { kind: 'platform' }

export interface VivierPassResult {
  /** CV notés pour l'offre (vivier de l'offre et vivier général). */
  scored: number
  /** Parmi eux, notés 65 ou plus. */
  matching: number
  /** CV non notés : IA indisponible, réponse illisible, CV illisible ou supprimé pendant la notation. */
  failed: number
  /** Refus du quota : les CV restants n'ont pas été notés. */
  refused?: VivierSlotRefusal
  /**
   * Passage non fait : offre qui n'est pas une offre ouverte de l'organisation (offre partagée par la plateforme, fermée
   * — les scores du vivier général n'y sont pas gardés, mergeOfferScores), ou collection vivier_offer_matches absente.
   */
  skipped?: 'not-own-open-offer' | 'not-configured'
  /** Pourquoi le moteur de matching n'a pas choisi les CV du vivier général (rankingNotice, ADR 0087). */
  notice?: string
}

/** Compte rendu du passage pour le recruteur (« Rafraîchir », sourcing d'un AO) : ce qui a été noté, puis ce qui manque. */
export function vivierPassReport(r: VivierPassResult): { done: string; problem: string } {
  const done = r.scored > 0
    ? `${r.scored} CV du vivier ${r.scored > 1 ? 'notés' : 'noté'} (${r.matching} à 65 ou plus)`
    : ''
  let problem = ''
  if (r.skipped === 'not-own-open-offer') problem = 'Les viviers ne sont notés que pour les offres ouvertes de votre organisation.'
  else if (r.skipped === 'not-configured') problem = 'Notation des viviers indisponible pour le moment (configuration incomplète).'
  else if (r.refused?.kind === 'unverified') problem = 'Vérifiez votre adresse e-mail (lien reçu à l’inscription) pour faire noter les CV des viviers.'
  else if (r.refused?.kind === 'organisation') problem = `Limite de ${r.refused.limit} CV du vivier notés par jour atteinte pour votre organisation : réessayez demain.`
  else if (r.refused?.kind === 'platform') problem = 'Trop de CV de vivier notés aujourd’hui sur la plateforme : réessayez demain.'
  if (r.failed > 0) {
    const failed = `${r.failed} CV du vivier non ${r.failed > 1 ? 'notés' : 'noté'} (IA indisponible ou CV illisible) : relancez la notation.`
    problem = problem ? `${problem} ${failed}` : failed
  }
  return { done, problem }
}
