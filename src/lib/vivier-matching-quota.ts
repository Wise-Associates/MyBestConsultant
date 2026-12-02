import 'server-only'
import { releaseDailySlot, takeDailySlotId } from '@/lib/ao/state'
import { loadTenantAccess } from '@/lib/tenant-access'
import { VIVIER_MATCHING_DAILY_LIMITS } from '@/lib/vivier-matching'
import type { VivierSlotRefusal } from '@/lib/vivier-offer-pass'

// Quota des comparaisons des CV du vivier général aux offres : une place par CV comparé, quel que soit le nombre d'offres,
// à l'import et par « Synchroniser » (page du vivier) comme par le matching d'une offre (ADR 0065). L'IA est aux frais de
// la plateforme et l'inscription libre.

/**
 * Place pour comparer un CV : adresse e-mail vérifiée du recruteur qui la demande, puis une place sur les quotas du jour
 * (organisation, puis toutes). Une comparaison qui échoue compte quand même (l'IA a pu être facturée). `emailVerified`
 * null : passage sans recruteur à vérifier (publication d'une offre, critères changés en arrière-plan, sourcing d'un AO
 * dont l'appelant a déjà été vérifié) ; le quota de l'organisation borne alors le coût. null : place prise ; sinon la
 * raison du refus, rédigée par chaque page (le vivier propose « Synchroniser », le matching d'une offre non).
 */
export async function takeVivierMatchingSlot(tenantId: string, emailVerified: boolean | null, now = new Date()): Promise<VivierSlotRefusal | null> {
  if (emailVerified === false) return { kind: 'unverified' }
  // Quota de la formule de l'organisation (plans.ts).
  const limit = (await loadTenantAccess(tenantId)).entitlements.dailyQuotas.vivierMatching
  const own = await takeDailySlotId('vivierMatchOrg', tenantId, now, limit)
  if (!own) return { kind: 'organisation', limit }
  if (!(await takeDailySlotId('vivierMatchAll', 'platform', now, VIVIER_MATCHING_DAILY_LIMITS.allOrganisations))) {
    console.warn('Vivier : plafond quotidien des comparaisons CV / offres atteint pour toutes les organisations')
    // La place de l'organisation n'a pas servi : rendue, pour ne pas compter un refus de la plateforme contre elle.
    await releaseDailySlot(own)
    return { kind: 'platform' }
  }
  return null
}
