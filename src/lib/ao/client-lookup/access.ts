import { STANDARD_DAILY_QUOTAS, featureDenial, type Entitlements } from '@/lib/plans'
import { aoRefusal } from '../tenancy'

// Qui peut faire chercher le client d'un AO (ADR 0080) : l'IA et Apollo sont aux frais de la plateforme et l'inscription
// est libre, d'où les conditions de MBC Search et un quota quotidien. Lire une fiche déjà faite ne coûte rien et reste
// permis. Règles pures, testées dans access.test.ts.

/**
 * Recherches par jour (UTC), par organisation (formules standard ; moins pour la formule gratuite, autre valeur possible
 * dans une offre sur mesure : Entitlements.dailyQuotas) et pour toutes : 5 crédits Apollo au plus chacune (MAX_CREDITS), donc
 * 1 000 crédits par jour au pire pour la plateforme, comme les profils révélés de MBC Search.
 */
export const CLIENT_LOOKUP_DAILY_LIMITS = { perOrganisation: STANDARD_DAILY_QUOTAS.aoClient, allOrganisations: 200 } as const

export const CLIENT_LOOKUP_QUOTA_MESSAGE = {
  organisation: (limit: number) => `Limite de ${limit} recherches de clients par jour atteinte pour votre organisation : réessayez demain.`,
  platform: 'Trop de recherches de clients aujourd’hui sur la plateforme : réessayez demain.',
} as const

/** Raison du refus (message pour le recruteur) ; null : recherche permise, sous réserve du quota du jour. */
export function clientLookupDenial(requester: {
  tenantId: string; subscriptionStatus: string | null | undefined; entitlements: Entitlements; emailVerified: boolean
}): string | null {
  const refusal = aoRefusal(requester.tenantId, requester.subscriptionStatus, requester.entitlements)
  if (refusal === 'inactive') return 'La recherche du client est réservée aux organisations dont l’abonnement est actif (période d’essai comprise).'
  if (refusal === 'not_included') return featureDenial(requester.entitlements, 'aoSourcing')
  const denial = featureDenial(requester.entitlements, 'mbcSearch')
  if (denial) return denial
  return requester.emailVerified ? null : 'Vérifiez votre adresse e-mail (lien reçu à l’inscription) pour faire chercher le client.'
}
