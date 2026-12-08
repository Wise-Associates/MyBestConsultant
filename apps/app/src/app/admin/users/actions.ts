'use server'

import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { Query } from 'node-appwrite'
import { getCurrentUser, createUserAccountAndProfile } from '@mbc/core/appwrite/auth'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { accountDeletionFacts, suspendedOrganisationOf, updateAccount } from '@/lib/admin/account-admin'
import { deleteAccountCascade } from '@/lib/admin/account-deletion'
import { closeAudit, isAdminAuditConfigured, writeAudit } from '@/lib/admin/audit-store'
import { confirmationMatches } from '@/lib/admin/confirmation'
import { userDeletionBlockers } from '@/lib/admin/deletion-guards'
import { revalidatePath } from 'next/cache'
import type { UserRole } from '@mbc/core/types'
import { parseRecruiterOrganisation, roleHasOrganisation } from '@mbc/core/signup-organisation'

async function requireAdmin() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'admin') throw new Error('Non autorisé')
  return user
}

export interface AdminUserRow {
  authId: string
  profileId: string | null
  firstName: string
  lastName: string
  email: string
  phone: string
  role: UserRole
  tenantId: string | null
  companyName: string | null
  status: boolean
  createdAt: string
}

export async function listAllUsers(): Promise<{ users: AdminUserRow[]; tenants: Record<string, string>; error?: string }> {
  try {
    await requireAdmin()
    const { databases, users } = createAdminClient()

    const [authRes, profileRes, tenantsRes] = await Promise.all([
      users.list([Query.limit(500)]),
      databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.limit(500)]),
      databases.listDocuments(DB_ID, COLLECTIONS.TENANTS, [Query.limit(200)]),
    ])

    const profileByAuthId = new Map(profileRes.documents.map(d => [d.userId as string, d]))
    const tenants: Record<string, string> = {}
    for (const t of tenantsRes.documents) tenants[t.$id] = t.name as string

    const rows: AdminUserRow[] = authRes.users.map(u => {
      const profile = profileByAuthId.get(u.$id)
      const [nameFirst, ...nameRest] = u.name.split(' ')
      const role = ((profile?.role as UserRole) ?? (u.labels[0] as UserRole) ?? 'candidate')
      const tenantId = (profile?.tenantId as string) || null
      return {
        authId: u.$id,
        profileId: profile?.$id ?? null,
        firstName: (profile?.firstName as string) ?? nameFirst ?? '',
        lastName: (profile?.lastName as string) ?? nameRest.join(' '),
        email: (profile?.email as string) || u.email,
        phone: (profile?.phone as string) || '',
        role,
        tenantId,
        companyName: (profile?.companyName as string) || (tenantId ? tenants[tenantId] ?? null : null),
        status: u.status,
        createdAt: u.registration,
      }
    })

    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    return { users: rows, tenants }
  } catch (e) {
    return { users: [], tenants: {}, error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

export async function createUserManually(params: {
  email: string
  password: string
  firstName: string
  lastName: string
  role: UserRole
  companyName?: string
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    await requireAdmin()
    if (!params.email.trim() || !params.password || params.password.length < 8) {
      return { error: 'Email requis et mot de passe d\'au moins 8 caractères' }
    }
    // Nom d'organisation facultatif ici (sans lui, l'organisation est créée au nom de la personne à sa première connexion),
    // mais validé comme à l'inscription quand il est donné (ADR 0072).
    let companyName: string | undefined
    if (roleHasOrganisation(params.role) && params.companyName?.trim()) {
      const org = parseRecruiterOrganisation({ companyName: params.companyName, siret: '' })
      if ('error' in org) return { error: org.error }
      companyName = org.name
    }
    // Champs explicites : l'argument d'une Server Action arrive tel que le client l'envoie (aucun SIRET par ce chemin).
    await createUserAccountAndProfile({
      email: params.email, password: params.password, firstName: params.firstName, lastName: params.lastName, role: params.role, companyName,
    })
    revalidatePath('/admin/users')
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

export async function toggleUserStatus(authId: string, active: boolean): Promise<{ ok?: boolean; error?: string }> {
  try {
    const admin = await requireAdmin()
    if (!isDocumentId(authId)) return { error: 'Compte introuvable.' }
    if (admin.userId === authId) return { error: 'Vous ne pouvez pas désactiver votre propre compte' }
    if (active) {
      const suspended = await suspendedOrganisationOf(authId)
      if (suspended) return { error: `L’organisation « ${suspended} » est suspendue : réactivez-la (elle réactive ses comptes).` }
    }
    const { users } = createAdminClient()
    await users.updateStatus(authId, active)
    revalidatePath('/admin/users')
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

const AUDIT_MISSING = 'Journal des suppressions non configuré (APPWRITE_COLLECTION_ADMIN_AUDIT) : aucune suppression définitive sans lui.'

/** Raisons qui empêchent de supprimer ce compte (vide : il peut l'être), lues avant d'ouvrir la confirmation. */
export async function checkUserDeletion(authId: string): Promise<{ blockers?: string[]; email?: string; error?: string }> {
  try {
    const admin = await requireAdmin()
    if (!isDocumentId(authId)) return { error: 'Compte introuvable.' }
    const facts = await accountDeletionFacts(admin.userId, authId)
    if (!facts) return { error: 'Compte introuvable.' }
    const blockers = userDeletionBlockers(facts)
    if (!isAdminAuditConfigured()) blockers.push(AUDIT_MISSING)
    return { blockers, email: facts.email }
  } catch (e) {
    console.error('[admin comptes] vérification de la suppression en échec', e instanceof Error ? e.message : String(e))
    return { error: 'Vérification impossible. Réessayez.' }
  }
}

/**
 * Suppression définitive d'un compte (second temps, ADR 0073) : compte désactivé d'abord, ni le sien, ni le dernier admin
 * actif, ni le propriétaire d'une organisation ; e-mail du compte tapé pour confirmer ; journal « en cours » puis
 * « terminée » / « échec ». La fiche est retrouvée par le serveur (jamais un identifiant envoyé par le navigateur).
 */
export async function deleteUserAccount(authId: string, confirmation: string): Promise<{ ok?: boolean; warning?: string; error?: string }> {
  let auditId: string | null = null
  try {
    const admin = await requireAdmin()
    if (!isDocumentId(authId) || typeof confirmation !== 'string') return { error: 'Compte introuvable.' }
    if (!isAdminAuditConfigured()) return { error: AUDIT_MISSING }
    const facts = await accountDeletionFacts(admin.userId, authId)
    if (!facts) return { error: 'Compte introuvable.' }
    const blockers = userDeletionBlockers(facts)
    if (blockers.length) return { error: blockers.join(' ') }
    if (!confirmationMatches(confirmation, facts.email)) return { error: 'Tapez l’adresse e-mail du compte pour confirmer.' }
    const details = { role: facts.role }
    // Écrite avant toute suppression, et obligatoire : sans elle, rien n'est supprimé.
    auditId = await writeAudit({ action: 'compte.supprimer', entityType: 'compte', entityId: authId, adminId: admin.userId, status: 'en cours', details })
    const res = await deleteAccountCascade(authId, facts.profileId, facts.tenantId)
    // Clôture jamais bloquante : un compte supprimé ne doit pas être annoncé comme non supprimé. Des restes : « échec »,
    // l'entrée ne prouve pas un effacement complet.
    await closeAudit(auditId, res.error || res.leftovers.length ? 'échec' : 'terminée', { ...details, restes: res.leftovers })
    revalidatePath('/admin/users')
    if (res.error) return { error: res.error }
    return res.leftovers.length
      ? { ok: true, warning: `Compte supprimé, mais des données restent (${res.leftovers.join(', ')}) : à supprimer à la main, voir les journaux du serveur.` }
      : { ok: true }
  } catch (e) {
    console.error('[admin comptes] suppression en échec', e instanceof Error ? e.message : String(e))
    await closeAudit(auditId, 'échec', { etape: 'inattendue' })
    return { error: 'Suppression interrompue par une erreur. Rechargez la page avant de réessayer.' }
  }
}

/** Nom, téléphone et e-mail d'un compte (account-admin.ts). */
export async function updateUserAccount(authId: string, input: unknown): Promise<{ ok?: boolean; error?: string }> {
  try {
    const admin = await requireAdmin()
    if (!isDocumentId(authId)) return { error: 'Compte introuvable.' }
    const res = await updateAccount(admin.userId, authId, input)
    if (res.error) return res
    revalidatePath('/admin/users')
    return { ok: true }
  } catch (e) {
    console.error('[admin comptes] modification en échec', e instanceof Error ? e.message : String(e))
    return { error: 'Modification impossible. Réessayez.' }
  }
}
