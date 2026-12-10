'use client'

import { useState, useTransition, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertCircle, ArrowLeft, Crown, ExternalLink, Gauge, Loader2, PauseCircle, PlayCircle, Save } from 'lucide-react'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import type { AuditEntry } from '@/lib/admin/audit-store'
import type { OrgAdminView } from '@/lib/admin/org-admin'
import { usageHref } from '@/lib/ai/usage-stats'
import { reactivateOrganisationAction, suspendOrganisationAction, transferOrganisationAction, updateOrganisationAction } from './actions'

const card: CSSProperties = { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: 20 }
const fieldLabel: CSSProperties = { fontSize: 11, color: 'rgba(255,255,255,0.45)', marginBottom: 4, display: 'block' }
const inputStyle: CSSProperties = { width: '100%', height: 36, borderRadius: 8, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.85)', fontSize: 13, padding: '0 10px', outline: 'none' }
const muted = 'rgba(255,255,255,0.45)'

const ROLE_LABEL = { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre' } as const
const STATUS_LABEL = { active: 'Actif', pending: 'Invitation envoyée', disabled: 'Désactivé' } as const
const ACTION_LABEL: Record<string, string> = {
  'organisation.modifier': 'Modification', 'organisation.transferer': 'Transfert de propriété', 'organisation.suspendre': 'Suspension',
  'organisation.reactiver': 'Réactivation', 'organisation.supprimer': 'Suppression définitive',
}

function Button({ children, onClick, pending, tone = 'neutral', disabled }: { children: ReactNode; onClick: () => void; pending?: boolean; tone?: 'neutral' | 'primary' | 'danger'; disabled?: boolean }) {
  const colors = { neutral: ['rgba(255,255,255,0.08)', 'rgba(255,255,255,0.85)'], primary: ['var(--color-primary, #F97316)', '#fff'], danger: ['rgba(239,68,68,0.15)', '#fca5a5'] }[tone]
  return (
    <button type="button" onClick={onClick} disabled={pending || disabled}
      className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-sm font-medium disabled:opacity-50"
      style={{ background: colors[0], color: colors[1] }}>
      {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

function useAction() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const run = (act: () => Promise<{ ok?: true; error?: string }>, after?: () => void) => {
    setError('')
    start(async () => {
      const res = await act()
      if (res.error) setError(res.error)
      else { after?.(); router.refresh() }
    })
  }
  return { pending, error, run }
}

function ErrorLine({ text }: { text: string }) {
  if (!text) return null
  return (
    <p role="alert" className="flex items-start gap-2 text-sm mt-3" style={{ color: '#fca5a5' }}>
      <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> {text}
    </p>
  )
}

function InfoCard({ view }: { view: OrgAdminView }) {
  const [name, setName] = useState(view.name)
  const [siret, setSiret] = useState(view.details.siret)
  const { pending, error, run } = useAction()
  const dirty = name !== view.name || siret !== view.details.siret
  return (
    <section style={card} aria-labelledby="org-info">
      <h2 id="org-info" className="text-sm font-semibold text-white mb-4">Informations</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          <span style={fieldLabel}>Nom de l&apos;organisation</span>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={200} style={inputStyle} />
        </label>
        <label>
          <span style={fieldLabel}>SIRET (facultatif)</span>
          <input value={siret} onChange={e => setSiret(e.target.value)} maxLength={20} inputMode="numeric" disabled={!view.detailsEnabled}
            placeholder={view.detailsEnabled ? '14 chiffres' : 'Collection tenant_details non configurée'} style={inputStyle} />
        </label>
      </div>
      <p className="text-xs mt-3" style={{ color: muted }}>
        Adresse publique : <code>/{view.slug}</code> (non modifiable : elle figure dans les liens déjà partagés).
      </p>
      <div className="mt-4">
        <Button tone="primary" pending={pending} disabled={!dirty} onClick={() => run(() => updateOrganisationAction(view.id, { name, siret }))}>
          <Save className="h-4 w-4" aria-hidden /> Enregistrer
        </Button>
      </div>
      <ErrorLine text={error} />
    </section>
  )
}

function MembersCard({ view }: { view: OrgAdminView }) {
  const { pending, error, run } = useAction()
  const [target, setTarget] = useState('')
  return (
    <section style={card} aria-labelledby="org-members">
      <h2 id="org-members" className="text-sm font-semibold text-white mb-4">Membres ({view.members.length})</h2>
      {view.members.length === 0 ? (
        <p className="text-sm" style={{ color: muted }}>Aucun compte rattaché.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ color: muted }}>
                <th className="text-left font-medium py-2 pr-4">Nom</th>
                <th className="text-left font-medium py-2 pr-4">E-mail</th>
                <th className="text-left font-medium py-2 pr-4">Rôle</th>
                <th className="text-left font-medium py-2 pr-4">État</th>
                <th className="py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {view.members.map(m => (
                <tr key={m.userId} style={{ borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                  <td className="py-2 pr-4 text-white">{`${m.firstName} ${m.lastName}`.trim() || '—'}</td>
                  <td className="py-2 pr-4" style={{ color: muted }}>{m.email}</td>
                  <td className="py-2 pr-4">
                    <span className="inline-flex items-center gap-1" style={{ color: m.isOwner ? '#fbbf24' : 'rgba(255,255,255,0.75)' }}>
                      {m.isOwner && <Crown className="h-3.5 w-3.5" aria-hidden />}{ROLE_LABEL[m.role]}
                    </span>
                  </td>
                  <td className="py-2 pr-4" style={{ color: m.status === 'active' ? '#6ee7b7' : muted }}>{STATUS_LABEL[m.status]}</td>
                  <td className="py-2 text-right">
                    {!m.isOwner && m.status === 'active' && (
                      target === m.userId ? (
                        <span className="inline-flex gap-2">
                          <Button tone="primary" pending={pending} onClick={() => run(() => transferOrganisationAction(view.id, m.userId), () => setTarget(''))}>Confirmer</Button>
                          <Button onClick={() => setTarget('')}>Annuler</Button>
                        </span>
                      ) : (
                        <Button onClick={() => setTarget(m.userId)}><Crown className="h-4 w-4" aria-hidden /> Rendre propriétaire</Button>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorLine text={error} />
    </section>
  )
}

function SuspensionCard({ view }: { view: OrgAdminView }) {
  const { pending, error, run } = useAction()
  const [confirming, setConfirming] = useState(false)
  const suspended = view.details.suspendedAt !== null
  const stillOpen = view.members.filter(m => m.status !== 'disabled').length
  const platform = view.id === 'admin'
  return (
    <section style={card} aria-labelledby="org-suspension">
      <h2 id="org-suspension" className="text-sm font-semibold text-white mb-2">Suspension</h2>
      {suspended ? (
        <>
          <p className="text-sm" style={{ color: '#fbbf24' }}>
            Suspendue depuis le {new Date(view.details.suspendedAt as string).toLocaleString('fr-FR')} : comptes désactivés, abonnement gelé.
          </p>
          {stillOpen > 0 && (
            <p className="text-sm mt-2" style={{ color: '#fca5a5' }}>
              {stillOpen} compte{stillOpen > 1 ? 's' : ''} encore actif{stillOpen > 1 ? 's' : ''} ou invité{stillOpen > 1 ? 's' : ''} : la suspension n’est pas allée au bout.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {stillOpen > 0 && (
              <Button tone="danger" pending={pending} onClick={() => run(() => suspendOrganisationAction(view.id))}>
                <PauseCircle className="h-4 w-4" aria-hidden /> Reprendre la suspension
              </Button>
            )}
            <Button pending={pending} onClick={() => run(() => reactivateOrganisationAction(view.id))}>
              <PlayCircle className="h-4 w-4" aria-hidden /> Réactiver
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm" style={{ color: muted }}>
            Premier temps de la suppression, réversible : les comptes des membres, invitations en attente comprises, sont
            désactivés (sessions fermées) et l&apos;abonnement est gelé. La réactivation remet ces comptes et le statut d&apos;avant.
          </p>
          <div className="mt-4 flex gap-2">
            {confirming ? (
              <>
                <Button tone="danger" pending={pending} onClick={() => run(() => suspendOrganisationAction(view.id), () => setConfirming(false))}>
                  <PauseCircle className="h-4 w-4" aria-hidden /> Confirmer la suspension
                </Button>
                <Button onClick={() => setConfirming(false)}>Annuler</Button>
              </>
            ) : (
              <Button tone="danger" disabled={platform || !view.detailsEnabled} onClick={() => setConfirming(true)}>
                <PauseCircle className="h-4 w-4" aria-hidden /> Suspendre
              </Button>
            )}
          </div>
          {platform && <p className="text-xs mt-2" style={{ color: muted }}>L&apos;organisation de la plateforme ne peut pas être suspendue.</p>}
          {!view.detailsEnabled && <p className="text-xs mt-2" style={{ color: muted }}>Suspension indisponible : APPWRITE_COLLECTION_TENANT_DETAILS absente.</p>}
        </>
      )}
      <ErrorLine text={error} />
    </section>
  )
}

function AuditCard({ audit, auditError }: { audit: AuditEntry[] | null; auditError: string }) {
  return (
    <section style={card} aria-labelledby="org-audit">
      <h2 id="org-audit" className="text-sm font-semibold text-white mb-3">Journal</h2>
      {audit === null ? (
        <p className="text-sm" style={{ color: muted }}>{auditError || 'Journal non configuré (APPWRITE_COLLECTION_ADMIN_AUDIT) : les actions ne sont pas notées et aucune suppression définitive n’est possible.'}</p>
      ) : audit.length === 0 ? (
        <p className="text-sm" style={{ color: muted }}>Aucune action enregistrée.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {audit.map(e => (
            <li key={e.id} className="flex flex-wrap gap-x-3" style={{ color: 'rgba(255,255,255,0.75)' }}>
              <span style={{ color: muted }}>{new Date(e.createdAt).toLocaleString('fr-FR')}</span>
              <span>{ACTION_LABEL[e.action] ?? e.action}</span>
              {e.status !== 'terminée' && <span style={{ color: '#fbbf24' }}>{e.status}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function OrgDetail({ view, audit, auditError, deletion }: { view: OrgAdminView; audit: AuditEntry[] | null; auditError: string; deletion: ReactNode }) {
  return (
    <div className="min-h-full p-8 space-y-6" style={{ color: 'rgba(255,255,255,0.87)' }}>
      <AdminPageHeader title={view.name || 'Organisation'}
        description={`Organisation · créée le ${new Date(view.createdAt).toLocaleDateString('fr-FR')} · formule ${view.plan || '—'} · abonnement ${view.subscriptionStatus || '—'}`}
        actions={
          <div className="flex items-center gap-4">
            <Link href={usageHref(30, view.id)} className="inline-flex items-center gap-1 text-sm" style={{ color: 'rgba(255,255,255,0.8)' }}>
              <Gauge className="h-4 w-4" aria-hidden /> Consommation IA
            </Link>
            {view.slug && (
              <a href={`/${view.slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm" style={{ color: 'rgba(255,255,255,0.8)' }}>
                <ExternalLink className="h-4 w-4" aria-hidden /> Page publique
              </a>
            )}
          </div>
        } />
      <Link href="/admin/tenants" className="inline-flex items-center gap-1 text-sm" style={{ color: muted }}>
        <ArrowLeft className="h-4 w-4" aria-hidden /> Retour : organisations
      </Link>
      {/* Remontée sur les valeurs enregistrées : le serveur les normalise (espaces du SIRET, du nom). */}
      <InfoCard key={`${view.name}|${view.details.siret}`} view={view} />
      <MembersCard view={view} />
      <SuspensionCard view={view} />
      {deletion}
      <AuditCard audit={audit} auditError={auditError} />
    </div>
  )
}
