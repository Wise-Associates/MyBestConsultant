import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { batchByLength } from './repo'
import { acceptedTerms, type PlanOffer } from '@/lib/plan-offers'
import { loadOffers } from '@/lib/plan-offers-store'
import { entitlementsOf, isOnTrial } from '@mbc/core/plans'
import { listOrganisationSettings } from '@mbc/core/appwrite/tenant-details'
import type { OrganisationSettings } from '@mbc/core/organisation-settings'
import { accessClock } from '@/lib/trial-policy'
import { aoRefusal, PLATFORM_NAME, PLATFORM_TENANT_ID } from './tenancy'

// Boîtes de réception lues par AO Offers (collection AO_SOURCES, sans permission client) : celles de la plateforme
// (aujourd'hui ao@wise-associates.fr) et celles que chaque organisation configure, à n'importe quelle adresse
// (recrutement@…, jobs@…) : seuls le serveur, l'identifiant, le mot de passe et le dossier comptent. Le mot de passe y est chiffré (credentials.ts)
// et n'est jamais renvoyé au navigateur.

/**
 * Mot de passe d'une boîte supprimée par son organisation : effacé (illisible), boîte désactivée et masquée. Le document
 * est gardé : ses e-mails et offres restent rattachés à l'organisation jusqu'à leur purge (365 jours).
 */
export const ERASED_PASSWORD = 'erased'

export interface AoSource {
  $id: string
  tenantId: string
  label: string
  /** Nom d'hôte du serveur IMAP (port 993, TLS) ; vérifié à chaque connexion (imap-host.ts). */
  host: string
  username: string
  /** Mot de passe chiffré, lié à cette boîte (credentials.ts). */
  passwordSealed: string
  /** Dossier lu, en lecture seule (INBOX par défaut). */
  mailbox: string
  enabled: boolean
  /** Domaines de l'organisation : ses adresses transfèrent les AO, elles n'en sont jamais l'origine (origin.ts). */
  ownDomains: string[]
  lastSyncAt: string | null
  /** Dernière erreur de lecture de la boîte ('' si la dernière lecture a réussi). */
  lastError: string
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function docToAoSource(d: Models.Document): AoSource {
  const doc = d as Models.Document & Record<string, unknown>
  return {
    $id: d.$id,
    tenantId: str(doc.tenantId),
    label: str(doc.label),
    host: str(doc.host),
    username: str(doc.username),
    passwordSealed: str(doc.passwordSealed),
    mailbox: str(doc.mailbox) || 'INBOX',
    enabled: doc.enabled === true,
    ownDomains: Array.isArray(doc.ownDomains) ? (doc.ownDomains as string[]) : [],
    lastSyncAt: str(doc.lastSyncAt) || null,
    lastError: str(doc.lastError),
  }
}

/**
 * Boîtes actives, de toutes les organisations ou d'une seule ; les moins récemment tentées d'abord (jamais lues en
 * tête) : chaque passage reprend là où le précédent s'est arrêté.
 */
export async function listEnabledSources(tenantId?: string): Promise<AoSource[]> {
  const { databases } = createAdminClient()
  const sources: AoSource[] = []
  let cursor: string | null = null
  for (;;) {
    const res: Models.DocumentList<Models.Document> = await databases.listDocuments(DB_ID, COLLECTIONS.AO_SOURCES, [
      Query.equal('enabled', true),
      ...(tenantId ? [Query.equal('tenantId', tenantId)] : []),
      Query.orderAsc('lastSyncAt'),
      Query.orderAsc('$id'),
      Query.limit(100),
      ...(cursor ? [Query.cursorAfter(cursor)] : []),
    ])
    sources.push(...res.documents.map(docToAoSource))
    if (res.documents.length < 100) return sources
    cursor = res.documents[res.documents.length - 1].$id
  }
}

/** Toutes les boîtes d'une organisation, actives ou non (leurs e-mails et offres restent consultables). */
export async function listSources(tenantId: string): Promise<AoSource[]> {
  const { databases } = createAdminClient()
  const sources: AoSource[] = []
  let cursor: string | null = null
  // Toutes les pages : les boîtes supprimées (gardées, voir ERASED_PASSWORD) ne doivent pas masquer les plus récentes.
  for (;;) {
    const res: Models.DocumentList<Models.Document> = await databases.listDocuments(DB_ID, COLLECTIONS.AO_SOURCES, [
      Query.equal('tenantId', tenantId), Query.orderAsc('$createdAt'), Query.orderAsc('$id'), Query.limit(100),
      ...(cursor ? [Query.cursorAfter(cursor)] : []),
    ])
    sources.push(...res.documents.map(docToAoSource))
    if (res.documents.length < 100) return sources
    cursor = res.documents[res.documents.length - 1].$id
  }
}

export const isErased = (source: Pick<AoSource, 'passwordSealed'>) => source.passwordSealed === ERASED_PASSWORD

export async function createAoSource(id: string, data: Omit<AoSource, '$id' | 'lastSyncAt'>): Promise<AoSource> {
  const { databases } = createAdminClient()
  return docToAoSource(await databases.createDocument(DB_ID, COLLECTIONS.AO_SOURCES, id, data))
}

export async function updateAoSource(id: string, patch: Partial<Omit<AoSource, '$id' | 'tenantId'>>): Promise<AoSource> {
  const { databases } = createAdminClient()
  return docToAoSource(await databases.updateDocument(DB_ID, COLLECTIONS.AO_SOURCES, id, patch))
}

/** Boîte par identifiant ; null si elle n'existe pas (toute autre erreur est remontée). */
export async function getAoSource(id: string): Promise<AoSource | null> {
  const { databases } = createAdminClient()
  try {
    return docToAoSource(await databases.getDocument(DB_ID, COLLECTIONS.AO_SOURCES, id))
  } catch (err) {
    if ((err as { code?: number }).code === 404) return null
    throw err
  }
}

/** Tentative de lecture d'une boîte (début de la tentative) et son résultat (affichés à l'organisation et à l'admin). */
export async function recordSourceSync(id: string, result: { at: Date; error: string }): Promise<void> {
  const { databases } = createAdminClient()
  await databases.updateDocument(DB_ID, COLLECTIONS.AO_SOURCES, id, { lastSyncAt: result.at.toISOString(), lastError: result.error.slice(0, 1000) })
}

/** Raison pour laquelle une boîte n'est pas lue (abonnement inactif…), sans changer la date de sa dernière lecture. */
export async function recordSourceError(id: string, error: string): Promise<void> {
  const { databases } = createAdminClient()
  await databases.updateDocument(DB_ID, COLLECTIONS.AO_SOURCES, id, { lastError: error.slice(0, 1000) })
}

/** Organisation qui lit une ou plusieurs boîtes. */
export interface AoOrganization {
  tenantId: string
  name: string
  /** Abonnement actif et formule qui comprend le suivi des appels d'offres (ou plateforme) : ses boîtes sont lues (tenancy.ts : aoRefusal). */
  entitled: boolean
}

/** Organisations (nom, droit de lecture) ; une organisation supprimée n'apparaît pas. */
export async function loadOrganizations(tenantIds: string[]): Promise<Map<string, AoOrganization>> {
  const { databases } = createAdminClient()
  const orgs = new Map<string, AoOrganization>()
  const clock = accessClock()
  // Durées d'essai choisies par l'admin (ADR 0092) : illisibles, les organisations à l'essai sont tenues pour non abonnées
  // pendant ce passage, comme les offres sur mesure plus bas ; les autres sont lues normalement.
  let settings: Map<string, OrganisationSettings> | null = new Map()
  if (clock.trialEnforcedSince) {
    settings = await listOrganisationSettings().catch(err => {
      console.error('AO: durées d\'essai illisibles, boîtes des organisations à l\'essai non lues', err instanceof Error ? err.message : String(err))
      return null
    })
  }
  if (tenantIds.includes(PLATFORM_TENANT_ID)) orgs.set(PLATFORM_TENANT_ID, { tenantId: PLATFORM_TENANT_ID, name: PLATFORM_NAME, entitled: true })
  for (const batch of batchByLength([...new Set(tenantIds.filter(id => id && id !== PLATFORM_TENANT_ID))])) {
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.TENANTS, [Query.equal('$id', batch), Query.limit(batch.length)])
    // Formule « custom » : droits de l'offre sur mesure acceptée (ADR 0034), comme loadTenantAccess. Offres illisibles :
    // seules les organisations « custom » du lot sont tenues pour non abonnées (jamais des droits devinés), les autres
    // sont lues normalement.
    const custom = res.documents.filter(doc => doc.plan === 'custom').map(doc => doc.$id)
    let offers: Map<string, PlanOffer> | null
    try {
      offers = await loadOffers(custom)
    } catch (err) {
      console.error('AO: offres sur mesure illisibles, boîtes des organisations « custom » non lues', err instanceof Error ? err.message : String(err))
      offers = null
    }
    for (const doc of res.documents) {
      const unreadable = (doc.plan === 'custom' && offers === null) || (settings === null && isOnTrial(doc))
      const entitlements = entitlementsOf({ ...doc, trialMonths: settings?.get(doc.$id)?.trialMonths ?? null }, acceptedTerms(offers?.get(doc.$id) ?? null), clock)
      orgs.set(doc.$id, { tenantId: doc.$id, name: str(doc.name), entitled: !unreadable && aoRefusal(doc.$id, str(doc.subscriptionStatus), entitlements) === null })
    }
  }
  return orgs
}
