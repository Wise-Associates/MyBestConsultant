import 'server-only'
import { Query, type Models } from 'node-appwrite'
import type Stripe from 'stripe'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { isOpenSubscription, tenantPatchFor, type BillingEvent, type SubscriptionSnapshot } from '@/lib/billing'
import { getStripe, stripeStatusOf } from '@/lib/stripe'

// Écriture sur l'organisation de l'état d'un abonnement relu chez Stripe : par le webhook (/api/stripe/webhook) et par la
// page de confirmation d'un paiement (ADR 0092), qui n'attend pas le webhook. Une seule règle (tenantPatchFor,
// billing.ts) et des valeurs absolues : les deux peuvent passer dans n'importe quel ordre, ou deux fois.

function snapshotOf(sub: Stripe.Subscription): SubscriptionSnapshot {
  const price = sub.items.data[0]?.price
  const interval = price?.recurring?.interval
  return {
    id: sub.id,
    status: sub.status,
    planId: sub.metadata?.planId || null,
    interval: interval === 'month' ? 'month' : interval === 'year' ? 'year' : null,
    unitAmountCents: typeof price?.unit_amount === 'number' ? price.unit_amount : null,
  }
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** Relit un objet chez Stripe ; null s'il n'existe pas (ou plus). */
export async function retrieveOrNull<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load()
  } catch (err) {
    if (stripeStatusOf(err) === 404) return null
    throw err
  }
}

/** Organisation de l'abonnement : `metadata.tenantId` posé à la création, sinon celle qui l'a enregistré ; null si aucune. */
async function findTenant(sub: Stripe.Subscription): Promise<Models.Document | null> {
  const { databases } = createAdminClient()
  const tenantId = sub.metadata?.tenantId
  if (tenantId) {
    try {
      return await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    } catch (err) {
      if ((err as { code?: number }).code === 404) return null
      throw err
    }
  }
  const res = await databases.listDocuments(DB_ID, COLLECTIONS.TENANTS, [Query.equal('stripeSubscriptionId', sub.id), Query.limit(1)])
  return res.documents[0] ?? null
}

/**
 * Applique à l'organisation de `sub` (relu chez Stripe par l'appelant) ce que dit `kind`. Une erreur d'Appwrite ou de
 * Stripe remonte. `source` : pour les journaux (type de l'évènement, « confirmation »).
 */
export async function applySubscriptionState(kind: BillingEvent, sub: Stripe.Subscription, invoicePaid: boolean, source: string): Promise<void> {
  const tenant = await findTenant(sub)
  if (!tenant) {
    console.warn('[stripe] abonnement sans organisation, évènement ignoré', source, sub.id)
    return
  }
  const recordedId = text(tenant.stripeSubscriptionId)
  // Paiement d'un autre abonnement que celui enregistré : celui-ci est-il encore en cours ? (règle d'adoption, billing.ts)
  let recordedOpen: boolean | null = null
  if (recordedId && recordedId !== sub.id && (kind === 'payment_succeeded' || kind === 'subscription_updated')) {
    const recorded = await retrieveOrNull(() => getStripe().subscriptions.retrieve(recordedId))
    recordedOpen = recorded !== null && isOpenSubscription(recorded.status)
  }
  const patch = tenantPatchFor(kind, snapshotOf(sub), {
    stripeSubscriptionId: recordedId,
    subscriptionStartedAt: text(tenant.subscriptionStartedAt),
    subscriptionStatus: text(tenant.subscriptionStatus),
  }, new Date(), { invoicePaid, recordedOpen })
  if (!patch) {
    if (kind === 'payment_succeeded' && recordedId !== sub.id && isOpenSubscription(sub.status)) {
      // Payé mais à côté de l'abonnement en cours de l'organisation : à rembourser ou rattacher à la main.
      console.error('[stripe] paiement d\'un abonnement non enregistré sur l\'organisation', sub.id, tenant.$id, recordedId)
    } else {
      console.info('[stripe] évènement sans effet sur l\'organisation', source, sub.id, tenant.$id)
    }
    return
  }
  await createAdminClient().databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenant.$id, patch)
}
