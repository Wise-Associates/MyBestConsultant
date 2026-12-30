'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Download, Loader2, ReceiptText, X } from 'lucide-react'
import { formatDateFr } from '@mbc/core/format-date'
import type { InvoiceTone, InvoiceView } from '@/lib/invoices'
import { getTenantInvoices, type Subscriber } from './actions'

const TONE: Record<InvoiceTone, string> = { ok: '#34d399', warn: '#f59e0b', error: '#f87171', muted: 'rgba(255,255,255,0.5)' }

// Factures Stripe d'une organisation (ADR 0092), en lecture seule : un remboursement ou un avoir se fait chez Stripe.
export function InvoicesModal({ sub, onClose }: { sub: Subscriber; onClose: () => void }) {
  const [invoices, setInvoices] = useState<InvoiceView[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback((before: string | null) => getTenantInvoices(sub.tenantId, before)
    .catch(() => ({ error: 'Le serveur ne répond pas : vérifiez votre connexion puis réessayez.' })), [sub.tenantId])

  const show = useCallback((res: Awaited<ReturnType<typeof load>>) => {
    setLoading(false)
    if ('error' in res) { setError(res.error); return }
    setInvoices(shown => [...shown, ...res.invoices])
    setNextCursor(res.nextCursor)
  }, [])

  useEffect(() => {
    let closed = false
    void load(null).then(res => { if (!closed) show(res) })
    return () => { closed = true }
  }, [load, show])

  function loadOlder() {
    setLoading(true)
    setError('')
    void load(nextCursor).then(show)
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(1,4,18,0.88)' }}>
      <div role="dialog" aria-modal="true" aria-labelledby="invoices-title"
        style={{ width: '92vw', maxWidth: 720, maxHeight: '86vh', display: 'flex', flexDirection: 'column', borderRadius: 20, overflow: 'hidden', background: '#0c0e14', border: '1px solid rgba(255,255,255,0.09)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          <ReceiptText size={16} color="#B8860B" aria-hidden />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="invoices-title" style={{ fontWeight: 700, fontSize: 14, color: '#fff', margin: 0, lineHeight: 1.4 }}>Factures</h2>
            <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', margin: 0 }}>{sub.companyName}</p>
          </div>
          <button type="button" autoFocus onClick={onClose} aria-label="Fermer" style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.05)', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.6)', display: 'flex' }}>
            <X size={16} aria-hidden />
          </button>
        </div>
        <div style={{ overflowY: 'auto', padding: '4px 20px 16px' }}>
          <ul>
            {invoices.map(invoice => (
              <li key={invoice.id} className="flex items-center gap-x-4 gap-y-2 flex-wrap py-3 text-sm" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                <div className="flex-1 min-w-56">
                  <p style={{ color: '#fff' }}>{invoice.number} <span className="ml-2 text-xs" style={{ color: TONE[invoice.tone] }}>{invoice.statusLabel}</span></p>
                  <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>{formatDateFr(invoice.issuedAt)} · {invoice.label}</p>
                </div>
                <div>
                  <p style={{ color: '#fff' }}>{invoice.totalText} TTC</p>
                  <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>{invoice.exclTaxText} HT + {invoice.taxText} de TVA</p>
                </div>
                {invoice.pdfUrl && (
                  <a href={invoice.pdfUrl} className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg" style={{ background: 'rgba(255,255,255,0.06)', color: '#fff' }}>
                    <Download size={13} aria-hidden />PDF<span className="sr-only"> de la facture {invoice.number}</span>
                  </a>
                )}
              </li>
            ))}
          </ul>
          {!loading && !error && invoices.length === 0 && !nextCursor && <p className="py-8 text-sm text-center" style={{ color: 'rgba(255,255,255,0.5)' }}>Aucune facture.</p>}
          {error && <p role="alert" className="flex items-center gap-2 pt-4 text-sm" style={{ color: '#f87171' }}><AlertCircle size={15} aria-hidden />{error}</p>}
          {loading && <p role="status" className="flex items-center gap-2 pt-4 text-sm" style={{ color: 'rgba(255,255,255,0.6)' }}><Loader2 size={14} className="animate-spin" aria-hidden />Lecture des factures…</p>}
          {!loading && nextCursor && <button type="button" onClick={loadOlder} className="pt-4 text-sm font-semibold" style={{ color: '#fff' }}>Afficher les factures plus anciennes</button>}
        </div>
      </div>
    </div>
  )
}
