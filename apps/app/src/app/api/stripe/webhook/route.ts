import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'
import type { BillingEvent } from '@/lib/billing'
import { errorForLog, getStripe } from '@/lib/stripe'
import { applySubscriptionState, retrieveOrNull } from '@/lib/stripe-sync'

// Source de vérité du statut d'abonnement : c'est ce webhook, pas le navigateur du recruteur, qui
// active (ou coupe) réellement le plan — on ne fait jamais confiance à une simple confirmation client.
// Règles appliquées (abonnement en cours de l'organisation seulement, premier paiement refusé sans effet…) :
// src/lib/billing.ts (ADR 0034), écriture : src/lib/stripe-sync.ts, partagée avec la page de confirmation d'un paiement,
// qui relit elle aussi Stripe (ADR 0092). Évènements à envoyer, dans le tableau de bord Stripe (Développeurs → Webhooks) :
// invoice.payment_succeeded, invoice.payment_failed, invoice.overdue, customer.subscription.updated,
// customer.subscription.deleted. Chaque écriture pose des valeurs absolues : un évènement rejoué ne change rien.

const EVENTS: Partial<Record<string, BillingEvent>> = {
  'invoice.payment_succeeded': 'payment_succeeded',
  'invoice.payment_failed': 'payment_failed',
  'invoice.overdue': 'invoice_overdue',
  'customer.subscription.updated': 'subscription_updated',
  'customer.subscription.deleted': 'subscription_deleted',
}

// Depuis la montée de version de l'API Stripe, la facture référence son abonnement via
// `invoice.parent.subscription_details.subscription` (l'ancien `invoice.subscription` n'existe plus).
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const ref = invoice.parent?.subscription_details?.subscription
  if (!ref) return null
  return typeof ref === 'string' ? ref : ref.id
}

/**
 * Abonnement concerné par l'évènement et facture de l'évènement, relus chez Stripe (les évènements peuvent arriver dans
 * le désordre ou être rejoués : l'état joint à un ancien évènement réécrirait une ancienne formule, ou un retard de
 * paiement déjà réglé) ; abonnement null si aucun (facture hors abonnement, abonnement inconnu).
 */
async function stateOf(event: Stripe.Event): Promise<{ sub: Stripe.Subscription | null; invoicePaid: boolean }> {
  const stripe = getStripe()
  if (!event.type.startsWith('invoice.')) {
    const sub = await retrieveOrNull(() => stripe.subscriptions.retrieve((event.data.object as Stripe.Subscription).id))
    return { sub, invoicePaid: false }
  }
  const sent = event.data.object as Stripe.Invoice
  const invoice = sent.id ? await retrieveOrNull(() => stripe.invoices.retrieve(sent.id as string)) : null
  const subId = invoiceSubscriptionId(invoice ?? sent)
  const sub = subId ? await retrieveOrNull(() => stripe.subscriptions.retrieve(subId)) : null
  return { sub, invoicePaid: invoice?.status === 'paid' }
}

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'Webhook non configuré' }, { status: 500 })

  const sig = req.headers.get('stripe-signature')
  const rawBody = await req.text()
  let event: Stripe.Event
  try {
    event = getStripe().webhooks.constructEvent(rawBody, sig ?? '', secret)
  } catch (err) {
    console.warn('[stripe] signature du webhook invalide', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Signature invalide' }, { status: 400 })
  }

  const kind = EVENTS[event.type]
  if (!kind) return NextResponse.json({ received: true })

  try {
    const { sub, invoicePaid } = await stateOf(event)
    if (!sub) return NextResponse.json({ received: true })
    await applySubscriptionState(kind, sub, invoicePaid, event.type)
  } catch (err) {
    // 500 : Stripe renverra l'évènement (pendant plusieurs jours). Avant le 2026-11-13, l'erreur était avalée et
    // l'évènement perdu (paiement confirmé sans abonnement activé).
    console.error('[stripe] évènement non appliqué, Stripe le renverra', event.type, event.id, errorForLog(err))
    return NextResponse.json({ error: 'Évènement non appliqué' }, { status: 500 })
  }
  return NextResponse.json({ received: true })
}
