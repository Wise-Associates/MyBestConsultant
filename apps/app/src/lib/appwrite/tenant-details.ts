import { AppwriteException, Query } from 'node-appwrite'
import { organisationSettingsOf, type OrganisationSettings } from '@/lib/organisation-settings'
import { parseSiret } from '@/lib/signup-organisation'
import { createAdminClient } from './client'
import { DB_ID, COLLECTIONS } from './config'
import { listAllDocuments } from './list-all'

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

export interface TenantDetails extends OrganisationSettings {
  siret: string
  /** Suspendue depuis l'admin (premier temps de la suppression, ADR 0073) ; null sinon. */
  suspendedAt: string | null
  /** `tenants.subscriptionStatus` avant la suspension, remis à la réactivation. */
  statusBeforeSuspension: string
  /** Comptes désactivés par la suspension (réactivés à la réactivation ; pas ceux qui l'étaient déjà). */
  suspendedAuthIds: string[]
}

const EMPTY_DETAILS: TenantDetails = { siret: '', suspendedAt: null, statusBeforeSuspension: '', suspendedAuthIds: [], ...organisationSettingsOf({}) }

/** Données légales et état de suspension de l'organisation ; absentes ou collection non configurée : valeurs vides. */
export async function readTenantDetails(tenantId: string): Promise<TenantDetails> {
  if (!isTenantDetailsConfigured()) return EMPTY_DETAILS
  try {
    const d = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANT_DETAILS, tenantId)
    return {
      siret: typeof d.siret === 'string' ? d.siret : '',
      suspendedAt: typeof d.suspendedAt === 'string' && d.suspendedAt ? d.suspendedAt : null,
      statusBeforeSuspension: typeof d.statusBeforeSuspension === 'string' ? d.statusBeforeSuspension : '',
      suspendedAuthIds: Array.isArray(d.suspendedAuthIds) ? d.suspendedAuthIds.filter((x): x is string => typeof x === 'string') : [],
      ...organisationSettingsOf(d),
    }
  } catch (err) {
    // Document absent seulement : une collection introuvable (variable fausse) est une panne, pas « non suspendue ».
    if (err instanceof AppwriteException && err.type === 'document_not_found') return EMPTY_DETAILS
    throw err
  }
}

/**
 * Écrit des champs des données de l'organisation (création si absentes). **Réservée à l'admin** (vérifié par l'appelant :
 * modification du SIRET, suspension, réglages) ; l'inscription passe par createTenantSiret, création seulement.
 */
export async function adminWriteTenantDetails(tenantId: string, patch: Partial<{ siret: string; suspendedAt: string | null; statusBeforeSuspension: string; suspendedAuthIds: string[] } & OrganisationSettings>): Promise<void> {
  if (!isTenantDetailsConfigured()) throw new Error('APPWRITE_COLLECTION_TENANT_DETAILS absente : données de l\'organisation non enregistrables')
  if (patch.siret !== undefined && patch.siret !== '') {
    const parsed = parseSiret(patch.siret)
    if ('error' in parsed) throw new Error(parsed.error)
    patch = { ...patch, siret: parsed.siret }
  }
  const { databases } = createAdminClient()
  try {
    await databases.updateDocument(DB_ID, COLLECTIONS.TENANT_DETAILS, tenantId, patch)
  } catch (err) {
    if (!(err instanceof AppwriteException && err.code === 404)) throw err
    await databases.createDocument(DB_ID, COLLECTIONS.TENANT_DETAILS, tenantId, patch)
  }
}

/** Organisations suspendues depuis l'admin (liste de l'admin) ; collection non configurée : aucune. */
export async function listSuspendedTenantIds(): Promise<Set<string>> {
  if (!isTenantDetailsConfigured()) return new Set()
  const { databases } = createAdminClient()
  const docs = await listAllDocuments(databases, DB_ID, COLLECTIONS.TENANT_DETAILS, [Query.isNotNull('suspendedAt'), Query.select(['$id'])])
  return new Set(docs.map(d => d.$id))
}

/**
 * Réglages des organisations (liste de l'admin) ; absente : aucun réglage. Documents lus en entier, sans Query.select : sur
 * un projet dont la structure n'a pas encore un réglage (schema:push), Appwrite refuserait la requête et la liste ne
 * s'afficherait plus.
 */
export async function listOrganisationSettings(): Promise<Map<string, OrganisationSettings>> {
  if (!isTenantDetailsConfigured()) return new Map()
  const { databases } = createAdminClient()
  const docs = await listAllDocuments(databases, DB_ID, COLLECTIONS.TENANT_DETAILS, [])
  return new Map(docs.map(d => [d.$id, organisationSettingsOf(d)]))
}
