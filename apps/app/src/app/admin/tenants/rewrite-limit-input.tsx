'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { REWRITE_LIMIT_MAX } from '@mbc/core/organisation-settings'
import { changeOrganisationSettingAction } from './[tenantId]/actions'

/**
 * Rédactions d'AO par l'IA par jour de l'organisation (ADR 0013), enregistrées par Entrée ou le bouton, qui n'apparaît
 * qu'une fois le nombre modifié. Vide : le nombre de sa formule.
 */
export function RewriteLimitInput({ tenantId, name, initialLimit, disabled }: { tenantId: string; name: string; initialLimit: number | null; disabled: boolean }) {
  const [saved, setSaved] = useState(initialLimit)
  const [value, setValue] = useState(initialLimit === null ? '' : String(initialLimit))
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const limit = value.trim() === '' ? null : Number(value)
  const dirty = limit !== saved

  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!dirty) return
    setError('')
    startTransition(async () => {
      const res = await changeOrganisationSettingAction(tenantId, { aoRewritePerDay: limit })
      if (res.error) setError(res.error)
      else setSaved(limit)
    })
  }

  return (
    <form onSubmit={save} className="flex flex-col items-start gap-1">
      <div className="flex items-center gap-1.5">
        {/* `required` absent : le champ vide est un réglage. Bornes et nombre entier vérifiés par le navigateur, puis par l'action. */}
        <input type="number" min={0} max={REWRITE_LIMIT_MAX} step={1} inputMode="numeric" value={value} onChange={e => setValue(e.target.value)} disabled={disabled || pending}
          aria-label={`Rédactions par l’IA par jour pour ${name}`} placeholder="Formule" title={disabled ? 'Indisponible : APPWRITE_COLLECTION_TENANT_DETAILS absente' : 'Vide : le nombre de la formule'}
          className="h-8 w-24 rounded-lg px-2 text-sm tabular-nums disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.85)' }} />
        {/* Place gardée : la colonne ne bouge pas quand le bouton apparaît. */}
        <button type="submit" disabled={!dirty || pending} aria-label={`Enregistrer les rédactions par jour pour ${name}`} title="Enregistrer"
          className={`h-8 w-8 inline-flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${dirty ? '' : 'invisible'}`}
          style={{ background: 'var(--color-primary, #F97316)', color: '#fff' }}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
        </button>
      </div>
      {error && <p role="alert" className="text-xs max-w-48" style={{ color: '#fca5a5' }}>{error}</p>}
    </form>
  )
}
