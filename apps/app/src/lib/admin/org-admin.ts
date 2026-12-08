import 'server-only'
import { AppwriteException } from 'node-appwrite'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { adminWriteTenantDetails, isTenantDetailsConfigured, readTenantDetails, type TenantDetails } from '@mbc/core/appwrite/tenant-details'
import type { SettingChange } from '@mbc/core/organisation-settings'
import { parseRecruiterOrganisation } from '@mbc/core/signup-organisation'
import { loadTeam, transferOwnership, type TeamMember } from '@/lib/team'
import { recordedSubscription } from '@/lib/stripe-subscription'
import { closeAudit, pendingOrgDeletion, recordAudit } from './audit-store'
import { ownershipTransferRefusal, statusAfterSuspension } from './deletion-guards'
import { withOrgAdminLock } from './org-deletion'

// Organisations vues par l'admin (ADR 0073) : fiche, modification (nom, SIRET), transfert de propriété, suspension et
// réactivation (premier temps de la suppression). Chaque fonction reçoit l'admin déjà vérifié (requireAdmin) par
// l'action qui l'appelle, fait ses contrôles avant la première écriture, et note ce qui a été fait dans le journal
// (recordAudit : jamais bloquant pour ces actions).

export interface OrgAdminView {
  id: string
  name: string
  slug: string
  logoUrl: string
  plan: string
  subscriptionStatus: string
  stripeSubscriptionId: string
  createdAt: string
  ownerAuthId: string
  details: TenantDetails
  members: TeamMember[]
  /** Données de l'organisation (SIRET, suspension) enregistrables : collection tenant_details configurée. */
  detailsEnabled: boolean
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Fiche de l'organisation ; null si elle n'existe pas. */
export async function loadOrgAdminView(tenantId: string): Promise<OrgAdminView | null> {
  let team: Awaited<ReturnType<typeof loadTeam>>
  try {
    team = await loadTeam(tenantId)
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 404) return null
    throw err
  }
  const t = team.tenant
  return {
    id: tenantId, name: str(t.name), slug: str(t.slug), logoUrl: str(t.logoUrl), plan: str(t.plan),
    subscriptionStatus: str(t.subscriptionStatus), stripeSubscriptionId: str(t.stripeSubscriptionId), createdAt: str(t.$createdAt),
    ownerAuthId: str(t.recruiterId), details: await readTenantDetails(tenantId), members: team.members, detailsEnabled: isTenantDetailsConfigured(),
  }
}

/** Nom (obligatoire) et SIRET (facultatif, vide = effacé) de l'organisation, validés comme à l'inscription. */
export async function updateOrganisation(adminId: string, tenantId: string, input: { name: unknown; siret: unknown }): Promise<{ error?: string }> {
  const org = parseRecruiterOrganisation({ companyName: typeof input.name === 'string' ? input.name : '', siret: typeof input.siret === 'string' ? input.siret : '' })
  if ('error' in org) return { error: org.error }
  const view = await loadOrgAdminView(tenantId)
  if (!view) return { error: 'Organisation introuvable.' }
  const siretChanged = org.siret !== view.details.siret
  if (siretChanged && !view.detailsEnabled) return { error: 'SIRET non enregistrable : APPWRITE_COLLECTION_TENANT_DETAILS absente.' }
  const changed: string[] = []
  try {
    if (org.name !== view.name) {
      await createAdminClient().databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, { name: org.name })
      changed.push('nom')
    }
    if (siretChanged) {
      await adminWriteTenantDetails(tenantId, { siret: org.siret })
      changed.push('siret')
    }
  } finally {
    // Ce qui a été écrit est noté, même si l'écriture suivante a échoué.
    if (changed.length) await recordAudit({ action: 'organisation.modifier', entityType: 'organisation', entityId: tenantId, adminId, status: 'terminée', details: { champs: changed } })
  }
  return {}
}

/**
 * Enregistre un réglage de l'organisation (organisation-settings.ts) : fiche du client d'un AO chez Apollo (crédits à nos
 * frais, sans limite par jour ; fermée : fiches gardées jusqu'à leurs 90 jours, plus affichées) ou rédactions d'AO par l'IA
 * par jour.
 */
export async function changeOrganisationSetting(adminId: string, tenantId: string, change: SettingChange): Promise<{ error?: string }> {
  if (!isTenantDetailsConfigured()) return { error: 'Réglage non enregistrable : APPWRITE_COLLECTION_TENANT_DETAILS absente.' }
  if (!(await loadOrgAdminView(tenantId))) return { error: 'Organisation introuvable.' }
  await adminWriteTenantDetails(tenantId, change)
  await recordAudit({ action: 'organisation.modifier', entityType: 'organisation', entityId: tenantId, adminId, status: 'terminée', details: { champs: Object.keys(change), ...change } })
  return {}
}

/** Transfère la propriété à un autre recruteur actif de l'organisation (team.ts), l'ancien propriétaire devenant membre. */
export async function transferOrganisation(adminId: string, tenantId: string, newOwnerAuthId: string): Promise<{ error?: string }> {
  const view = await loadOrgAdminView(tenantId)
  if (!view) return { error: 'Organisation introuvable.' }
  const target = view.members.find(m => m.userId === newOwnerAuthId)
  const refusal = ownershipTransferRefusal(
    target ? { role: 'recruiter', tenantId, active: target.status === 'active', authId: target.userId } : null,
    { id: tenantId, ownerAuthId: view.ownerAuthId },
  )
  if (refusal) return { error: refusal }
  const res = await transferOwnership({ tenantId, userId: newOwnerAuthId })
  if (res.error) return res
  await recordAudit({ action: 'organisation.transferer', entityType: 'organisation', entityId: tenantId, adminId, status: 'terminée', details: { ancienProprietaire: view.ownerAuthId, nouveauProprietaire: newOwnerAuthId } })
  return {}
}

/**
 * Suspend l'organisation (premier temps de la suppression) : statut d'abonnement « suspended » (gel posé par l'admin, que
 * Stripe ne remplace pas), comptes de ses membres désactivés et leurs sessions fermées — invitations en attente comprises
 * (sinon l'invité entrerait pendant la suspension). Ce qu'il faut pour revenir en arrière est noté d'abord
 * (tenant_details) ; un compte qui échoue n'arrête pas les autres, et relancée, elle reprend les comptes restants.
 */
export async function suspendOrganisation(adminId: string, tenantId: string): Promise<{ error?: string }> {
  if (tenantId === PLATFORM_TENANT_ID) return { error: 'L\'organisation de la plateforme ne peut pas être suspendue.' }
  if (!isTenantDetailsConfigured()) return { error: 'Suspension impossible : APPWRITE_COLLECTION_TENANT_DETAILS absente (rien pour la réactiver ensuite).' }
  const view = await loadOrgAdminView(tenantId)
  if (!view) return { error: 'Organisation introuvable.' }
  const first = view.members.filter(m => m.status !== 'disabled').map(m => m.userId)
  const already = view.details.suspendedAt !== null
  const auditId = await recordAudit({ action: 'organisation.suspendre', entityType: 'organisation', entityId: tenantId, adminId, status: 'en cours', details: { comptesADesactiver: first.length, reprise: already } })
  const { databases, users } = createAdminClient()
  let toDisable = first
  try {
    await adminWriteTenantDetails(tenantId, {
      suspendedAt: view.details.suspendedAt ?? new Date().toISOString(),
      statusBeforeSuspension: already ? view.details.statusBeforeSuspension : view.subscriptionStatus,
      suspendedAuthIds: [...new Set([...view.details.suspendedAuthIds, ...first])],
    })
    if (view.subscriptionStatus !== 'suspended') await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, { subscriptionStatus: 'suspended' })
    // Équipe relue une fois la suspension notée : une invitation créée entre la première lecture et cette note (les
    // invitations sont refusées ensuite, team.ts) est désactivée aussi, et notée pour la réactivation.
    const fresh = (await loadTeam(tenantId)).members.filter(m => m.status !== 'disabled').map(m => m.userId)
    const extra = fresh.filter(id => !first.includes(id))
    if (extra.length) await adminWriteTenantDetails(tenantId, { suspendedAuthIds: [...new Set([...view.details.suspendedAuthIds, ...first, ...extra])] })
    toDisable = [...new Set([...first, ...fresh])]
  } catch (err) {
    await closeAudit(auditId, 'échec', { comptesADesactiver: first.length, comptesDesactives: 0, reprise: already })
    throw err
  }
  let failed = 0
  for (const authId of toDisable) {
    try {
      await users.updateStatus(authId, false)
    } catch (err) {
      failed++
      console.error('[admin] compte d\'une organisation suspendue non désactivé', authId, errorText(err))
      continue
    }
    await users.deleteSessions(authId).catch(err => console.error('[admin] sessions d\'un compte suspendu non fermées', authId, errorText(err)))
  }
  const details = { comptesADesactiver: toDisable.length, comptesDesactives: toDisable.length - failed, reprise: already }
  await closeAudit(auditId, failed ? 'échec' : 'terminée', details)
  if (failed) return { error: `${failed} compte${failed > 1 ? 's' : ''} non désactivé${failed > 1 ? 's' : ''} : « Reprendre la suspension » pour réessayer.` }
  return {}
}

/**
 * Lève la suspension : comptes désactivés par elle réactivés (pas ceux qui l'étaient déjà, ni ceux supprimés depuis),
 * statut d'abonnement d'avant remis, corrigé d'après Stripe (`statusAfterSuspension`).
 */
export async function reactivateOrganisation(adminId: string, tenantId: string): Promise<{ error?: string }> {
  // Même verrou que le lancement d'une suppression : jamais les deux à la fois.
  return withOrgAdminLock(tenantId, { error: 'Une autre action sur cette organisation est en cours : réessayez dans quelques instants.' }, () => reactivate(adminId, tenantId))
}

async function reactivate(adminId: string, tenantId: string): Promise<{ error?: string }> {
  const view = await loadOrgAdminView(tenantId)
  if (!view) return { error: 'Organisation introuvable.' }
  if (view.details.suspendedAt === null) return { error: 'Cette organisation n\'est pas suspendue.' }
  if (await pendingOrgDeletion(tenantId)) return { error: 'Suppression définitive commencée : reprenez-la, l\'organisation ne peut plus être réactivée.' }
  const { databases, users } = createAdminClient()
  // Statut d'avant, corrigé d'après Stripe s'il a changé pendant la suspension (le webhook n'a rien écrit entre-temps) ;
  // lu avant toute écriture : Stripe injoignable, rien n'est réactivé.
  const stripeStatus = view.stripeSubscriptionId
    ? (await recordedSubscription(await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)))?.status ?? null
    : undefined
  const restored = statusAfterSuspension(view.details.statusBeforeSuspension, stripeStatus)
  let reactivated = 0
  for (const authId of view.details.suspendedAuthIds) {
    try {
      await users.updateStatus(authId, true)
      reactivated++
    } catch (err) {
      if (!(err instanceof AppwriteException && err.code === 404)) throw err // compte supprimé depuis : rien à réactiver
    }
  }
  await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, { subscriptionStatus: restored || null })
  await adminWriteTenantDetails(tenantId, { suspendedAt: null, statusBeforeSuspension: '', suspendedAuthIds: [] })
  await recordAudit({ action: 'organisation.reactiver', entityType: 'organisation', entityId: tenantId, adminId, status: 'terminée', details: { comptesReactives: reactivated, statut: restored, statutAvant: view.details.statusBeforeSuspension } })
  return {}
}
