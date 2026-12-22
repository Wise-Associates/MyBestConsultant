'use client'

import { useId, useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import type { EmailSenderView } from '@/lib/ao/email-sender'
import { SENDER_PRESETS, SIGNATURE_MAX, SMTP_PORTS, presetOf, type SenderPreset } from '@/lib/ao/email-sender-input'
import { deleteEmailSenderAction, saveEmailSenderAction } from './actions'

// Boîte d'envoi des e-mails aux clients des AO (ADR 0080, complément du 2026-12-22) : messagerie (IONOS, Gmail, ou
// serveurs saisis), adresse, mot de passe (jamais réaffiché), signature. Le serveur teste la boîte avant d'enregistrer.

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
const inputClass = 'w-full h-10 px-3 rounded-lg text-sm outline-none focus:border-[var(--color-brand-orange)]'
const labelClass = 'block text-[13px] font-semibold mb-1.5'
const text = { color: 'var(--color-text)' } as const
const muted = { color: 'var(--color-text-muted)' } as const
const secondary = 'inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-semibold disabled:opacity-40'

interface Values { address: string; password: string; signature: string; username: string; smtpHost: string; smtpPort: number; imapHost: string }

const serversOf = (preset: keyof typeof SENDER_PRESETS) => {
  const { smtpHost, smtpPort, imapHost } = SENDER_PRESETS[preset]
  return { smtpHost, smtpPort, imapHost }
}

const valuesOf = (sender: EmailSenderView | null, defaultAddress: string): Values => sender
  ? { address: sender.address, password: '', signature: sender.signature, username: sender.username === sender.address ? '' : sender.username, smtpHost: sender.smtpHost, smtpPort: sender.smtpPort, imapHost: sender.imapHost }
  : { address: defaultAddress, password: '', signature: '', username: '', ...serversOf('ionos') }

const PRESET_CHOICES: { value: SenderPreset; label: string }[] = [
  { value: 'ionos', label: SENDER_PRESETS.ionos.label },
  { value: 'gmail', label: SENDER_PRESETS.gmail.label },
  { value: 'custom', label: 'Autre messagerie' },
]

/** Ce que le mot de passe doit être, selon la messagerie (Gmail refuse le mot de passe du compte). */
const PASSWORD_HINT: Record<SenderPreset, string> = {
  ionos: 'Le mot de passe de votre boîte IONOS. Chiffré, jamais réaffiché.',
  gmail: 'Un mot de passe d’application, pas celui du compte : Compte Google → Sécurité → Validation en deux étapes → Mots de passe des applications. Chiffré, jamais réaffiché.',
  custom: 'Chiffré, jamais réaffiché. Outlook, Yahoo… : souvent un mot de passe d’application.',
}

const presetOfView = (sender: EmailSenderView | null): SenderPreset => (sender ? presetOf(sender) : 'ionos')

/** `enabled` faux : fonction fermée à l'organisation depuis l'enregistrement, la boîte peut seulement être retirée. */
export function EmailSenderForm({ initial, defaultAddress, enabled }: { initial: EmailSenderView | null; defaultAddress: string; enabled: boolean }) {
  const id = useId()
  const [sender, setSender] = useState(initial)
  const [values, setValues] = useState(() => valuesOf(initial, defaultAddress))
  const [preset, setPreset] = useState<SenderPreset>(() => presetOfView(initial))
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warning' | 'error'; text: string } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [pending, start] = useTransition()

  const field = <K extends keyof Values>(key: K) => ({
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      setNotice(null)
      setValues(v => ({ ...v, [key]: key === 'smtpPort' ? Number(e.target.value) : e.target.value }))
    },
  })

  // Messagerie proposée : ses serveurs remplacent les valeurs, l'identifiant redevient l'adresse. « Autre » garde les valeurs
  // en place, à modifier.
  function choosePreset(next: SenderPreset) {
    setNotice(null)
    setPreset(next)
    if (next !== 'custom') setValues(v => ({ ...v, username: '', ...serversOf(next) }))
  }

  function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    setNotice(null)
    start(async () => {
      try {
        const res = await saveEmailSenderAction(values)
        if (!res.sender) { setNotice({ tone: 'error', text: res.error ?? 'Enregistrement impossible.' }); return }
        setSender(res.sender)
        setValues(valuesOf(res.sender, defaultAddress))
        setPreset(presetOfView(res.sender))
        setNotice(res.warning ? { tone: 'warning', text: res.warning } : { tone: 'ok', text: 'Connexion vérifiée, boîte enregistrée : vos e-mails aux clients partiront d’ici.' })
      } catch {
        setNotice({ tone: 'error', text: 'Le serveur ne répond pas : vérifiez votre connexion puis réessayez.' })
      }
    })
  }

  function remove() {
    setNotice(null)
    start(async () => {
      try {
        const res = await deleteEmailSenderAction()
        if (!res.ok) { setNotice({ tone: 'error', text: res.error ?? 'Suppression impossible.' }); return }
        setSender(null)
        setConfirmRemove(false)
        setValues(valuesOf(null, defaultAddress))
        setPreset('ionos')
        setNotice({ tone: 'ok', text: 'Boîte retirée : MBC n’enverra plus d’e-mail en votre nom.' })
      } catch {
        setNotice({ tone: 'error', text: 'Le serveur ne répond pas : vérifiez votre connexion puis réessayez.' })
      }
    })
  }

  const noticeColor = notice?.tone === 'ok' ? '#047857' : notice?.tone === 'warning' ? '#b45309' : '#b91c1c'
  return (
    <form onSubmit={save} className="space-y-4">
      {sender && (
        <p className="text-sm rounded-lg px-3 py-2" style={{ ...text, background: 'rgba(4,120,87,0.08)' }}>
          Envoi depuis <strong className="break-all">{sender.address}</strong>
          {sender.sentCopy === 'server' ? ' · copie rangée par Gmail dans vos messages envoyés'
            : sender.sentCopy === 'mbc' ? ` · copie dans « ${sender.sentFolder} »` : ' · sans copie (dossier des messages envoyés introuvable)'}
        </p>
      )}
      {enabled ? (
        <>
          <fieldset>
            <legend className={labelClass} style={text}>Messagerie</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {PRESET_CHOICES.map(choice => {
                const checked = preset === choice.value
                return (
                  <label key={choice.value} className="flex items-center gap-2.5 min-h-10 px-3 py-2 rounded-lg text-sm cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2"
                    style={{ ...surface, ...text, borderColor: checked ? 'var(--color-brand-orange)' : 'var(--color-border)', fontWeight: checked ? 600 : 400 }}>
                    <input type="radio" name={`${id}-messagerie`} value={choice.value} checked={checked} onChange={() => choosePreset(choice.value)}
                      className="h-4 w-4 shrink-0" style={{ accentColor: 'var(--color-brand-orange)' }} />
                    {choice.label}
                  </label>
                )
              })}
            </div>
            {preset === 'gmail' && (
              <p className="text-xs mt-1.5" style={muted}>Gmail range lui-même chaque message envoyé dans « Messages envoyés » : MBC n’y ajoute pas de copie.</p>
            )}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-adresse`} className={labelClass} style={text}>Adresse d’envoi</label>
              <input id={`${id}-adresse`} type="email" {...field('address')} required maxLength={254} autoComplete="email"
                placeholder={preset === 'gmail' ? 'prenom.nom@gmail.com' : 'prenom.nom@cabinet.fr'}
                className={inputClass} style={{ ...surface, ...text }} />
            </div>
            <div>
              <label htmlFor={`${id}-mot-de-passe`} className={labelClass} style={text}>{preset === 'gmail' ? 'Mot de passe d’application' : 'Mot de passe de la boîte'}</label>
              <input id={`${id}-mot-de-passe`} type="password" {...field('password')} required={!sender} maxLength={500} autoComplete="new-password"
                placeholder={sender ? 'Inchangé' : ''} aria-describedby={`${id}-mot-de-passe-aide`}
                className={inputClass} style={{ ...surface, ...text }} />
              <p id={`${id}-mot-de-passe-aide`} className="text-xs mt-1" style={muted}>{PASSWORD_HINT[preset]}</p>
            </div>
          </div>
          {preset === 'custom' && (
            <div className="grid gap-4 sm:grid-cols-2 rounded-lg p-3" style={surface}>
              <div>
                <label htmlFor={`${id}-identifiant`} className={labelClass} style={text}>Identifiant</label>
                <input id={`${id}-identifiant`} {...field('username')} maxLength={320} autoComplete="username" placeholder="Vide : l’adresse d’envoi"
                  className={inputClass} style={{ ...surface, ...text }} />
              </div>
              <div>
                <label htmlFor={`${id}-imap`} className={labelClass} style={text}>Serveur de réception (IMAP, port 993)</label>
                <input id={`${id}-imap`} {...field('imapHost')} required maxLength={253} className={inputClass} style={{ ...surface, ...text }} />
              </div>
              <div>
                <label htmlFor={`${id}-smtp`} className={labelClass} style={text}>Serveur d’envoi (SMTP)</label>
                <input id={`${id}-smtp`} {...field('smtpHost')} required maxLength={253} className={inputClass} style={{ ...surface, ...text }} />
              </div>
              <div>
                <label htmlFor={`${id}-port`} className={labelClass} style={text}>Port d’envoi</label>
                <select id={`${id}-port`} {...field('smtpPort')} className={inputClass} style={{ ...surface, ...text }}>
                  {SMTP_PORTS.map(p => <option key={p} value={p}>{p === 465 ? '465 (TLS)' : '587 (STARTTLS)'}</option>)}
                </select>
              </div>
            </div>
          )}
          <div>
            <label htmlFor={`${id}-signature`} className={labelClass} style={text}>Signature <span className="font-normal" style={muted}>(facultative)</span></label>
            <textarea id={`${id}-signature`} {...field('signature')} rows={4} maxLength={SIGNATURE_MAX} aria-describedby={`${id}-signature-aide`}
              placeholder={'Prénom Nom\nFonction · 01 23 45 67 89'}
              className="w-full px-3 py-2 rounded-lg text-sm outline-none focus:border-[var(--color-brand-orange)]" style={{ ...surface, ...text, resize: 'vertical' }} />
            <p id={`${id}-signature-aide`} className="text-xs mt-1" style={muted}>Ajoutée sous « Cordialement » ; sans signature, votre nom.</p>
          </div>
        </>
      ) : (
        <p className="text-sm" style={muted}>L’e-mail aux clients des AO n’est plus activé pour votre organisation : vous pouvez retirer votre boîte.</p>
      )}
      <div className="flex items-center gap-3 flex-wrap">
        {enabled && (
          <button type="submit" disabled={pending}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-bold disabled:opacity-40" style={{ background: 'var(--color-brand-orange)', color: 'white' }}>
            {pending && !confirmRemove && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Tester et enregistrer
          </button>
        )}
        {sender && !confirmRemove && (
          <button type="button" onClick={() => { setNotice(null); setConfirmRemove(true) }} disabled={pending} className={secondary} style={{ ...surface, color: '#b91c1c' }}>
            Retirer ma boîte
          </button>
        )}
        {sender && confirmRemove && (
          <span role="group" aria-label="Confirmer le retrait de la boîte" className="inline-flex items-center gap-2 flex-wrap">
            <span className="text-sm" style={text}>MBC n’enverra plus rien en votre nom.</span>
            <button type="button" onClick={remove} disabled={pending} className={secondary} style={{ background: '#b91c1c', color: 'white' }}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Retirer
            </button>
            <button type="button" onClick={() => setConfirmRemove(false)} disabled={pending} className={secondary} style={{ ...surface, ...text }}>Annuler</button>
          </span>
        )}
        {pending && !confirmRemove && <p role="status" className="text-sm" style={muted}>Test de l’envoi et de la réception… (jusqu’à 30 s)</p>}
      </div>
      {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} className="text-sm" style={{ color: noticeColor }}>{notice.text}</p>}
    </form>
  )
}
