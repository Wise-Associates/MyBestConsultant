import { IDENTITY_COOKIE, signIdentity, type IdentityRole } from './identity-cookie'

// Cookies de la session (ADR 0068, phase 4). La session Appwrite (mbc-session) et le rôle (mbc-role, lu par le
// middleware d'app) restent au seul nom d'hôte d'app : le secret d'un compte ne part jamais vers www ni vers un autre
// sous-domaine. www sait qui est connecté par le cookie d'identité signé (identity-cookie.ts), posé avec eux sur le
// domaine commun (IDENTITY_COOKIE_DOMAIN) quand IDENTITY_COOKIE_SECRET est définie. Règles pures, testées
// (session-cookies.test.ts) ; écriture : appwrite/auth.ts, route de déconnexion et route de retour OAuth d'app.

export const SESSION_COOKIE = 'mbc-session'
export const ROLE_COOKIE = 'mbc-role'

const MAX_AGE_SECONDS = 60 * 60 * 24 * 30 // 30 jours

export interface SessionCookieScope {
  /** https seulement. */
  secure: boolean
  /** Clé de signature du cookie d'identité ; absente : pas de cookie d'identité, www ne voit personne. */
  identitySecret?: string
  /** Domaine commun du cookie d'identité ; absent : nom d'hôte seul (en local, localhost vaut pour tous les ports). */
  identityDomain?: string
}

export interface CookieWrite {
  name: string
  value: string
  options: { httpOnly: boolean; secure: boolean; sameSite: 'lax'; path: '/'; maxAge: number; domain?: string }
}

/**
 * Domaine du cookie d'identité (point initial facultatif), ou undefined s'il est vide. Refuse un domaine mal écrit ou qui
 * ne couvre pas chaque nom d'hôte des deux applications : le navigateur ignorerait le cookie sans message.
 */
export function parseCookieDomain(raw: string | undefined, hostnames: readonly string[]): string | undefined {
  const domain = (raw ?? '').trim().toLowerCase().replace(/^\./, '')
  if (!domain) return undefined
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new Error(`IDENTITY_COOKIE_DOMAIN invalide : « ${raw} » (ex. .mybestconsultant.fr)`)
  for (const host of hostnames) {
    if (host !== domain && !host.endsWith('.' + domain)) {
      throw new Error(`IDENTITY_COOKIE_DOMAIN (${domain}) ne couvre pas ${host} : le navigateur refuserait le cookie d'identité.`)
    }
  }
  return domain
}

const options = (httpOnly: boolean, maxAge: number, secure: boolean, domain?: string): CookieWrite['options'] => ({
  httpOnly, secure, sameSite: 'lax', path: '/', maxAge, ...(domain ? { domain } : {}),
})

/** Cookies à écrire à l'ouverture d'une session. `mbc-role` reste lisible par le middleware d'app (pas httpOnly). */
export function sessionCookieWrites(
  session: { secret: string; userId: string; $id: string }, role: IdentityRole, scope: SessionCookieScope, now: number,
): CookieWrite[] {
  const writes: CookieWrite[] = [
    { name: SESSION_COOKIE, value: session.secret, options: options(true, MAX_AGE_SECONDS, scope.secure) },
    { name: ROLE_COOKIE, value: role, options: options(false, MAX_AGE_SECONDS, scope.secure) },
  ]
  if (scope.identitySecret) {
    const token = signIdentity({ userId: session.userId, sessionId: session.$id, role, expiresAt: now + MAX_AGE_SECONDS * 1000 }, scope.identitySecret)
    writes.push({ name: IDENTITY_COOKIE, value: token, options: options(true, MAX_AGE_SECONDS, scope.secure, scope.identityDomain) })
  }
  return writes
}

/**
 * Cookies à effacer à la déconnexion, chacun avec le domaine de son écriture (sinon le navigateur le garde). Le cookie
 * d'identité l'est toujours, même sans clé : retirer la clé d'app ne doit pas laisser www montrer quelqu'un de connecté.
 */
export function sessionCookieDeletions(scope: Pick<SessionCookieScope, 'secure' | 'identityDomain'>): CookieWrite[] {
  return [
    { name: SESSION_COOKIE, value: '', options: options(true, 0, scope.secure) },
    { name: ROLE_COOKIE, value: '', options: options(false, 0, scope.secure) },
    { name: IDENTITY_COOKIE, value: '', options: options(true, 0, scope.secure, scope.identityDomain) },
  ]
}
