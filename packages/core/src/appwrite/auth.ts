import { cookies } from 'next/headers'
import { createAdminClient, createSessionClient } from './client'
import { DB_ID, COLLECTIONS } from './config'
import { AppwriteException, ID, Query, type Models } from 'node-appwrite'
import type { UserProfile, UserRole } from '../types'
import { READABLE_SLUG_ATTEMPTS, slugCandidate } from '../tenant-slug'
import { roleHasOrganisation } from '../signup-organisation'
import { createTenantSiret, deleteTenantDetails, isTenantDetailsConfigured } from './tenant-details'
import { SESSION_COOKIE, parseCookieDomain, sessionCookieDeletions, sessionCookieWrites, type CookieWrite, type SessionCookieScope } from '../session-cookies'
import { IDENTITY_COOKIE, parseIdentitySecret, verifyIdentity } from '../identity-cookie'

// ── Session helpers ──────────────────────────────────────────────

export async function createSession(email: string, password: string) {
  const { account } = createAdminClient()
  return account.createEmailPasswordSession(email, password)
}

/** Adresses des deux applications (NEXT_PUBLIC_*, écrites en entier : remplacées par leur valeur au build). */
function siteUrls(): string[] {
  return [process.env.NEXT_PUBLIC_WEB_URL, process.env.NEXT_PUBLIC_APP_URL].filter((url): url is string => !!url)
}

/** https dès que le site l'est, pas seulement quand NODE_ENV vaut production. */
function secureCookies(urls: string[]): boolean {
  return process.env.NODE_ENV === 'production' || (urls.length > 0 && urls.every(url => url.startsWith('https:')))
}

/**
 * Portée des cookies d'une nouvelle session (ADR 0068, phase 4) : session et rôle au seul nom d'hôte d'app ; cookie
 * d'identité pour www si IDENTITY_COOKIE_SECRET est définie, sur IDENTITY_COOKIE_DOMAIN (vérifiée contre les deux
 * adresses du site). Lève si elles sont mal réglées : la connexion échoue avec ce message plutôt qu'un cookie ignoré.
 */
export function sessionCookieScope(): SessionCookieScope {
  const urls = siteUrls()
  return {
    secure: secureCookies(urls),
    identitySecret: parseIdentitySecret(process.env.IDENTITY_COOKIE_SECRET),
    identityDomain: parseCookieDomain(process.env.IDENTITY_COOKIE_DOMAIN, urls.map(url => new URL(url).hostname)),
  }
}

/** Cookies d'une nouvelle session (aussi posés sur une réponse construite à la main : retour OAuth). */
export function sessionCookieWritesFor(session: { secret: string; userId: string; $id: string }, role: UserRole): CookieWrite[] {
  return sessionCookieWrites(session, role, sessionCookieScope(), Date.now())
}

/**
 * Cookies à effacer à la déconnexion (route /api/auth/logout d'app). Sans la clé : la déconnexion doit marcher même si
 * elle est absente ou mal réglée. Domaine illisible : journalisé, cookie d'identité effacé sur le nom d'hôte seul.
 */
export function sessionCookieDeletionsFor(): CookieWrite[] {
  const urls = siteUrls()
  let identityDomain: string | undefined
  try {
    identityDomain = parseCookieDomain(process.env.IDENTITY_COOKIE_DOMAIN, urls.map(url => new URL(url).hostname))
  } catch (err) {
    console.error('[auth] déconnexion :', err instanceof Error ? err.message : err)
  }
  return sessionCookieDeletions({ secure: secureCookies(urls), identityDomain })
}

export async function setSessionCookies(session: { secret: string; userId: string; $id: string }, role: UserRole) {
  const cookieStore = await cookies()
  for (const { name, value, options } of sessionCookieWritesFor(session, role)) cookieStore.set(name, value, options)
}

export async function getSessionToken(): Promise<string | null> {
  const cookieStore = await cookies()
  return cookieStore.get(SESSION_COOKIE)?.value ?? null
}

// ── Current user ─────────────────────────────────────────────────

/**
 * Creates a NEW organisation owned by `recruiterId`. A name typed at sign-up never joins an existing organisation
 * (anyone could otherwise enter a company by typing its name and see its data): colleagues join through invitations
 * (src/lib/team.ts). `slug` has a unique index, so a taken slug is retried with a suffix (packages/core/src/tenant-slug.ts).
 * Refusée pour tout autre rôle que recruteur (roleHasOrganisation, ADR 0072) : un nouveau chemin d'inscription ne peut pas
 * en créer une par erreur pour un candidat ou un chasseur.
 */
async function createTenantForRecruiter(recruiterId: string, companyNameHint: string, role: string): Promise<string> {
  if (!roleHasOrganisation(role)) throw new Error(`Organisation refusée pour le rôle « ${role} » : seul un recruteur en a une`)
  const { databases } = createAdminClient()
  const companyName = companyNameHint.trim() || 'Entreprise'
  for (let attempt = 0; ; attempt++) {
    try {
      const tenant = await databases.createDocument(DB_ID, COLLECTIONS.TENANTS, ID.unique(), {
        name: companyName,
        slug: slugCandidate(companyName, attempt, () => ID.unique().slice(-6)),
        recruiterId,
        // Every account starts on Free — the admin Abonnements dashboard manages upgrades from here.
        plan: 'free',
        subscriptionStatus: 'active',
      })
      return tenant.$id
    } catch (err) {
      // 409: slug already taken (unique index) — try the next candidate; anything else is a real failure.
      if ((err as { code?: number }).code !== 409 || attempt >= READABLE_SLUG_ATTEMPTS + 2) throw err
    }
  }
}

// A valid Appwrite Auth account can end up without a USERS profile document if a
// previous registration attempt failed partway through (see createUserAccountAndProfile).
// Rather than leaving that person permanently locked out, rebuild the missing profile
// from their Appwrite Auth record so they can log in normally. Recruiters also need a
// tenant to use their dashboard (/recruiter/dashboard redirects without one) — heal that
// too, both for freshly-rebuilt profiles and for existing ones missing it.
export async function getOrCreateUserProfile(authUserId: string): Promise<Models.Document> {
  const { databases } = createAdminClient()
  const result = await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [
    Query.equal('userId', authUserId),
    Query.limit(1),
  ])

  if (result.documents.length > 0) {
    const doc = result.documents[0]
    if (roleHasOrganisation(String(doc.role)) && !doc.tenantId) {
      const tenantId = await createTenantForRecruiter(authUserId, `${doc.firstName ?? ''} ${doc.lastName ?? ''}`, String(doc.role))
      return databases.updateDocument(DB_ID, COLLECTIONS.USERS, doc.$id, { tenantId })
    }
    return doc
  }

  const { users } = createAdminClient()
  const authRecord = await users.get(authUserId)
  const role = (authRecord.labels[0] as UserRole) ?? 'candidate'
  const [firstName, ...rest] = authRecord.name.split(' ')
  const tenantId = roleHasOrganisation(role) ? await createTenantForRecruiter(authUserId, authRecord.name, role) : null

  return databases.createDocument(DB_ID, COLLECTIONS.USERS, ID.unique(), {
    userId: authUserId,
    role,
    firstName: firstName || authRecord.name || '',
    lastName: rest.join(' '),
    email: authRecord.email,
    tenantId,
  })
}

export async function getCurrentUser(): Promise<UserProfile | null> {
  const sessionToken = await getSessionToken()
  if (!sessionToken) return null

  try {
    const { account } = createSessionClient(sessionToken)
    const authUser = await account.get()

    const doc = await getOrCreateUserProfile(authUser.$id)
    return toUserProfile(doc, authUser.emailVerification)
  } catch {
    return null
  }
}

function toUserProfile(doc: Models.Document, emailVerification: boolean): UserProfile {
  return {
    $id: doc.$id,
    userId: doc.userId,
    role: doc.role as UserRole,
    tenantId: doc.tenantId,
    firstName: doc.firstName,
    lastName: doc.lastName,
    email: doc.email,
    companyName: doc.companyName as string | undefined,
    phone: doc.phone as string | undefined,
    city: doc.city as string | undefined,
    mobilityRadiusKm: doc.mobilityRadiusKm as number | undefined,
    cvProfileJson: doc.cvProfileJson as string | undefined,
    cvFileId: doc.cvFileId,
    openToWork: doc.openToWork as boolean | undefined,
    desiredSector: doc.desiredSector ? (doc.desiredSector as string).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
    desiredRoles: doc.desiredRoles ? (doc.desiredRoles as string).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
    photoUrl: doc.photoUrl as string | undefined,
    linkedinUrl: doc.linkedinUrl as string | undefined,
    whatsapp: (doc.whatsapp as string | null) || undefined,
    createdAt: doc.$createdAt,
    emailVerification,
  }
}

/**
 * Personne connectée, pour l'affichage du code partagé (barre du site, page d'une offre…) : sur app, la session
 * (getCurrentUser) ; sur www, qui n'a pas la session, le cookie d'identité signé posé par app (ADR 0068, phase 4), puis
 * le profil lu sans session, sans rien créer, et seulement si le compte est actif. `liveSession` : la session ouverte
 * avec ce cookie doit exister encore chez Appwrite (accès à une donnée non publique, ex. page entreprise en brouillon ;
 * le cookie, lui, n'est pas révoqué par une déconnexion ailleurs ni par un changement de mot de passe). Jamais pour
 * autoriser une action d'app : les actions et routes d'app appellent getCurrentUser.
 */
export async function getViewer(options: { liveSession?: boolean } = {}): Promise<UserProfile | null> {
  if (process.env.MBC_ZONE !== 'web') return getCurrentUser()
  let secret: string | undefined
  try {
    secret = parseIdentitySecret(process.env.IDENTITY_COOKIE_SECRET)
  } catch (err) {
    // Clé mal réglée : www affiche tout le monde en visiteur plutôt que de ne plus s'afficher.
    console.error('[auth] identité de www :', err instanceof Error ? err.message : err)
    return null
  }
  if (!secret) return null
  const identity = verifyIdentity((await cookies()).get(IDENTITY_COOKIE)?.value, secret, Date.now())
  if (!identity) return null
  try {
    const { users, databases } = createAdminClient()
    const [authUser, profiles, sessions] = await Promise.all([
      users.get(identity.userId),
      databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('userId', identity.userId), Query.limit(1)]),
      options.liveSession ? users.listSessions(identity.userId) : null,
    ])
    const doc = profiles.documents[0]
    if (!authUser.status || !doc) return null
    if (sessions && !sessions.sessions.some(session => session.$id === identity.sessionId)) return null
    return toUserProfile(doc, authUser.emailVerification)
  } catch (err) {
    // Compte supprimé (404) : visiteur. Autre erreur (Appwrite injoignable) : visiteur aussi, la page s'affiche.
    if (!(err instanceof AppwriteException && err.code === 404)) console.warn('[auth] identité de www illisible :', err instanceof Error ? err.message : err)
    return null
  }
}

// Server Actions are public POST endpoints: the admin layout only guards page rendering,
// so every admin action must check the caller itself.
export async function requireAdmin(): Promise<UserProfile> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'admin') throw new Error('Non autorisé')
  return user
}

// ── Register ─────────────────────────────────────────────────────

export async function createUserAccountAndProfile(params: {
  email: string
  password: string
  firstName: string
  lastName: string
  role: UserRole
  companyName?: string
  /** SIRET de l'organisation, déjà validé (parseSiret) ; recruteur seulement, collection tenant_details configurée. */
  siret?: string
  phone?: string
}): Promise<{ authUserId: string; tenantId?: string }> {
  const { account, databases, users } = createAdminClient()

  // 1. Create Appwrite auth account
  const authUser = await account.create(
    ID.unique(),
    params.email,
    params.password,
    `${params.firstName} ${params.lastName}`,
  )

  // Steps 2-4 must all succeed, or the auth account becomes an orphan (exists in
  // Appwrite Auth but has no USERS profile document, so the person can never log
  // in again yet can't re-register either since the email is taken). If anything
  // fails here, roll back by deleting the auth account so the email is free again — and the organisation created
  // for it, which would otherwise stay without owner.
  let tenantId: string | undefined
  try {
    // 2. Add role label via Users admin API
    await users.updateLabels(authUser.$id, [params.role])

    // 3. A recruiter always gets their own new organisation (see createTenantForRecruiter): colleagues of an
    // existing one join through an invitation, never by typing the same company name.
    if (roleHasOrganisation(params.role) && params.companyName) {
      tenantId = await createTenantForRecruiter(authUser.$id, params.companyName, params.role)
      // SIRET facultatif (ADR 0072), à côté de l'organisation : son écriture impossible annule l'inscription.
      if (params.siret) {
        if (!isTenantDetailsConfigured()) throw new Error('SIRET reçu alors que APPWRITE_COLLECTION_TENANT_DETAILS est absente')
        await createTenantSiret(tenantId, params.siret)
      }
    }

    // 4. Create user profile document
    await databases.createDocument(DB_ID, COLLECTIONS.USERS, ID.unique(), {
      userId: authUser.$id,
      role: params.role,
      firstName: params.firstName,
      lastName: params.lastName,
      email: params.email,
      tenantId: tenantId ?? null,
      phone: params.phone ? params.phone.slice(0, 30) : null,
    })

    return { authUserId: authUser.$id, tenantId }
  } catch (err) {
    if (tenantId) {
      const created = tenantId
      await deleteTenantDetails(created).catch(e => console.error('[auth] données de l’organisation non retirées après une inscription en échec', created, e instanceof Error ? e.message : e))
      await databases.deleteDocument(DB_ID, COLLECTIONS.TENANTS, created).catch(e => console.error('[auth] organisation non retirée après une inscription en échec', created, e instanceof Error ? e.message : e))
    }
    try { await users.delete(authUser.$id) } catch { /* best effort rollback */ }
    throw err
  }
}

export async function registerUser(params: {
  email: string
  password: string
  firstName: string
  lastName: string
  role: UserRole
  companyName?: string
  siret?: string
  phone?: string
}) {
  await createUserAccountAndProfile(params)

  // Create session for the newly registered user
  const { account } = createAdminClient()
  const session = await account.createEmailPasswordSession(params.email, params.password)

  // Best-effort: send the verification email right away. Must not block registration
  // if SMTP is down or misconfigured.
  try {
    const { account: sessionAccount } = createSessionClient(session.secret)
    const origin = process.env.NEXT_PUBLIC_APP_URL ?? 'https://mybestconsultant.fr'
    await sessionAccount.createVerification(`${origin}/verify-email/confirm`)
  } catch (err) {
    // L'inscription continue (l'email se redemande depuis /verify-email), mais l'échec est journalisé : sans SMTP sur le
    // serveur Appwrite (« general_smtp_disabled »), ou avec un NEXT_PUBLIC_APP_URL dont l'hôte n'est pas une plateforme Web
    // du projet (« general_argument_invalid »), aucun email de vérification ne part.
    console.error('[auth] email de vérification non envoyé à l’inscription :', err instanceof AppwriteException ? `${err.type} — ${err.message}` : err instanceof Error ? err.message : err)
  }

  return { session, role: params.role }
}
