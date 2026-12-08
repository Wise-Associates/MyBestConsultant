import { timingSafeEqual } from 'node:crypto'

// Contrôle d'état de la connexion Google / LinkedIn (revue de sécurité du 2026-12-08). Sans lui, un lien de retour
// préparé par un tiers (« …/api/auth/oauth/callback?userId=<le sien>&secret=<frais> ») connectait la personne qui
// l'ouvrait au compte de ce tiers : CV, candidatures et imports partaient ensuite chez lui. Le départ
// (/api/auth/oauth/start) tire une valeur au hasard, la garde dans un cookie de ce navigateur et la met dans l'adresse de
// retour donnée à Appwrite ; le retour n'ouvre la session que si les deux concordent. Testé.

export type OAuthProvider = 'google' | 'linkedin'

export const OAUTH_STATE_COOKIE = 'mbc-oauth-state'
export const OAUTH_STATE_PARAM = 'oauthState'
/** Le temps de passer par Google ou LinkedIn. */
export const OAUTH_STATE_MAX_AGE_SECONDS = 10 * 60

export const isOAuthProvider = (value: unknown): value is OAuthProvider => value === 'google' || value === 'linkedin'

/** Vrai si la valeur reçue au retour est celle gardée dans le cookie au départ (comparaison en temps constant). */
export function oauthStateMatches(fromUrl: string | null | undefined, fromCookie: string | null | undefined): boolean {
  if (!fromUrl || !fromCookie) return false
  const a = Buffer.from(fromUrl)
  const b = Buffer.from(fromCookie)
  return a.length === b.length && timingSafeEqual(a, b)
}
