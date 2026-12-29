import 'server-only'
import { AppwriteException, Query } from 'node-appwrite'
import { z } from 'zod'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { signalMatching } from '@mbc/core/matching-signal'
import { recordAudit } from './audit-store'
import type { UserDeletionFacts } from './deletion-guards'

// Comptes vus par l'admin (ADR 0073) : modification du nom, du téléphone et de l'e-mail, faits pour les garde-fous de
// la suppression (deletion-guards.ts). Pas de changement de rôle :
// passer de candidat à recruteur changerait l'existence d'une organisation (ADR 0072) — un nouveau compte s'impose.
// Chaque fonction reçoit l'admin déjà vérifié (requireAdmin) par l'action qui l'appelle.

const AccountInput = z.object({
  firstName: z.string().trim().min(1, 'Prénom requis.').max(100),
  lastName: z.string().trim().max(100),
  phone: z.string().trim().max(30),
  email: z.string().trim().toLowerCase().pipe(z.email('E-mail invalide.').max(320)),
})

/**
 * Nom, téléphone et e-mail d'un compte : compte de connexion (nom, e-mail) puis fiche. Un e-mail changé n'est plus vérifié
 * (la vérification portait sur l'ancienne adresse). Journal : noms des champs changés seulement.
 */
export async function updateAccount(adminId: string, authId: string, input: unknown): Promise<{ error?: string }> {
  const parsed = AccountInput.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Saisie invalide.' }
  const v = parsed.data
  const { databases, users } = createAdminClient()
  let auth
  try {
    auth = await users.get(authId)
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 404) return { error: 'Compte introuvable.' }
    throw err
  }
  const profile = (await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('userId', authId), Query.limit(1)])).documents[0]
  const changed = new Set<string>()
  try {
    // E-mail d'abord : il peut être refusé (adresse prise), et rien d'autre ne doit avoir changé alors. La vérification
    // est retirée AVANT le changement : une panne entre les deux ne laisse jamais la nouvelle adresse « vérifiée »
    // (un nouvel essai ne verrait plus de changement d'adresse) ; adresse refusée, elle est remise.
    if (auth.email.toLowerCase() !== v.email) {
      if (auth.emailVerification) await users.updateEmailVerification(authId, false)
      try {
        await users.updateEmail(authId, v.email)
      } catch (err) {
        if (auth.emailVerification) {
          await users.updateEmailVerification(authId, true).catch(e => console.error('[admin comptes] vérification de l\'adresse non remise après un refus', authId, e instanceof Error ? e.message : String(e)))
        }
        if (err instanceof AppwriteException && err.code === 409) return { error: 'Cette adresse est déjà utilisée par un autre compte.' }
        throw err
      }
      changed.add('email')
    }
    const fullName = `${v.firstName} ${v.lastName}`.trim()
    if (auth.name !== fullName) {
      await users.updateName(authId, fullName)
      changed.add('nom')
    }
    if (profile) {
      const patch: Record<string, unknown> = {}
      if (profile.firstName !== v.firstName) { patch.firstName = v.firstName; changed.add('nom') }
      if ((profile.lastName ?? '') !== v.lastName) { patch.lastName = v.lastName; changed.add('nom') }
      if ((profile.email ?? '') !== v.email) { patch.email = v.email; changed.add('email') }
      if ((profile.phone ?? '') !== v.phone) { patch.phone = v.phone || null; changed.add('telephone') }
      if (Object.keys(patch).length) {
        await databases.updateDocument(DB_ID, COLLECTIONS.USERS, profile.$id, patch)
        // Le nom du candidat est retiré des textes donnés au moteur de matching : corrigé, ils changent.
        if (profile.role === 'candidate') signalMatching('cvs', profile.$id, 'saved')
      }
    }
  } finally {
    // Ce qui a été écrit est noté, même si une écriture suivante a échoué (champs seulement, jamais leurs valeurs).
    if (changed.size) await recordAudit({ action: 'compte.modifier', entityType: 'compte', entityId: authId, adminId, status: 'terminée', details: { champs: [...changed] } })
  }
  return {}
}

export interface AccountDeletionFacts extends UserDeletionFacts {
  email: string
  profileId: string | null
  /** Organisation de la fiche ; vide : aucune. */
  tenantId: string
}

const notFound = (err: unknown) => err instanceof AppwriteException && err.code === 404

/** Faits sur lesquels portent les garde-fous de la suppression du compte `authId` ; null : compte introuvable. */
export async function accountDeletionFacts(adminAuthId: string, authId: string): Promise<AccountDeletionFacts | null> {
  const { databases, users } = createAdminClient()
  let auth
  try {
    auth = await users.get(authId)
  } catch (err) {
    if (notFound(err)) return null
    throw err
  }
  const profile = (await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('userId', authId), Query.limit(1)])).documents[0]
  const role = (typeof profile?.role === 'string' && profile.role) || auth.labels[0] || 'candidate'
  const owned = await databases.listDocuments(DB_ID, COLLECTIONS.TENANTS, [Query.equal('recruiterId', authId), Query.select(['$id', 'name']), Query.limit(25)])
  return {
    authId, role, active: auth.status, isSelf: authId === adminAuthId,
    otherActiveAdmins: role === 'admin' ? await countOtherActiveAdmins(authId) : 0,
    ownedTenants: owned.documents.map(t => ({ id: t.$id, name: typeof t.name === 'string' && t.name ? t.name : t.$id })),
    email: auth.email, profileId: profile?.$id ?? null, tenantId: typeof profile?.tenantId === 'string' ? profile.tenantId : '',
  }
}

/** Comptes admin actifs autres que `authId` : fiches de rôle admin dont le compte de connexion n'est pas désactivé. */
async function countOtherActiveAdmins(authId: string): Promise<number> {
  const { databases, users } = createAdminClient()
  const admins = await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('role', 'admin'), Query.select(['userId']), Query.limit(100)])
  const ids = admins.documents.map(d => d.userId).filter((id): id is string => typeof id === 'string' && id !== '' && id !== authId)
  const active = await Promise.all(ids.map(id => users.get(id).then(u => u.status, (err: unknown) => {
    if (notFound(err)) return false
    throw err
  })))
  return active.filter(Boolean).length
}

/**
 * Nom de l'organisation suspendue du compte, ou null : réactiver un seul compte d'une organisation suspendue le laisserait
 * entrer pendant la suspension (la réactivation de l'organisation réactive ses comptes).
 */
export async function suspendedOrganisationOf(authId: string): Promise<string | null> {
  const { databases } = createAdminClient()
  const profile = (await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('userId', authId), Query.limit(1)])).documents[0]
  const tenantId = typeof profile?.tenantId === 'string' ? profile.tenantId : ''
  if (!tenantId || !(await readTenantDetails(tenantId)).suspendedAt) return null
  const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId).catch((err: unknown) => {
    if (notFound(err)) return null
    throw err
  })
  return tenant && typeof tenant.name === 'string' && tenant.name ? tenant.name : tenantId
}
