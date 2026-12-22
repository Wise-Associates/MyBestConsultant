'use client'

// Agent de contact (ADR 0084), panneau du funnel : le recruteur choisit les candidats bien notés, l'agent leur écrit sur
// WhatsApp, répond, propose l'entretien vidéo avec l'avatar ou transmet une demande de rappel. En simulation, rien n'est
// envoyé et le recruteur joue le candidat.
import { useEffect, useId, useRef, useState, useTransition, type CSSProperties } from 'react'
import { ArrowLeft, Bot, Loader2, RefreshCw, Send, X } from 'lucide-react'
import { SheetClose, SheetTitle } from '@/components/ui/sheet'
import { DEFAULT_AVATAR_ID, INTERVIEW_AVATARS, isAvatarId, resolveAvatar, type AvatarId } from '@/lib/interview-avatars'
import { MIN_SCORE, OUTREACH_LIMITS, STATUS_LABEL, firstMessageText, firstMessageValues, type OutreachStatus } from '@/lib/candidate-outreach/rules'
import {
  launchOutreachAction, loadOutreachAction, loadOutreachThreadAction, replyAsRecruiterAction, simulateCandidateAction,
  type OutreachPanelData, type OutreachThread,
} from './outreach-actions'

const card: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
const muted: CSSProperties = { color: 'var(--color-text-muted)' }
const plain: CSSProperties = { ...card, color: 'var(--color-text)' }
const primary: CSSProperties = { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }
const heading: CSSProperties = { color: 'var(--color-text)', fontSize: 15, fontWeight: 700, lineHeight: 1.4 }
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
const button = `h-10 px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50 disabled:cursor-not-allowed ${focus}`
const iconButton = `h-10 w-10 shrink-0 rounded-[10px] inline-flex items-center justify-center bg-transparent border-0 cursor-pointer hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] ${focus}`

/** Conversations qui attendent le recruteur, en tête de liste. */
const NEEDS_RECRUITER: OutreachStatus[] = ['callback', 'handoff']
const REFRESH_MS = 15_000
const NETWORK_ERROR = 'Le serveur ne répond pas. Vérifiez votre connexion, puis réessayez.'
const DELIVERY_LABEL: Record<string, string> = { sending: 'Envoi…', sent: 'Envoyé', delivered: 'Remis', read: 'Lu', failed: 'Non remis', unknown: 'Envoi non confirmé' }
const time = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`

function ErrorText({ children }: { children: string | null }) {
  return children ? <p role="alert" className="text-[13px]" style={{ color: '#b91c1c' }}>{children}</p> : null
}

export function OutreachPanel({ jobId }: { jobId: string }) {
  const [minScore, setMinScore] = useState<number>(MIN_SCORE.default)
  const [data, setData] = useState<OutreachPanelData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [threadId, setThreadId] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)

  // Score changé pendant une lecture : seule la dernière réponse compte.
  useEffect(() => {
    let current = true
    loadOutreachAction(jobId, minScore)
      .then(res => { if (!current) return; if ('error' in res) setError(res.error); else { setData(res); setError(null) } })
      .catch(() => { if (current) setError(NETWORK_ERROR) })
    return () => { current = false }
  }, [jobId, minScore, version])

  return (
    <div className="p-5 min-h-full flex flex-col">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-1 min-w-0">
          {threadId && (
            <button type="button" onClick={() => { setThreadId(null); refresh() }} aria-label="Retour à la liste" className={`${iconButton} -ml-2.5`}><ArrowLeft className="h-4 w-4" aria-hidden /></button>
          )}
          <SheetTitle style={{ color: 'var(--color-text)', fontSize: 19, fontWeight: 700, lineHeight: 1.3 }}>Agent de contact</SheetTitle>
        </div>
        <SheetClose aria-label="Fermer" className={`-mr-2 ${iconButton}`}><X className="h-4 w-4" aria-hidden /></SheetClose>
      </div>
      {threadId
        ? <Thread key={threadId} jobId={jobId} id={threadId} />
        : !data
          ? error ? <div className="flex flex-col items-start gap-3"><ErrorText>{error}</ErrorText><button type="button" className={button} style={plain} onClick={refresh}>Réessayer</button></div>
            : <p className="text-[13px] inline-flex items-center gap-1.5" style={muted}><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Chargement…</p>
          : <Overview jobId={jobId} data={data} error={error} minScore={minScore} onMinScore={setMinScore} onRefresh={refresh} onOpen={setThreadId} />}
    </div>
  )
}

function Overview({ jobId, data, error, minScore, onMinScore, onRefresh, onOpen }: {
  jobId: string; data: OutreachPanelData; error: string | null; minScore: number
  onMinScore: (n: number) => void; onRefresh: () => void; onOpen: (id: string) => void
}) {
  const id = useId()
  const live = data.mode === 'live'
  const [picked, setPicked] = useState<string[]>([])
  const [avatarId, setAvatarId] = useState<AvatarId>(DEFAULT_AVATAR_ID)
  const [offerVideo, setOfferVideo] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [report, setReport] = useState<{ contacted: number; refused: { name: string; reason: string }[] } | null>(null)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const video = offerVideo && data.interviews
  const allowed = (r: OutreachPanelData['rows'][number]) => !r.refusal || (r.consent && !live)
  const selectable = data.rows.filter(allowed)
  // Une liste relue peut avoir perdu des candidats cochés.
  const selected = picked.filter(p => selectable.some(r => r.applicationId === p))
  const full = selected.length >= OUTREACH_LIMITS.batch
  const conversations = [...data.conversations].sort((a, b) => Number(NEEDS_RECRUITER.includes(b.status)) - Number(NEEDS_RECRUITER.includes(a.status)))
  const example = data.rows.find(r => r.applicationId === selected[0])?.name.split(' ')[0] ?? 'Camille'
  const preview = firstMessageText(firstMessageValues({ firstName: example, agent: resolveAvatar(avatarId).name, organisation: data.organisation, jobTitle: data.jobTitle }))

  const toggle = (applicationId: string) => {
    setConfirming(false)
    setPicked(selected.includes(applicationId) ? selected.filter(p => p !== applicationId) : [...selected, applicationId])
  }
  const launch = () => start(async () => {
    setLaunchError(null); setReport(null)
    try {
      const res = await launchOutreachAction(jobId, { applicationIds: selected, minScore, avatarId: video ? avatarId : null, mode: data.mode })
      if ('error' in res) setLaunchError(res.error)
      else { setReport(res); setPicked([]) }
    } catch { setLaunchError(NETWORK_ERROR) }
    setConfirming(false)
    onRefresh()
  })

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-2xl p-4 text-[13px] leading-relaxed" style={live ? { border: '1px solid #b45309', color: 'var(--color-text)' } : plain}>
        <strong className="block">{live ? 'Envois réels' : 'Mode simulation'}</strong>
        {live
          ? 'Les candidats cochés reçoivent un vrai message WhatsApp de votre organisation.'
          : 'Aucun message n’est envoyé. Lancez l’agent, puis répondez à la place du candidat pour voir comment il réagit.'}
      </div>

      {conversations.length > 0 && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 style={heading}>Conversations · {conversations.length}</h3>
            <button type="button" onClick={onRefresh} aria-label="Actualiser les conversations" className={`-mr-2 ${iconButton}`}><RefreshCw className="h-4 w-4" aria-hidden /></button>
          </div>
          <ul className="flex flex-col gap-2">
            {conversations.map(c => (
              <li key={c.id}>
                <button type="button" onClick={() => onOpen(c.id)} className={`w-full min-h-12 px-4 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left cursor-pointer transition-opacity hover:opacity-85 ${focus}`} style={plain}>
                  <span className="min-w-0 text-sm font-semibold truncate">{c.name}</span>
                  <span className="shrink-0 text-xs font-semibold" style={NEEDS_RECRUITER.includes(c.status) ? { color: '#b45309' } : c.status === 'failed' ? { color: '#b91c1c' } : muted}>{STATUS_LABEL[c.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 style={heading}>Candidats à contacter</h3>
        <label className="block mt-2 text-[13px]" style={muted}>
          Score minimum : <strong style={{ color: 'var(--color-text)' }}>{minScore}</strong>
          <input type="range" min={MIN_SCORE.min} max={MIN_SCORE.max} step={5} value={minScore} onChange={e => { onMinScore(Number(e.target.value)); setConfirming(false) }} className="w-full accent-(--color-primary)" />
        </label>
        <ErrorText>{error}</ErrorText>
        {data.rows.length === 0 ? (
          <p className="mt-2 text-[13px]" style={muted}>Aucun candidat du funnel à {minScore} ou plus qui ne soit pas déjà contacté.</p>
        ) : (
          <ul className="mt-2 rounded-2xl divide-y divide-(--color-border)" style={card}>
            {data.rows.map(r => {
              const checked = selected.includes(r.applicationId)
              const disabled = !allowed(r) || (full && !checked) || pending
              return (
                <li key={r.applicationId}>
                  <label className={`flex items-center gap-3 px-4 py-2.5 min-h-12 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggle(r.applicationId)} className="h-4 w-4 shrink-0 accent-(--color-primary)" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold truncate" style={allowed(r) ? { color: 'var(--color-text)' } : muted}>{r.name}</span>
                      {r.refusal && <span className="block text-xs" style={muted}>{r.refusal}{allowed(r) ? ' (simulation possible)' : ''}</span>}
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums" style={{ color: 'var(--color-text)' }}>{r.score}<span className="font-normal" style={muted}>/100</span></span>
                  </label>
                </li>
              )
            })}
          </ul>
        )}
        {full && <p className="mt-1.5 text-xs" style={muted}>{OUTREACH_LIMITS.batch} candidats au plus par envoi.</p>}
      </section>

      <section>
        <h3 style={heading}>Entretien vidéo avec l’avatar</h3>
        {data.interviews ? (
          <>
            <label className="mt-2 flex items-center gap-2.5 text-[13px] cursor-pointer" style={{ color: 'var(--color-text)' }}>
              <input type="checkbox" checked={offerVideo} onChange={e => setOfferVideo(e.target.checked)} className="h-4 w-4 accent-(--color-primary)" />
              Proposer l’entretien vidéo aux candidats intéressés
            </label>
            <p className="mt-1.5 text-xs" style={muted}>Questions par défaut de votre organisation. Sans cette option, l’agent propose un rappel.</p>
          </>
        ) : <p className="mt-2 text-[13px]" style={muted}>Votre formule ne comprend pas les entretiens IA : l’agent proposera un rappel par un recruteur.</p>}
        <label htmlFor={`${id}-avatar`} className="block mt-3 text-[13px]" style={muted}>L’agent se présente comme</label>
        <div className="mt-1 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- portrait servi depuis /public, déjà à sa taille (comme interview-config-form.tsx) */}
          <img src={resolveAvatar(avatarId).portrait} alt="" width={40} height={40} className="h-10 w-10 rounded-full object-cover" />
          <select id={`${id}-avatar`} value={avatarId} onChange={e => { if (isAvatarId(e.target.value)) setAvatarId(e.target.value) }} className={`h-10 flex-1 rounded-[10px] px-3 text-sm ${focus}`} style={plain}>
            {INTERVIEW_AVATARS.map(a => <option key={a.id} value={a.id}>{a.name} · {a.description}</option>)}
          </select>
        </div>
      </section>

      <section>
        <h3 style={heading}>Premier message</h3>
        <p className="mt-2 rounded-2xl p-4 text-[13px] leading-relaxed whitespace-pre-line" style={plain}>{preview}</p>
      </section>

      <div className="flex flex-col gap-2.5" aria-live="polite">
        {!data.jobOpen && <p className="text-[13px]" style={muted}>L’offre n’est plus en ligne : l’agent ne contacte personne.</p>}
        <ErrorText>{launchError}</ErrorText>
        {report && (
          <div className="text-[13px]" style={{ color: 'var(--color-text)' }}>
            <p><strong>{plural(report.contacted, live ? 'candidat contacté' : 'conversation simulée', live ? 'candidats contactés' : 'conversations simulées')}</strong>{report.contacted > 0 ? ' : ouvrez-les en haut du panneau.' : '.'}</p>
            {report.refused.length > 0 && <ul className="mt-1 list-disc pl-5" style={muted}>{report.refused.map((r, i) => <li key={i}>{r.name} : {r.reason}</li>)}</ul>}
          </div>
        )}
        {confirming ? (
          <div className="rounded-2xl p-4" style={plain}>
            <p className="text-[13px]">Envoyer ce message WhatsApp à {plural(selected.length, 'candidat')} ? L’envoi ne peut pas être annulé.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={launch} disabled={pending} className={button} style={primary}>{pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{pending ? 'Envoi…' : 'Envoyer'}</button>
              <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={button} style={plain}>Annuler</button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={selected.length === 0 || !data.jobOpen || pending} onClick={live ? () => setConfirming(true) : launch} className={`${button} h-11!`} style={primary}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Bot className="h-4 w-4" aria-hidden />}
            {selected.length === 0 ? 'Cochez au moins un candidat' : live ? `Contacter ${plural(selected.length, 'candidat')}` : `Simuler avec ${plural(selected.length, 'candidat')}`}
          </button>
        )}
      </div>
    </div>
  )
}

function Thread({ jobId, id }: { jobId: string; id: string }) {
  const [thread, setThread] = useState<OutreachThread | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [asCandidate, setAsCandidate] = useState(true)
  const [text, setText] = useState('')
  const [pending, start] = useTransition()
  const endRef = useRef<HTMLDivElement>(null)
  const inputId = useId()
  const live = thread?.mode === 'live'
  const count = thread?.messages.length ?? 0

  useEffect(() => {
    let current = true
    loadOutreachThreadAction(jobId, id)
      .then(res => { if (!current) return; if ('error' in res) setError(res.error); else setThread(res) })
      .catch(() => { if (current) setError(NETWORK_ERROR) })
    return () => { current = false }
  }, [jobId, id, version])
  // Réponses réelles : la conversation ouverte se relit seule.
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') setVersion(v => v + 1) }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [live])
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }) }, [count])

  if (!thread) {
    return error ? <ErrorText>{error}</ErrorText>
      : <p className="text-[13px] inline-flex items-center gap-1.5" style={muted}><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Chargement…</p>
  }
  const simulating = !live && (asCandidate || !thread.canReply)
  const canWrite = simulating || thread.canReply
  const submit = () => start(async () => {
    setError(null)
    try {
      const res = simulating ? await simulateCandidateAction(jobId, id, text) : await replyAsRecruiterAction(jobId, id, text)
      if (res.error) setError(res.error)
      else setText('')
    } catch { setError(NETWORK_ERROR) }
    setVersion(v => v + 1)
  })

  return (
    <div className="flex-1 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <h3 style={heading}>{thread.name}</h3>
        <span className="text-xs font-semibold" style={NEEDS_RECRUITER.includes(thread.status) ? { color: '#b45309' } : muted}>{STATUS_LABEL[thread.status]}{live ? '' : ' · simulation'}</span>
      </div>
      <ol className="flex-1 py-4 flex flex-col gap-3" aria-label="Messages">
        {thread.messages.map(m => {
          const inbound = m.author === 'candidate'
          return (
            <li key={m.id} className={`max-w-[85%] ${inbound ? 'self-start' : 'self-end'}`}>
              <p className="rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line break-words"
                style={inbound ? plain : { background: 'color-mix(in srgb, var(--color-primary) 12%, var(--color-surface))', color: 'var(--color-text)' }}>{m.text}</p>
              <p className={`mt-1 text-[11px] ${inbound ? '' : 'text-right'}`} style={m.delivery === 'failed' ? { color: '#b91c1c' } : muted}>
                {inbound ? thread.name : m.author === 'agent' ? 'Agent' : 'Recruteur'} · {time.format(new Date(m.at))}{DELIVERY_LABEL[m.delivery] ? ` · ${DELIVERY_LABEL[m.delivery]}` : ''}
              </p>
            </li>
          )
        })}
      </ol>
      {/* Marge : hauteur de la barre de réponse, collée en bas du panneau. */}
      <div ref={endRef} className="scroll-mb-60" />
      <div className="sticky bottom-0 -mx-5 -mb-5 px-5 py-4 flex flex-col gap-2" style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)' }}>
        <ErrorText>{error}</ErrorText>
        {!live && thread.canReply && (
          <fieldset className="flex gap-4 text-[13px]" style={{ color: 'var(--color-text)' }}>
            <legend className="sr-only">Écrire en tant que</legend>
            <label className="inline-flex items-center gap-1.5 min-h-8 cursor-pointer"><input type="radio" name={`${inputId}-role`} checked={asCandidate} onChange={() => setAsCandidate(true)} className="accent-(--color-primary)" />Jouer le candidat</label>
            <label className="inline-flex items-center gap-1.5 min-h-8 cursor-pointer"><input type="radio" name={`${inputId}-role`} checked={!asCandidate} onChange={() => setAsCandidate(false)} className="accent-(--color-primary)" />Répondre en recruteur</label>
          </fieldset>
        )}
        {canWrite ? (
          <form onSubmit={e => { e.preventDefault(); if (text.trim() && !pending) submit() }} className="flex flex-col gap-2">
            <label htmlFor={inputId} className="sr-only">{simulating ? 'Message du candidat' : 'Votre réponse'}</label>
            <textarea id={inputId} value={text} onChange={e => setText(e.target.value)} maxLength={OUTREACH_LIMITS.message} rows={3} disabled={pending}
              placeholder={simulating ? 'Ex. : Quel est le lieu de la mission ?' : 'Votre réponse au candidat'} className={`w-full rounded-[10px] px-3 py-2 text-sm resize-y ${focus}`} style={plain} />
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs" style={muted}>{simulating ? 'L’agent répond comme il le ferait en vrai.' : 'Après votre réponse, l’agent n’écrit plus dans cette conversation.'}</p>
              <button type="submit" disabled={pending || !text.trim()} className={button} style={primary}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}{pending ? 'Envoi…' : 'Envoyer'}
              </button>
            </div>
          </form>
        ) : (
          <p className="text-[13px]" style={muted}>
            {thread.status === 'stopped' ? 'Ce candidat a demandé à ne plus être contacté.'
              : thread.status === 'failed' ? 'Le premier message n’a pas pu être remis. Vous pouvez relancer le contact depuis la liste.'
                : 'WhatsApp n’accepte une réponse libre que dans les 24 heures qui suivent un message du candidat.'}
          </p>
        )}
      </div>
    </div>
  )
}
