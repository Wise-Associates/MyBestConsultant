import type Stripe from 'stripe'
import { formatDateFr } from '@mbc/core/format-date'
import { planLabel } from '@mbc/core/plans'

// Factures et échéances d'une organisation telles que ses pages (et l'admin) les montrent, tirées des objets Stripe
// (ADR 0092). Règles pures, testées dans invoices.test.ts ; lectures chez Stripe : stripe-billing.ts.

export type InvoiceTone = 'ok' | 'warn' | 'error' | 'muted'

export interface InvoiceView {
  id: string
  /** Numéro légal de la facture (« A1B2C3D4-0001 »). */
  number: string
  issuedAt: string
  /** « Formule Pro, du 3 janv. 2027 au 3 févr. 2027 ». */
  label: string
  exclTaxText: string
  taxText: string
  totalText: string
  statusLabel: string
  tone: InvoiceTone
  /**
   * Page de paiement Stripe d'une facture à régler ; null si elle n'est plus à payer, ou si la payer n'ouvrirait rien :
   * premier paiement abandonné, abonnement terminé (on repart de « Abonnement »).
   */
  payUrl: string | null
  pdfUrl: string | null
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString()

/** « 82,50 € » : montant Stripe (centimes) dans sa devise. */
export function moneyText(cents: number, currency: string): string {
  return (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: currency.toUpperCase() })
}

/** Adresse de Stripe seulement (https) : elle devient un lien. */
const stripeUrl = (url: string | null | undefined) => (url?.startsWith('https://') ? url : null)

/** Formulaire de carte fermé avant le paiement : Stripe annule la facture au bout de 23 h, sans rien prélever. */
const isAbandonedPayment = (invoice: Stripe.Invoice) =>
  invoice.status === 'open' && invoice.billing_reason === 'subscription_create' && invoice.collection_method === 'charge_automatically'

/**
 * Prélèvement resté impayé d'un abonnement terminé (Stripe le résilie après ses dernières tentatives) : le régler ne
 * rouvrirait rien, il faut choisir une nouvelle formule. Une facture à régler par virement reste due.
 */
function isFromEndedSubscription(invoice: Stripe.Invoice, openSubscriptionId: string | null): boolean {
  const ref = invoice.parent?.subscription_details?.subscription
  const id = typeof ref === 'string' ? ref : ref?.id
  return invoice.status !== 'paid' && invoice.collection_method === 'charge_automatically' && id !== undefined && id !== openSubscriptionId
}

function statusOf(invoice: Stripe.Invoice, now: Date, openSubscriptionId: string | null): { label: string; tone: InvoiceTone } {
  if (invoice.status === 'paid') return { label: 'Payée', tone: 'ok' }
  if (isAbandonedPayment(invoice)) return { label: 'Paiement non terminé', tone: 'muted' }
  if (isFromEndedSubscription(invoice, openSubscriptionId)) return { label: 'Impayée, abonnement terminé', tone: 'muted' }
  if (invoice.status === 'uncollectible') return { label: 'Impayée', tone: 'error' }
  if (invoice.due_date) {
    const due = iso(invoice.due_date)
    return invoice.due_date * 1000 < now.getTime()
      ? { label: `En retard depuis le ${formatDateFr(due)}`, tone: 'error' }
      : { label: `À régler avant le ${formatDateFr(due)}`, tone: 'warn' }
  }
  return { label: 'À payer', tone: 'warn' }
}

function labelOf(invoice: Stripe.Invoice): string {
  const planId = invoice.parent?.subscription_details?.metadata?.planId
  // Dernière ligne : la période à venir (les lignes de prorata d'un changement de formule viennent avant).
  const period = invoice.lines.data.at(-1)?.period
  const name = planId ? `Formule ${planLabel(planId)}` : 'Abonnement'
  return period ? `${name}, du ${formatDateFr(iso(period.start))} au ${formatDateFr(iso(period.end))}` : name
}

/** Factures à montrer : émises et dues ou payées. Brouillons et factures annulées (paiement abandonné) ne le sont pas. */
export function isShownInvoice(invoice: Pick<Stripe.Invoice, 'status'>): boolean {
  return invoice.status === 'paid' || invoice.status === 'open' || invoice.status === 'uncollectible'
}

/** `openSubscriptionId` : abonnement en cours de l'organisation, dont les factures se règlent ; null s'il n'y en a pas. */
export function invoiceView(invoice: Stripe.Invoice, now: Date, openSubscriptionId: string | null): InvoiceView {
  const tax = (invoice.total_taxes ?? []).reduce((sum, t) => sum + t.amount, 0)
  const due = invoice.status === 'open' || invoice.status === 'uncollectible'
  const exclTax = invoice.total_excluding_tax ?? invoice.total - tax
  const { label: statusLabel, tone } = statusOf(invoice, now, openSubscriptionId)
  return {
    id: invoice.id,
    number: invoice.number ?? '—',
    issuedAt: iso(invoice.status_transitions.finalized_at ?? invoice.created),
    label: labelOf(invoice),
    exclTaxText: moneyText(exclTax, invoice.currency),
    taxText: moneyText(tax, invoice.currency),
    totalText: moneyText(invoice.total, invoice.currency),
    statusLabel,
    tone,
    payUrl: due && !isAbandonedPayment(invoice) && !isFromEndedSubscription(invoice, openSubscriptionId) ? stripeUrl(invoice.hosted_invoice_url) : null,
    pdfUrl: stripeUrl(invoice.invoice_pdf),
  }
}

export interface SubscriptionTimeline {
  /** Fin de la période payée, et prochain prélèvement si l'abonnement continue. */
  periodEndsAt: string | null
  /** Fin programmée (résiliation demandée) ; null : l'abonnement se renouvelle. */
  endsAt: string | null
  /** Un prélèvement n'a pas abouti, ou une facture n'est pas réglée à son échéance. */
  overdue: boolean
}

/** Échéances d'un abonnement en cours ; null s'il ne l'est plus (résilié, jamais payé). */
export function subscriptionTimeline(sub: Pick<Stripe.Subscription, 'status' | 'items' | 'cancel_at' | 'cancel_at_period_end'>): SubscriptionTimeline | null {
  if (sub.status === 'canceled' || sub.status === 'incomplete' || sub.status === 'incomplete_expired') return null
  const end = sub.items.data[0]?.current_period_end
  const periodEndsAt = end ? iso(end) : null
  // Le portail Stripe peut programmer une date (`cancel_at`) au lieu de la fin de période.
  return {
    periodEndsAt,
    endsAt: sub.cancel_at ? iso(sub.cancel_at) : sub.cancel_at_period_end ? periodEndsAt : null,
    overdue: sub.status === 'past_due' || sub.status === 'unpaid',
  }
}

/** Champs Stripe qui annulent une résiliation programmée, selon la façon dont elle l'a été ; {} s'il n'y en a pas. */
export function keepSubscriptionParams(sub: Pick<Stripe.Subscription, 'cancel_at' | 'cancel_at_period_end'>): { cancel_at_period_end?: false; cancel_at?: '' } {
  if (sub.cancel_at_period_end) return { cancel_at_period_end: false }
  return sub.cancel_at ? { cancel_at: '' } : {}
}
