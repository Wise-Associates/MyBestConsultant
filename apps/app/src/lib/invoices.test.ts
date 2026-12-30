import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type Stripe from 'stripe'
import { invoiceView, isShownInvoice, keepSubscriptionParams, moneyText, subscriptionTimeline } from './invoices'

const NOW = new Date('2027-01-10T10:00:00.000Z')
const at = (iso: string) => Date.parse(iso) / 1000
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

const invoice = (patch: Record<string, unknown> = {}): Stripe.Invoice => ({
  id: 'in_1', number: 'MBC-0001', status: 'paid', currency: 'eur', total: 9900, total_excluding_tax: 8250, total_taxes: [{ amount: 1650 }],
  created: at('2027-01-03T10:00:00Z'), status_transitions: { finalized_at: at('2027-01-03T10:05:00Z') }, billing_reason: 'subscription_cycle',
  collection_method: 'charge_automatically', due_date: null, hosted_invoice_url: 'https://invoice.stripe.com/i/1', invoice_pdf: 'https://pay.stripe.com/1/pdf',
  parent: { subscription_details: { subscription: 'sub_1', metadata: { planId: 'essentiel' } } },
  lines: { data: [{ period: { start: at('2027-01-03T10:00:00Z'), end: at('2027-02-03T10:00:00Z') } }] },
  ...patch,
} as unknown as Stripe.Invoice)

describe('factures affichées', () => {
  it('montre le prix hors taxes, la TVA et le total d\'une facture payée', () => {
    const view = invoiceView(invoice(), NOW, 'sub_1')
    assert.deepEqual([view.exclTaxText, view.taxText, view.totalText].map(plain), ['82,50 €', '16,50 €', '99,00 €'])
    assert.equal(view.label, 'Formule Essentiel, du 3 janv. 2027 au 3 févr. 2027')
    assert.equal(view.statusLabel, 'Payée')
    assert.equal(view.payUrl, null)
    assert.equal(view.pdfUrl, 'https://pay.stripe.com/1/pdf')
  })

  it('lit une ancienne facture sans TVA sans inventer de montant', () => {
    const view = invoiceView(invoice({ total_excluding_tax: null, total_taxes: null, parent: null }), NOW, 'sub_1')
    assert.deepEqual([view.exclTaxText, view.taxText].map(plain), ['99,00 €', '0,00 €'])
    assert.match(view.label, /^Abonnement, du/)
  })

  it('propose de payer une facture due, et dit si elle est en retard', () => {
    const due = invoiceView(invoice({ status: 'open', collection_method: 'send_invoice', due_date: at('2027-02-01T00:00:00Z') }), NOW, 'sub_1')
    assert.match(due.statusLabel, /À régler avant le 1 févr\. 2027/)
    assert.equal(due.payUrl, 'https://invoice.stripe.com/i/1')
    const late = invoiceView(invoice({ status: 'open', collection_method: 'send_invoice', due_date: at('2027-01-05T00:00:00Z') }), NOW, 'sub_1')
    assert.equal(late.tone, 'error')
    assert.equal(invoiceView(invoice({ status: 'open' }), NOW, 'sub_1').statusLabel, 'À payer')
  })

  it('distingue un premier paiement abandonné d\'une facture due', () => {
    const abandoned = invoiceView(invoice({ status: 'open', billing_reason: 'subscription_create' }), NOW, 'sub_1')
    assert.equal(abandoned.statusLabel, 'Paiement non terminé')
    // Pas de lien pour la régler : son abonnement a pu être remplacé, le paiement n'ouvrirait rien.
    assert.equal(abandoned.payUrl, null)
    // Première facture d'une offre sur facture : elle se règle bien.
    const firstByInvoice = invoiceView(invoice({ status: 'open', billing_reason: 'subscription_create', collection_method: 'send_invoice', due_date: at('2027-02-05T00:00:00Z') }), NOW, 'sub_1')
    assert.equal(firstByInvoice.payUrl, 'https://invoice.stripe.com/i/1')
  })

  it('ne fait pas régler le prélèvement impayé d\'un abonnement terminé : rien ne rouvrirait', () => {
    for (const current of [null, 'sub_nouveau']) {
      const old = invoiceView(invoice({ status: 'open' }), NOW, current)
      assert.equal(old.payUrl, null)
      assert.equal(old.statusLabel, 'Impayée, abonnement terminé')
    }
    // Facture à régler par virement : due, même après la fin de l'abonnement.
    assert.ok(invoiceView(invoice({ status: 'open', collection_method: 'send_invoice', due_date: at('2027-01-05T00:00:00Z') }), NOW, null).payUrl)
    assert.equal(invoiceView(invoice(), NOW, null).statusLabel, 'Payée')
  })

  it('ne fait un lien que d\'une adresse https', () => {
    assert.equal(invoiceView(invoice({ invoice_pdf: 'javascript:alert(1)' }), NOW, 'sub_1').pdfUrl, null)
  })

  it('cache les brouillons et les factures annulées', () => {
    const shown = ['draft', 'open', 'paid', 'uncollectible', 'void', null].filter(status => isShownInvoice({ status } as never))
    assert.deepEqual(shown, ['open', 'paid', 'uncollectible'])
  })

  it('écrit les montants à la française', () => {
    assert.equal(plain(moneyText(123456, 'eur')), '1 234,56 €')
  })
})

describe('échéances de l\'abonnement', () => {
  const end = at('2027-02-03T10:00:00Z')
  const sub = (patch: Record<string, unknown>) => ({ status: 'active', items: { data: [{ current_period_end: end }] }, cancel_at: null, cancel_at_period_end: false, ...patch }) as unknown as Stripe.Subscription

  it('distingue un renouvellement d\'une résiliation programmée', () => {
    assert.deepEqual(subscriptionTimeline(sub({})), { periodEndsAt: '2027-02-03T10:00:00.000Z', endsAt: null, overdue: false })
    assert.equal(subscriptionTimeline(sub({ cancel_at_period_end: true }))?.endsAt, '2027-02-03T10:00:00.000Z')
    assert.equal(subscriptionTimeline(sub({ cancel_at: at('2027-03-01T00:00:00Z') }))?.endsAt, '2027-03-01T00:00:00.000Z')
    for (const status of ['past_due', 'unpaid']) assert.equal(subscriptionTimeline(sub({ status }))?.overdue, true, status)
    for (const status of ['canceled', 'incomplete', 'incomplete_expired']) assert.equal(subscriptionTimeline(sub({ status })), null, status)
  })

  it('annule une résiliation comme elle a été programmée', () => {
    assert.deepEqual(keepSubscriptionParams({ cancel_at_period_end: true, cancel_at: end }), { cancel_at_period_end: false })
    assert.deepEqual(keepSubscriptionParams({ cancel_at_period_end: false, cancel_at: end }), { cancel_at: '' })
    assert.deepEqual(keepSubscriptionParams({ cancel_at_period_end: false, cancel_at: null }), {})
  })
})
