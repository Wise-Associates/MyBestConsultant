'use client'

import { useState, useTransition } from 'react'
import { changeOrganisationSettingAction } from './[tenantId]/actions'

/**
 * Fiche du client d'un AO chez Apollo et e-mail de prise de contact (ADR 0080), ouverts organisation par organisation :
 * enregistré aussitôt. `disabled` : collection tenant_details non configurée, rien à enregistrer.
 */
export function ClientLookupToggle({ tenantId, name, initialEnabled, disabled }: { tenantId: string; name: string; initialEnabled: boolean; disabled: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  const toggle = () => {
    const next = !enabled
    setError('')
    startTransition(async () => {
      const res = await changeOrganisationSettingAction(tenantId, { aoClientLookup: next })
      if (res.error) setError(res.error)
      else setEnabled(next)
    })
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" role="switch" aria-checked={enabled} aria-label={`Fiche client AO (Apollo) pour ${name}`} aria-busy={pending}
        disabled={disabled || pending} onClick={toggle}
        title={disabled ? 'Indisponible : APPWRITE_COLLECTION_TENANT_DETAILS absente' : enabled ? 'Ouverte : cliquer pour fermer' : 'Fermée : cliquer pour ouvrir'}
        className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        style={{ background: enabled ? 'var(--color-primary, #F97316)' : 'rgba(255,255,255,0.15)' }}>
        <span aria-hidden className="inline-block h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none" style={{ transform: enabled ? 'translateX(22px)' : 'translateX(2px)' }} />
      </button>
      {error && <p role="alert" className="text-xs max-w-48" style={{ color: '#fca5a5' }}>{error}</p>}
    </div>
  )
}
