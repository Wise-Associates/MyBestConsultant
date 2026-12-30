'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Appearance, Stripe } from '@stripe/stripe-js'
import { loadStripe } from '@stripe/stripe-js/pure'
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { X, Loader2, CheckCircle2, AlertCircle, ShieldCheck } from 'lucide-react'
import type { BillingDetails } from '@/lib/billing-details'
import { BillingDetailsForm } from '../facturation/billing-details-form'
import type { CheckoutStart } from './actions'

// « pure » : le script de Stripe, qui pose ses cookies, n'est chargé qu'à l'étape de la carte, pas à chaque visite de la page.
let loadedStripe: Stripe | null = null

const CARD_FORM_FAILED = 'Le formulaire de carte de Stripe ne s’est pas chargé : vérifiez votre connexion, désactivez votre bloqueur de publicités pour cette page, puis réessayez.'
const CONFIRMATION_PAGE = '/recruiter/abonnement/confirmation'
const primaryButton = { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' } as const

interface Texts {
  /** Titre de la fenêtre (« Abonnement — Pro — 199 €/mois »). */
  title: string
  /** Bouton de paiement (« Payer 199 €/mois »). */
  payLabel: string
  /** Changement fait sans nouveau paiement par carte (abonnement en cours, facture). */
  doneText: string
}

/** Couleurs du thème du site pour le formulaire de Stripe : son cadre ne lit pas nos variables CSS. */
function stripeAppearance(): Appearance {
  const theme = getComputedStyle(document.documentElement)
  const color = (name: string) => theme.getPropertyValue(name).trim()
  const colors = { colorPrimary: color('--color-primary'), colorBackground: color('--color-surface'), colorText: color('--color-text') }
  return { theme: 'stripe', variables: { borderRadius: '8px', ...Object.fromEntries(Object.entries(colors).filter(([, value]) => value)) } }
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-sm rounded-lg px-3.5 py-2.5" style={{ color: '#b91c1c', background: 'rgba(239,68,68,0.08)' }}>
      <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> <span>{children}</span>
    </p>
  )
}

function CardForm({ payLabel }: { payLabel: string }) {
  const router = useRouter()
  const stripe = useStripe()
  const elements = useElements()
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!stripe || !elements) return
    setSubmitting(true)
    setError('')
    try {
      // Vérification de la banque dans une fenêtre de Stripe ; si elle demande de quitter le site, retour sur la confirmation.
      const { error: payErr } = await stripe.confirmPayment({
        elements, redirect: 'if_required', confirmParams: { return_url: `${window.location.origin}${CONFIRMATION_PAGE}` },
      })
      if (!payErr) {
        // Bouton laissé en attente jusqu'au changement de page : un second clic paierait deux fois.
        router.push(CONFIRMATION_PAGE)
        return
      }
      setError(payErr.message ?? 'Le paiement a été refusé.')
    } catch {
      setError('Connexion perdue pendant le paiement : ouvrez la page « Facturation » pour savoir s’il est passé avant de réessayer.')
    }
    setSubmitting(false)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {/* Carte seulement : sans « Link », le compte de Stripe qui demande en plus e-mail, téléphone et nom. */}
      <PaymentElement options={{ layout: 'tabs', wallets: { link: 'never' } }} onReady={() => setReady(true)} onLoadError={() => setError(CARD_FORM_FAILED)} />
      {error && <ErrorText>{error}</ErrorText>}
      <button type="submit" disabled={!ready || submitting}
        className="w-full flex items-center justify-center gap-2 h-11 rounded-lg text-sm font-semibold disabled:opacity-50" style={primaryButton}>
        {submitting ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Paiement en cours…</> : payLabel}
      </button>
      <p className="flex items-center justify-center gap-1.5 text-xs" style={{ color: 'var(--color-text-muted)' }}>
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Paiement sécurisé par Stripe. TVA de 20 % comprise.
      </p>
    </form>
  )
}

type Step =
  | { kind: 'confirm' }
  | { kind: 'loading' }
  | { kind: 'details'; initial: BillingDetails }
  | { kind: 'card'; stripe: Stripe; clientSecret: string; appearance: Appearance }
  | { kind: 'done' }
  | { kind: 'error'; text: string }

/** Étape qui suit la réponse du serveur. */
async function stepOf(res: CheckoutStart): Promise<Step> {
  if (res.error) return { kind: 'error', text: res.error }
  if (res.detailsNeeded) return { kind: 'details', initial: res.detailsNeeded }
  if (res.changed || res.activated) return { kind: 'done' }
  if (!res.clientSecret) return { kind: 'error', text: 'Paiement impossible à préparer pour le moment : réessayez dans quelques instants.' }
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  if (!key) return { kind: 'error', text: 'Paiement non configuré sur la plateforme : contactez le support.' }
  try {
    loadedStripe ??= await loadStripe(key, { locale: 'fr' })
  } catch {
    loadedStripe = null
  }
  if (!loadedStripe) return { kind: 'error', text: CARD_FORM_FAILED }
  return { kind: 'card', stripe: loadedStripe, clientSecret: res.clientSecret, appearance: stripeAppearance() }
}

/**
 * Paiement d'une formule ou d'une offre sur mesure (/recruiter/abonnement) : confirmation d'un changement
 * (`confirmText`), coordonnées de facturation s'il en manque, puis carte (Stripe Elements). `start` prépare le paiement
 * côté serveur ; rappelé après l'enregistrement des coordonnées.
 * Pas le `Dialog` commun : il garde le focus dans la fenêtre, alors que la vérification de la banque (3-D Secure) s'ouvre
 * dans un cadre que Stripe ajoute à la page, en dehors d'elle.
 */
export function CheckoutModal({ start, confirmText, onClose: dismiss, title, payLabel, doneText }: Texts & {
  start: () => Promise<CheckoutStart>
  confirmText?: string
  onClose: () => void
}) {
  const [step, setStep] = useState<Step>(confirmText ? { kind: 'confirm' } : { kind: 'loading' })
  // Gardée telle qu'à l'ouverture : un nouveau rendu du parent ne relance pas la préparation du paiement.
  const [prepare] = useState(() => start)

  const load = useCallback(() => prepare().then(stepOf, (): Step => ({ kind: 'error', text: 'Connexion perdue : vérifiez votre connexion puis réessayez.' })), [prepare])

  function run() {
    setStep({ kind: 'loading' })
    void load().then(setStep)
  }

  const direct = !confirmText
  useEffect(() => {
    if (!direct) return
    let cancelled = false
    void load().then(next => { if (!cancelled) setStep(next) })
    return () => { cancelled = true }
  }, [direct, load])

  // Rien de demandé au serveur : la fenêtre se ferme. Sinon la formule ou l'offre a pu changer : page rechargée en entier
  // (`router.refresh()` la laissait parfois sur l'ancien état, défaut de Next 16.2, ADR 0092).
  const untouched = step.kind === 'confirm'
  const onClose = useCallback(() => { if (untouched) dismiss(); else window.location.reload() }, [untouched, dismiss])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    // Au-dessus de la barre du site (zIndex 9000), qui cachait le titre et « Fermer » sur un écran bas.
    <div className="fixed inset-0 z-[10000] overflow-y-auto" style={{ background: 'rgba(0,0,0,0.5)' }}>
      <div className="min-h-full flex items-center justify-center p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="checkout-title" className="w-full max-w-lg rounded-2xl"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-4" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <h2 id="checkout-title" style={{ color: 'var(--color-text)', fontSize: '1rem', fontWeight: 600, lineHeight: 1.4 }}>{title}</h2>
            <button type="button" autoFocus onClick={onClose} className="h-9 w-9 -mr-2 inline-flex items-center justify-center rounded-lg shrink-0" style={{ color: 'var(--color-text-muted)' }} aria-label="Fermer">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <div className="p-5 sm:p-6">
            {step.kind === 'confirm' && (
              <div className="space-y-5">
                <p className="text-sm" style={{ color: 'var(--color-text)' }}>{confirmText}</p>
                <button type="button" onClick={run} className="inline-flex items-center h-10 px-4 rounded-lg text-sm font-semibold" style={primaryButton}>Confirmer le changement</button>
              </div>
            )}
            {step.kind === 'loading' && (
              <p role="status" className="flex items-center justify-center gap-2.5 py-8 text-sm" style={{ color: 'var(--color-text-muted)' }}>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Préparation…
              </p>
            )}
            {step.kind === 'details' && (
              <div className="space-y-4">
                <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>Avant le paiement, complétez les coordonnées qui figureront sur vos factures.</p>
                <BillingDetailsForm initial={step.initial} submitLabel="Continuer" onSaved={run} />
              </div>
            )}
            {step.kind === 'card' && (
              <Elements stripe={step.stripe} options={{ clientSecret: step.clientSecret, appearance: step.appearance }}>
                <CardForm payLabel={payLabel} />
              </Elements>
            )}
            {step.kind === 'done' && (
              <div role="status" className="text-center py-6 space-y-4">
                <CheckCircle2 className="h-10 w-10 mx-auto" style={{ color: '#047857' }} aria-hidden />
                <p className="text-sm" style={{ color: 'var(--color-text)' }}>{doneText}</p>
                <button type="button" onClick={onClose} className="inline-flex items-center h-10 px-4 rounded-lg text-sm font-semibold" style={primaryButton}>Fermer</button>
              </div>
            )}
            {step.kind === 'error' && (
              <div className="space-y-4">
                <ErrorText>{step.text}</ErrorText>
                <button type="button" onClick={run} className="inline-flex items-center h-10 px-4 rounded-lg text-sm font-semibold"
                  style={{ background: 'var(--color-background)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>Réessayer</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
