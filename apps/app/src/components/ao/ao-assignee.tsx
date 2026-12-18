'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { control, optionStyle } from '@/app/admin/candidats/labels'
import type { RecruiterOption } from '@/lib/recruiter-assignment'

// Recruteur affecté à un appel d'offres (page d'une offre de l'espace recruteur ; demande de Dav du 2026-10-31, reprise
// le 2026-11-02) : repris par l'offre publiée, gardés alignés ensuite (colonne « Recruteur » de « Mes offres »). Valeur =
// profil du recruteur (users.$id, ADR 0023).

interface Props {
  recruiters: RecruiterOption[]
  assigneeId: string
  published: boolean
  assign(recruiterId: string): Promise<{ error?: string; warning?: string }>
}

export function AoAssignee({ recruiters, assigneeId, published, assign }: Props) {
  const router = useRouter()
  const [value, setValue] = useState(assigneeId)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [pending, startTransition] = useTransition()

  function change(next: string) {
    const previous = value
    setValue(next)
    setError('')
    setWarning('')
    startTransition(async () => {
      try {
        const result = await assign(next)
        if (result.error) {
          setValue(previous)
          setError(result.error)
          return
        }
        // Affectation faite, mais l'e-mail au recruteur (ou sa copie) n'est pas parti.
        if (result.warning) setWarning(result.warning)
        router.refresh()
      } catch {
        setValue(previous)
        setError('Affectation impossible : connexion interrompue, réessayez.')
      }
    })
  }

  // Dans la carte « Qui s'en occupe ? » de l'étape « Décider » (ADR 0083) : sans cadre propre.
  return (
    <div className="space-y-1.5">
      <label htmlFor="ao-assignee" className="block text-xs" style={{ color: 'var(--admin-fg-muted)' }}>Recruteur</label>
      <div className="flex items-center gap-2">
        <select id="ao-assignee" value={value} disabled={pending} onChange={e => change(e.target.value)} style={{ ...control, width: '100%', height: 42 }}>
          <option value="" style={optionStyle}>Personne pour l’instant</option>
          {recruiters.map(r => <option key={r.id} value={r.id} style={optionStyle}>{r.name}</option>)}
        </select>
        {pending && <Loader2 size={16} className="shrink-0 animate-spin" aria-label="Enregistrement…" style={{ color: 'var(--admin-fg-muted)' }} />}
      </div>
      <p className="text-xs m-0" style={{ color: 'var(--admin-fg-muted)' }}>
        {published ? 'Le même recruteur est affecté à l’offre publiée.' : 'Il est prévenu par e-mail et reprend l’offre une fois publiée.'}
      </p>
      {error && <p role="alert" className="text-xs m-0" style={{ color: '#b91c1c' }}>{error}</p>}
      {warning && <p role="alert" className="text-xs m-0" style={{ color: '#b45309' }}>{warning}</p>}
    </div>
  )
}
