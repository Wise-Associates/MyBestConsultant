'use client'

import { useEffect, useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Copy, ExternalLink, Loader2, Mail, MailCheck, RotateCcw, Send, Sparkles } from 'lucide-react'
import { Skeleton, SkeletonRegion } from '@mbc/ui/shared/skeleton'
import { CLIENT_EMAIL_LIMITS, ionosComposeUrl, type ClientEmail, type ClientEmailResponse } from '@/lib/ao/client-email'
import { INSTRUCTION_MAX } from '@/lib/ao/client-email-ai'
import { PLAIN_EMAIL } from '@/lib/ao/origin'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { control, fieldLabel, primaryButton, secondaryButton } from '@/app/admin/candidats/labels'

// Adresse d'un contact du client d'un AO. Organisation à qui l'admin a ouvert la fiche du client (`proposal`) : un clic
// ouvre une fenêtre où l'IA rédige un e-mail d'après l'offre et le dossier du client (ADR 0080, 0089), à relire, modifier ou
// faire réécrire selon une consigne, puis envoyé depuis la boîte du recruteur (copie dans ses « Envoyés ») ou ouvert dans
// un nouveau message d'IONOS. Sinon : lien « mailto: ». Rédaction et envoi : routes du serveur (client-email-server.ts),
// qui vérifient l'appelant et n'écrivent qu'aux contacts de l'offre.

/** Ce que la page donne pour écrire au client. */
export interface ClientEmailSetup {
  /** Base des routes (/api/recruiter/ao/client) : `<base>/<offre>/email` rédige, `<base>/<offre>/envoi` envoie. */
  api: string
  /** Adresse de la boîte d'envoi du recruteur ; null : aucune (ouverture dans IONOS seulement). */
  mailbox: string | null
  /** Page où enregistrer la boîte d'envoi ; null : envoi depuis MBC non activé sur la plateforme. */
  settingsHref: string | null
}

export interface ClientEmailProposal extends ClientEmailSetup { offerId: string }

type Busy = 'drafting' | 'revising' | 'sending' | 'testing' | null

const muted = { color: 'var(--admin-fg-muted)' }
const errorText = { color: '#b91c1c' }
const warningBox = { color: '#b45309', background: 'rgba(180,83,9,0.08)' }
const link = 'inline-flex items-center gap-1.5 hover:underline break-all text-left'

/** `email` : adresse simple déjà vérifiée par l'appelant (PLAIN_EMAIL). `fromApollo` : adresse que la personne ne nous a pas donnée. */
export function ClientEmailLink({ email, name, fromApollo, proposal }: { email: string; name: string; fromApollo?: boolean; proposal?: ClientEmailProposal }) {
  const label = <><Mail size={13} aria-hidden className="shrink-0" />{email}</>
  if (!proposal) return <a href={`mailto:${email}`} className={link}>{label}</a>
  return <ClientEmailComposer email={email} name={name} fromApollo={!!fromApollo} proposal={proposal} label={label} />
}

/**
 * Fenêtre et état de l'e-mail : tenus ici et non dans la fenêtre (démontée à la fermeture), pour qu'une fenêtre fermée par
 * erreur garde le texte, la rédaction en cours ou le compte rendu de l'envoi.
 */
function ClientEmailComposer({ email, name, fromApollo, proposal, label }: { email: string; name: string; fromApollo: boolean; proposal: ClientEmailProposal; label: React.ReactNode }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<ClientEmail | null>(null)
  // Texte d'avant la dernière réécriture par l'IA : « Revenir au texte précédent ».
  const [previous, setPrevious] = useState<ClientEmail | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [note, setNote] = useState('')
  // Projets du client donnés à l'IA : trouvés sur le web, à vérifier avant l'envoi.
  const [projects, setProjects] = useState<string[]>([])
  const [error, setError] = useState('')
  const [sent, setSent] = useState<{ to: string; copied: boolean; note: string } | null>(null)
  // Destinataire, modifiable (décision du 2026-12-23 : corriger une adresse, l'envoyer à un autre contact) ; au départ le contact cliqué.
  const [to, setTo] = useState(email)
  // « M'envoyer un test » parti : l'e-mail tel quel dans sa propre boîte, la fenêtre reste ouverte pour l'envoi au client.
  const [testNotice, setTestNotice] = useState('')

  async function call(path: 'email' | 'envoi', body: unknown): Promise<ClientEmailResponse> {
    // Envoi sans réponse lisible : il a pu partir avant la coupure. Le serveur refuse le même message deux fois, mais le
    // recruteur doit savoir où vérifier plutôt que croire à un échec.
    const lost = path === 'envoi'
      ? 'Réponse du serveur perdue : l’e-mail est peut-être parti. Vérifiez vos messages envoyés avant de réessayer.'
      : 'Connexion interrompue : réessayez.'
    try {
      const res = await fetch(`${proposal.api}/${encodeURIComponent(proposal.offerId)}/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store',
      })
      return (await res.json().catch(() => ({ error: path === 'envoi' ? lost : `Service indisponible (${res.status}) : réessayez.` }))) as ClientEmailResponse
    } catch {
      return { error: lost }
    }
  }

  async function firstDraft() {
    setBusy('drafting')
    setError('')
    const res = await call('email', { to: email })
    setBusy(null)
    if (!res.email) return setError(res.error ?? 'Rédaction impossible : réessayez.')
    setDraft(res.email)
    setPrevious(null)
    setNote(res.note ?? '')
    setProjects(res.projects ?? [])
  }

  async function revise(instruction: string): Promise<boolean> {
    if (!draft) return false
    setBusy('revising')
    setError('')
    const res = await call('email', { to: PLAIN_EMAIL.test(to.trim()) ? to.trim() : email, edit: { instruction, current: draft } })
    setBusy(null)
    if (!res.email) {
      setError(res.error ?? 'Réécriture impossible : réessayez.')
      return false
    }
    setPrevious(draft)
    setDraft(res.email)
    setNote('')
    setProjects(res.projects ?? [])
    return true
  }

  async function send() {
    const recipient = to.trim()
    if (!draft || !PLAIN_EMAIL.test(recipient)) return
    setBusy('sending')
    setError('')
    setTestNotice('')
    const res = await call('envoi', { to: recipient, subject: draft.subject, body: draft.body })
    setBusy(null)
    if (!res.sent) return setError(res.error ?? 'Envoi impossible : réessayez.')
    setSent({ to: recipient, copied: !!res.copied, note: res.note ?? '' })
  }

  /** Le même e-mail, tel quel, envoyé à sa propre boîte d'envoi : voir ce que recevra le client avant de lui envoyer. */
  async function sendTest() {
    const mailbox = proposal.mailbox
    if (!draft || !mailbox) return
    setBusy('testing')
    setError('')
    setTestNotice('')
    const res = await call('envoi', { to: mailbox, subject: draft.subject, body: draft.body })
    setBusy(null)
    if (!res.sent) return setError(res.error ?? 'Test impossible : réessayez.')
    setTestNotice(`Test envoyé à ${mailbox} : vérifiez votre boîte de réception, puis envoyez-le au client.${res.copied === false && res.note ? ` ${res.note}` : ''}`)
  }

  const show = () => {
    setOpen(true)
    if (!draft && !busy && !sent) void firstDraft()
  }

  // Boîte d'envoi enregistrée dans un autre onglet (lien « Mon profil ») : la page est relue une fois au retour, le texte
  // reste. Pas à chaque retour sur l'onglet : chaque relecture refait toutes les lectures de la page de l'offre.
  const [settingsOpened, setSettingsOpened] = useState(false)
  const watchSettings = settingsOpened && !proposal.mailbox
  useEffect(() => {
    if (!watchSettings) return
    const reread = () => { setSettingsOpened(false); router.refresh() }
    window.addEventListener('focus', reread, { once: true })
    return () => window.removeEventListener('focus', reread)
  }, [watchSettings, router])

  return (
    <>
      <button type="button" onClick={show} aria-haspopup="dialog" title="Écrire à ce contact : e-mail rédigé d’après l’offre et le dossier du client" className={`${link} cursor-pointer`}>{label}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* ← et → changent d'offre sur la page (ao-offer-page.tsx) : pas depuis la fenêtre, le message serait perdu. */}
        <DialogContent className="admin-light z-10000 sm:max-w-[680px] max-h-[90dvh] overflow-y-auto" style={{ background: 'var(--admin-panel)' }}
          onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation() }}>
          <DialogHeader>
            <DialogTitle className="text-admin-fg pr-8" style={{ fontSize: '1.05rem' }}>Écrire à {name || 'ce contact'}</DialogTitle>
            <DialogDescription className="break-all" style={muted}>Contact de la fiche : {email}</DialogDescription>
          </DialogHeader>
          {sent ? (
            <SentReport to={sent.to} from={proposal.mailbox} report={sent} onClose={() => setOpen(false)}
              onAnother={() => { setSent(null); setDraft(null); void firstDraft() }} />
          ) : busy === 'drafting' || !draft ? (
            busy === 'drafting' || !error ? <DraftSkeleton /> : (
              <div className="space-y-3">
                <p role="alert" className="text-sm" style={errorText}>{error}</p>
                <button type="button" onClick={() => void firstDraft()} style={secondaryButton}><RotateCcw size={14} aria-hidden />Réessayer</button>
              </div>
            )
          ) : (
            <EmailForm to={to} contact={email} onToChange={next => { setError(''); setTestNotice(''); setTo(next) }}
              draft={draft} onChange={next => { setError(''); setDraft(next) }} busy={busy} note={note} projects={projects} error={error} testNotice={testNotice}
              fromApollo={fromApollo} proposal={proposal} onRevise={revise} onSend={() => void send()} onTest={() => void sendTest()} onOpenSettings={() => setSettingsOpened(true)}
              onUndo={previous ? () => { setDraft(previous); setPrevious(null); setError('') } : null} />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function DraftSkeleton() {
  return (
    <SkeletonRegion label="Rédaction de l’e-mail par l’IA…">
      <p aria-hidden className="text-xs mb-3" style={muted}>L’IA rédige l’e-mail d’après l’offre et le dossier du client : quelques secondes.</p>
      <div className="space-y-4">
        <div className="space-y-1.5"><Skeleton tone="admin" className="h-2.5 w-12" /><Skeleton tone="admin" className="h-[38px] w-full" /></div>
        <div className="space-y-1.5"><Skeleton tone="admin" className="h-2.5 w-16" /><Skeleton tone="admin" className="h-72 w-full" /></div>
        <Skeleton tone="admin" className="h-10 w-48" />
      </div>
    </SkeletonRegion>
  )
}

function EmailForm({ to, contact, onToChange, draft, onChange, busy, note, projects, error, testNotice, fromApollo, proposal, onRevise, onSend, onTest, onUndo, onOpenSettings }: {
  /** Destinataire saisi ; `contact` : l'adresse du contact cliqué, pour la rétablir. */
  to: string; contact: string; onToChange: (to: string) => void
  draft: ClientEmail; onChange: (draft: ClientEmail) => void; busy: Busy; note: string; projects: string[]; error: string; testNotice: string; fromApollo: boolean
  proposal: ClientEmailProposal; onRevise: (instruction: string) => Promise<boolean>; onSend: () => void; onTest: () => void; onUndo: (() => void) | null
  onOpenSettings: () => void
}) {
  const id = useId()
  const [instruction, setInstruction] = useState('')
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null)
  const recipient = to.trim()
  const validTo = PLAIN_EMAIL.test(recipient)
  const { url, withBody } = ionosComposeUrl(validTo ? recipient : contact, draft)
  const locked = busy !== null
  const edit = (patch: Partial<ClientEmail>) => { setCopied(null); onChange({ ...draft, ...patch }) }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.body)
      setCopied('ok')
    } catch {
      // Presse-papiers refusé (permission, contexte non sécurisé) : dit à l'écran, le texte reste à sélectionner.
      setCopied('error')
    }
  }
  const revise = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    const text = instruction.trim()
    if (text && await onRevise(text)) setInstruction('')
  }
  return (
    <div className="space-y-4">
      {note && <p role="status" className="text-xs p-3 rounded-lg" style={warningBox}>{note}</p>}
      <div>
        <label htmlFor={`${id}-a`} className="block" style={fieldLabel}>À</label>
        <input id={`${id}-a`} type="email" value={to} onChange={e => onToChange(e.target.value)} readOnly={locked} maxLength={254} autoComplete="off"
          aria-invalid={!validTo} aria-describedby={`${id}-a-aide`} style={{ ...control, width: '100%' }} />
        <p id={`${id}-a-aide`} className="text-xs mt-1" style={validTo ? muted : errorText}>
          {!validTo ? 'Adresse e-mail invalide (une seule adresse, par exemple prenom.nom@client.fr).'
            : recipient.toLowerCase() !== contact.toLowerCase() ? (
              <>
                L’e-mail partira à cette adresse, pas au contact de la fiche.{' '}
                <button type="button" onClick={() => onToChange(contact)} disabled={locked} className="underline">Rétablir {contact}</button>
              </>
            ) : 'Modifiable : corrigez l’adresse si besoin.'}
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-objet`} className="block" style={fieldLabel}>Objet</label>
        <input id={`${id}-objet`} value={draft.subject} onChange={e => edit({ subject: e.target.value })} maxLength={CLIENT_EMAIL_LIMITS.subject} readOnly={locked}
          style={{ ...control, width: '100%' }} />
      </div>
      <div>
        <label htmlFor={`${id}-message`} className="block" style={fieldLabel}>Message</label>
        <textarea id={`${id}-message`} value={draft.body} onChange={e => edit({ body: e.target.value })} maxLength={CLIENT_EMAIL_LIMITS.body} rows={19} readOnly={locked}
          aria-busy={busy === 'revising'}
          style={{ ...control, width: '100%', height: 'auto', padding: '10px 12px', lineHeight: 1.5, resize: 'vertical', opacity: busy === 'revising' ? 0.6 : 1 }} />
        {projects.length > 0 && (
          <p className="text-xs mt-1" style={{ ...muted, overflowWrap: 'anywhere' }}>
            Projets du client trouvés sur le web, que l’IA a pu citer : {projects.map(name => `« ${name} »`).join(', ')}. Vérifiez leur source dans le dossier client avant d’envoyer.
          </p>
        )}
      </div>
      {/* Formulaire à part : Entrée dans la consigne la soumet, sans toucher à l'envoi. */}
      <form onSubmit={revise} className="rounded-lg p-3 space-y-2" style={{ background: 'var(--admin-panel-raised)' }}>
        <label htmlFor={`${id}-consigne`} className="flex items-center gap-1.5 text-xs font-semibold text-admin-fg"><Sparkles size={13} aria-hidden />Demander une modification à l’IA</label>
        <div className="flex gap-2 flex-wrap">
          <input id={`${id}-consigne`} value={instruction} onChange={e => setInstruction(e.target.value)} maxLength={INSTRUCTION_MAX} disabled={locked}
            placeholder="Par exemple : plus court, citer le démarrage en janvier…" style={{ ...control, flex: '1 1 16rem', minWidth: 0 }} />
          <button type="submit" disabled={locked || !instruction.trim()} style={{ ...secondaryButton, opacity: locked || !instruction.trim() ? 0.6 : 1 }}>
            {busy === 'revising' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles size={14} aria-hidden />}
            {busy === 'revising' ? 'Réécriture…' : 'Réécrire'}
          </button>
        </div>
        {onUndo && (
          <button type="button" onClick={onUndo} disabled={locked} className="inline-flex items-center gap-1.5 text-xs underline" style={muted}>
            <RotateCcw size={12} aria-hidden />Revenir au texte précédent
          </button>
        )}
      </form>
      {fromApollo && (
        <p className="text-xs p-3 rounded-lg" style={warningBox}>
          Adresse trouvée chez Apollo : dans ce premier message, indiquez à la personne d’où viennent ses coordonnées (RGPD).
        </p>
      )}
      {error && <p role="alert" className="text-sm" style={errorText}>{error}</p>}
      {proposal.mailbox ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={onSend} disabled={locked || !validTo} style={{ ...primaryButton, opacity: locked || !validTo ? 0.6 : 1 }}>
              {busy === 'sending' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send size={14} aria-hidden />}
              {busy === 'sending' ? 'Envoi…' : 'Envoyer'}
            </button>
            <button type="button" onClick={onTest} disabled={locked} title={`Envoie cet e-mail, tel quel, à ${proposal.mailbox}`}
              style={{ ...secondaryButton, opacity: locked ? 0.6 : 1 }}>
              {busy === 'testing' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MailCheck size={14} aria-hidden />}
              {busy === 'testing' ? 'Envoi du test…' : 'M’envoyer un test'}
            </button>
            {validTo && (
              <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()} className="inline-flex items-center gap-1.5 text-xs underline" style={muted}>
                <ExternalLink size={12} aria-hidden />Ouvrir plutôt dans IONOS
              </a>
            )}
          </div>
          {testNotice && (
            <p role="status" className="text-xs p-3 rounded-lg flex items-start gap-2" style={{ color: '#047857', background: 'rgba(4,120,87,0.08)' }}>
              <Check size={14} aria-hidden className="shrink-0 mt-0.5" />{testNotice}
            </p>
          )}
          <p className="text-xs" style={muted}>
            Envoyé depuis <span className="break-all">{proposal.mailbox}</span>, à votre nom ; copie dans vos messages envoyés. « M’envoyer un test » vous
            l’envoie d’abord, tel quel. Relisez avant d’envoyer : l’envoi au client est immédiat.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs" style={muted}>
            {withBody
              ? 'IONOS ouvre un nouveau message prérempli, que vous envoyez vous-même. Le texte est aussi copié : si IONOS vous demande d’abord de vous connecter, il peut s’ouvrir vide, collez-le alors.'
              : 'Message trop long pour être prérempli dans IONOS : il est copié à l’ouverture, collez-le dans le nouveau message.'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {/* Un lien, pas window.open : jamais bloqué comme une fenêtre surgissante. */}
            <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()} aria-disabled={locked || !validTo}
              style={{ ...primaryButton, textDecoration: 'none', ...(locked || !validTo ? { opacity: 0.6, pointerEvents: 'none' } : {}) }}>
              <ExternalLink size={14} aria-hidden />Ouvrir dans IONOS
            </a>
            <button type="button" onClick={() => void copy()} style={secondaryButton}><Copy size={14} aria-hidden />Copier le message</button>
            <span role="status" className="text-xs" style={copied === 'error' ? errorText : muted}>
              {copied === 'ok' ? 'Message copié' : copied === 'error' ? 'Copie impossible : sélectionnez le texte pour le copier.' : ''}
            </span>
          </div>
          {proposal.settingsHref && (
            <p className="text-xs" style={muted}>
              Pour envoyer directement depuis MBC, sans copier le texte,{' '}
              <a href={proposal.settingsHref} target="_blank" rel="noopener noreferrer" onClick={onOpenSettings} className="underline text-admin-fg">enregistrez votre boîte d’envoi dans « Mon profil »</a>
              {' '}(nouvel onglet ; ce message reste ici).
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function SentReport({ to, from, report, onClose, onAnother }: { to: string; from: string | null; report: { copied: boolean; note: string }; onClose: () => void; onAnother: () => void }) {
  return (
    <div className="space-y-4">
      <p role="status" className="text-sm p-3 rounded-lg flex items-start gap-2" style={{ color: '#047857', background: 'rgba(4,120,87,0.08)' }}>
        <Check size={16} aria-hidden className="shrink-0 mt-0.5" />
        <span>E-mail envoyé à <span className="break-all">{to}</span>{from ? <> depuis <span className="break-all">{from}</span></> : ''}.{report.copied ? ' Une copie est dans vos messages envoyés.' : ''}</span>
      </p>
      {!report.copied && report.note && <p className="text-xs p-3 rounded-lg" style={warningBox}>{report.note}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onClose} style={primaryButton}>Fermer</button>
        <button type="button" onClick={onAnother} style={secondaryButton}>Écrire un autre message</button>
      </div>
    </div>
  )
}
