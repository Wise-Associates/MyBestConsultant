'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Loader2, Trash2 } from 'lucide-react'
import { confirmationMatches } from '@/lib/admin/confirmation'
import type { OrgDeletionPreview } from '@/lib/admin/org-deletion'
import { deleteOrganisationAction } from './actions'

// Second temps de la suppression d'une organisation (ADR 0073, phase 2) : aperçu de ce qui part, refus, comptes à
// cocher un par un, nom tapé. La suppression se fait par appels successifs (environ 40 s chacun) jusqu'à la fin ;
// interrompue (onglet fermé, erreur), elle se reprend ici.

const card: CSSProperties = { background: 'rgba(239,68,68,0.04)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 16, padding: 20 }
const muted = 'rgba(255,255,255,0.45)'
const inputStyle: CSSProperties = { width: '100%', maxWidth: 420, height: 36, borderRadius: 8, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.85)', fontSize: 13, padding: '0 10px', outline: 'none' }

/** Appels de 40 s au plus : environ une heure, bien au-delà d'une très grosse organisation. */
const MAX_CALLS = 90

const countText = (n: number | null) => (n === null ? 'non configurée' : n >= 5000 ? '5 000 et plus' : n.toLocaleString('fr-FR'))

export function DeletionPanel({ tenantId, suspended, preview, previewError }: {
  tenantId: string
  suspended: boolean
  preview: OrgDeletionPreview | null
  previewError: string
}) {
  const router = useRouter()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [typed, setTyped] = useState('')
  const [running, setRunning] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  // Page quittée : la boucle s'arrête (la suppression se reprend ici) et ne retient plus les autres actions de l'onglet.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function run(start: { selectedMemberIds: string[]; confirmation: string } | null) {
    setRunning(true)
    setError('')
    let next = start
    try {
      for (let call = 0; mounted.current; call++) {
        if (call >= MAX_CALLS) { setError('La suppression ne se termine pas : rechargez la page puis reprenez-la ; si cela persiste, le journal du serveur en donne la cause.'); break }
        const res = await deleteOrganisationAction(tenantId, next)
        next = null
        if (!mounted.current) return
        if ('error' in res) { setError(res.error); break }
        if (res.done) {
          router.push('/admin/tenants')
          router.refresh()
          return
        }
        setStep(res.step ?? '')
      }
    } catch {
      if (mounted.current) setError('Connexion perdue pendant la suppression : rechargez la page puis reprenez-la.')
    }
    if (!mounted.current) return
    setRunning(false)
    router.refresh()
  }

  return (
    <section style={card} aria-labelledby="org-deletion">
      <h2 id="org-deletion" className="text-sm font-semibold mb-2" style={{ color: '#fca5a5' }}>Suppression définitive</h2>
      {previewError ? (
        <p className="text-sm" style={{ color: '#fca5a5' }}>{previewError}</p>
      ) : !preview ? (
        <p className="text-sm" style={{ color: muted }}>
          {suspended ? 'Aperçu indisponible.' : 'Suspendez d’abord l’organisation : la suppression définitive en est le second temps.'}
        </p>
      ) : preview.started ? (
        <>
          <p className="text-sm" style={{ color: '#fbbf24' }}>
            Suppression commencée et pas terminée. Reprenez-la : elle continue là où elle s’est arrêtée.
          </p>
          <div className="mt-4">
            <button type="button" onClick={() => run(null)} disabled={running}
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-sm font-semibold disabled:opacity-50"
              style={{ background: '#dc2626', color: '#fff' }}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
              Reprendre la suppression
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm" style={{ color: muted }}>
            Tout ce qui appartient à l’organisation est supprimé, puis l’organisation. Irréversible. Restent : le journal de
            consommation de l’IA (90 jours), le client et les factures Stripe, ce journal, et les images de son logo et de sa
            marque employeur (bucket partagé : notées dans le journal, à examiner à la main).
          </p>

          <details className="mt-3">
            <summary className="text-sm cursor-pointer" style={{ color: 'rgba(255,255,255,0.75)' }}>Ce qui sera supprimé</summary>
            <table className="text-sm mt-2">
              <tbody>
                {preview.counts.map(c => (
                  <tr key={c.label}>
                    <td className="pr-6 py-0.5" style={{ color: muted }}>{c.label}</td>
                    <td className="py-0.5 text-right" style={{ color: c.count ? 'rgba(255,255,255,0.85)' : muted }}>{countText(c.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          {preview.blockers.length > 0 ? (
            <div className="mt-4 rounded-lg p-3" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)' }}>
              <p className="text-sm font-semibold mb-1" style={{ color: '#f59e0b' }}>Suppression impossible pour l’instant</p>
              <ul className="text-sm list-disc pl-5" style={{ color: 'rgba(255,255,255,0.75)' }}>
                {preview.blockers.map(b => <li key={b}>{b}</li>)}
              </ul>
            </div>
          ) : (
            <>
              <fieldset className="mt-4">
                <legend className="text-sm mb-2" style={{ color: 'rgba(255,255,255,0.75)' }}>
                  Comptes supprimés avec l’organisation : cochez chacun d’eux ({selected.size} / {preview.members.length})
                </legend>
                {preview.members.length === 0 ? (
                  <p className="text-sm" style={{ color: muted }}>Aucun compte.</p>
                ) : (
                  <ul className="space-y-1">
                    {preview.members.map(m => (
                      <li key={m.profileId}>
                        <label className="inline-flex items-center gap-2 text-sm" style={{ color: 'rgba(255,255,255,0.85)' }}>
                          <input type="checkbox" checked={selected.has(m.profileId)} disabled={running}
                            onChange={e => setSelected(prev => {
                              const next = new Set(prev)
                              if (e.target.checked) next.add(m.profileId)
                              else next.delete(m.profileId)
                              return next
                            })} />
                          {m.name || m.profileId}{m.owner && <span style={{ color: '#fbbf24' }}> · propriétaire</span>}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </fieldset>

              <label htmlFor="org-delete-confirm" className="block text-sm mt-4 mb-1" style={{ color: 'rgba(255,255,255,0.75)' }}>
                Tapez <strong className="text-white">{preview.name}</strong> pour confirmer
              </label>
              <input id="org-delete-confirm" value={typed} onChange={e => setTyped(e.target.value)} disabled={running}
                autoComplete="off" spellCheck={false} style={inputStyle} />

              <div className="mt-4">
                <button type="button" disabled={running || selected.size !== preview.members.length || !confirmationMatches(typed, preview.name)}
                  onClick={() => run({ selectedMemberIds: [...selected], confirmation: typed })}
                  className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-sm font-semibold disabled:opacity-50"
                  style={{ background: '#dc2626', color: '#fff' }}>
                  {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
                  Supprimer définitivement
                </button>
              </div>
            </>
          )}
        </>
      )}
      {running && (
        <p className="text-sm mt-3" role="status" style={{ color: muted }}>
          Suppression en cours{step ? ` · ${step}` : ''}… Gardez cette page ouverte.
        </p>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm mt-3" style={{ color: '#fca5a5' }}>
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> {error}
        </p>
      )}
    </section>
  )
}
