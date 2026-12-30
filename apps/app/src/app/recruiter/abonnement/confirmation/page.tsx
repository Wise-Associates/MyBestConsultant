import { redirect } from 'next/navigation'
import { CreditCard } from 'lucide-react'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { PaymentStatus } from './payment-status'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

export const metadata = { title: 'Confirmation du paiement' }

// Page d'arrivée après un paiement par carte (ADR 0092), depuis notre formulaire ou au retour de la banque. Les paramètres
// que Stripe ajoute à l'adresse ne sont pas lus : l'état vient de Stripe, par le serveur (checkPaymentAction).
export default async function PaymentConfirmationPage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')
  return (
    <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
      <header className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <CreditCard className="h-5 w-5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} aria-hidden />
        {/* Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes. */}
        <h1 style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4 }}>Confirmation du paiement</h1>
      </header>
      <div className={`${PAGE_WIDTH} py-10`}>
        <PaymentStatus />
      </div>
    </div>
  )
}
