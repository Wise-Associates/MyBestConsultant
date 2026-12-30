import { redirect } from 'next/navigation'
import { Query } from 'node-appwrite'
import { ArrowRight, Check, CreditCard, Minus, ReceiptText, ShieldCheck } from 'lucide-react'
import Link from 'next/link'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { isAdminHold, resumeDenial } from '@/lib/billing'
import { formatDateFr } from '@mbc/core/format-date'
import { acceptedTerms, offerPriceText, offerState, type PlanOffer } from '@/lib/plan-offers'
import { isPlanOffersConfigured, loadOffer } from '@/lib/plan-offers-store'
import { DAILY_QUOTAS, DAILY_QUOTA_LABEL, FEATURES, FEATURE_LABEL, accessClosure, entitlementsOf, isOnTrial, trialEndsAt, type Entitlements } from '@mbc/core/plans'
import type { SubscriptionTimeline } from '@/lib/invoices'
import { errorForLog } from '@/lib/stripe'
import { loadTimeline } from '@/lib/stripe-billing'
import { subscriptionView, type SubscriptionTone } from '@/lib/subscription-view'
import { canManageTeam, roleOf } from '@/lib/team-roles'
import { withTrialMonths } from '@/lib/trial-months'
import { accessClock } from '@/lib/trial-policy'
import { CustomOfferCard, type CustomOfferView } from './custom-offer-card'
import { PlanChoice } from './plan-choice'
import { SubscriptionEnd } from './subscription-end'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

export const metadata = { title: 'Abonnement' }

// Abonnement de l'organisation (ADR 0033, 0034, 0092) : formule, état, montant, échéance ou fin de l'essai, droits en
// vigueur ; offre sur mesure ; choix et paiement d'une formule (section « Formules ») pour le propriétaire et les
// administrateurs ; résiliation pour le propriétaire seul. Factures et carte : page « Facturation ». Les notes de l'admin
// (`subscriptionNotes`) ne sont pas montrées.

const TONE: Record<SubscriptionTone, { background: string; color: string }> = {
  ok: { background: 'rgba(16,185,129,0.1)', color: '#047857' },
  warn: { background: 'rgba(245,158,11,0.12)', color: '#b45309' },
  error: { background: 'rgba(239,68,68,0.08)', color: '#b91c1c' },
  muted: { background: 'var(--color-background)', color: 'var(--color-text-muted)' },
}

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const

/** Utilisateurs et offres actives permis par des droits. */
function limitLines(rights: Entitlements): string[] {
  return [
    `${rights.maxUsers} utilisateurs`,
    rights.maxActiveJobs === 0 ? 'Aucune nouvelle offre ; vos offres en ligne le restent'
      : rights.maxActiveJobs === null ? 'Offres actives sans limite' : `${rights.maxActiveJobs} ${rights.maxActiveJobs > 1 ? 'offres actives' : 'offre active'} à la fois`,
  ]
}

/** Offre sur mesure à montrer (ADR 0034) ; null si aucune ou retirée. `open` : l'accès de l'organisation est ouvert. */
function offerView(offer: PlanOffer | null, tenantPlan: unknown, open: boolean, now: Date): CustomOfferView | null {
  if (!offer) return null
  const state = offerState(offer, now)
  if (state === 'withdrawn') return null
  const { terms } = offer
  return {
    name: offer.name,
    priceText: offerPriceText(offer),
    paymentMethod: offer.paymentMethod,
    paymentText: offer.paymentMethod === 'card' ? 'Carte bancaire' : `Facture Stripe, à régler sous ${offer.daysUntilDue} jours`,
    state: state === 'accepted' ? (tenantPlan !== 'custom' ? 'unpaid' : open ? 'active' : 'ended') : state,
    // Jour choisi par l'admin : l'heure enregistrée (23 h 59 UTC) est déjà le lendemain à Paris.
    validUntil: formatDateFr(offer.validUntil.slice(0, 10)),
    acceptedAt: offer.acceptedAt ? formatDateFr(offer.acceptedAt) : null,
    limits: limitLines(terms),
    features: FEATURES.map(f => ({ label: FEATURE_LABEL[f], included: terms.features[f] })),
    quotas: DAILY_QUOTAS.map(q => ({ label: DAILY_QUOTA_LABEL[q], value: terms.dailyQuotas[q] })),
  }
}

export default async function SubscriptionPage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')

  const { databases } = createAdminClient()
  const clock = accessClock()
  const document = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, user.tenantId)
  const tenant = document as unknown as Record<string, unknown>
  const tenantPlan = await withTrialMonths(document, clock)
  const ownerId = typeof tenant.recruiterId === 'string' ? tenant.recruiterId : ''
  // Nom du propriétaire : facultatif, la page s'affiche sans.
  const owner = ownerId
    ? await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('userId', ownerId), Query.limit(1)])
      .then(r => r.documents[0])
      .catch(err => { console.error('[abonnement] propriétaire illisible', err instanceof Error ? err.message : String(err)); return undefined })
    : undefined
  const ownerName = owner ? `${owner.firstName ?? ''} ${owner.lastName ?? ''}`.trim() : ''
  // Offre sur mesure : illisible, la page s'affiche avec un message.
  let offer: PlanOffer | null = null
  let offerError = ''
  if (isPlanOffersConfigured()) {
    try {
      offer = await loadOffer(user.tenantId)
    } catch (err) {
      console.error('[abonnement] offre sur mesure illisible', err instanceof Error ? err.message : String(err))
      offerError = 'Votre offre sur mesure est momentanément illisible : rechargez la page dans quelques instants.'
    }
  }
  const closure = accessClosure(tenantPlan, clock)
  const customOffer = offerView(offer, tenant.plan, closure === null, clock.now)
  // Échéance lue chez Stripe : illisible, la page s'affiche avec un message, sans proposer de résilier ni de changer.
  let timeline: SubscriptionTimeline | null = null
  let timelineError = ''
  if (typeof tenant.stripeSubscriptionId === 'string' && tenant.stripeSubscriptionId && process.env.STRIPE_SECRET_KEY) {
    try {
      timeline = await loadTimeline(tenant.stripeSubscriptionId)
    } catch (err) {
      console.error('[abonnement] échéance illisible', tenant.$id, errorForLog(err))
      timelineError = 'L’échéance de votre abonnement est momentanément illisible : rechargez la page dans quelques instants.'
    }
  }
  // Droits en vigueur, lus comme le serveur les applique (loadTenantAccess) ; offre sur mesure illisible : pas affichés,
  // le message ci-dessus le dit (ils ne seraient pas ceux de l'offre).
  const rights = tenant.plan === 'custom' && offerError ? null : entitlementsOf(tenantPlan, tenant.plan === 'custom' ? acceptedTerms(offer) : null, clock)
  const role = roleOf(user.userId, tenant)
  const currentPlan = typeof tenant.plan === 'string' && tenant.plan ? tenant.plan : null
  // Changement de formule refusé d'avance (le serveur le revérifie) : organisation suspendue par l'admin, ou contrat sur
  // mesure en cours (ses conditions et son mode de paiement se changent avec l'équipe), ou résiliation demandée par le
  // propriétaire.
  const planBlocked = isAdminHold(tenant.subscriptionStatus)
    ? 'L’abonnement de votre organisation est suspendu : contactez-nous pour le rétablir.'
    : currentPlan === 'custom' && closure === null ? 'Votre offre sur mesure est en cours : contactez-nous pour changer de formule.'
      : timelineError || resumeDenial(!!timeline?.endsAt, role)

  const view = subscriptionView(tenant)
  const trialEnd = isOnTrial(tenant) ? trialEndsAt(tenant.$createdAt, clock.trialEnforcedSince, tenantPlan.trialMonths) : null
  const status = !isOnTrial(tenant) ? { label: view.statusLabel, tone: view.tone }
    : closure ? { label: 'Essai terminé', tone: 'error' as const } : { label: 'Essai gratuit', tone: 'ok' as const }
  const startedAt = typeof tenant.subscriptionStartedAt === 'string' && tenant.subscriptionStartedAt ? formatDateFr(tenant.subscriptionStartedAt) : null

  return (
    <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
      <header className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <CreditCard className="h-5 w-5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} aria-hidden />
        {/* Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes. */}
        <h1 style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4 }}>Abonnement</h1>
      </header>

      {/* Deux cartes côte à côte dès 1024 px, centrées : la page ne laisse plus la moitié droite vide. */}
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-2 items-start`}>
        {offerError && <p role="alert" className="text-sm lg:col-span-2" style={{ color: '#b91c1c' }}>{offerError}</p>}
        {timelineError && <p role="alert" className="text-sm lg:col-span-2" style={{ color: '#b91c1c' }}>{timelineError}</p>}
        {customOffer && <CustomOfferCard offer={customOffer} canAccept={canManageTeam(role)} />}
        <section className="rounded-2xl p-5 sm:p-6 space-y-5" style={surface} aria-labelledby="sub-plan">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>Formule</p>
              <h2 id="sub-plan" style={{ color: 'var(--color-text)', fontSize: '1.5rem', fontWeight: 600, lineHeight: 1.3 }}>{view.planLabel}</h2>
              {view.amountText && <p className="text-sm mt-1" style={{ color: 'var(--color-text)' }}>{view.amountText}</p>}
            </div>
            <span className="inline-flex items-center text-sm font-semibold px-3 py-1 rounded-full" style={TONE[status.tone]}>{status.label}</span>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2 text-sm">
            {startedAt && (
              <div>
                <dt className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Depuis le</dt>
                <dd style={{ color: 'var(--color-text)' }}>{startedAt}</dd>
              </div>
            )}
            <div>
              <dt className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Paiement</dt>
              <dd style={{ color: 'var(--color-text)' }}>
                {isOnTrial(tenant) ? 'Aucun pendant l’essai' : !view.billedByStripe ? 'Réglé avec l’équipe MyBestConsultant'
                  : tenant.plan === 'custom' && offer?.paymentMethod === 'invoice' ? 'Facture Stripe (virement)' : 'Carte bancaire (Stripe)'}
              </dd>
            </div>
            {(trialEnd || (timeline?.periodEndsAt && !timeline.overdue)) && (
              <div>
                <dt className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {trialEnd ? 'Fin de l’essai' : timeline?.endsAt ? 'Prend fin le' : 'Prochain prélèvement'}
                </dt>
                <dd style={{ color: 'var(--color-text)' }}>{formatDateFr(trialEnd?.toISOString() ?? timeline?.endsAt ?? timeline?.periodEndsAt ?? '')}</dd>
              </div>
            )}
          </dl>
          {rights && (
            <div className="rounded-xl p-3 text-sm space-y-2" style={{ background: 'var(--color-background)', color: 'var(--color-text)' }}>
              <h3 className="flex items-center gap-2" style={{ color: 'var(--color-text)', fontSize: '0.875rem', fontWeight: 600, lineHeight: 1.4 }}>
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />{rights.closure ? 'Accès en ce moment' : 'Compris dans votre formule'}
              </h3>
              <ul className="space-y-1">
                {limitLines(rights).map(line => <li key={line} className="pl-6">{line}</li>)}
                {FEATURES.map(f => (
                  <li key={f} className="flex items-center gap-2" style={{ color: rights.features[f] ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
                    {rights.features[f] ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : <Minus className="h-4 w-4 shrink-0" aria-hidden />}
                    <span>{FEATURE_LABEL[f]}<span className="sr-only">{rights.features[f] ? ' : comprise' : ' : non comprise'}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="rounded-2xl p-5 sm:p-6 space-y-4" style={surface} aria-labelledby="sub-manage">
          <h2 id="sub-manage" style={{ color: 'var(--color-text)', fontSize: '1rem', fontWeight: 600, lineHeight: 1.4 }}>Gérer l’abonnement</h2>
          {canManageTeam(role) ? (
            <a href="#formules" className="inline-flex items-center gap-1.5 text-sm font-semibold no-underline hover:underline" style={{ color: 'var(--color-brand-orange)' }}>
              {isOnTrial(tenant) || (closure && !timeline) ? 'Choisir une formule' : 'Changer de formule'} <ArrowRight className="h-4 w-4" aria-hidden />
            </a>
          ) : (
            <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>Le propriétaire et les administrateurs de l’organisation peuvent changer de formule.</p>
          )}
          {role === 'owner' ? (
            <>
              <Link href="/recruiter/facturation" className="flex w-fit items-center gap-1.5 text-sm font-semibold no-underline hover:underline" style={{ color: 'var(--color-text)' }}>
                <ReceiptText className="h-4 w-4" aria-hidden />Factures, carte et coordonnées de facturation
              </Link>
              {timeline ? (
                <div className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--color-border)' }}>
                  {timeline.endsAt && (
                    <p className="text-sm" style={{ color: 'var(--color-text)' }}>{timeline.overdue
                      ? `Votre abonnement est résilié : il s’arrête le ${formatDateFr(timeline.endsAt)}. La facture impayée reste due.`
                      : `Votre abonnement est résilié : votre formule reste ouverte jusqu’au ${formatDateFr(timeline.endsAt)}, sans nouveau prélèvement.`}</p>
                  )}
                  <SubscriptionEnd ending={!!timeline.endsAt} overdue={timeline.overdue} endsText={timeline.periodEndsAt ? formatDateFr(timeline.periodEndsAt) : 'la fin de la période payée'} />
                </div>
              ) : !timelineError && !isOnTrial(tenant) && !view.billedByStripe && (
                <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>Votre abonnement est géré par l’équipe MyBestConsultant : contactez le support pour le modifier.</p>
              )}
            </>
          ) : (
            <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
              Factures, carte et résiliation : réservées au propriétaire de l’organisation{ownerName ? ` (${ownerName})` : ''}.
            </p>
          )}
        </section>

        <PlanChoice currentPlan={closure === null || timeline ? currentPlan : null} subscribed={timeline !== null} ending={!!timeline?.endsAt} canChoose={canManageTeam(role)} blockedReason={planBlocked} hasCustomOffer={!!customOffer} />
      </div>
    </div>
  )
}
