// Organisation créée à l'inscription (ADR 0072) : règles pures, testées dans signup-organisation.test.ts.

/**
 * Seul le recruteur a une organisation. Candidats, chasseurs et profils de chasseurs n'en ont jamais, ni à l'inscription
 * ni à la réparation d'un compte inachevé (getOrCreateUserProfile) : une seule règle pour tous ces chemins.
 */
export const roleHasOrganisation = (role: string) => role === 'recruiter'

/** Taille de `tenants.name`. */
export const ORGANISATION_NAME_MAX = 200
const ORGANISATION_NAME_MIN = 2

/** Clé de Luhn sur les chiffres d'un SIRET (14 chiffres). */
function luhnValid(digits: string): boolean {
  let total = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2
    total += d
  }
  return total % 10 === 0
}

const LA_POSTE_SIREN = '356000000'
/** Siège de La Poste : seul de ses établissements contrôlé par la clé de Luhn. */
const LA_POSTE_HEAD_OFFICE = '35600000000048'

/**
 * SIRET saisi (facultatif) : 14 chiffres, espaces, points et tirets ignorés. Contrôles de la règle de référence
 * (python-stdnum, revue du 2026-12-09) : clé de Luhn du SIREN (9 premiers chiffres), puis clé de Luhn des 14 chiffres —
 * sauf les établissements de La Poste (SIREN 356000000, hors siège), dont la somme des chiffres doit être un multiple de
 * 5 ; « 00000000000000 » refusé. Vide : { siret: '' }.
 */
export function parseSiret(raw: string | null | undefined): { siret: string } | { error: string } {
  const compact = (raw ?? '').replace(/[\s.-]/g, '')
  if (!compact) return { siret: '' }
  if (!/^\d{14}$/.test(compact)) return { error: 'SIRET invalide : 14 chiffres attendus.' }
  const sumOfDigits = [...compact].reduce((sum, d) => sum + Number(d), 0)
  const laPoste = compact.startsWith(LA_POSTE_SIREN) && compact !== LA_POSTE_HEAD_OFFICE
  const keyOk = laPoste ? sumOfDigits % 5 === 0 : luhnValid(compact)
  const valid = sumOfDigits > 0 && luhnValid(compact.slice(0, 9)) && keyOk
  return valid ? { siret: compact } : { error: 'SIRET invalide : vérifiez les 14 chiffres (clé de contrôle).' }
}

/** Nom (obligatoire) et SIRET (facultatif) de l'organisation d'un recruteur qui s'inscrit. */
export function parseRecruiterOrganisation(input: { companyName?: string | null; siret?: string | null }): { name: string; siret: string } | { error: string } {
  // Caractères invisibles (\p{Cf} : espaces sans chasse…) retirés : un nom fait d'eux seuls ne compte pas.
  const name = (input.companyName ?? '').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim()
  if (name.length < ORGANISATION_NAME_MIN) return { error: 'Le nom de l\'organisation est requis.' }
  if (name.length > ORGANISATION_NAME_MAX) return { error: `Nom de l'organisation trop long (${ORGANISATION_NAME_MAX} caractères au plus).` }
  const siret = parseSiret(input.siret)
  return 'error' in siret ? siret : { name, siret: siret.siret }
}
