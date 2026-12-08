'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Archive, Loader2, RotateCcw, Trash2, UserRound } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FUNNEL_LIMITS, failedStep, koStep, type FunnelStep, type KoDestination } from '@mbc/core/candidate-funnel'
import { addToVivierAction, failCandidateAction, restoreCandidateAction } from './actions'
import type { FunnelStage } from '@mbc/core/types'
import type { PipelineCandidate } from './pipeline-client'

// Échec (KO) d'un candidat du funnel (ADR 0077) : la fenêtre qui demande pourquoi et ce qu'il devient, et la liste des
// candidats sortis, sous les colonnes.

const muted = { color: 'var(--color-text-muted)' }
const KO_RED = '#b91c1c'
const button = 'h-10 px-2.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
const nameOf = (c: PipelineCandidate) => c.candidateName || c.candidateEmail

/** Bouton « KO » inactif : raison au survol. */
export const KO_SHARED = 'Candidature reçue sur une offre de la plateforme, commune à toutes les organisations : son échec ne se note pas ici.'

export interface KoResult { funnel: FunnelStep[]; status: string; inVivier: boolean; notice?: string }

/**
 * `report` : compte rendu déjà commencé dans la fenêtre du funnel, sinon celui enregistré pour l'étape. Un compte rendu
 * favorable n'est jamais repris : il dirait pourquoi le candidat avance, pas pourquoi il échoue.
 */
export function KoDialog({ jobId, candidate, report: initialReport, onClose, onDone }: {
  jobId: string; candidate: PipelineCandidate; report?: string; onClose: () => void; onDone: (result: KoResult) => void
}) {
  const step = koStep(candidate.funnel ?? [])
  const [report, setReport] = useState(initialReport ?? (step?.result === 'positive' ? '' : step?.report ?? ''))
  const [error, setError] = useState('')
  const [pending, start] = useTransition()
  const [chosen, setChosen] = useState<KoDestination | null>(null)
  // Le vivier garde un CV importé : pas celui d'un profil resté chez son chasseur, ni une candidature sans CV.
  const noVivier = candidate.hunterName ? 'Profil proposé par un chasseur : il reste dans le vivier de son chasseur.'
    : !candidate.cvFileId ? 'Cette candidature n’a pas de CV à mettre au vivier.' : ''

  function choose(destination: KoDestination) {
    setError(''); setChosen(destination)
    start(async () => {
      const res = await failCandidateAction(candidate.appId, jobId, { report, destination }).catch(() => ({ error: 'L’échec n’a pas pu être enregistré. Réessayez.' }))
      if ('error' in res) { setError(res.error); return }
      onDone({
        funnel: res.funnel, status: res.status, inVivier: destination === 'vivier' && !res.vivierError,
        notice: res.vivierError && `${nameOf(candidate)} est sorti du funnel, mais son CV n’est pas dans vos viviers : ${res.vivierError}`,
      })
    })
  }

  const spinner = <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
  return (
    <Dialog open onOpenChange={next => { if (!next && !pending) onClose() }}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto" style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>
        <DialogHeader>
          <DialogTitle className="pr-8" style={{ fontSize: '1.05rem', fontWeight: 700, lineHeight: 1.35 }}>
            {nameOf(candidate)} : échec{step ? ` à l’étape «\u00a0${step.label}\u00a0»` : ''}
          </DialogTitle>
          <DialogDescription style={muted}>
            Que voulez-vous en faire ? Au vivier, son CV est comparé à vos autres offres ouvertes. Gardé comme candidat, il reste dans la liste sous le funnel.
          </DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor="ko-report" className="block text-[13px] font-semibold mb-1.5">Pourquoi est-ce un échec ? <span style={{ ...muted, fontWeight: 400 }}>(obligatoire)</span></label>
          <textarea id="ko-report" required rows={4} maxLength={FUNNEL_LIMITS.report} value={report} onChange={e => setReport(e.target.value)} disabled={pending}
            placeholder="Ce qui a manqué, en une ou deux phrases"
            className="w-full rounded-xl px-3.5 py-2.5 text-sm leading-relaxed resize-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--color-text)"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
        </div>
        {error && <p role="alert" className="text-[13px]" style={{ color: KO_RED }}>{error}</p>}
        {noVivier && <p className="text-xs" style={muted}>{noVivier}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => choose('vivier')} disabled={pending || !report.trim() || !!noVivier} className={button} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
            {pending && chosen === 'vivier' ? spinner : <Archive className="h-4 w-4" aria-hidden />}Mettre dans mon vivier
          </button>
          <button type="button" onClick={() => choose('candidate')} disabled={pending || !report.trim()} className={button} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
            {pending && chosen === 'candidate' ? spinner : <UserRound className="h-4 w-4" aria-hidden />}Garder comme candidat
          </button>
          <button type="button" onClick={onClose} disabled={pending} className={button} style={muted}>Annuler</button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Candidats sortis du funnel, sous les colonnes. `vivierStatus` : statut de ceux mis au vivier ; `inVivier` : ceux dont le
 * CV y est vraiment (null : viviers illisibles).
 */
export function KoList({ jobId, candidates, vivierStatus, inVivier, onRestored, onAddedToVivier, onDelete, onError }: {
  jobId: string; candidates: PipelineCandidate[]; vivierStatus: string; inVivier: ReadonlySet<string> | null
  onRestored: (appId: string, result: { funnel: FunnelStep[]; status: string; stages: FunnelStage[] }) => void
  onAddedToVivier: (appId: string) => void; onDelete: (appId: string) => void; onError: (message: string) => void
}) {
  const [pending, start] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)
  if (candidates.length === 0) return null

  function run(appId: string, task: () => Promise<void>) {
    setBusyId(appId)
    start(async () => {
      try { await task() } catch { onError('L’action n’a pas abouti. Réessayez.') } finally { setBusyId(null) }
    })
  }
  const restore = (appId: string) => run(appId, async () => {
    const res = await restoreCandidateAction(appId, jobId)
    if ('error' in res) onError(res.error)
    else onRestored(appId, res)
  })
  const addToVivier = (appId: string) => run(appId, async () => {
    const res = await addToVivierAction(appId, jobId)
    if (res.error) onError(res.error)
    else onAddedToVivier(appId)
  })

  const badge = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold no-underline'
  const neutral = { background: 'color-mix(in srgb, var(--color-text) 6%, transparent)', color: 'var(--color-text)' }
  const action = 'inline-flex items-center gap-1.5 min-h-9 px-2.5 rounded-lg text-[13px] font-semibold cursor-pointer bg-transparent disabled:opacity-50 hover:bg-[color-mix(in_srgb,var(--color-text)_5%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)'
  return (
    <section aria-labelledby="ko-title" className="mt-4 rounded-2xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      <h2 id="ko-title" className="px-4 pt-3.5 pb-1 font-bold" style={{ color: 'var(--color-text)', fontSize: 15, lineHeight: 1.4 }}>
        En échec (KO) <span className="ml-1 text-[13px] font-semibold tabular-nums" style={muted}>{candidates.length}</span>
      </h2>
      <ul>
        {candidates.map(c => {
          const failed = failedStep(c.funnel ?? [])
          const atVivier = c.status === vivierStatus
          const missing = atVivier && inVivier !== null && !inVivier.has(c.appId) && !c.hunterName && !c.shared && !!c.cvFileId
          const busy = pending && busyId === c.appId
          return (
            <li key={c.appId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5" style={{ borderTop: '1px solid var(--color-border)' }}>
              <div className="min-w-0 flex-1 basis-64">
                <p className="text-sm">
                  <Link href={`/recruiter/candidates/${c.appId}`} className="font-semibold no-underline hover:underline" style={{ color: 'var(--color-text)' }}>{nameOf(c)}</Link>
                  <span style={{ color: KO_RED }}>{failed ? ` · Échec à l’étape «\u00a0${failed.label}\u00a0»` : ' · Sorti du funnel'}</span>
                </p>
                {failed?.report && <p className="text-[13px] mt-0.5 line-clamp-2" title={failed.report} style={muted}>{failed.report}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {missing ? (
                  <button type="button" onClick={() => addToVivier(c.appId)} disabled={pending} className={action} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                    <Archive className="h-3.5 w-3.5" aria-hidden />Ajouter à mon vivier
                  </button>
                ) : atVivier ? (
                  inVivier?.has(c.appId)
                    ? <Link href="/recruiter/vivier" className={`${badge} hover:underline`} style={neutral}><Archive className="h-3.5 w-3.5" aria-hidden />Dans le vivier</Link>
                    : <span className={badge} style={neutral}><Archive className="h-3.5 w-3.5" aria-hidden />Vivier</span>
                ) : (
                  <span className={badge} style={neutral}><UserRound className="h-3.5 w-3.5" aria-hidden />Gardé comme candidat</span>
                )}
                <button type="button" onClick={() => restore(c.appId)} disabled={pending || c.shared} title={c.shared ? KO_SHARED : 'Il reprend l’étape de son échec, avec un nouveau compte rendu à rédiger'} className={action} style={{ color: 'var(--color-text)' }}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden />}Remettre dans le funnel
                </button>
                <button type="button" onClick={() => onDelete(c.appId)} disabled={pending} aria-label={`Supprimer la candidature de ${nameOf(c)}`} title="Supprimer la candidature" className={action} style={{ color: KO_RED }}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
