'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react'
import { ACCESS_NOTICE_ID } from '@/components/recruiter/access-notice-banner'
import { checkPaymentAction, type PaymentCheck } from '../actions'

/** Relectures tant que la banque n'a pas répondu : toutes les 3 s, une minute au plus. */
const RETRY_MS = 3_000
const MAX_CHECKS = 20

/**
 * Bandeau « accès fermé » encore à l'écran alors que le paiement est confirmé : il date d'avant. La page est rechargée en
 * entier, une seule fois (`?relue=1`) : une organisation suspendue garde son bandeau. Vrai si elle se recharge.
 */
function reloadsStaleNotice(): boolean {
  if (!document.getElementById(ACCESS_NOTICE_ID) || new URLSearchParams(window.location.search).has('relue')) return false
  window.location.replace(`${window.location.pathname}?relue=1`)
  return true
}

interface Result { icon: typeof Clock; color: string; title: string; text: string; links: { href: string; label: string }[] }

const PLANS = { href: '/recruiter/abonnement', label: 'Voir l’abonnement' }

function resultOf(check: PaymentCheck): Result {
  if (check.error) return { icon: AlertCircle, color: '#b91c1c', title: 'Confirmation indisponible', text: check.error, links: [PLANS] }
  switch (check.outcome) {
    case 'active':
      return {
        icon: CheckCircle2, color: '#047857', title: 'Paiement confirmé', text: `Votre formule ${check.planName} est active pour toute votre organisation. Votre facture est disponible dans « Facturation ».`,
        links: [{ href: '/recruiter/dashboard', label: 'Aller au tableau de bord' }, { href: '/recruiter/facturation', label: 'Voir la facture' }],
      }
    case 'processing':
      return {
        icon: Clock, color: '#92400e', title: 'Paiement en cours de vérification', text: 'Votre banque n’a pas encore répondu. Vous pouvez quitter cette page : votre formule s’ouvre dès sa réponse.', links: [PLANS],
      }
    case 'failed':
      return { icon: AlertCircle, color: '#b91c1c', title: 'Paiement non abouti', text: 'Votre banque a refusé le paiement ou il n’a pas été terminé. Rien n’a été débité : choisissez de nouveau votre formule pour réessayer.', links: [{ href: '/recruiter/abonnement#formules', label: 'Choisir une formule' }] }
    default:
      return { icon: Clock, color: 'var(--color-text-muted)', title: 'Aucun paiement à confirmer', text: 'Votre organisation n’a pas de paiement en attente.', links: [PLANS] }
  }
}

export function PaymentStatus() {
  const [check, setCheck] = useState<PaymentCheck | null>(null)
  const [checks, setChecks] = useState(0)
  const waiting = !check || (check.outcome === 'processing' && checks < MAX_CHECKS)

  useEffect(() => {
    if (!waiting) return
    let stopped = false
    const timer = setTimeout(() => {
      checkPaymentAction()
        .catch((): PaymentCheck => ({ error: 'Le serveur ne répond pas : vérifiez votre connexion, puis rechargez la page. Votre paiement n’est pas perdu.' }))
        .then(res => {
          if (stopped || (res.outcome === 'active' && reloadsStaleNotice())) return
          setCheck(res)
          setChecks(n => n + 1)
        })
    }, checks === 0 ? 0 : RETRY_MS)
    return () => { stopped = true; clearTimeout(timer) }
  }, [checks, waiting])

  if (waiting) {
    return (
      <p role="status" className="flex items-center justify-center gap-2.5 py-10 text-sm" style={{ color: 'var(--color-text-muted)' }}>
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Vérification de votre paiement auprès de la banque…
      </p>
    )
  }
  const { icon: Icon, color, title, text, links } = resultOf(check)
  return (
    <section role="status" className="rounded-2xl p-6 sm:p-8 text-center space-y-4" style={{ border: '1px solid var(--color-border)' }}>
      <Icon className="h-10 w-10 mx-auto" style={{ color }} aria-hidden />
      <h2 style={{ color: 'var(--color-text)', fontSize: '1.25rem', fontWeight: 600, lineHeight: 1.3 }}>{title}</h2>
      <p className="text-sm" style={{ color: 'var(--color-text)' }}>{text}</p>
      <div className="flex items-center justify-center gap-3 flex-wrap pt-2">
        {links.map((link, i) => (
          <Link key={link.href} href={link.href} className="inline-flex items-center h-10 px-4 rounded-lg text-sm font-semibold no-underline"
            style={i === 0 ? { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' } : { background: 'var(--color-background)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>
            {link.label}
          </Link>
        ))}
      </div>
    </section>
  )
}
