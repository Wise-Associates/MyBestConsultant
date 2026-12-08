'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { PASSWORD_CHANGED_NOTICE, PASSWORD_LIMITS } from '@/lib/recruiter-profile'
import { changePasswordAction } from './actions'

// Changement du mot de passe : l'actuel est vérifié par Appwrite (changePasswordAction), les règles par le serveur.
// Après la réussite, toutes les sessions du compte sont fermées et une nouvelle est ouverte pour ce navigateur ; si elle
// n'a pas pu l'être, un lien mène à la connexion.

const TONE_COLOR = { ok: '#047857', warn: '#b45309', error: '#b91c1c' } as const

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
const inputClass = 'w-full h-10 px-3 rounded-lg text-sm outline-none focus:border-[var(--color-brand-orange)]'
const labelClass = 'block text-[13px] font-semibold mb-1.5'
const EMPTY = { currentPassword: '', newPassword: '', confirmPassword: '' }

export function PasswordForm() {
  const [values, setValues] = useState(EMPTY)
  const [notice, setNotice] = useState<{ tone: keyof typeof TONE_COLOR; text: string; relogin?: boolean } | null>(null)
  const [saving, startSave] = useTransition()
  const filled = values.currentPassword !== '' && values.newPassword !== '' && values.confirmPassword !== ''

  const field = (key: keyof typeof EMPTY) => ({
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues(v => ({ ...v, [key]: e.target.value })),
  })

  function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    setNotice(null)
    startSave(async () => {
      try {
        const res = await changePasswordAction(values)
        if (!res.outcome) { setNotice({ tone: 'error', text: res.error ?? 'Changement du mot de passe impossible.' }); return }
        setValues(EMPTY)
        setNotice({ tone: res.outcome === 'rotated' ? 'ok' : 'warn', text: PASSWORD_CHANGED_NOTICE[res.outcome], relogin: res.outcome === 'signed-out' })
      } catch {
        setNotice({ tone: 'error', text: 'Le serveur ne répond pas : vérifiez votre connexion puis réessayez.' })
      }
    })
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div>
        <label htmlFor="mdp-actuel" className={labelClass} style={{ color: 'var(--color-text)' }}>Mot de passe actuel</label>
        <input id="mdp-actuel" type="password" {...field('currentPassword')} required autoComplete="current-password"
          className={inputClass} style={{ ...surface, color: 'var(--color-text)' }} />
      </div>
      <div>
        <label htmlFor="mdp-nouveau" className={labelClass} style={{ color: 'var(--color-text)' }}>Nouveau mot de passe</label>
        <input id="mdp-nouveau" type="password" {...field('newPassword')} required minLength={PASSWORD_LIMITS.min} maxLength={PASSWORD_LIMITS.max}
          autoComplete="new-password" aria-describedby="mdp-nouveau-aide" className={inputClass} style={{ ...surface, color: 'var(--color-text)' }} />
        <p id="mdp-nouveau-aide" className="text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>{PASSWORD_LIMITS.min} caractères au moins.</p>
      </div>
      <div>
        <label htmlFor="mdp-confirmation" className={labelClass} style={{ color: 'var(--color-text)' }}>Confirmer le nouveau mot de passe</label>
        <input id="mdp-confirmation" type="password" {...field('confirmPassword')} required minLength={PASSWORD_LIMITS.min} maxLength={PASSWORD_LIMITS.max}
          autoComplete="new-password" className={inputClass} style={{ ...surface, color: 'var(--color-text)' }} />
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <button type="submit" disabled={!filled || saving}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-bold disabled:opacity-40" style={{ background: 'var(--color-brand-orange)', color: 'white' }}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Changer le mot de passe
        </button>
        {notice && (
          <p role={notice.tone === 'error' ? 'alert' : 'status'} className="text-sm" style={{ color: TONE_COLOR[notice.tone] }}>
            {notice.text}
            {notice.relogin && <> <Link href="/login" className="underline font-semibold">Se reconnecter</Link></>}
          </p>
        )}
      </div>
    </form>
  )
}
