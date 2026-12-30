'use server'

import type { Models } from 'node-appwrite'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import type { UserProfile } from '@mbc/core/types'
import type Stripe from 'stripe'
import { billingCaller } from '@/lib/billing-caller'
import { billingDetailsOf, hasBillingDetails, prefilledDetails, type BillingDetails } from '@/lib/billing-details'
import { acquireSyncLock, releaseSyncLock } from '@/lib/ao/state'
import { billsOffer, checkoutStep, isAdminHold, isOpenSubscription, resumeDenial } from '@/lib/billing'
import { acceptDenial, acceptedDocument } from '@/lib/plan-offers'
import { PLAN_PRICE_CENTS, planLabel, type PaidPlanId } from '@mbc/core/plans'
import { keepSubscriptionParams, subscriptionTimeline, type SubscriptionTimeline } from '@/lib/invoices'
import { isPlanOffersConfigured, loadOffer, writeOffer } from '@/lib/plan-offers-store'
import { ensurePlanProduct, ensureVatRate, errorForLog, getStripe, isCardError } from '@/lib/stripe'
import { paymentOutcome, type PaymentOutcome } from '@/lib/stripe-billing'
import {
  ensureStripeCustomer, firstPaymentSecret, openCustomSubscription, recordedSubscription, replaceUnpaidSubscription,
} from '@/lib/stripe-subscription'
import { applySubscriptionState } from '@/lib/stripe-sync'
import { canManageTeam, roleOf, teamActionDenial } from '@/lib/team-roles'

// Abonnement de l'organisation (/recruiter/abonnement, ADR 0033, 0034, 0092) : choix et paiement d'une formule, acceptation
// de l'offre sur mesure (propriétaire et administrateurs), confirmation d'un paiement, résiliation et reprise
// (propriétaire seul). Factures, carte et coordonnées : src/app/recruiter/facturation/actions.ts. L'organisation et le
// client Stripe viennent toujours de la session, jamais du navigateur.

/**
 * Réponse d'une action de paiement : formulaire de carte à afficher (`clientSecret`), changement fait sans carte
 * (`changed`, `activated`), ou coordonnées de facturation à compléter d'abord (`detailsNeeded`, préremplies) — rien n'est
 * alors ni créé ni changé chez Stripe, et l'action est à rappeler une fois les coordonnées enregistrées.
 */
export interface CheckoutStart { clientSecret?: string; changed?: boolean; activated?: boolean; detailsNeeded?: BillingDetails; error?: string }

const UNVERIFIED_EMAIL = 'Vérifiez d’abord votre adresse e-mail (lien reçu à l’inscription) : c’est là que vos factures sont envoyées.'
/** Abonnement payé depuis l'ouverture de la page (autre onglet, autre administrateur) : le changement reste à confirmer. */
const NOW_SUBSCRIBED = 'Votre organisation a maintenant un abonnement en cours : fermez cette fenêtre, puis choisissez de nouveau pour confirmer le changement.'

/**
 * Un seul paiement préparé à la fois par organisation : deux administrateurs qui choisissent en même temps ouvriraient
 * chacun un abonnement, et l'organisation paierait les deux. Verrou d'AO_STATE, expiré de lui-même au bout de 6 min.
 */
async function withCheckoutLock(tenantId: string, act: () => Promise<CheckoutStart>): Promise<CheckoutStart> {
  const lock = await acquireSyncLock(`billing_${tenantId}`, 'abonnement', new Date())
  if (!lock) return { error: 'Un paiement est déjà en préparation pour votre organisation : réessayez dans quelques instants.' }
  try {
    return await act()
  } finally {
    await releaseSyncLock(lock)
  }
}

const isEnding = (sub: Stripe.Subscription) => sub.cancel_at_period_end || sub.cancel_at !== null

/** Coordonnées à compléter avant un paiement ; null si elles suffisent à établir une facture. */
async function missingDetails(customer: Stripe.Customer, tenant: Models.Document, user: UserProfile): Promise<BillingDetails | null> {
  const saved = billingDetailsOf(customer)
  if (hasBillingDetails(saved)) return null
  return prefilledDetails(saved, { name: String(tenant.name ?? ''), siret: (await readTenantDetails(tenant.$id)).siret, email: user.email })
}

/**
 * Acceptation de l'offre sur mesure de l'organisation (ADR 0034, étape 2) par le propriétaire ou un administrateur. Les
 * conditions et le prix sont lus sur l'offre enregistrée par l'admin, jamais dans la demande.
 * - Sur facture : l'abonnement Stripe est ouvert (ou changé) avec une facture envoyée par Stripe ; l'accès s'ouvre tout
 *   de suite (décision du 2026-11-13), une facture impayée à l'échéance le ferme (abonnement « en retard »).
 * - Par carte : `clientSecret` pour le formulaire de carte ; l'accès s'ouvre au paiement, confirmé par le webhook. Un
 *   abonnement déjà payé par carte est débité tout de suite sur cette carte (`activated`) ; refusée, rien ne change.
 * L'offre est réécrite en entier avec les conditions facturées, qui a accepté et quand ; elle est alors figée.
 */
export async function acceptCustomOfferAction(): Promise<CheckoutStart> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) return { error: 'Session expirée : rechargez la page et reconnectez-vous.' }
  if (!user.emailVerification) return { error: UNVERIFIED_EMAIL }
  if (!isPlanOffersConfigured()) return { error: 'Offres sur mesure indisponibles pour le moment : contactez le support.' }
  if (!process.env.STRIPE_SECRET_KEY) return { error: 'Paiement non configuré sur la plateforme : contactez le support.' }
  const tenantId = user.tenantId
  try {
    return await withCheckoutLock(tenantId, () => acceptOffer(user, tenantId))
  } catch (err) {
    // Type d'erreur Stripe seulement (son message peut citer une adresse e-mail), message générique au navigateur.
    console.error('[abonnement] offre sur mesure non acceptée', tenantId, errorForLog(err))
    // Abonnement en cours payé par carte : Stripe n'a rien changé (`error_if_incomplete`).
    if (isCardError(err)) return { error: 'Votre banque a refusé le paiement ou demande une vérification, rien n’a changé : remplacez votre carte (page « Facturation »), ou contactez-nous pour régler cette offre sur facture.' }
    return { error: 'Acceptation impossible pour le moment : réessayez dans quelques instants.' }
  }
}

/** Acceptation, sous le verrou de l'organisation ; une erreur de Stripe ou d'Appwrite remonte à l'action. */
async function acceptOffer(user: UserProfile, tenantId: string): Promise<CheckoutStart> {
  const SUSPENDED = 'L’abonnement de votre organisation est suspendu : contactez-nous pour le rétablir.'
  const { databases } = createAdminClient()
  const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
  const role = roleOf(user.userId, tenant as unknown as Record<string, unknown>)
  if (!canManageTeam(role)) return { error: 'Seuls le propriétaire et les administrateurs de votre organisation peuvent accepter une offre.' }
  if (isAdminHold(tenant.subscriptionStatus)) return { error: SUSPENDED }
  const now = new Date()
  const offer = await loadOffer(tenantId)
  const denial = acceptDenial(offer, tenant.plan, now)
  if (denial || !offer) return { error: denial ?? 'Aucune offre sur mesure en cours pour votre organisation.' }

  const stripe = getStripe()
  const customer = await ensureStripeCustomer(tenant, user)
  const detailsNeeded = await missingDetails(customer, tenant, user)
  if (detailsNeeded) return { detailsNeeded }
  const customerId = customer.id
  const current = await recordedSubscription(tenant)
  const interval = offer.period === 'annual' ? 'year' as const : 'month' as const
  const price = { currency: 'eur', product: await ensurePlanProduct('custom'), unit_amount: offer.priceCents, recurring: { interval } }
  const metadata = { tenantId, planId: 'custom' }
  const vatRate = await ensureVatRate()
  const default_tax_rates = [vatRate]
  const billing = offer.paymentMethod === 'invoice'
    ? { collection_method: 'send_invoice' as const, days_until_due: offer.daysUntilDue }
    : { collection_method: 'charge_automatically' as const, payment_behavior: 'error_if_incomplete' as const }
  // Offre facturée dès l'acceptation, moins ce qui reste de la formule précédente. Avec `create_prorations`, une offre
  // annuelle acceptée par un abonné mensuel n'aurait été débitée qu'un an plus tard (essai réel du 2026-12-30).
  const proration_behavior = 'always_invoice' as const
  // Abonnement jusque-là payé par carte (CARD_ONLY) : sa facture doit aussi pouvoir être réglée par virement.
  const anyMethodOnInvoice = offer.paymentMethod === 'invoice' ? { payment_settings: { payment_method_types: '' as const } } : {}

  /**
   * Écritures finales, après une relecture : jamais pendant une suspension posée entre-temps par l'admin. `open` :
   * l'accès s'ouvre tout de suite (facture, ou abonnement déjà payé) ; sinon au paiement par carte (webhook).
   */
  const finish = async (sub: Stripe.Subscription, open: boolean): Promise<{ error: string } | null> => {
    const fresh = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    if (isAdminHold(fresh.subscriptionStatus)) {
      console.error('[abonnement] abonnement Stripe ouvert pendant une suspension : à annuler à la main', tenantId, sub.id)
      return { error: SUSPENDED }
    }
    const latest = await loadOffer(tenantId)
    if (latest?.proposedAt !== offer.proposedAt) {
      // Appwrite n'a pas d'écriture conditionnelle : l'acceptation l'emporte, avec les conditions que Stripe facture.
      console.error('[abonnement] offre modifiée par l\'admin pendant l\'acceptation : conditions facturées enregistrées', tenantId)
    }
    await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, open
      ? {
        plan: 'custom',
        subscriptionStatus: 'active',
        subscriptionPeriod: offer.period,
        subscriptionAmount: Math.round(offer.priceCents / 100),
        stripeSubscriptionId: sub.id,
        ...(typeof fresh.subscriptionStartedAt === 'string' && fresh.subscriptionStartedAt ? {} : { subscriptionStartedAt: now.toISOString() }),
      }
      : { stripeSubscriptionId: sub.id })
    await writeOffer(tenantId, acceptedDocument(offer, { acceptedAt: now.toISOString(), acceptedBy: user.userId, stripeSubscriptionId: sub.id }))
    return null
  }

  // Abonnement de l'offre déjà en cours chez Stripe (celui enregistré, ou un autre de ce client dont l'enregistrement a
  // échoué) : jamais un second abonnement ; il est mis à jour s'il ne facture pas exactement l'offre, puis les écritures
  // sont refaites.
  const existing = current && current.metadata?.planId === 'custom' && isOpenSubscription(current.status)
    ? current
    : await openCustomSubscription(customerId, tenantId)
  if (existing) {
    const denied = resumeDenial(isEnding(existing), role)
    if (denied) return { error: denied }
    const item = existing.items.data[0]
    if (!item) throw new Error(`abonnement ${existing.id} sans ligne de prix`)
    const upToDate = billsOffer({
      unitAmountCents: item.price.unit_amount,
      interval: item.price.recurring?.interval ?? null,
      collectionMethod: existing.collection_method,
      daysUntilDue: existing.days_until_due,
      taxRateIds: (existing.default_tax_rates ?? []).map(rate => rate.id),
      ending: isEnding(existing),
    }, offer, vatRate)
    const sub = upToDate ? existing : await stripe.subscriptions.update(existing.id, {
      items: [{ id: item.id, price_data: price }], proration_behavior, metadata, default_tax_rates,
      ...billing, ...anyMethodOnInvoice, ...keepSubscriptionParams(existing),
    })
    return (await finish(sub, true)) ?? { activated: true }
  }

  const step = checkoutStep(current && { status: current.status, planId: current.metadata?.planId || null }, 'custom')
  if ('error' in step) return { error: step.error }

  if (step.step === 'update' && current) {
    const denied = resumeDenial(isEnding(current), role)
    if (denied) return { error: denied }
    const item = current.items.data[0]
    if (!item) throw new Error(`abonnement ${current.id} sans ligne de prix`)
    // Carte : `error_if_incomplete`, un paiement refusé laisse l'abonnement tel qu'il était (erreur ci-dessous).
    const updated = await stripe.subscriptions.update(current.id, {
      items: [{ id: item.id, price_data: price }], proration_behavior, metadata, default_tax_rates,
      ...billing, ...anyMethodOnInvoice, ...keepSubscriptionParams(current),
    })
    if (!isOpenSubscription(updated.status)) {
      console.error('[abonnement] offre sur mesure : abonnement non en cours après changement', tenantId, updated.id, updated.status)
      return { error: 'Le paiement de l’offre n’a pas abouti : vérifiez votre carte (page « Facturation »).' }
    }
    return (await finish(updated, true)) ?? { activated: true }
  }

  if (step.step === 'replace' && current && !await replaceUnpaidSubscription(tenantId, current)) return { error: NOW_SUBSCRIBED }

  if (offer.paymentMethod === 'invoice') {
    // Clé liée à l'offre : une nouvelle tentative (écriture échouée, deux onglets) rend le même abonnement pendant les
    // 24 h où Stripe garde la clé ; au-delà, openCustomSubscription le retrouve.
    const created = await stripe.subscriptions.create(
      { customer: customerId, items: [{ price_data: price }], metadata, default_tax_rates, ...billing },
      { idempotencyKey: `mbc-offer-${tenantId}-${Date.parse(offer.proposedAt)}-${current?.id ?? 'none'}` },
    )
    return (await finish(created, true)) ?? { activated: true }
  }

  // Carte : clé à la minute, comme le choix d'une formule (un premier paiement abandonné expire en 23 h, sans frais).
  const created = await stripe.subscriptions.create({
    customer: customerId,
    items: [{ price_data: price }],
    payment_behavior: 'default_incomplete',
    payment_settings: CARD_ONLY,
    expand: ['latest_invoice.confirmation_secret'],
    metadata,
    default_tax_rates,
    collection_method: 'charge_automatically',
  }, { idempotencyKey: `mbc-subscription-${tenantId}-custom-${current?.id ?? 'none'}-${Math.floor(Date.now() / 60_000)}` })
  const refused = await finish(created, false)
  return refused ?? { clientSecret: firstPaymentSecret(created) }
}

/** Paiement par carte seulement ; la carte du premier paiement sert aux suivants. */
const CARD_ONLY = { save_default_payment_method: 'on_subscription' as const, payment_method_types: ['card' as const] }

const PAID_PLANS = new Set<string>(['essentiel', 'pro'])
const UNAVAILABLE = 'Paiement impossible à préparer pour le moment : réessayez dans quelques instants.'

/**
 * Formule payante choisie par le propriétaire ou un administrateur de l'organisation (ADR 0033, 0034), selon son
 * abonnement Stripe en cours (règles : src/lib/billing.ts) :
 * - aucun : un abonnement est ouvert et `clientSecret` sert au formulaire de carte (Stripe Elements). Il ne devient
 *   « actif » qu'au paiement, confirmé par le webhook Stripe (/api/stripe/webhook), jamais par le navigateur ;
 * - ouvert mais jamais payé : il est annulé puis remplacé ;
 * - en cours : sa formule change (`changed`), au prorata sur la facture suivante, sans second abonnement — seulement si
 *   la page a fait confirmer ce changement (`changeConfirmed`) : une page ouverte avant le paiement ne le demandait pas.
 */
export async function startSubscriptionCheckout(planId: unknown, changeConfirmed: unknown): Promise<CheckoutStart> {
  if (typeof planId !== 'string' || !PAID_PLANS.has(planId)) return { error: 'Formule inconnue.' }
  const wanted = planId as PaidPlanId
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) return { error: 'Connectez-vous avec un compte recruteur pour vous abonner.' }
  if (!user.emailVerification) return { error: UNVERIFIED_EMAIL }
  if (!process.env.STRIPE_SECRET_KEY) return { error: 'Paiement non configuré (clé Stripe manquante).' }
  const tenantId = user.tenantId

  try {
    return await withCheckoutLock(tenantId, () => preparePlan(user, tenantId, wanted, changeConfirmed === true))
  } catch (err) {
    // Détail dans les journaux (sans données personnelles), message générique au navigateur.
    console.error('[abonnement] paiement non préparé', tenantId, errorForLog(err))
    return { error: UNAVAILABLE }
  }
}

/** Choix d'une formule, sous le verrou de l'organisation ; une erreur de Stripe ou d'Appwrite remonte à l'action. */
async function preparePlan(user: UserProfile, tenantId: string, wanted: PaidPlanId, changeConfirmed: boolean): Promise<CheckoutStart> {
  const { databases } = createAdminClient()
  const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
  // Choisir la formule de l'organisation : propriétaire et administrateurs (ADR 0033), comme la page « Abonnement ».
  const role = roleOf(user.userId, tenant as unknown as Record<string, unknown>)
  if (!canManageTeam(role)) return { error: 'Seuls le propriétaire et les administrateurs de votre organisation peuvent choisir une formule.' }
  // Suspendue ou remboursée par l'admin : un changement de formule (évènement Stripe) ne doit pas la rouvrir.
  if (isAdminHold(tenant.subscriptionStatus)) {
    return { error: 'L’abonnement de votre organisation est suspendu : contactez-nous pour le rétablir.' }
  }
  const stripe = getStripe()
  const customer = await ensureStripeCustomer(tenant, user)
  const current = await recordedSubscription(tenant)
  const step = checkoutStep(current && { status: current.status, planId: current.metadata?.planId || null }, wanted)
  if ('error' in step) return { error: step.error }
  const denied = step.step === 'update' && current ? resumeDenial(isEnding(current), role) : null
  if (denied) return { error: denied }
  if (step.step === 'update' && !changeConfirmed) return { error: NOW_SUBSCRIBED }
  const detailsNeeded = await missingDetails(customer, tenant, user)
  if (detailsNeeded) return { detailsNeeded }

  const price = {
    currency: 'eur',
    product: await ensurePlanProduct(wanted),
    unit_amount: PLAN_PRICE_CENTS[wanted],
    recurring: { interval: 'month' as const },
  }
  const metadata = { tenantId, planId: wanted }
  const default_tax_rates = [await ensureVatRate()]

  if (step.step === 'update' && current) {
    // Offre sur mesure réglée sur facture : passer à une formule payée par carte demande une carte, que Stripe n'a pas.
    if (current.collection_method === 'send_invoice') {
      return { error: 'Votre abonnement est réglé sur facture : contactez-nous pour changer de formule.' }
    }
    const item = current.items.data[0]
    if (!item) throw new Error(`abonnement ${current.id} sans ligne de prix`)
    // Changer de formule, c'est continuer : une résiliation programmée est annulée.
    await stripe.subscriptions.update(current.id, {
      items: [{ id: item.id, price_data: price }], proration_behavior: 'create_prorations', metadata, default_tax_rates, ...keepSubscriptionParams(current),
    })
    // Stripe a accepté le changement : la formule affichée change tout de suite. Si cette écriture échoue, le changement
    // est fait quand même, et le webhook (customer.subscription.updated) écrit les mêmes valeurs.
    await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, { plan: wanted, subscriptionPeriod: 'monthly', subscriptionAmount: Math.round(PLAN_PRICE_CENTS[wanted] / 100) })
      .catch(err => console.error('[abonnement] formule changée chez Stripe, organisation pas encore à jour', tenantId, err instanceof Error ? err.message : String(err)))
    return { changed: true }
  }

  if (step.step === 'replace' && current && !await replaceUnpaidSubscription(tenantId, current)) return { error: NOW_SUBSCRIBED }

  // Clé d'idempotence (organisation, formule, abonnement remplacé, minute) : deux demandes simultanées (deux onglets,
  // double rendu) ouvrent le même abonnement au lieu de deux dont un seul serait payé ; la minute évite que Stripe
  // rende, dans les 24 h où il garde la clé, un abonnement ouvert plus tôt et expiré depuis.
  const minute = Math.floor(Date.now() / 60_000)
  const subscription = await stripe.subscriptions.create({
    customer: customer.id,
    items: [{ price_data: price }],
    payment_behavior: 'default_incomplete',
    payment_settings: CARD_ONLY,
    expand: ['latest_invoice.confirmation_secret'],
    metadata,
    default_tax_rates,
  }, { idempotencyKey: `mbc-subscription-${tenantId}-${wanted}-${current?.id ?? 'none'}-${minute}` })

  await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, { stripeSubscriptionId: subscription.id })
  return { clientSecret: firstPaymentSecret(subscription) }
}

export interface PaymentCheck {
  /** `none` : aucun paiement à confirmer pour l'organisation. */
  outcome?: PaymentOutcome | 'none'
  /** Formule payée (« Pro »), si le paiement est confirmé. */
  planName?: string
  error?: string
}

/**
 * Page de confirmation : où en est le paiement de l'abonnement enregistré, relu chez Stripe (rien n'est cru du
 * navigateur). Confirmé, l'organisation est mise à jour tout de suite, par la même règle que le webhook, qui peut arriver
 * quelques secondes plus tard, ou avant.
 */
export async function checkPaymentAction(): Promise<PaymentCheck> {
  const caller = await billingCaller()
  if ('error' in caller) return caller
  const { tenant, role } = caller
  if (!canManageTeam(role)) return { error: 'Réservé au propriétaire et aux administrateurs de l’organisation.' }
  try {
    const sub = await recordedSubscription(tenant)
    if (!sub) return { outcome: 'none' }
    const outcome = await paymentOutcome(sub)
    if (outcome !== 'active') return { outcome }
    await applySubscriptionState('payment_succeeded', sub, true, 'confirmation')
    return { outcome, planName: planLabel(sub.metadata?.planId ?? '') }
  } catch (err) {
    console.error('[abonnement] confirmation du paiement impossible', tenant.$id, errorForLog(err))
    return { error: 'Confirmation illisible pour le moment : votre paiement n’est pas perdu, réessayez dans quelques instants.' }
  }
}

/** Abonnement en cours de l'organisation, pour son propriétaire (résiliation, reprise) ; `error` : à montrer tel quel. */
async function ownedSubscription(): Promise<{ sub: Stripe.Subscription; timeline: SubscriptionTimeline } | { error: string }> {
  const caller = await billingCaller()
  if ('error' in caller) return caller
  const denied = teamActionDenial(caller.role, 'billing')
  if (denied) return { error: denied }
  const sub = await recordedSubscription(caller.tenant)
  const timeline = sub && subscriptionTimeline(sub)
  return sub && timeline ? { sub, timeline } : { error: 'Aucun abonnement en cours chez Stripe pour votre organisation : contactez le support.' }
}

/**
 * Résiliation par le propriétaire : à la fin de la période payée, jamais tout de suite (décision du 2026-12-30). Ouverte
 * aussi à une organisation suspendue ou en retard de paiement : elle doit pouvoir cesser d'être facturée.
 */
export async function cancelSubscriptionAction(): Promise<{ error?: string }> {
  try {
    const owned = await ownedSubscription()
    if ('error' in owned) return owned
    if (!owned.timeline.endsAt) await getStripe().subscriptions.update(owned.sub.id, { cancel_at_period_end: true })
    return {}
  } catch (err) {
    console.error('[abonnement] résiliation impossible', errorForLog(err))
    return { error: 'Résiliation impossible pour le moment : votre abonnement continue. Réessayez dans quelques instants.' }
  }
}

/** Reprise d'un abonnement dont la résiliation est programmée, avant la date de fin. */
export async function resumeSubscriptionAction(): Promise<{ error?: string }> {
  try {
    const owned = await ownedSubscription()
    if ('error' in owned) return owned
    if (owned.timeline.endsAt) await getStripe().subscriptions.update(owned.sub.id, keepSubscriptionParams(owned.sub))
    return {}
  } catch (err) {
    console.error('[abonnement] reprise impossible', errorForLog(err))
    return { error: 'Reprise impossible pour le moment : la résiliation reste programmée. Réessayez dans quelques instants.' }
  }
}
