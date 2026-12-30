'use server'

import { revalidatePath } from 'next/cache'
import { siteUrls } from '@mbc/core/site-zone'
import { billingCaller } from '@/lib/billing-caller'
import { parseBillingDetails } from '@/lib/billing-details'
import { subscriptionTimeline } from '@/lib/invoices'
import { invoiceCursor, keepCardOnCustomer, listInvoices, saveBillingDetails, type InvoicePage } from '@/lib/stripe-billing'
import { cardPortalUrl, errorForLog, stripeCodeOf } from '@/lib/stripe'
import { ensureStripeCustomer, recordedSubscription } from '@/lib/stripe-subscription'
import { canManageTeam, teamActionDenial } from '@/lib/team-roles'

// Facturation de l'organisation (/recruiter/facturation, ADR 0092) : factures et carte (propriétaire seul), coordonnées
// de facturation (propriétaire et administrateurs, qui paient une formule). Le client Stripe vient de l'organisation de
// la session, jamais du navigateur.

/** Factures plus anciennes que `before` (dernière facture affichée). */
export async function loadOlderInvoicesAction(before: unknown): Promise<InvoicePage | { error: string }> {
  const caller = await billingCaller()
  if ('error' in caller) return caller
  const denied = teamActionDenial(caller.role, 'billing')
  if (denied) return { error: denied }
  const cursor = invoiceCursor(before)
  if (!cursor) return { error: 'Factures introuvables : rechargez la page.' }
  try {
    // Facture d'un autre client : Stripe refuse ce point de départ, la liste reste celle du client de l'organisation.
    return await listInvoices(caller.tenant, cursor, new Date())
  } catch (err) {
    console.error('[facturation] factures illisibles', caller.tenant.$id, errorForLog(err))
    return { error: 'Factures illisibles pour le moment : réessayez dans quelques instants.' }
  }
}

/** Enregistre les coordonnées de facturation (page « Facturation », ou première étape d'un paiement). */
export async function saveBillingDetailsAction(raw: unknown): Promise<{ error?: string }> {
  const caller = await billingCaller()
  if ('error' in caller) return caller
  if (!canManageTeam(caller.role)) return { error: 'Réservé au propriétaire et aux administrateurs de l’organisation.' }
  const parsed = parseBillingDetails(raw)
  if ('error' in parsed) return parsed
  try {
    await saveBillingDetails(await ensureStripeCustomer(caller.tenant, caller.user), parsed.details)
    revalidatePath('/recruiter/facturation')
    return {}
  } catch (err) {
    console.error('[facturation] coordonnées non enregistrées', caller.tenant.$id, errorForLog(err))
    if (stripeCodeOf(err) === 'tax_id_invalid') return { error: 'N° de TVA refusé par Stripe : vérifiez-le, ou laissez-le vide. Les autres coordonnées sont enregistrées.' }
    if (stripeCodeOf(err) === 'email_invalid') return { error: 'Adresse e-mail de facturation refusée par Stripe : vérifiez-la.' }
    return { error: 'Enregistrement impossible pour le moment : réessayez dans quelques instants.' }
  }
}

/** Adresse de la page Stripe où remplacer la carte (propriétaire seul). */
export async function changeCardAction(): Promise<{ url?: string; error?: string }> {
  const caller = await billingCaller()
  if ('error' in caller) return caller
  const denied = teamActionDenial(caller.role, 'billing')
  if (denied) return { error: denied }
  const customerId = caller.tenant.stripeCustomerId
  if (typeof customerId !== 'string' || !customerId) return { error: 'Aucune carte enregistrée : choisissez d’abord une formule.' }
  try {
    const sub = await recordedSubscription(caller.tenant)
    // Abonnement terminé : Stripe refuse de le modifier, et sa carte ne sera plus débitée.
    if (sub && subscriptionTimeline(sub)) await keepCardOnCustomer(sub)
    return { url: await cardPortalUrl(customerId, `${siteUrls().app}/recruiter/facturation`) }
  } catch (err) {
    console.error('[facturation] page de changement de carte impossible', caller.tenant.$id, errorForLog(err))
    return { error: 'Changement de carte indisponible pour le moment : réessayez, ou contactez le support.' }
  }
}
