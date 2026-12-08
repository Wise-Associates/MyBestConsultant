import 'server-only'
import { Query } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { loadOfferViewer } from '@/lib/offer-viewer'
import type { OwnerNames, VivierViewer } from '@/lib/vivier-access'
import type { UserProfile } from '@mbc/core/types'

// Viviers partagés par l'organisation (ADR 0066) : droits du recruteur connecté et noms de ceux qui ont importé les CV
// (« Vivier de Prénom Nom »), lus sur le serveur.

/** Droits du recruteur connecté sur les CV des viviers (canChangeVivierCv). Rôle relu dans l'organisation, fermé par défaut. */
export async function loadVivierViewer(user: Pick<UserProfile, '$id' | 'userId' | 'tenantId' | 'role'>): Promise<VivierViewer> {
  const managesOrganisation = user.role === 'admin' || (await loadOfferViewer(user)).seesAllOffers
  return { profileId: user.$id, managesOrganisation }
}

/**
 * Prénom et nom des recruteurs `profileIds` (users.$id). Les noms sont un plus : illisibles, l'erreur est journalisée et
 * la page affiche « Vivier d'un collègue » (null, vivierOwnerLabel), jamais « ancien recruteur » à tort.
 */
export async function loadOwnerNames(profileIds: string[]): Promise<OwnerNames> {
  try {
    const { databases } = createAdminClient()
    const users = await listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', profileIds, [Query.select(['$id', 'firstName', 'lastName'])])
    return Object.fromEntries(users.map(u => [u.$id, `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim()]))
  } catch (err) {
    console.error('[vivier] noms des recruteurs illisibles', err instanceof Error ? err.message : String(err))
    return null
  }
}
