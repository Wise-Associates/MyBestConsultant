'use server'

import { revalidatePath } from 'next/cache'
import { isDocumentId } from '@/lib/ao/access'
import { requireAdmin } from '@/lib/appwrite/auth'
import { reactivateOrganisation, suspendOrganisation, transferOrganisation, updateOrganisation } from '@/lib/admin/org-admin'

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

export async function transferOrganisationAction(tenantId: unknown, newOwnerAuthId: unknown): Promise<Result> {
  return run(tenantId, (adminId, id) => (isDocumentId(newOwnerAuthId) ? transferOrganisation(adminId, id, newOwnerAuthId) : Promise.resolve({ error: 'Compte introuvable.' })))
}

export async function suspendOrganisationAction(tenantId: unknown): Promise<Result> {
  return run(tenantId, suspendOrganisation)
}

export async function reactivateOrganisationAction(tenantId: unknown): Promise<Result> {
  return run(tenantId, reactivateOrganisation)
}
