import 'server-only'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { isOnTrial, type AccessClock, type TenantPlan } from '@mbc/core/plans'

/**
 * Organisation (document `tenants`) avec la durée d'essai choisie par l'admin, enregistrée à part (`tenant_details`) : à
 * appeler avant accessClosure, entitlementsOf ou accessNotice. Lue seulement si elle compte (organisation à l'essai, fin
 * d'essai appliquée). Une erreur d'Appwrite remonte : la durée par défaut fermerait un essai prolongé.
 */
export async function withTrialMonths<T extends Omit<TenantPlan, 'trialMonths'> & { $id: string }>(tenant: T, clock: AccessClock): Promise<T & Pick<TenantPlan, 'trialMonths'>> {
  const matters = clock.trialEnforcedSince !== null && isOnTrial(tenant)
  return { ...tenant, trialMonths: matters ? (await readTenantDetails(tenant.$id)).trialMonths : null }
}
