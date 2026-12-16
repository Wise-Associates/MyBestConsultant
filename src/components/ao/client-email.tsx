'use client'

import { useId, useState } from 'react'
import { Copy, ExternalLink, Mail } from 'lucide-react'
import { CLIENT_EMAIL_LIMITS, clientEmailDraft, ionosComposeUrl, type ClientEmail, type ClientEmailSender } from '@/lib/ao/client-email'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { control, fieldLabel, primaryButton, secondaryButton } from '@/app/admin/candidats/labels'

// Adresse d'un contact du client d'un AO. Organisation à qui l'admin a ouvert la fiche du client (`proposal`) : un clic
// propose un e-mail d'après l'offre, à relire, puis l'ouvre dans un nouveau message d'IONOS. Sinon : lien « mailto: ».

/** De quoi rédiger la proposition : l'offre et le recruteur qui signe. */
export interface ClientEmailProposal {
  offer: { title: string; description: string; subject: string }
  sender: ClientEmailSender
}

const muted = { color: 'var(--admin-fg-muted)' }
const link = 'inline-flex items-center gap-1.5 hover:underline break-all text-left'

/** `email` : adresse simple déjà vérifiée par l'appelant (PLAIN_EMAIL). `fromApollo` : adresse que la personne ne nous a pas donnée. */
export function ClientEmailLink({ email, name, fromApollo, proposal }: { email: string; name: string; fromApollo?: boolean; proposal?: ClientEmailProposal }) {
  const [open, setOpen] = useState(false)
  // Rédigé à la première ouverture, puis gardé : fenêtre fermée par erreur, les modifications restent.
  const [draft, setDraft] = useState<ClientEmail | null>(null)
  const label = <><Mail size={13} aria-hidden className="shrink-0" />{email}</>
  if (!proposal) return <a href={`mailto:${email}`} className={link}>{label}</a>
  const show = () => {
    setDraft(current => current ?? clientEmailDraft(proposal.offer, name, proposal.sender))
    setOpen(true)
  }
  return (
    <>
      <button type="button" onClick={show} aria-haspopup="dialog" title="Proposer un e-mail d’après l’offre" className={`${link} cursor-pointer`}>{label}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* ← et → changent d'offre sur la page (ao-offer-page.tsx) : pas depuis la fenêtre, le message serait perdu. */}
        <DialogContent className="admin-light z-10000 sm:max-w-[640px] max-h-[90dvh] overflow-y-auto" style={{ background: 'var(--admin-panel)' }}
          onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation() }}>
          <DialogHeader>
            <DialogTitle className="text-admin-fg pr-8" style={{ fontSize: '1.05rem' }}>Écrire à {name || 'ce contact'}</DialogTitle>
            <DialogDescription className="break-all" style={muted}>{email}</DialogDescription>
          </DialogHeader>
          {draft && <EmailForm to={email} draft={draft} onChange={setDraft} fromApollo={!!fromApollo} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function EmailForm({ to, draft, onChange, fromApollo }: { to: string; draft: ClientEmail; onChange: (draft: ClientEmail) => void; fromApollo: boolean }) {
  const id = useId()
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null)
  const { url, withBody } = ionosComposeUrl(to, draft)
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
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={`${id}-objet`} className="block" style={fieldLabel}>Objet</label>
        <input id={`${id}-objet`} value={draft.subject} onChange={e => edit({ subject: e.target.value })} maxLength={CLIENT_EMAIL_LIMITS.subject} style={{ ...control, width: '100%' }} />
      </div>
      <div>
        <label htmlFor={`${id}-message`} className="block" style={fieldLabel}>Message</label>
        <textarea id={`${id}-message`} value={draft.body} onChange={e => edit({ body: e.target.value })} maxLength={CLIENT_EMAIL_LIMITS.body} rows={15}
          style={{ ...control, width: '100%', height: 'auto', padding: '10px 12px', lineHeight: 1.5, resize: 'vertical' }} />
      </div>
      {fromApollo && (
        <p className="text-xs p-3 rounded-lg" style={{ color: '#b45309', background: 'rgba(180,83,9,0.08)' }}>
          Adresse trouvée chez Apollo : dans ce premier message, indiquez à la personne d’où viennent ses coordonnées (RGPD).
        </p>
      )}
      <p className="text-xs" style={muted}>
        {withBody
          ? 'Rien n’est envoyé d’ici : IONOS ouvre un nouveau message prérempli, que vous envoyez vous-même. Le texte est aussi copié : si IONOS vous demande d’abord de vous connecter, il peut s’ouvrir vide, collez-le alors.'
          : 'Message trop long pour être prérempli dans IONOS : il est copié à l’ouverture, collez-le dans le nouveau message.'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {/* Un lien, pas window.open : jamais bloqué comme une fenêtre surgissante. */}
        <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()} style={{ ...primaryButton, textDecoration: 'none' }}>
          <ExternalLink size={14} aria-hidden />Ouvrir dans IONOS
        </a>
        <button type="button" onClick={() => void copy()} style={secondaryButton}><Copy size={14} aria-hidden />Copier le message</button>
        <span role="status" className="text-xs" style={copied === 'error' ? { color: '#b91c1c' } : muted}>
          {copied === 'ok' ? 'Message copié' : copied === 'error' ? 'Copie impossible : sélectionnez le texte pour le copier.' : ''}
        </span>
      </div>
    </div>
  )
}
