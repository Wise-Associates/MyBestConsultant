'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import type { BillingDetails } from '@/lib/billing-details'
import { saveBillingDetailsAction } from './actions'

// Coordonnées de facturation : page « Facturation », et première étape d'un paiement (checkout-modal.tsx) quand il en
// manque. Le serveur contrôle chaque champ (parseBillingDetails) et enregistre chez Stripe.

const inputClass = 'w-full h-10 px-3 rounded-lg text-sm outline-none focus:border-[var(--color-brand-orange)]'
const inputStyle = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' } as const

interface Field {
  key: keyof BillingDetails
  label: string
  wide?: boolean
  optional?: boolean
  input?: React.InputHTMLAttributes<HTMLInputElement>
}

const FIELDS: Field[] = [
  { key: 'name', label: 'Nom de l’entreprise', wide: true, input: { autoComplete: 'organization' } },
  { key: 'line1', label: 'Adresse', wide: true, input: { autoComplete: 'address-line1' } },
  { key: 'line2', label: 'Complément d’adresse', wide: true, optional: true, input: { autoComplete: 'address-line2' } },
  { key: 'postalCode', label: 'Code postal', input: { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 5 } },
  { key: 'city', label: 'Ville', input: { autoComplete: 'address-level2' } },
  { key: 'siret', label: 'SIRET', optional: true, input: { inputMode: 'numeric', placeholder: '14 chiffres' } },
  { key: 'vatNumber', label: 'N° de TVA', optional: true, input: { placeholder: 'FR…' } },
  { key: 'email', label: 'E-mail qui reçoit les factures', wide: true, input: { type: 'email', autoComplete: 'email' } },
]

export function BillingDetailsForm({ initial, submitLabel, onSaved }: { initial: BillingDetails; submitLabel: string; onSaved?: () => void }) {
  const [values, setValues] = useState(initial)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [saving, startSave] = useTransition()

  function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    setNotice(null)
    startSave(async () => {
      try {
        const { error } = await saveBillingDetailsAction(values)
        if (error) { setNotice({ ok: false, text: error }); return }
        setNotice({ ok: true, text: 'Coordonnées enregistrées. Elles figureront sur vos prochaines factures.' })
        onSaved?.()
      } catch {
        setNotice({ ok: false, text: 'Le serveur ne répond pas : vérifiez votre connexion puis réessayez.' })
      }
    })
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(f => (
          <div key={f.key} className={f.wide ? 'sm:col-span-2' : undefined}>
            <label htmlFor={`facturation-${f.key}`} className="block text-[13px] font-semibold mb-1.5" style={{ color: 'var(--color-text)' }}>
              {f.label}{f.optional && <span className="font-normal" style={{ color: 'var(--color-text-muted)' }}> (facultatif)</span>}
            </label>
            <input id={`facturation-${f.key}`} maxLength={200} {...f.input} required={!f.optional} value={values[f.key]}
              onChange={e => { setValues(v => ({ ...v, [f.key]: e.target.value })); setNotice(null) }} className={inputClass} style={inputStyle} />
          </div>
        ))}
      </div>
      <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
        Entreprises établies en France seulement. Hors de France, contactez le support avant de vous abonner.
      </p>
      <div className="flex items-center gap-3 flex-wrap">
        <button type="submit" disabled={saving} className="inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-semibold disabled:opacity-50"
          style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{submitLabel}
        </button>
        {notice && <p role={notice.ok ? 'status' : 'alert'} className="text-sm" style={{ color: notice.ok ? '#047857' : '#b91c1c' }}>{notice.text}</p>}
      </div>
    </form>
  )
}
