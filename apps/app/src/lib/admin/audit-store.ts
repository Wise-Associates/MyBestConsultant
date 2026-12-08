import 'server-only'
import { ID, Query } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'

// Journal des actions de l'admin sur les organisations et les comptes (ADR 0073) : qui, quoi, quand. Ni nom, ni e-mail,
// ni texte d'erreur : des identifiants Appwrite (pseudonymes), des noms de champs et des nombres — il doit survivre à la
// suppression qu'il prouve (demande d'effacement RGPD). Aucune permission client.

export type AuditAction =
  | 'organisation.modifier' | 'organisation.transferer' | 'organisation.suspendre' | 'organisation.reactiver' | 'organisation.supprimer'
  | 'compte.modifier' | 'compte.supprimer'
export type AuditStatus = 'en cours' | 'terminée' | 'échec'

export interface AuditEntry {
  id: string
  action: AuditAction
  entityType: 'organisation' | 'compte'
  entityId: string
  adminId: string
  status: AuditStatus
  details: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

/** Vide : aucune suppression définitive (elle ne laisserait aucune trace). */
export const isAdminAuditConfigured = () => !!COLLECTIONS.ADMIN_AUDIT

const MAX_DETAILS = 5000
const serialize = (details: Record<string, unknown>) => {
  const text = JSON.stringify(details)
  return text.length <= MAX_DETAILS ? text : JSON.stringify({ tronque: true, cles: Object.keys(details) })
}

/** Écrit une entrée ; lève si l'écriture échoue (l'appelant décide : une suppression ne commence pas sans elle). */
export async function writeAudit(entry: { action: AuditAction; entityType: AuditEntry['entityType']; entityId: string; adminId: string; status: AuditStatus; details?: Record<string, unknown> }): Promise<string> {
  const doc = await createAdminClient().databases.createDocument(DB_ID, COLLECTIONS.ADMIN_AUDIT, ID.unique(), {
    action: entry.action, entityType: entry.entityType, entityId: entry.entityId, adminId: entry.adminId,
    status: entry.status, details: serialize(entry.details ?? {}),
  })
  return doc.$id
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Entrée pour une action de l'admin qui ne l'exige pas (modification, transfert, suspension, réactivation) : jamais
 * bloquante, l'action déjà appliquée ne doit pas passer pour ratée. Journal non configuré : rien (seules les suppressions
 * définitives l'exigent) ; écriture impossible : signalée dans les journaux du serveur. Rend l'identifiant, ou null.
 */
export async function recordAudit(entry: Parameters<typeof writeAudit>[0]): Promise<string | null> {
  if (!isAdminAuditConfigured()) return null
  try {
    return await writeAudit(entry)
  } catch (err) {
    console.error('[admin journal] entrée non écrite', entry.action, entry.entityId, errorText(err))
    return null
  }
}

/**
 * Clôt une entrée (`details` remplacent les précédents : passer les détails complets). Jamais bloquante : l'action est
 * déjà faite ou déjà ratée, l'échec de cette écriture ne doit pas changer ce que voit l'admin ; signalé dans les journaux
 * du serveur (l'entrée reste « en cours »).
 */
export async function closeAudit(id: string | null, status: AuditStatus, details: Record<string, unknown>): Promise<void> {
  if (!id) return
  try {
    await createAdminClient().databases.updateDocument(DB_ID, COLLECTIONS.ADMIN_AUDIT, id, { status, details: serialize(details) })
  } catch (err) {
    console.error('[admin journal] entrée non close, restée « en cours »', id, status, errorText(err))
  }
}

/** Dernières entrées, les plus récentes d'abord ; `entityId` : celles d'une organisation ou d'un compte. */
export async function listAudit({ entityId, limit = 50 }: { entityId?: string; limit?: number } = {}): Promise<AuditEntry[]> {
  const res = await createAdminClient().databases.listDocuments(DB_ID, COLLECTIONS.ADMIN_AUDIT, [
    ...(entityId ? [Query.equal('entityId', entityId)] : []), Query.orderDesc('$createdAt'), Query.limit(Math.min(Math.max(limit, 1), 100)),
  ])
  return res.documents.map(d => {
    let details: Record<string, unknown> = {}
    try { details = JSON.parse(String(d.details ?? '{}')) } catch { details = { illisible: true } } // entrée abîmée : affichée comme telle
    return {
      id: d.$id, action: d.action as AuditAction, entityType: d.entityType as AuditEntry['entityType'], entityId: String(d.entityId),
      adminId: String(d.adminId), status: d.status as AuditStatus, details, createdAt: d.$createdAt, updatedAt: d.$updatedAt,
    }
  })
}

/** Suppression définitive de l'organisation commencée et pas finie (entrée « en cours ») ; null : aucune. */
export async function pendingOrgDeletion(tenantId: string): Promise<AuditEntry | null> {
  if (!isAdminAuditConfigured()) return null
  const res = await createAdminClient().databases.listDocuments(DB_ID, COLLECTIONS.ADMIN_AUDIT, [
    Query.equal('entityId', tenantId), Query.equal('action', 'organisation.supprimer'), Query.equal('status', 'en cours'), Query.orderDesc('$createdAt'), Query.limit(1),
  ])
  const d = res.documents[0]
  if (!d) return null
  let details: Record<string, unknown> = {}
  try { details = JSON.parse(String(d.details ?? '{}')) } catch { details = { illisible: true } } // entrée abîmée : reprise quand même
  return {
    id: d.$id, action: 'organisation.supprimer', entityType: 'organisation', entityId: tenantId, adminId: String(d.adminId),
    status: 'en cours', details, createdAt: d.$createdAt, updatedAt: d.$updatedAt,
  }
}
