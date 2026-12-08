'use server'

import { revalidatePath } from 'next/cache'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { requireAdmin } from '@mbc/core/appwrite/auth'
import { changeOrganisationSetting, reactivateOrganisation, suspendOrganisation, transferOrganisation, updateOrganisation } from '@/lib/admin/org-admin'
import { runOrgDeletion, type OrgDeletionResult } from '@/lib/admin/org-deletion'
import { settingChangeSchema } from '@mbc/core/organisation-settings'

// Actions de la fiche d'une organisation (ADR 0073). Une Server Action est un point d'entrée POST public : chacune
// vérifie l'admin elle-même et la forme des identifiants reçus avant d'appeler le module.

type Result = { ok?: true; error?: string }

async function run(tenantId: unknown, act: (adminId: string, id: string) => Promise<{ error?: string }>): Promise<Result> {
  const admin = await requireAdmin()
  if (!isDocumentId(tenantId)) return { error: 'Organisation introuvable.' }
  try {
    const res = await act(admin.userId, tenantId)
    if (res.error) return { error: res.error }
  } catch (err) {
    console.error('[admin] action sur une organisation en échec', tenantId, err instanceof Error ? err.message : String(err))
    return { error: 'L\'opération a échoué. Réessayez ; si cela persiste, le journal du serveur en donne la cause.' }
  }
  revalidatePath(`/admin/tenants/${tenantId}`)
  revalidatePath('/admin/tenants')
  return { ok: true }
}

export async function updateOrganisationAction(tenantId: unknown, input: { name: unknown; siret: unknown }): Promise<Result> {
  return run(tenantId, (adminId, id) => updateOrganisation(adminId, id, { name: input?.name, siret: input?.siret }))
}

export async function changeOrganisationSettingAction(tenantId: unknown, change: unknown): Promise<Result> {
  return run(tenantId, (adminId, id) => {
    const parsed = settingChangeSchema.safeParse(change)
    return parsed.success ? changeOrganisationSetting(adminId, id, parsed.data) : Promise.resolve({ error: 'Réglage invalide : rechargez la page.' })
  })
}

export async function transferOrganisationAction(tenantId: unknown, newOwnerAuthId: unknown): Promise<Result> {
  return run(tenantId, (adminId, id) => (isDocumentId(newOwnerAuthId) ? transferOrganisation(adminId, id, newOwnerAuthId) : Promise.resolve({ error: 'Compte introuvable.' })))
}

export async function suspendOrganisationAction(tenantId: unknown): Promise<Result> {
  return run(tenantId, suspendOrganisation)
}

export async function reactivateOrganisationAction(tenantId: unknown): Promise<Result> {
  return run(tenantId, reactivateOrganisation)
}

/**
 * Lance (`start`) ou reprend la suppression définitive (org-deletion.ts). Un appel travaille environ 40 s : la page le
 * relance tant que `done` est faux.
 */
export async function deleteOrganisationAction(tenantId: unknown, start: { selectedMemberIds: unknown; confirmation: unknown } | null): Promise<OrgDeletionResult> {
  const admin = await requireAdmin()
  if (!isDocumentId(tenantId)) return { error: 'Organisation introuvable.' }
  let parsedStart: { selectedMemberIds: string[]; confirmation: string } | null = null
  if (start !== null) {
    const ids = Array.isArray(start?.selectedMemberIds) ? start.selectedMemberIds : null
    if (!ids || ids.length > 1000 || !ids.every(isDocumentId) || typeof start.confirmation !== 'string' || start.confirmation.length > 300) {
      return { error: 'Sélection ou confirmation invalide : rechargez la page.' }
    }
    parsedStart = { selectedMemberIds: ids, confirmation: start.confirmation }
  }
  try {
    const res = await runOrgDeletion(admin.userId, tenantId, parsedStart)
    revalidatePath('/admin/tenants')
    revalidatePath('/admin/users')
    if ('done' in res && res.done) revalidatePath('/jobs')
    return res
  } catch (err) {
    console.error('[admin] suppression d\'une organisation en échec', tenantId, err instanceof Error ? err.message : String(err))
    return { error: 'Suppression impossible pour le moment. Réessayez ; si cela persiste, le journal du serveur en donne la cause.' }
  }
}
