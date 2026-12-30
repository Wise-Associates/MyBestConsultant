import { formatDateFr } from '@mbc/core/format-date'
import { accessClosure, isOnTrial, trialEndsAt, type AccessClock, type TenantPlan } from '@mbc/core/plans'
import { canManageTeam, type TeamRole } from '@/lib/team-roles'

// Bandeau en haut de l'espace recruteur quand les fonctions payantes sont fermées, ou vont l'être (ADR 0092) : sans lui,
// un recruteur découvrirait la fermeture par le refus d'une action. Règles pures, testées dans access-notice.test.ts.

export interface AccessNotice {
  tone: 'info' | 'error'
  text: string
  /** Page où agir ; null si la personne ne le peut pas (le texte dit alors qui le peut). */
  link: { href: string; label: string } | null
}

/** Le bandeau annonce la fin de l'essai pendant ses 30 derniers jours. */
const TRIAL_NOTICE_DAYS = 30

const KEPT = 'Vos offres en ligne et vos données sont conservées.'

/** Bandeau à montrer à une personne de rôle `role` ; null si l'accès de l'organisation est ouvert. */
export function accessNotice(tenant: TenantPlan, role: TeamRole, clock: AccessClock): AccessNotice | null {
  const choose = canManageTeam(role) ? { href: '/recruiter/abonnement#formules', label: 'Choisir une formule' } : null
  const who = choose ? '' : ' Le propriétaire ou un administrateur de votre organisation peut choisir une formule.'
  switch (accessClosure(tenant, clock)) {
    case 'trial_ended':
      return { tone: 'error', text: `Votre essai gratuit est terminé : les fonctions payantes et la publication d’offres sont fermées. ${KEPT}${who}`, link: choose }
    case 'suspended':
      return { tone: 'error', text: 'L’abonnement de votre organisation est suspendu : contactez-nous pour le rétablir.', link: { href: '/recruiter/support', label: 'Contacter le support' } }
    case 'unpaid':
      if (tenant.subscriptionStatus !== 'past_due') {
        return { tone: 'error', text: `Votre abonnement est résilié : les fonctions payantes et la publication d’offres sont fermées. ${KEPT}${who}`, link: choose }
      }
      return role === 'owner'
        ? { tone: 'error', text: `Un paiement de votre abonnement n’a pas abouti : les fonctions payantes sont fermées jusqu’à son règlement. ${KEPT}`, link: { href: '/recruiter/facturation#factures', label: 'Régler la facture' } }
        : { tone: 'error', text: `Un paiement de votre abonnement n’a pas abouti : les fonctions payantes sont fermées jusqu’à ce que le propriétaire de l’organisation le règle. ${KEPT}`, link: null }
  }
  const end = isOnTrial(tenant) ? trialEndsAt(tenant.$createdAt, clock.trialEnforcedSince, tenant.trialMonths) : null
  if (!end || end.getTime() - clock.now.getTime() > TRIAL_NOTICE_DAYS * 86_400_000) return null
  return { tone: 'info', text: `Votre essai gratuit se termine le ${formatDateFr(end.toISOString())}.${who}`, link: choose }
}
