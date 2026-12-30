import type { AccessClock } from '@mbc/core/plans'

// Date à partir de laquelle la fin de l'essai gratuit est appliquée (décision du 2026-12-30, ADR 0092) : jour de la mise
// en production, dans TRIAL_END_ENFORCED_SINCE (AAAA-MM-JJ). Les organisations déjà au-delà de 6 mois gardent leurs accès
// 30 jours de plus (trialEndsAt, plans.ts). Variable vide : aucun essai ne se termine — le code peut donc être déployé
// avant que l'équipe ait prévenu les organisations.

/** Date lue ; null si elle est vide ; `invalid` si elle n'est pas une date réelle. */
export function parseTrialEnforcedSince(raw: string | undefined): Date | null | 'invalid' {
  const value = raw?.trim()
  if (!value) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? date : 'invalid'
}

let invalidLogged = false

/** Heure et règle de fin d'essai pour entitlementsOf. Valeur illisible : essais laissés ouverts, et erreur journalisée. */
export function accessClock(now = new Date()): AccessClock {
  const since = parseTrialEnforcedSince(process.env.TRIAL_END_ENFORCED_SINCE)
  if (since === 'invalid') {
    // Une fois par processus : la formule est relue à chaque action.
    if (!invalidLogged) console.error('[formules] TRIAL_END_ENFORCED_SINCE invalide (AAAA-MM-JJ attendu) : fin d\'essai non appliquée')
    invalidLogged = true
    return { now, trialEnforcedSince: null }
  }
  return { now, trialEnforcedSince: since }
}
