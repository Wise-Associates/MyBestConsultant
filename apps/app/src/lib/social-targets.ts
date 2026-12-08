// Réseaux à publier par un outil de diffusion direct (Zernio, sinon Buffer) : règle commune aux deux outils.

import type { Network } from './social-content'

export type DeliveryStep = { network: Network; target: string } | { network: Network; skipped: string }

/**
 * Réseaux à publier : ceux activés dans /admin/social, sauf ceux déjà publiés par un essai précédent de la même
 * publication (« Relancer » après un échec sur un seul réseau ne doit pas republier les autres). `targets` : compte ou
 * canal de l'outil pour chaque réseau ; un réseau activé sans cible est « sauté », avec la variable à définir
 * (`envNames`). `targetLabel` : « canal Buffer », « compte Zernio ».
 */
export function planDelivery(
  enabled: Partial<Record<Network, boolean>>,
  targets: Partial<Record<Network, string>>,
  alreadyPublished: readonly Network[],
  targetLabel: string,
  envNames: Record<Network, string>,
): DeliveryStep[] {
  return (Object.keys(envNames) as Network[])
    .filter(n => enabled[n] === true && !alreadyPublished.includes(n))
    .map(n => targets[n] ? { network: n, target: targets[n] } : { network: n, skipped: `Non publié : ${targetLabel} non configuré (${envNames[n]}).` })
}
