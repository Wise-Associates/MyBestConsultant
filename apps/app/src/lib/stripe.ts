import Stripe from 'stripe'
import type { StripePlanId } from '@/lib/billing'

// Client Stripe côté serveur — jamais importé depuis un composant client. Construit à la demande
// (pas au chargement du module) : sinon, tant que STRIPE_SECRET_KEY n'est pas configurée sur
// l'hébergement, Stripe lève une erreur dès l'import du module et fait planter tout le build.
// 20 s au plus par appel, une nouvelle tentative sur erreur réseau (le SDK y ajoute une clé d'idempotence : rejouer une
// création ne la double pas).
let _stripe: Stripe | null = null
export function getStripe(): Stripe {
  if (!_stripe) _stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', { timeout: 20_000, maxNetworkRetries: 1 })
  return _stripe
}

export const PLAN_NAME: Record<StripePlanId, string> = {
  essentiel: 'MyBestConsultant — Essentiel',
  pro: 'MyBestConsultant — Pro',
  custom: 'MyBestConsultant — Sur mesure',
}

// ID fixe : un Product Stripe par plan, créé une seule fois puis réutilisé (price_data.product_data
// n'est pas accepté par subscriptions.create — il faut un Product existant, voir Stripe doc).
const PLAN_PRODUCT_ID: Record<StripePlanId, string> = {
  essentiel: 'mbc-plan-essentiel',
  pro: 'mbc-plan-pro',
  custom: 'mbc-plan-custom',
}

/**
 * Pour les journaux : type, code et statut d'une erreur Stripe, jamais son message (il peut citer une adresse e-mail,
 * « Invalid email address: … ») ; le message des autres erreurs.
 */
export function errorForLog(err: unknown): string {
  const e = err as { type?: unknown; code?: unknown; statusCode?: unknown } | null
  if (e && typeof e.type === 'string' && e.type.startsWith('Stripe')) {
    return [e.type, typeof e.code === 'string' ? e.code : '', typeof e.statusCode === 'number' ? `(${e.statusCode})` : ''].filter(Boolean).join(' ')
  }
  return err instanceof Error ? err.message : String(err)
}

/** Code HTTP d'une erreur du SDK Stripe (404 : objet introuvable). */
export function stripeStatusOf(err: unknown): number | undefined {
  return (err as { statusCode?: number } | null)?.statusCode
}

/** Code d'une erreur du SDK Stripe (« tax_id_invalid »…). */
export function stripeCodeOf(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code
}

/** Paiement refusé par la banque, ou à vérifier par le porteur de la carte (3-D Secure). */
export function isCardError(err: unknown): boolean {
  return (err as { type?: string } | null)?.type === 'StripeCardError'
}

export async function ensurePlanProduct(planId: StripePlanId): Promise<string> {
  const stripe = getStripe()
  const id = PLAN_PRODUCT_ID[planId]
  try {
    await stripe.products.retrieve(id)
  } catch (err) {
    // Seul « introuvable » crée le produit ; une panne remonte (avant : toute erreur tentait une création).
    if (stripeStatusOf(err) !== 404) throw err
    await stripe.products.create({ id, name: PLAN_NAME[planId] })
  }
  return id
}

/** TVA comprise dans les prix affichés (décision du 2026-12-30, ADR 0092) : 99 € TTC = 82,50 € HT + 16,50 € de TVA. */
export const VAT_PERCENT = 20
const VAT_RATE_KEY = 'tva-fr-20-comprise'

/** Taux de TVA de la plateforme parmi ceux du compte Stripe (reconnu à sa marque, posée par ensureVatRate). */
export function isPlatformVatRate(rate: Pick<Stripe.TaxRate, 'active' | 'inclusive' | 'percentage' | 'metadata'>): boolean {
  return rate.active && rate.inclusive && rate.percentage === VAT_PERCENT && rate.metadata?.mbc === VAT_RATE_KEY
}

/**
 * Identifiant du taux de TVA de la plateforme, créé une seule fois. Stripe n'accepte pas d'identifiant choisi pour un
 * taux : il est retrouvé par sa marque ; la clé d'idempotence évite deux créations simultanées.
 */
export async function ensureVatRate(): Promise<string> {
  const stripe = getStripe()
  const { data } = await stripe.taxRates.list({ active: true, inclusive: true, limit: 100 })
  const existing = data.find(isPlatformVatRate)
  if (existing) return existing.id
  const created = await stripe.taxRates.create({
    display_name: 'TVA', percentage: VAT_PERCENT, inclusive: true, country: 'FR', tax_type: 'vat', metadata: { mbc: VAT_RATE_KEY },
  }, { idempotencyKey: `mbc-tax-rate-${VAT_RATE_KEY}` })
  return created.id
}

const PORTAL_KEY = 'changement-de-carte'

/** Réglages du portail Stripe utilisés par la plateforme, reconnus à leur marque. */
export function isPlatformPortal(config: Pick<Stripe.BillingPortal.Configuration, 'active' | 'metadata'>): boolean {
  return config.active && config.metadata?.mbc === PORTAL_KEY
}

/**
 * Page Stripe qui remplace la carte, et rien d'autre : résiliation et changement de formule passent par nos pages, qui
 * appliquent nos règles (jamais deux abonnements, suspension, TVA). Réglages créés une fois par la plateforme : ceux du
 * tableau de bord ne sont pas lus, et leur absence en production ne bloque pas la page.
 */
export async function cardPortalUrl(customer: string, returnUrl: string): Promise<string> {
  const stripe = getStripe()
  const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 })
  const configuration = data.find(isPlatformPortal) ?? await stripe.billingPortal.configurations.create({
    name: 'MyBestConsultant — changement de carte',
    features: { payment_method_update: { enabled: true } },
    metadata: { mbc: PORTAL_KEY },
  }, { idempotencyKey: `mbc-portal-${PORTAL_KEY}` })
  const session = await stripe.billingPortal.sessions.create({
    customer,
    configuration: configuration.id,
    return_url: returnUrl,
    flow_data: { type: 'payment_method_update', after_completion: { type: 'redirect', redirect: { return_url: returnUrl } } },
  })
  // Adresse de Stripe seulement : le navigateur y est envoyé tel quel.
  if (!session.url.startsWith('https://')) throw new Error('adresse du portail inattendue')
  return session.url
}
