'use server'

import { AppwriteException } from 'node-appwrite'
import { revalidatePath } from 'next/cache'
import { createUserAccountAndProfile, requireAdmin } from '@mbc/core/appwrite/auth'
import { isTenantDetailsConfigured } from '@mbc/core/appwrite/tenant-details'
import { parseRecruiterOrganisation } from '@mbc/core/signup-organisation'

const field = (formData: FormData, key: string) => {
  const v = formData.get(key)
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * Organisation et compte de son propriétaire, créés par l'admin. Même chemin que l'inscription d'un recruteur (ADR 0072) :
 * nom validé, SIRET facultatif, slug unique, rôle posé sur le compte, tout retiré si une étape échoue. (Avant le
 * 2026-12-09 : slug refusé s'il était pris, compte sans rôle et fiche écrite avec un attribut inconnu, qui échouait après
 * la création de l'organisation.)
 */
export async function createTenant(formData: FormData): Promise<{ error?: string }> {
  await requireAdmin()
  const email = field(formData, 'email')
  const firstName = field(formData, 'firstName')
  const lastName = field(formData, 'lastName')
  const password = field(formData, 'password')
  if (!email || !firstName || !lastName || !password) return { error: 'Tous les champs sont requis (SIRET excepté).' }
  if (password.length < 8) return { error: 'Le mot de passe doit faire au moins 8 caractères.' }
  const org = parseRecruiterOrganisation({ companyName: field(formData, 'name'), siret: field(formData, 'siret') })
  if ('error' in org) return { error: org.error }
  if (org.siret && !isTenantDetailsConfigured()) return { error: 'SIRET indisponible : APPWRITE_COLLECTION_TENANT_DETAILS n’est pas configurée. Laissez le champ vide.' }
  try {
    await createUserAccountAndProfile({ email, password, firstName, lastName, role: 'recruiter', companyName: org.name, siret: org.siret || undefined })
    revalidatePath('/admin/tenants')
    return {}
  } catch (e) {
    if (e instanceof AppwriteException && e.code === 409) return { error: `L'email ${email} est déjà utilisé.` }
    if (e instanceof AppwriteException && e.code === 400) return { error: e.message }
    console.error('[admin organisations] création en échec', e instanceof Error ? e.message : String(e))
    return { error: 'Création impossible. Réessayez.' }
  }
}
