import { AppwriteException } from 'node-appwrite'
import { parseSiret } from '@/lib/signup-organisation'
import { createAdminClient } from './client'
import { DB_ID, COLLECTIONS } from './config'

// Données légales des organisations (ADR 0072) : un document `tenant_details` de même identifiant que l'organisation,
// aucune permission client. Collection à part : `tenants` est à 16 attributs sur 16 (AGENTS.md). Serveur seulement (pas de
// marqueur « server-only » : chargé par auth.ts, lui-même lu par des scripts).

/** Vide : le SIRET n'est ni demandé à l'inscription ni enregistré. */
export const isTenantDetailsConfigured = () => !!COLLECTIONS.TENANT_DETAILS

/**
 * Crée les données légales d'une organisation tout juste créée, avec son SIRET, revérifié ici (parseSiret) quel que soit
 * l'appelant. Création seulement, jamais un remplacement : une future modification du SIRET passera par une action qui
 * vérifie l'organisation de l'appelant. Lève si le SIRET est invalide ou si l'écriture échoue.
 */
export async function createTenantSiret(tenantId: string, siret: string): Promise<void> {
  const parsed = parseSiret(siret)
  if ('error' in parsed || !parsed.siret) throw new Error('SIRET invalide : non enregistré')
  await createAdminClient().databases.createDocument(DB_ID, COLLECTIONS.TENANT_DETAILS, tenantId, { siret: parsed.siret })
}

/** Efface les données légales d'une organisation retirée (inscription annulée) ; absentes : rien à faire. */
export async function deleteTenantDetails(tenantId: string): Promise<void> {
  if (!isTenantDetailsConfigured()) return
  try {
    await createAdminClient().databases.deleteDocument(DB_ID, COLLECTIONS.TENANT_DETAILS, tenantId)
  } catch (err) {
    if (!(err instanceof AppwriteException && err.code === 404)) throw err
  }
}
