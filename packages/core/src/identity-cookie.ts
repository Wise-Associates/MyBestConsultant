import { createHmac, timingSafeEqual } from 'node:crypto'
import { isDocumentId } from './appwrite/document-id'

// Cookie d'identité (ADR 0068, phase 4) : dit à www qui est connecté sans lui donner la session. Posé par app à la
// connexion, sur le domaine commun aux deux applications ; contient l'identifiant du compte et de sa session, son rôle
// et une date d'expiration, signés (HMAC-SHA256) avec IDENTITY_COOKIE_SECRET, connue des deux applications. Il ne donne
// accès à aucun compte : la session Appwrite (mbc-session) reste sur app seulement. www s'en sert pour l'affichage (barre
// du site, page d'une offre, formules) et, en vérifiant que la session existe encore, pour l'aperçu d'une page
// entreprise en brouillon. Règles pures, testées.

export const IDENTITY_COOKIE = 'mbc-identity'
const ROLES = ['candidate', 'recruiter', 'admin', 'hunter'] as const
export type IdentityRole = (typeof ROLES)[number]

export interface Identity {
  userId: string
  /** Session Appwrite ouverte avec lui : un accès (aperçu d'une page en brouillon) vérifie qu'elle existe encore. */
  sessionId: string
  role: IdentityRole
  /** Fin de validité, en millisecondes depuis 1970. */
  expiresAt: number
}

/** Clé de signature lue dans IDENTITY_COOKIE_SECRET ; vide : pas de cookie d'identité (www ne voit personne). */
export function parseIdentitySecret(raw: string | undefined): string | undefined {
  const secret = (raw ?? '').trim()
  if (!secret) return undefined
  if (secret.length < 32) throw new Error('IDENTITY_COOKIE_SECRET doit faire 32 caractères au moins (aléatoires).')
  return secret
}

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('base64url')

export function signIdentity(identity: Identity, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ u: identity.userId, s: identity.sessionId, r: identity.role, e: identity.expiresAt })).toString('base64url')
  return `${payload}.${sign(payload, secret)}`
}

/** Identité d'un cookie, ou null s'il est absent, mal formé, altéré, signé avec une autre clé ou expiré. */
export function verifyIdentity(token: string | undefined, secret: string, now: number): Identity | null {
  if (!token) return null
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra !== undefined) return null
  const expected = Buffer.from(sign(payload, secret))
  const given = Buffer.from(signature)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let data: unknown
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const { u, s, r, e } = data as Record<string, unknown>
  if (!isDocumentId(u) || !isDocumentId(s) || typeof r !== 'string' || !(ROLES as readonly string[]).includes(r) || typeof e !== 'number') return null
  if (e <= now) return null
  return { userId: u, sessionId: s, role: r as IdentityRole, expiresAt: e }
}
