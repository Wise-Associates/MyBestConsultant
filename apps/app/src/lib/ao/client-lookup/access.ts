import { featureDenial, type Entitlements } from '@mbc/core/plans'
import { aoRefusal } from '../tenancy'

// Qui peut faire chercher le client d'un AO (ADR 0080), une fois la fonction ouverte à son organisation par l'admin
// (`tenant_details.aoClientLookup`, vérifié par la route) : l'IA et Apollo sont aux frais de la plateforme, sans limite de
// recherches par jour (demande du 2026-12-16). Lire une fiche déjà faite ne coûte rien et reste permis. Règles pures,
// testées dans access.test.ts.

/** Raison du refus (message pour le recruteur) ; null : recherche permise. */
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
