'use server'

import { z } from 'zod'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { Query } from 'node-appwrite'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { isTenantDetailsConfigured, listOrganisationSettings, readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { revalidatePath } from 'next/cache'
import { adminEditDenial, offerDocument, offerPriceText, offerState, type OfferInput, type OfferState, type PlanOffer } from '@/lib/plan-offers'
import { statusAfterSuspension } from '@/lib/admin/deletion-guards'
import { changeOrganisationSetting } from '@/lib/admin/org-admin'
import { isAdminHold } from '@/lib/billing'
import { STRIPE_MISSING } from '@/lib/billing-caller'
import { errorForLog } from '@/lib/stripe'
import { invoiceCursor, listInvoices, type InvoicePage } from '@/lib/stripe-billing'
import { recordedSubscription } from '@/lib/stripe-subscription'
import { accessClock } from '@/lib/trial-policy'
import { TRIAL_MONTHS } from '@mbc/core/plans'
import { TRIAL_MONTHS_MAX, trialMonthsSchema } from '@mbc/core/organisation-settings'
import { isPlanOffersConfigured, loadOffer, loadOffers, withdrawOffer, writeOffer } from '@/lib/plan-offers-store'

async function requireAdmin() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'admin') throw new Error('Non autorisé')
  return user
}

export type SubStatus = 'active' | 'trialing' | 'past_due' | 'suspended' | 'cancelled' | 'refunded'
export type BillingPeriod = 'monthly' | 'annual'

/** Offre sur mesure d'une organisation, pour la liste et le formulaire de l'admin (ADR 0034). */
export interface AdminOffer {
  state: OfferState
  priceText: string
  acceptedAt: string | null
  /** Pourquoi l'offre ne peut pas être modifiée ni retirée (adminEditDenial) ; null si elle le peut. */
  lockedReason: string | null
  /** Conditions, pour pré-remplir le formulaire (`validUntil` : AAAA-MM-JJ). */
  input: OfferInput
}

export interface Subscriber {
  tenantId: string
  companyName: string
  recruiterName: string
  recruiterEmail: string
  /** Formule (plans.ts) ; `gold` / `max` : anciennes formules de l'admin, encore lisibles. */
  plan: string | null
  status: SubStatus | null
  period: BillingPeriod | null
  amount: number | null
  startedAt: string | null
  notes: string
  /** Création de l'organisation : début de son essai gratuit. */
  createdAt: string
  /** Durée de l'essai choisie par l'admin, en mois ; null : la durée par défaut. */
  trialMonths: number | null
  /** L'organisation a un client Stripe : ses factures peuvent être lues. */
  hasStripeCustomer: boolean
  offer: AdminOffer | null
}

function adminOffer(offer: PlanOffer | undefined, tenantPlan: unknown, now: Date): AdminOffer | null {
  if (!offer) return null
  const { terms } = offer
  return {
    state: offerState(offer, now),
    priceText: offerPriceText(offer),
    acceptedAt: offer.acceptedAt,
    lockedReason: adminEditDenial(offer, tenantPlan, now),
    input: {
      name: offer.name,
      priceCents: offer.priceCents,
      period: offer.period,
      paymentMethod: offer.paymentMethod,
      daysUntilDue: offer.daysUntilDue,
      maxUsers: terms.maxUsers,
      maxActiveJobs: terms.maxActiveJobs,
      features: (Object.keys(terms.features) as (keyof typeof terms.features)[]).filter(f => terms.features[f]),
      dailyQuotas: { ...terms.dailyQuotas },
      validUntil: offer.validUntil.slice(0, 10),
    },
  }
}

export interface SubscriberList {
  subscribers: Subscriber[]
  offersEnabled: boolean
  /** La durée de l'essai peut être changée (collection `tenant_details` configurée). */
  trialSettingEnabled: boolean
  /** Date à partir de laquelle la fin de l'essai est appliquée ; null : pas encore (trial-policy.ts). */
  trialEnforcedSince: string | null
  error?: string
}

export async function getSubscribers(): Promise<SubscriberList> {
  try {
    await requireAdmin()
    const { databases } = createAdminClient()

    // Réglages illisibles : la liste échoue, plutôt que d'afficher une durée d'essai fausse, qu'un enregistrement écrirait.
    const [tenants, settings] = await Promise.all([
      databases.listDocuments(DB_ID, COLLECTIONS.TENANTS, [Query.limit(500)]),
      listOrganisationSettings(),
    ])
    const recruiterIds = tenants.documents.map(t => t.recruiterId as string).filter(Boolean)

    const usersByAuthId = new Map<string, { name: string; email: string }>()
    if (recruiterIds.length > 0) {
      const users = await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [
        Query.equal('userId', recruiterIds),
        Query.limit(500),
      ])
      for (const u of users.documents) {
        usersByAuthId.set(u.userId as string, {
          name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim(),
          email: (u.email as string) ?? '',
        })
      }
    }

    // Offres sur mesure (ADR 0034) : illisibles, la liste s'affiche sans elles (journalisé).
    const { now, trialEnforcedSince } = accessClock()
    const offers = await loadOffers(tenants.documents.map(t => t.$id)).catch(err => {
      console.error('[admin abonnements] offres sur mesure illisibles', err instanceof Error ? err.message : String(err))
      return new Map<string, PlanOffer>()
    })

    const subscribers: Subscriber[] = tenants.documents.map(t => {
      const recruiter = usersByAuthId.get(t.recruiterId as string)
      return {
        tenantId: t.$id,
        companyName: t.name as string,
        recruiterName: recruiter?.name ?? '—',
        recruiterEmail: recruiter?.email ?? '—',
        plan: (t.plan as string) || null,
        status: (t.subscriptionStatus as SubStatus) || null,
        period: (t.subscriptionPeriod as BillingPeriod) || null,
        amount: (t.subscriptionAmount as number) ?? null,
        startedAt: (t.subscriptionStartedAt as string) || null,
        notes: (t.subscriptionNotes as string) || '',
        createdAt: t.$createdAt,
        trialMonths: settings.get(t.$id)?.trialMonths ?? null,
        hasStripeCustomer: !!t.stripeCustomerId,
        offer: adminOffer(offers.get(t.$id), t.plan, now),
      }
    })

    return { subscribers, offersEnabled: isPlanOffersConfigured(), trialSettingEnabled: isTenantDetailsConfigured(), trialEnforcedSince: trialEnforcedSince?.toISOString() ?? null }
  } catch (e) {
    return { subscribers: [], offersEnabled: false, trialSettingEnabled: false, trialEnforcedSince: null, error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

/** Factures Stripe d'une organisation, les plus récentes d'abord (ADR 0092) ; `before` : la suite après cette facture. */
export async function getTenantInvoices(tenantId: string, before: string | null): Promise<InvoicePage | { error: string }> {
  try {
    await requireAdmin()
    if (!tenantIdSchema.safeParse(tenantId).success || (before !== null && !invoiceCursor(before))) return { error: 'Organisation ou facture invalide.' }
    if (!process.env.STRIPE_SECRET_KEY) return { error: STRIPE_MISSING }
    const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    return await listInvoices(tenant, before, new Date())
  } catch (err) {
    console.error('[admin abonnements] factures illisibles', errorForLog(err))
    return { error: 'Factures illisibles pour le moment : réessayez dans quelques instants.' }
  }
}

// Formules (plans.ts) et anciennes formules de l'admin, pour qu'un abonné « Gold » modifié sans changer de formule la garde.
const subscriptionSchema = z.object({
  plan: z.enum(['free', 'essentiel', 'pro', 'custom', 'gold', 'max']).nullable(),
  status: z.enum(['active', 'trialing', 'past_due', 'suspended', 'cancelled', 'refunded']).nullable(),
  period: z.enum(['monthly', 'annual']).nullable(),
  amount: z.number().int().min(0).max(10_000_000).nullable(),
  trialMonths: trialMonthsSchema.optional(),
})
const tenantIdSchema = z.string().regex(/^[\w-]{1,36}$/)

const SUSPENDED_FROM_PAGE = 'Organisation suspendue depuis sa fiche (Entreprises) : réactivez-la là, ce qui remet aussi ses comptes.'

/**
 * Organisation suspendue depuis sa fiche (ADR 0073) : son statut d'abonnement se change là, avec ses comptes ; changé ici,
 * le statut et les comptes désactivés divergeraient (lecture des boîtes AO relancée pendant la suspension…).
 */
async function suspendedFromItsPage(tenantId: string): Promise<boolean> {
  return isDocumentId(tenantId) && (await readTenantDetails(tenantId)).suspendedAt !== null
}

export async function updateSubscription(tenantId: string, input: {
  plan: string | null
  status: SubStatus | null
  period: BillingPeriod | null
  amount: number | null
  /** Durée de l'essai en mois, null pour la durée par défaut ; absente : inchangée. */
  trialMonths?: number | null
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const admin = await requireAdmin()
    if (!trialMonthsSchema.optional().safeParse(input?.trialMonths).success) return { error: `Durée de l'essai : un nombre entier de mois, de 1 à ${TRIAL_MONTHS_MAX}, ou vide pour ${TRIAL_MONTHS} mois.` }
    const parsed = subscriptionSchema.safeParse(input)
    if (!parsed.success || !tenantIdSchema.safeParse(tenantId).success) return { error: 'Formule, statut, période ou montant (entier) invalide.' }
    const data = parsed.data
    if (await suspendedFromItsPage(tenantId)) return { error: SUSPENDED_FROM_PAGE }
    // Écrite seulement si elle change : une formule reste modifiable sur un projet qui n'a pas encore l'attribut (schema:push).
    if (data.trialMonths !== undefined && data.trialMonths !== (await readTenantDetails(tenantId)).trialMonths) {
      const saved = await changeOrganisationSetting(admin.userId, tenantId, { trialMonths: data.trialMonths })
      if (saved.error) return { error: saved.error }
    }
    const { databases } = createAdminClient()
    const payload: Record<string, unknown> = {
      plan: data.plan,
      subscriptionStatus: data.status,
      subscriptionPeriod: data.period,
      subscriptionAmount: data.amount,
    }
    // Set the start date the first time a plan becomes active
    if (data.plan && data.status === 'active') {
      const doc = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
      if (!doc.subscriptionStartedAt) payload.subscriptionStartedAt = new Date().toISOString()
    }
    await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, payload)
    revalidatePath('/admin/subscriptions')
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

/**
 * « Suspendre » / « Réactiver » de la liste. Réactivée, une organisation abonnée chez Stripe reprend l'état que Stripe
 * donne maintenant : résiliée ou impayée pendant la suspension (le webhook ne lève jamais une suspension), elle ne
 * redevient pas « active » sans payer. Stripe injoignable : rien n'est changé. Rend l'état enregistré.
 */
export async function setSuspendedAction(tenantId: unknown, suspended: unknown): Promise<{ status?: SubStatus; error?: string }> {
  try {
    await requireAdmin()
    const id = tenantIdSchema.safeParse(tenantId)
    if (!id.success || typeof suspended !== 'boolean') return { error: 'Demande invalide : rechargez la page.' }
    if (await suspendedFromItsPage(id.data)) return { error: SUSPENDED_FROM_PAGE }
    const { databases } = createAdminClient()
    let status: SubStatus = 'suspended'
    if (!suspended) {
      const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, id.data)
      if (!isAdminHold(tenant.subscriptionStatus)) return { error: 'Cette organisation n’est plus suspendue : rechargez la page.' }
      const stripeStatus = tenant.stripeSubscriptionId ? (await recordedSubscription(tenant))?.status ?? null : undefined
      // À partir de « active », la règle ne rend que des valeurs de SubStatus (testée dans deletion-guards.test.ts).
      status = statusAfterSuspension('active', stripeStatus) as SubStatus
    }
    await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, id.data, { subscriptionStatus: status })
    revalidatePath('/admin/subscriptions')
    return { status }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

export async function grantFreeMonth(tenantId: string): Promise<{ ok?: boolean; error?: string }> {
  try {
    await requireAdmin()
    const { databases } = createAdminClient()
    const doc = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    const existingNotes = (doc.subscriptionNotes as string) || ''
    const entry = `Mois offert le ${new Date().toLocaleDateString('fr-FR')}`
    await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, {
      subscriptionNotes: existingNotes ? `${existingNotes}\n${entry}` : entry,
    })
    revalidatePath('/admin/subscriptions')
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

/**
 * Prépare (ou remplace) l'offre sur mesure d'une organisation (ADR 0034) : une proposition, que son propriétaire ou un
 * administrateur accepte depuis /recruiter/abonnement. Une offre déjà acceptée est figée (adminEditDenial).
 */
export async function saveCustomOfferAction(tenantId: unknown, input: unknown): Promise<{ offer?: AdminOffer; error?: string }> {
  try {
    await requireAdmin()
    if (!isPlanOffersConfigured()) return { error: 'Offres sur mesure indisponibles : APPWRITE_COLLECTION_PLAN_OFFERS non définie.' }
    const id = tenantIdSchema.safeParse(tenantId)
    if (!id.success) return { error: 'Organisation introuvable.' }
    const now = new Date()
    const doc = offerDocument(input, now)
    if ('error' in doc) return { error: doc.error }
    // Relues juste avant l'écriture : l'organisation doit exister (404 sinon), et une offre acceptée entre-temps n'est
    // pas écrasée (Appwrite n'a pas d'écriture conditionnelle : il reste un instant entre lecture et écriture, ADR 0034).
    const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, id.data)
    const denied = adminEditDenial(await loadOffer(id.data), tenant.plan, now)
    if (denied) return { error: denied }
    await writeOffer(id.data, doc.data)
    revalidatePath('/admin/subscriptions')
    const saved = await loadOffer(id.data)
    return { offer: adminOffer(saved ?? undefined, tenant.plan, now) ?? undefined }
  } catch (e) {
    console.error('[admin abonnements] offre sur mesure non enregistrée', e instanceof Error ? e.message : String(e))
    return { error: 'Offre non enregistrée : réessayez dans quelques instants.' }
  }
}

/** Retire une offre sur mesure proposée (une offre acceptée reste : la formule de l'organisation se change d'abord). */
export async function withdrawCustomOfferAction(tenantId: unknown): Promise<{ ok?: boolean; error?: string }> {
  try {
    await requireAdmin()
    const id = tenantIdSchema.safeParse(tenantId)
    if (!id.success || !isPlanOffersConfigured()) return { error: 'Offre introuvable.' }
    const offer = await loadOffer(id.data)
    if (!offer || offer.status === 'withdrawn') return { error: 'Offre introuvable.' }
    const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, id.data)
    const denied = adminEditDenial(offer, tenant.plan, new Date())
    if (denied) return { error: denied }
    await withdrawOffer(id.data)
    revalidatePath('/admin/subscriptions')
    return { ok: true }
  } catch (e) {
    console.error('[admin abonnements] offre sur mesure non retirée', e instanceof Error ? e.message : String(e))
    return { error: 'Offre non retirée : réessayez dans quelques instants.' }
  }
}
