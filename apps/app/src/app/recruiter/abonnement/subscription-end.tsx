'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cancelSubscriptionAction, resumeSubscriptionAction } from './actions'

const secondary = { background: 'var(--color-background)', color: 'var(--color-text)', border: '1px solid var(--color-border)' } as const
const button = 'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg text-sm font-semibold disabled:opacity-50'

/** Résilier à la fin de la période payée, ou reprendre un abonnement dont la fin est programmée (propriétaire). */
export function SubscriptionEnd({ endsText, ending, overdue }: { endsText: string; ending: boolean; overdue: boolean }) {
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function apply(action: () => Promise<{ error?: string }>) {
    setError('')
    setPending(true)
    try {
      const res = await action()
      if (!res.error) {
        // Rechargement complet, bouton laissé en attente : relue par Next après l'action, la page restait souvent sur
        // l'ancien état (défaut de Next 16.2, ADR 0092) et le client croyait sa résiliation perdue.
        window.location.reload()
        return
      }
      setError(res.error)
    } catch {
      setError('Le serveur ne répond pas : vérifiez votre connexion puis réessayez.')
    }
    setPending(false)
  }
  const spinner = pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
  const alert = error && <p role="alert" className="text-sm" style={{ color: '#b91c1c' }}>{error}</p>

  if (ending) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => apply(resumeSubscriptionAction)} disabled={pending} className={button} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
          {spinner}Reprendre l’abonnement
        </button>
        {alert}
      </div>
    )
  }
  return (
    <>
      <button type="button" onClick={() => { setError(''); setAsking(true) }} className="text-sm font-semibold underline underline-offset-2" style={{ color: 'var(--color-text-muted)' }}>
        Résilier l’abonnement
      </button>
      <Dialog open={asking} onOpenChange={open => { if (!pending) setAsking(open) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle style={{ fontSize: '1.05rem', fontWeight: 700 }}>Résilier l’abonnement ?</DialogTitle>
            <DialogDescription>
              {overdue
                ? `Votre abonnement s’arrêtera le ${endsText}, sans autre mois facturé. La facture impayée reste due, et vos fonctions payantes restent fermées tant qu’elle n’est pas réglée. Vos offres en ligne et vos données sont conservées.`
                : `Vous gardez votre formule jusqu’au ${endsText}, sans nouveau prélèvement. Ensuite, les fonctions payantes et la publication d’offres se ferment ; vos offres en ligne et vos données sont conservées. Vous pouvez changer d’avis avant cette date.`}
            </DialogDescription>
          </DialogHeader>
          {alert}
          <DialogFooter style={{ borderColor: 'var(--color-border)' }}>
            <button type="button" onClick={() => setAsking(false)} disabled={pending} className={button} style={secondary}>Garder l’abonnement</button>
            <button type="button" onClick={() => apply(cancelSubscriptionAction)} disabled={pending} className={button} style={{ background: '#b91c1c', color: '#ffffff' }}>{spinner}Résilier</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
