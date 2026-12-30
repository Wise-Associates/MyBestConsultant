import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'

// Garde-fous de la suppression définitive d'une organisation ou d'un compte depuis l'admin (ADR 0073) : règles pures,
// testées dans deletion-guards.test.ts. Décisions de l'utilisateur du 2026-12-09 : suppression en deux temps (suspendre
// l'organisation / désactiver le compte, puis supprimer définitivement, nom ou e-mail tapé), comptes de l'organisation
// supprimés avec elle seulement s'ils sont cochés un par un, journal des suppressions.

export interface OrgMember {
  /** Fiche `users`. */
  profileId: string
  /** Compte de connexion. */
  authId: string
  name: string
  owner: boolean
}

export interface OrgDeletionFacts {
  tenantId: string
  /** Suspendue depuis l'admin (premier temps) : comptes désactivés, abonnement en attente. */
  suspended: boolean
  /**
   * Abonnement Stripe encore actif (organisation ou offre sur mesure), d'après l'état lu chez Stripe au moment de la
   * suppression : un abonnement annulé garde son identifiant sur l'organisation, l'identifiant seul ne dit rien.
   */
  liveSubscription: boolean
  /** Tous les comptes rattachés à l'organisation (recruteurs, propriétaire compris). */
  members: OrgMember[]
  /** Opérations en cours (synchronisation des boîtes AO, profils du vivier en création…), libellés lisibles. */
  operationsInProgress: string[]
}

/**
 * Raisons qui empêchent de supprimer l'organisation ; vide : elle peut l'être. `selectedMemberIds` : fiches des comptes
 * que l'admin a cochés pour les supprimer avec elle — tous doivent l'être (propriétaire compris : un recruteur resté sans
 * organisation en recevrait une nouvelle, vide, à sa connexion suivante), et seulement eux.
 */
export function orgDeletionBlockers(f: OrgDeletionFacts, selectedMemberIds: string[]): string[] {
  const out: string[] = []
  if (f.tenantId === PLATFORM_TENANT_ID) return ['L\'organisation de la plateforme ne peut pas être supprimée.']
  if (!f.suspended) out.push('Suspendez d\'abord l\'organisation (premier temps de la suppression).')
  if (f.liveSubscription) out.push('Un abonnement Stripe est en cours : annulez-le d\'abord (il serait facturé sans organisation).')
  const memberIds = new Set(f.members.map(m => m.profileId))
  const selected = new Set(selectedMemberIds)
  if ([...selected].some(id => !memberIds.has(id))) out.push('La sélection contient un compte qui n\'est pas de cette organisation : rechargez la page.')
  const missing = f.members.filter(m => !selected.has(m.profileId))
  if (missing.length) {
    out.push(`${missing.length} compte${missing.length > 1 ? 's' : ''} rattaché${missing.length > 1 ? 's' : ''} à l'organisation à cocher pour ${missing.length > 1 ? 'les' : 'le'} supprimer avec elle (ou à retirer d'abord) : ${missing.map(m => m.name || m.profileId).join(', ')}.`)
  }
  if (f.operationsInProgress.length) out.push(`Opérations en cours : ${f.operationsInProgress.join(', ')}. Réessayez dans quelques minutes.`)
  return out
}

export interface UserDeletionFacts {
  authId: string
  role: string
  /** Compte de connexion actif (non désactivé). */
  active: boolean
  /** Compte de l'admin qui demande la suppression. */
  isSelf: boolean
  /** Autres comptes admin actifs que celui-ci. */
  otherActiveAdmins: number
  /** Organisations dont ce compte est propriétaire (`tenants.recruiterId`). */
  ownedTenants: { id: string; name: string }[]
}

/**
 * Raisons qui empêchent de supprimer ce compte seul ; vide : il peut l'être. `withOrganisation` : suppression faite avec
 * celle de son organisation (le propriétaire part avec elle, la règle du propriétaire ne s'applique pas).
 */
export function userDeletionBlockers(f: UserDeletionFacts, { withOrganisation = false } = {}): string[] {
  if (f.isSelf) return ['Vous ne pouvez pas supprimer votre propre compte.']
  const out: string[] = []
  if (f.active) out.push('Désactivez d\'abord le compte (premier temps de la suppression).')
  if (f.role === 'admin' && f.otherActiveAdmins < 1) out.push('C\'est le dernier compte admin actif : créez ou réactivez un autre admin d\'abord.')
  if (!withOrganisation && f.ownedTenants.length) {
    out.push(`Propriétaire de ${f.ownedTenants.map(t => `« ${t.name} »`).join(', ')} : transférez la propriété à un autre membre ou supprimez l'organisation d'abord.`)
  }
  return out
}

/**
 * Nouveau propriétaire possible : un autre compte recruteur de la même organisation, actif. null : il peut l'être ;
 * sinon la raison du refus.
 */
export function ownershipTransferRefusal(target: { role: string; tenantId: string; active: boolean; authId: string } | null, org: { id: string; ownerAuthId: string }): string | null {
  if (!target) return 'Compte introuvable.'
  if (target.role !== 'recruiter' || target.tenantId !== org.id) return 'Le nouveau propriétaire doit être un recruteur de cette organisation.'
  if (target.authId === org.ownerAuthId) return 'Ce compte est déjà le propriétaire.'
  if (!target.active) return 'Le compte du nouveau propriétaire est désactivé.'
  return null
}

/**
 * Statut d'abonnement remis à la réactivation. Pendant la suspension, le webhook Stripe n'a rien écrit (gel posé par
 * l'admin, `isAdminHold`) : un abonnement résilié ou impayé entre-temps ne doit pas revenir « actif ». `stripeStatus` :
 * état lu chez Stripe — undefined : aucun abonnement Stripe enregistré (statut d'avant gardé) ; null : enregistré mais
 * inconnu de Stripe (supprimé). Un gel posé par l'admin avant la suspension (suspendu, remboursé) est gardé.
 */
export function statusAfterSuspension(before: string, stripeStatus: string | null | undefined): string {
  if (stripeStatus === undefined || before === 'suspended' || before === 'refunded') return before
  if (stripeStatus === 'active' || stripeStatus === 'trialing') return stripeStatus
  if (stripeStatus === 'past_due' || stripeStatus === 'unpaid' || stripeStatus === 'paused') return 'past_due'
  if (stripeStatus === null || stripeStatus === 'canceled') return 'cancelled'
  // incomplete, incomplete_expired : premier paiement attendu ou abandonné. Jamais payé, donc jamais résilié : l'état d'avant
  // tient (« cancelled » fermerait l'essai d'une organisation, ADR 0092).
  return before
}

/** Abonnement Stripe encore actif : tout état sauf résilié (`canceled`) et premier paiement expiré (`incomplete_expired`). */
export function isLiveStripeStatus(status: string): boolean {
  return status !== 'canceled' && status !== 'incomplete_expired'
}

/**
 * Identifiants des fichiers du bucket des logos cités dans `text` (logo, JSON de la marque employeur), sans doublon :
 * supprimés avec l'organisation. Parcours par indexOf (temps linéaire, texte enregistré par l'organisation).
 */
export function logoFileIdsIn(text: string, bucketId: string): string[] {
  if (!bucketId) return []
  const marker = `/storage/buckets/${bucketId}/files/`
  const ids = new Set<string>()
  for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + marker.length)) {
    const start = at + marker.length
    let end = start
    while (end < text.length && end - start <= 36 && /[\w-]/.test(text[end])) end++
    if (end > start && end - start <= 36 && text[end] === '/') ids.add(text.slice(start, end))
  }
  return [...ids]
}
