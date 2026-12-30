'use client'

import { useState, useTransition } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { formatDateFr } from '@mbc/core/format-date'
import type { InvoiceTone, InvoiceView } from '@/lib/invoices'
import type { InvoicePage } from '@/lib/stripe-billing'
import { loadOlderInvoicesAction } from './actions'

const TONE: Record<InvoiceTone, { background: string; color: string }> = {
  ok: { background: 'rgba(16,185,129,0.1)', color: '#047857' },
  warn: { background: 'rgba(245,158,11,0.12)', color: '#92400e' },
  error: { background: 'rgba(239,68,68,0.08)', color: '#b91c1c' },
  muted: { background: 'var(--color-background)', color: 'var(--color-text-muted)' },
}

function InvoiceRow({ invoice }: { invoice: InvoiceView }) {
  return (
    <li className="grid gap-x-4 gap-y-3 px-5 sm:px-6 py-4 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center" style={{ borderTop: '1px solid var(--color-border)' }}>
      <div className="min-w-0">
        <p className="flex items-center gap-x-3 gap-y-1 flex-wrap text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
          {invoice.number}
          <span className="inline-flex text-xs font-semibold px-2.5 py-0.5 rounded-full" style={TONE[invoice.tone]}>{invoice.statusLabel}</span>
        </p>
        <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted)' }}>{formatDateFr(invoice.issuedAt)} · {invoice.label}</p>
      </div>
      <div className="md:text-right">
        <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{invoice.totalText} TTC</p>
        <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{invoice.exclTaxText} HT + {invoice.taxText} de TVA</p>
      </div>
      <div className="flex items-center gap-2 md:justify-end md:min-w-40">
        {invoice.payUrl && (
          <a href={invoice.payUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center h-9 px-3 rounded-lg text-sm font-semibold no-underline"
            style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
            Régler<span className="sr-only"> la facture {invoice.number} (nouvel onglet)</span>
          </a>
        )}
        {invoice.pdfUrl && (
          <a href={invoice.pdfUrl} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-semibold no-underline"
            style={{ background: 'var(--color-background)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>
            <Download className="h-4 w-4" aria-hidden />PDF<span className="sr-only"> de la facture {invoice.number}</span>
          </a>
        )}
      </div>
    </li>
  )
}

/** Factures de l'organisation, les plus récentes d'abord ; les plus anciennes à la demande. */
export function InvoiceList({ initial }: { initial: InvoicePage }) {
  const [older, setOlder] = useState<InvoicePage | null>(null)
  const [error, setError] = useState('')
  const [loading, startLoading] = useTransition()
  const invoices = [...initial.invoices, ...(older?.invoices ?? [])]
  const nextCursor = older ? older.nextCursor : initial.nextCursor

  function loadOlder() {
    setError('')
    startLoading(async () => {
      try {
        const res = await loadOlderInvoicesAction(nextCursor)
        if ('error' in res) { setError(res.error); return }
        setOlder({ invoices: [...(older?.invoices ?? []), ...res.invoices], nextCursor: res.nextCursor })
      } catch {
        setError('Le serveur ne répond pas : vérifiez votre connexion puis réessayez.')
      }
    })
  }

  if (invoices.length === 0 && !nextCursor) {
    return <p className="px-5 sm:px-6 pb-6 text-sm" style={{ color: 'var(--color-text-muted)' }}>Aucune facture pour le moment : la première paraîtra ici dès votre premier paiement.</p>
  }
  return (
    <>
      <ul>{invoices.map(invoice => <InvoiceRow key={invoice.id} invoice={invoice} />)}</ul>
      {(nextCursor || error) && (
        <div className="px-5 sm:px-6 py-4 space-y-2" style={{ borderTop: '1px solid var(--color-border)' }}>
          {nextCursor && (
            <button type="button" onClick={loadOlder} disabled={loading} className="inline-flex items-center gap-2 text-sm font-semibold disabled:opacity-50" style={{ color: 'var(--color-text)' }}>
              {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Afficher les factures plus anciennes
            </button>
          )}
          {error && <p role="alert" className="text-sm" style={{ color: '#b91c1c' }}>{error}</p>}
        </div>
      )}
    </>
  )
}
