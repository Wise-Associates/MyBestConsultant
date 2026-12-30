import 'server-only'
import type { Models } from 'node-appwrite'
import type Stripe from 'stripe'
import { SIRET_FIELD, billingDetailsOf, type BillingDetails } from '@/lib/billing-details'
import { isOpenSubscription } from '@/lib/billing'
import { invoiceView, isShownInvoice, moneyText, subscriptionTimeline, type InvoiceView, type SubscriptionTimeline } from '@/lib/invoices'
import { errorForLog, getStripe } from '@/lib/stripe'
import { retrieveCustomer } from '@/lib/stripe-subscription'
import { retrieveOrNull } from '@/lib/stripe-sync'

// Factures, échéances, carte et coordonnées de facturation d'une organisation, lues chez Stripe (ADR 0092) : rien n'en est
// copié en base. Le client et l'abonnement viennent du document de l'organisation, lu par l'appelant d'après la session
// (ou par un admin vérifié), jamais du navigateur.

/** Factures lues à la fois : un an de prélèvements mensuels. */
const PAGE = 12

export interface InvoicePage {
  invoices: InvoiceView[]
  /** Dernière facture lue, à donner pour lire les plus anciennes ; null s'il n'y en a pas d'autre. */
  nextCursor: string | null
}

/** Identifiant de facture reçu dans une adresse ; null s'il n'en a pas la forme. */
export function invoiceCursor(raw: unknown): string | null {
  return typeof raw === 'string' && /^in_[A-Za-z0-9]{1,100}$/.test(raw) ? raw : null
}

/** Factures de l'organisation, de la plus récente à la plus ancienne ; `before` : la suite après cette facture. */
export async function listInvoices(tenant: Models.Document, before: string | null, now: Date): Promise<InvoicePage> {
  const customerId = tenant.stripeCustomerId
  if (typeof customerId !== 'string' || !customerId) return { invoices: [], nextCursor: null }
  const openSubscriptionId = typeof tenant.stripeSubscriptionId === 'string' && tenant.subscriptionStatus !== 'cancelled' ? tenant.stripeSubscriptionId : null
  const { data, has_more } = await getStripe().invoices.list({ customer: customerId, limit: PAGE, ...(before ? { starting_after: before } : {}) })
  return {
    invoices: data.filter(isShownInvoice).map(invoice => invoiceView(invoice, now, openSubscriptionId)),
    nextCursor: has_more ? data.at(-1)?.id ?? null : null,
  }
}

export interface CardView { label: string; expiresText: string }

/** « Visa •••• 4242 », expire « 04/2030 » ; null si ce n'est pas une carte. */
function cardOf(method: string | Stripe.PaymentMethod | null | undefined): CardView | null {
  if (!method || typeof method === 'string' || !method.card) return null
  const { brand, last4, exp_month, exp_year } = method.card
  return { label: `${brand.charAt(0).toUpperCase()}${brand.slice(1)} •••• ${last4}`, expiresText: `${String(exp_month).padStart(2, '0')}/${exp_year}` }
}

export interface BillingOverview {
  timeline: SubscriptionTimeline | null
  /** Montant du prochain prélèvement, prorata compris ; null s'il n'y en a pas ou si Stripe ne le donne pas. */
  nextAmountText: string | null
  card: CardView | null
  /** Réglé sur facture (virement), sans prélèvement : offre sur mesure seulement. */
  byInvoice: boolean
  details: BillingDetails
}

/** Abonnement enregistré, avec son moyen de paiement ; null s'il est inconnu de Stripe. */
const loadSubscription = (id: string) =>
  retrieveOrNull(() => getStripe().subscriptions.retrieve(id, { expand: ['default_payment_method'] }))

/** Échéances de l'abonnement enregistré ; null s'il n'est pas (ou plus) en cours. */
export async function loadTimeline(subscriptionId: string): Promise<SubscriptionTimeline | null> {
  const sub = await loadSubscription(subscriptionId)
  return sub && subscriptionTimeline(sub)
}

/** Montant du prochain prélèvement. Facultatif : une erreur est journalisée et la page s'affiche sans lui. */
async function nextAmount(customerId: string, sub: Stripe.Subscription): Promise<string | null> {
  try {
    const preview = await getStripe().invoices.createPreview({ customer: customerId, subscription: sub.id })
    return moneyText(preview.amount_due, preview.currency)
  } catch (err) {
    console.error('[facturation] prochain prélèvement illisible', sub.id, errorForLog(err))
    return null
  }
}

/** Vue d'ensemble de la page « Facturation » ; null si Stripe ne connaît pas ce client. */
export async function loadBillingOverview(customerId: string, subscriptionId: string | null): Promise<BillingOverview | null> {
  const [customer, sub] = await Promise.all([retrieveCustomer(customerId), subscriptionId ? loadSubscription(subscriptionId) : null])
  if (!customer) return null
  const timeline = sub && subscriptionTimeline(sub)
  const renews = sub && timeline && !timeline.endsAt && isOpenSubscription(sub.status)
  return {
    timeline,
    nextAmountText: renews ? await nextAmount(customerId, sub) : null,
    card: cardOf(sub?.default_payment_method) ?? await defaultCard(customer),
    byInvoice: sub?.collection_method === 'send_invoice',
    details: billingDetailsOf(customer),
  }
}

/** Carte par défaut du client (choisie dans le portail Stripe), quand l'abonnement n'en a pas une à lui. */
async function defaultCard(customer: Stripe.Customer): Promise<CardView | null> {
  const method = customer.invoice_settings.default_payment_method
  if (!method) return null
  return cardOf(typeof method === 'string' ? await retrieveOrNull(() => getStripe().paymentMethods.retrieve(method)) : method)
}

/**
 * Enregistre les coordonnées (déjà contrôlées par parseBillingDetails) sur le client Stripe : elles figurent sur les
 * factures suivantes, une facture émise ne change plus. Le nouveau n° de TVA est ajouté avant le retrait de l'ancien : une
 * panne entre les deux en laisse un de trop, jamais aucun.
 */
export async function saveBillingDetails(customer: Stripe.Customer, details: BillingDetails): Promise<void> {
  const stripe = getStripe()
  await stripe.customers.update(customer.id, {
    name: details.name,
    email: details.email,
    preferred_locales: ['fr'],
    address: { line1: details.line1, line2: details.line2, postal_code: details.postalCode, city: details.city, country: 'FR' },
    // Chaîne vide : Stripe retire le champ (une valeur vide dans la liste serait refusée).
    invoice_settings: { custom_fields: details.siret ? [{ name: SIRET_FIELD, value: details.siret }] : '' },
  })
  const saved = (customer.tax_ids?.data ?? []).filter(t => t.type === 'eu_vat')
  if (details.vatNumber && !saved.some(t => t.value === details.vatNumber)) {
    await stripe.customers.createTaxId(customer.id, { type: 'eu_vat', value: details.vatNumber })
  }
  for (const old of saved.filter(t => t.value !== details.vatNumber)) await stripe.customers.deleteTaxId(customer.id, old.id)
}

/**
 * Passe sur le client la carte propre à l'abonnement (celle du premier paiement), sans changer la carte débitée. À faire
 * avant d'ouvrir la page Stripe de changement de carte : elle remplace la carte par défaut du client, et Stripe continue
 * sinon de débiter celle de l'abonnement, qui passe avant.
 */
export async function keepCardOnCustomer(sub: Stripe.Subscription): Promise<void> {
  const own = typeof sub.default_payment_method === 'string' ? sub.default_payment_method : sub.default_payment_method?.id
  if (!own) return
  const stripe = getStripe()
  // Le client d'abord : une panne entre les deux laisse la même carte aux deux endroits.
  await stripe.customers.update(typeof sub.customer === 'string' ? sub.customer : sub.customer.id, { invoice_settings: { default_payment_method: own } })
  await stripe.subscriptions.update(sub.id, { default_payment_method: '' })
}

export type PaymentOutcome = 'active' | 'processing' | 'failed'

/** Où en est le paiement d'un abonnement, d'après Stripe seulement. */
export async function paymentOutcome(sub: Stripe.Subscription): Promise<PaymentOutcome> {
  if (isOpenSubscription(sub.status)) return 'active'
  const invoiceId = typeof sub.latest_invoice === 'string' ? sub.latest_invoice : sub.latest_invoice?.id
  if (sub.status !== 'incomplete' || !invoiceId) return 'failed'
  const { data } = await getStripe().invoicePayments.list({ invoice: invoiceId, limit: 1, expand: ['data.payment.payment_intent'] })
  const intent = data[0]?.payment.payment_intent
  // `succeeded` avec un abonnement encore incomplet : Stripe finit de l'activer, une seconde ou deux.
  return intent && typeof intent !== 'string' && (intent.status === 'processing' || intent.status === 'succeeded') ? 'processing' : 'failed'
}
