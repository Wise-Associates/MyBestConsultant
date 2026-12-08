'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import type { ProfileInput } from '@/lib/recruiter-profile'
import { saveProfileAction } from './actions'

// Prénom, nom et téléphone du recruteur (le serveur revalide). L'adresse e-mail est affichée, pas modifiable ici.

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
const inputClass = 'w-full h-10 px-3 rounded-lg text-sm outline-none focus:border-[var(--color-brand-orange)]'
const labelClass = 'block text-[13px] font-semibold mb-1.5'

export function ProfileForm({ email, initial }: { email: string; initial: ProfileInput }) {
  const router = useRouter()
  // Valeurs enregistrées : « Enregistrer » reste grisé tant que rien ne change par rapport à elles.
  const [saved, setSaved] = useState(initial)
  const [values, setValues] = useState(initial)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [saving, startSave] = useTransition()
  const changed = (Object.keys(values) as (keyof ProfileInput)[]).some(k => values[k].trim() !== saved[k])

  const field = (key: keyof ProfileInput) => ({
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues(v => ({ ...v, [key]: e.target.value })),
  })

  function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    setNotice(null)
    startSave(async () => {
      try {
        const res = await saveProfileAction(values)
        if (!res.profile) { setNotice({ ok: false, text: res.error ?? 'Enregistrement impossible.' }); return }
        setSaved(res.profile)
        setValues(res.profile)
        setNotice({ ok: true, text: 'Profil enregistré.' })
        // Nom et initiales de la barre du site.
        router.refresh()
      } catch {
        setNotice({ ok: false, text: 'Le serveur ne répond pas : vérifiez votre connexion puis réessayez.' })
      }
    })
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="profil-prenom" className={labelClass} style={{ color: 'var(--color-text)' }}>Prénom</label>
          <input id="profil-prenom" {...field('firstName')} required maxLength={100} autoComplete="given-name"
            className={inputClass} style={{ ...surface, color: 'var(--color-text)' }} />
        </div>
        <div>
          <label htmlFor="profil-nom" className={labelClass} style={{ color: 'var(--color-text)' }}>Nom</label>
          <input id="profil-nom" {...field('lastName')} required maxLength={100} autoComplete="family-name"
            className={inputClass} style={{ ...surface, color: 'var(--color-text)' }} />
        </div>
      </div>
      <div>
        <p className={labelClass} style={{ color: 'var(--color-text)' }}>Adresse e-mail</p>
        <p className="text-sm break-all" style={{ color: 'var(--color-text-muted)' }}>{email}</p>
      </div>
      <div>
        <label htmlFor="profil-telephone" className={labelClass} style={{ color: 'var(--color-text)' }}>Téléphone</label>
        <input id="profil-telephone" type="tel" {...field('phone')} maxLength={30} autoComplete="tel" placeholder="+33 6 12 34 56 78"
          className={inputClass} style={{ ...surface, color: 'var(--color-text)' }} />
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <button type="submit" disabled={!changed || saving}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-bold disabled:opacity-40" style={{ background: 'var(--color-brand-orange)', color: 'white' }}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Enregistrer
        </button>
        {notice && <p role={notice.ok ? 'status' : 'alert'} className="text-sm" style={{ color: notice.ok ? '#047857' : '#b91c1c' }}>{notice.text}</p>}
      </div>
    </form>
  )
}
