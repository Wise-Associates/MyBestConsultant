import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ReceiptText } from 'lucide-react'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { formatDateFr } from '@mbc/core/format-date'
import { EMPTY_BILLING_DETAILS, prefilledDetails, type BillingDetails } from '@/lib/billing-details'
import { errorForLog } from '@/lib/stripe'
import { listInvoices, loadBillingOverview, type BillingOverview, type InvoicePage } from '@/lib/stripe-billing'
import { canManageTeam, roleOf } from '@/lib/team-roles'
import { BillingDetailsForm } from './billing-details-form'
import { ChangeCardButton } from './change-card-button'
import { InvoiceList } from './invoice-list'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

export const metadata = { title: 'Facturation' }

// Facturation de l'organisation (ADR 0092), lue chez Stripe à chaque affichage : prochain prélèvement, carte et factures
// pour le propriétaire ; coordonnées de facturation pour lui et les administrateurs, qui peuvent payer une formule.

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
// Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes.
const cardTitle = { color: 'var(--color-text)', fontSize: '1rem', fontWeight: 600, lineHeight: 1.4 } as const
const muted = { color: 'var(--color-text-muted)' } as const

const NO_INVOICE: InvoicePage = { invoices: [], nextCursor: null }

function Message({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl p-5 sm:p-6 text-sm lg:col-span-2" style={{ ...surface, color: 'var(--color-text)' }}>{children}</p>
}

/** Prochain prélèvement, paiement en retard ou fin de l'abonnement, et carte débitée. */
function PaymentCard({ overview }: { overview: BillingOverview | null }) {
  const timeline = overview?.timeline ?? null
  const title = timeline?.overdue ? 'Paiement en retard' : overview?.byInvoice ? 'Prochaine facture' : 'Prochain prélèvement'
  return (
    <section className="rounded-2xl p-5 sm:p-6 space-y-4" style={surface} aria-labelledby="bill-next">
      <h2 id="bill-next" style={cardTitle}>{title}</h2>
      {timeline?.overdue ? (
        <p className="text-sm" style={{ color: 'var(--color-text)' }}>
          {overview?.byInvoice ? 'Une facture n’a pas été réglée à son échéance.' : 'Votre banque a refusé le dernier prélèvement.'} <a href="#factures" className="font-semibold underline" style={{ color: 'var(--color-text)' }}>Réglez la facture à payer</a> pour rouvrir vos fonctions payantes.
        </p>
      ) : timeline?.endsAt ? (
        <p className="text-sm" style={{ color: 'var(--color-text)' }}>
          Aucun : votre abonnement prend fin le {formatDateFr(timeline.endsAt)}. <Link href="/recruiter/abonnement" className="font-semibold underline" style={{ color: 'var(--color-text)' }}>Le reprendre</Link>
        </p>
      ) : timeline?.periodEndsAt ? (
        <div>
          {overview?.nextAmountText && <p className="text-2xl font-semibold" style={{ color: 'var(--color-text)' }}>{overview.nextAmountText} <span className="text-sm font-normal" style={muted}>TTC</span></p>}
          <p className="text-sm mt-1" style={{ color: 'var(--color-text)' }}>Le {formatDateFr(timeline.periodEndsAt)}</p>
        </div>
      ) : (
        <p className="text-sm" style={{ color: 'var(--color-text)' }}>
          Aucun abonnement en cours. <Link href="/recruiter/abonnement#formules" className="font-semibold underline" style={{ color: 'var(--color-text)' }}>Voir les formules</Link>
        </p>
      )}
      {timeline && overview && (overview.card || !overview.byInvoice) && (
        <div className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--color-border)' }}>
          <p className="text-sm" style={{ color: 'var(--color-text)' }}>
            {overview.card ? <>{overview.card.label} <span style={muted}>· expire {overview.card.expiresText}</span></> : 'Aucune carte enregistrée.'}
          </p>
          <ChangeCardButton />
        </div>
      )}
    </section>
  )
}

export default async function BillingPage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')
  const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, user.tenantId)
  const role = roleOf(user.userId, tenant as unknown as Record<string, unknown>)
  const isOwner = role === 'owner'
  const customerId = typeof tenant.stripeCustomerId === 'string' && tenant.stripeCustomerId ? tenant.stripeCustomerId : null
  const subscriptionId = typeof tenant.stripeSubscriptionId === 'string' && tenant.stripeSubscriptionId ? tenant.stripeSubscriptionId : null
  const configured = !!process.env.STRIPE_SECRET_KEY

  let overview: BillingOverview | null = null
  let invoices = NO_INVOICE
  let details: BillingDetails = EMPTY_BILLING_DETAILS
  let failed = false
  if (configured && canManageTeam(role)) {
    try {
      const known = { name: String(tenant.name ?? ''), siret: (await readTenantDetails(tenant.$id)).siret, email: user.email }
      if (customerId) overview = await loadBillingOverview(customerId, subscriptionId)
      // Client inconnu de Stripe : pas de facture à lire (il sera remplacé au prochain paiement).
      if (overview && isOwner) invoices = await listInvoices(tenant, null, new Date())
      details = prefilledDetails(overview?.details ?? EMPTY_BILLING_DETAILS, known)
    } catch (err) {
      console.error('[facturation] page illisible', tenant.$id, errorForLog(err))
      failed = true
    }
  }

  return (
    <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
      <header className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <ReceiptText className="h-5 w-5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} aria-hidden />
        <h1 style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4 }}>Facturation</h1>
      </header>

      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start`}>
        {!canManageTeam(role) ? (
          <Message>Les factures et le paiement sont réservés au propriétaire de l’organisation.</Message>
        ) : !configured ? (
          <Message>Le paiement n’est pas configuré sur la plateforme : contactez le support pour vos factures.</Message>
        ) : failed ? (
          <Message>Vos informations de facturation sont illisibles pour le moment : rechargez la page dans quelques instants.</Message>
        ) : (
          <>
            <div className="grid gap-5 min-w-0">
              {isOwner ? (
                <>
                  <PaymentCard overview={overview} />
                  <section id="factures" className="rounded-2xl overflow-hidden scroll-mt-24" style={surface} aria-labelledby="bill-invoices">
                    <h2 id="bill-invoices" className="px-5 sm:px-6 py-5" style={cardTitle}>Factures</h2>
                    <InvoiceList initial={invoices} />
                  </section>
                </>
              ) : (
                <p className="rounded-2xl p-5 sm:p-6 text-sm" style={{ ...surface, color: 'var(--color-text)' }}>Les factures et la carte sont réservées au propriétaire de l’organisation. Vous pouvez modifier les coordonnées de facturation.</p>
              )}
            </div>
            <section className="rounded-2xl p-5 sm:p-6 space-y-4" style={surface} aria-labelledby="bill-details">
              <div>
                <h2 id="bill-details" style={cardTitle}>Coordonnées de facturation</h2>
                <p className="text-sm mt-1" style={muted}>Elles figurent sur vos prochaines factures ; une facture émise ne change plus.</p>
              </div>
              <BillingDetailsForm initial={details} submitLabel="Enregistrer" />
            </section>
          </>
        )}
      </div>
    </div>
  )
}
