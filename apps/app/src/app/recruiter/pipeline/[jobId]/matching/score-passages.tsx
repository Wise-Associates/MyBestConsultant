import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { Check, ChevronLeft, FileText, Loader2, Minus, RotateCcw, X } from 'lucide-react'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import type { CvTextResponse } from '@/app/api/recruiter/matching/[jobId]/cv/route'
import type { PassagesResponse } from '@/app/api/recruiter/matching/[jobId]/passages/route'
import type { CriteriaBreakdown } from '@/lib/criteria-scoring'
import {
  evidenceBasis, evidenceNote, evidenceRows, explainsScore, highlightCv, passageKey, type CriterionEvidence, type PassageRef, type ScoreEvidence,
} from '@/lib/cv-evidence'
import type { Fit } from '@/lib/match-scoring'
import type { JobMatchResult } from '@/lib/matching-core'
import type { ScoreBreakdown } from '@/lib/score-breakdown'
import { candidateWeightsKey } from '@/lib/scoring-weights'
import { CriteriaScoreDetail } from './criteria-detail'
import { ScoreCriteriaList } from './score-detail'

// Où, dans le CV, chaque critère est rempli (ADR 0085, demande du 2026-12-22) : sous chaque critère du détail d'un score,
// ses libellés avec leur jugement, leurs points et la ligne du CV ; un passage ouvre le texte du CV où tous sont
// surlignés. Lus par deux routes GET (et non des Server Actions : « Rafraîchir » les retiendrait des minutes). Sans
// « use client » : importé seulement par matching-client.tsx, composant client.

const muted: CSSProperties = { color: 'var(--color-text-muted)' }
const strong: CSSProperties = { color: 'var(--color-text)' }
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
/** Hauteur d'un bouton de texte sous le doigt ; compacte à partir de 640 px. */
const touch = 'min-h-11 sm:min-h-0'
const pts = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })

/** Couleur du texte et fond d'un passage, par jugement. */
const TONE: Record<Fit, { fg: string; bg: string }> = {
  oui: { fg: '#047857', bg: 'rgba(16,185,129,0.18)' },
  partiel: { fg: '#b45309', bg: 'rgba(245,158,11,0.20)' },
  non: { fg: 'var(--color-text-muted)', bg: 'color-mix(in srgb, var(--color-text) 10%, transparent)' },
  'non requis': { fg: 'var(--color-text-muted)', bg: 'color-mix(in srgb, var(--color-text) 10%, transparent)' },
  'non précisé': { fg: 'var(--color-text-muted)', bg: 'color-mix(in srgb, var(--color-text) 10%, transparent)' },
}
const VERDICT: Record<Fit, string> = {
  oui: 'Oui', partiel: 'Partiel', non: 'Non', 'non requis': 'Non requis : tous les points accordés', 'non précisé': 'Non précisé : tous les points accordés',
}

function FitIcon({ fit }: { fit: Fit }) {
  const Icon = fit === 'oui' ? Check : fit === 'non' ? X : Minus
  return <Icon className="h-3.5 w-3.5 mt-0.5 shrink-0" style={{ color: TONE[fit].fg }} aria-hidden />
}

/** Libellés d'un critère : jugement, points, ligne du CV. */
function CriterionItems({ criterion, index, weight, shares, onShow }: {
  criterion: CriterionEvidence; index: number; weight: number; shares?: number[]; onShow: (passage: string) => void
}) {
  const { rows, missing } = evidenceRows(criterion, weight, shares)
  if (rows.length === 0 && missing.length === 0) return null
  return (
    <ul aria-label={`Passages du CV : ${criterion.name}`} className="mt-1.5 flex flex-col gap-2 text-[12.5px]">
      {rows.map(({ index: i, item, points, max }) => {
        const note = evidenceNote(criterion.id, item)
        return (
          <li key={i} className="flex gap-1.5">
            <FitIcon fit={item.fit} />
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 wrap-break-word" style={strong}>
                  {item.label && <>{item.label} · </>}<span className="font-semibold" style={{ color: TONE[item.fit].fg }}>{VERDICT[item.fit]}</span>
                </span>
                {/* Un seul élément : ses points sont ceux du critère, déjà affichés. */}
                {criterion.items.length > 1 && <span className="shrink-0 tabular-nums text-xs" style={muted}>{pts(points)}/{pts(max)}</span>}
              </p>
              {item.quote && (item.scattered
                ? <p className="mt-0.5 pl-2 border-l-2 leading-snug wrap-break-word" style={{ ...muted, borderColor: 'var(--color-border)' }}>«&nbsp;{item.quote}&nbsp;»</p>
                : (
                  <button type="button" onClick={() => onShow(passageKey(index, i))}
                    className={`mt-0.5 block w-full ${touch} pl-2 py-0.5 border-0 border-l-2 bg-transparent text-left leading-snug wrap-break-word cursor-pointer rounded-r-sm hover:bg-[color-mix(in_srgb,var(--color-text)_5%,transparent)] ${focusRing}`}
                    style={{ ...muted, borderColor: TONE[item.fit].fg }}>
                    «&nbsp;{item.quote}&nbsp;» <span className="whitespace-nowrap underline underline-offset-2" style={strong}>Voir dans le CV</span>
                  </button>
                ))}
              {note && <p className="mt-0.5 text-xs leading-snug" style={muted}>{note}</p>}
            </div>
          </li>
        )
      })}
      {missing.length > 0 && (
        <li className="flex gap-1.5">
          <FitIcon fit="non" />
          <p className="min-w-0 wrap-break-word" style={muted}>Non rempli : {missing.join(', ')}</p>
        </li>
      )}
    </ul>
  )
}

/** Lecture d'une des deux routes ; `message` : raison de l'échec, à montrer. */
async function readRoute<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: 'no-store' })
  const body = await res.json().catch(() => null) as (T & { error?: string }) | null
  if (!res.ok || !body) throw new Error(body?.error ?? 'Lecture impossible pour le moment.')
  return body
}

type Loaded<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

/** Lecture relancée par `retry` ; `url` null : rien à lire pour l'instant. Le composant est remonté quand l'adresse change (`key`). */
function useRoute<T>(url: string | null): { state: Loaded<T>; retry: () => void } {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    readRoute<T>(url, controller.signal).then(
      data => setState({ status: 'ready', data }),
      (err: unknown) => {
        if (controller.signal.aborted) return
        // Hors ligne ou serveur injoignable : le message du navigateur (« Failed to fetch ») n'aide pas.
        const message = err instanceof Error && !(err instanceof TypeError) ? err.message : 'Connexion au serveur impossible.'
        setState({ status: 'error', message })
      },
    )
    return () => controller.abort()
  }, [url, attempt])
  return { state, retry: () => { setState({ status: 'loading' }); setAttempt(n => n + 1) } }
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <p role="alert" className="text-[12.5px]" style={{ color: '#b45309' }}>
      {message}{' '}
      <button type="button" onClick={onRetry} className={`${touch} inline-flex items-center gap-1 font-semibold underline cursor-pointer rounded-sm ${focusRing}`}>
        <RotateCcw className="h-3 w-3" aria-hidden />Réessayer
      </button>
    </p>
  )
}

/** Un score sans passages, et ce qui les ajoute ; sans promettre plus que « Rafraîchir » ne fait (runPoolMatching). */
const NO_PASSAGES: Record<JobMatchResult['source'], string> = {
  pool: 'Passages du CV pas encore relevés pour ce score. Ils s’ajoutent quand l’IA note de nouveau ce candidat : « Rafraîchir » le fait pour 120 candidats de la base au plus, sur les critères de l’offre.',
  application: 'Passages du CV pas encore relevés pour ce score. Ils s’ajoutent quand l’IA note de nouveau cette candidature : « Relancer le matching ».',
  vivier: 'Passages du CV pas encore relevés pour ce score.',
}

/** Adresse des passages d'un score affiché : GET les lit, POST fait noter de nouveau un CV de vivier (ADR 0085). */
export const passagesUrl = (jobId: string, match: Pick<JobMatchResult, 'source' | 'id' | 'candidateId' | 'reason'>) =>
  `/api/recruiter/matching/${encodeURIComponent(jobId)}/passages?candidat=${encodeURIComponent(candidateWeightsKey(match))}&base=${evidenceBasis(match.reason, match.source)}`

/** Demande de relecture d'un CV de vivier déjà noté, que « Rafraîchir » ne renote pas. */
export interface Reread { running: boolean; /** « Rafraîchir » en cours : ses résultats remplaceraient ceux-ci. */ blocked: boolean; start: () => void }

function RereadButton({ running, blocked, start }: Reread) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <button type="button" onClick={start} disabled={running || blocked}
        className={`min-h-11 sm:min-h-10 px-3.5 rounded-[10px] inline-flex items-center gap-1.5 text-[13px] font-semibold cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50 disabled:cursor-default ${focusRing}`}
        style={{ ...strong, background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
        {running ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <FileText className="h-4 w-4" aria-hidden />}
        {running ? 'Relecture du CV en cours…' : 'Relever les passages du CV'}
      </button>
      <p className="text-xs leading-snug" style={muted}>
        {blocked && !running ? 'Possible à la fin du recalcul en cours (« Rafraîchir »).' : 'L’IA relit ce CV et le note de nouveau : son score peut changer.'}
      </p>
    </div>
  )
}

/**
 * Détail d'un score, critère par critère, avec les passages du CV quand ils sont enregistrés. `enabled` : fonction mise en
 * place sur la plateforme ; sinon le détail seul. `reread` : proposé pour un score sans passages ; absent : pas possible.
 */
export function ScoreExplanation({ jobId, match, breakdown, criteriaBreakdown, enabled, reread }: {
  jobId: string; match: JobMatchResult & { score: number }; breakdown: ScoreBreakdown | null; criteriaBreakdown: CriteriaBreakdown | null; enabled: boolean; reread?: Reread
}) {
  const { state, retry } = useRoute<PassagesResponse>(enabled ? passagesUrl(jobId, match) : null)
  /** Passage ouvert dans le CV ; '' : le CV sans passage choisi ; null : fermé. */
  const [passage, setPassage] = useState<string | null>(null)
  // Lu à la première ouverture, puis gardé : comparer plusieurs passages ne relit pas le fichier.
  const [cvAsked, setCvAsked] = useState(false)
  const cv = useRoute<CvTextResponse>(cvAsked ? `/api/recruiter/matching/${encodeURIComponent(jobId)}/cv?candidat=${encodeURIComponent(candidateWeightsKey(match))}` : null)
  const chosen = useRef<HTMLElement>(null)
  const show = (key: string) => {
    setCvAsked(true)
    setPassage(key)
  }

  const stored = state.status === 'ready' ? state.data.evidence : null
  const evidence = stored && explainsScore(stored, match.reason) ? stored : null
  const replaced = state.status === 'ready' && state.data.cvReplaced
  const itemsOf = (id: string, weight: number, shares?: number[]): ReactNode => {
    const index = evidence ? evidence.criteria.findIndex(c => c.id === id) : -1
    if (!evidence || index === -1) return null
    return <CriterionItems criterion={evidence.criteria[index]} index={index} weight={weight} shares={shares} onShow={show} />
  }
  return (
    <div className="flex flex-col gap-3">
      {enabled && state.status === 'loading' && <p role="status" className="text-xs animate-pulse motion-reduce:animate-none" style={muted}>Lecture des passages du CV…</p>}
      {enabled && state.status === 'error' && <LoadError message={state.message} onRetry={retry} />}
      {enabled && state.status === 'ready' && !evidence && (
        <>
          <p className="text-xs" style={muted}>{NO_PASSAGES[match.source]}</p>
          {reread && <RereadButton {...reread} />}
        </>
      )}
      {evidence && replaced && <p className="text-xs" style={{ color: '#b45309' }}>Le CV a été remplacé depuis cette notation : ces passages viennent de l’ancien.</p>}
      {evidence && (
        <button type="button" onClick={() => show('')}
          className={`self-start ${touch} inline-flex items-center gap-1.5 text-[13px] font-semibold underline underline-offset-2 cursor-pointer rounded-sm ${focusRing}`} style={strong}>
          <FileText className="h-3.5 w-3.5" aria-hidden />Voir tous les passages dans le CV
        </button>
      )}
      {breakdown && <ScoreCriteriaList breakdown={breakdown} match={match} itemsOf={evidence ? itemsOf : undefined} />}
      {!breakdown && criteriaBreakdown && <CriteriaScoreDetail breakdown={criteriaBreakdown} match={match} itemsOf={evidence ? itemsOf : undefined} />}
      <Sheet open={passage !== null} onOpenChange={open => { if (!open) setPassage(null) }}>
        {passage !== null && evidence && (
          // Texte déjà lu : le passage choisi prend le focus à l'ouverture, à la place du premier bouton.
          <SheetContent nested initialFocus={() => chosen.current} className="sm:w-[640px]" style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>
            <HighlightedCv state={cv.state} retry={cv.retry} chosen={chosen} name={match.name} evidence={evidence} replaced={replaced} passage={passage} />
          </SheetContent>
        )}
      </Sheet>
    </div>
  )
}

const FIT_RANK: Record<Fit, number> = { oui: 2, partiel: 1, non: 0, 'non requis': 0, 'non précisé': 0 }
const bestFit = (refs: PassageRef[]): Fit => refs.reduce((best, r) => (FIT_RANK[r.fit] > FIT_RANK[best] ? r.fit : best), refs[0].fit)
const LEGEND: { fit: Fit; label: string }[] = [{ fit: 'oui', label: 'Oui' }, { fit: 'partiel', label: 'Partiel' }, { fit: 'non', label: 'Non' }]

/** Libellés jugés sur un passage, chacun avec son jugement : une même ligne peut remplir un critère et pas un autre. */
function PassageLabels({ refs }: { refs: PassageRef[] }) {
  const texts = new Map(refs.map(r => {
    const name = r.label || r.criterion
    return [r.fit === 'oui' ? name : `${name} : ${VERDICT[r.fit].toLowerCase()}`, r.fit]
  }))
  return [...texts].map(([text, fit], i) => <span key={text}>{i > 0 && ', '}<span style={{ color: TONE[fit].fg }}>{text}</span></span>)
}

/** Texte du CV, passages surlignés avec ce qu'ils montrent ; s'ouvre sur `passage`. */
function HighlightedCv({ state, retry, chosen, name, evidence, replaced, passage }: {
  state: Loaded<CvTextResponse>; retry: () => void; chosen: RefObject<HTMLElement | null>
  name: string; evidence: ScoreEvidence; replaced: boolean; passage: string
}) {
  const unreadable = state.status === 'ready' && !state.data.text
  const text = state.status === 'ready' ? state.data.text : ''
  const segments = useMemo(() => highlightCv(text, evidence.criteria), [text, evidence])
  const isChosen = (refs: PassageRef[]) => passage !== '' && refs.some(r => r.key === passage)
  const missing = text !== '' && passage !== '' && !segments.some(s => isChosen(s.refs))
  useEffect(() => {
    // Focus sans défilement propre, puis passage au milieu du panneau : un lecteur d'écran lit le passage choisi.
    chosen.current?.focus({ preventScroll: true })
    chosen.current?.scrollIntoView({ block: 'center' })
  }, [segments, chosen])
  return (
    <div className="min-h-full flex flex-col">
      <div className="sticky top-0 z-10 px-5 py-3" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <SheetClose className={`-ml-1.5 min-h-11 sm:min-h-9 pr-2 inline-flex items-center gap-1 bg-transparent border-0 text-[13px] font-semibold cursor-pointer rounded-md ${focusRing}`} style={strong}>
          <ChevronLeft className="h-4 w-4" aria-hidden />Retour au score
        </SheetClose>
        <SheetTitle style={{ color: 'var(--color-text)', fontSize: 17, fontWeight: 700, lineHeight: 1.3 }}>CV de {name}</SheetTitle>
        {!unreadable && (
          <ul aria-label="Légende" className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs" style={muted}>
            {LEGEND.map(l => (
              <li key={l.fit} className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-3 w-3 rounded-[3px]" style={{ background: TONE[l.fit].bg, boxShadow: `inset 0 -2px ${TONE[l.fit].fg}` }} />{l.label}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="p-5 flex flex-col gap-3">
        <p className="text-xs leading-snug" style={muted}>
          {unreadable
            ? 'Ce CV n’a pas de texte lisible (PDF scanné ou fichier absent).'
            : 'Texte lu par l’IA pour noter ce CV : la mise en page n’est pas conservée, les coordonnées sont masquées.'}
          {' '}«&nbsp;Voir le CV&nbsp;», dans le détail du candidat, ouvre le fichier d’origine.
        </p>
        {(replaced || missing) && (
          <p role="status" className="text-[12.5px]" style={{ color: '#b45309' }}>
            {replaced && 'Le CV a été remplacé depuis cette notation : '}
            {missing ? `${replaced ? 'ce' : 'Ce'} passage n’a pas été retrouvé dans le CV actuel.` : 'des passages peuvent manquer.'}
          </p>
        )}
        {state.status === 'loading' && (
          <div role="status" aria-label="Lecture du CV…" className="flex flex-col gap-2.5 animate-pulse motion-reduce:animate-none">
            {[92, 78, 85, 60, 88, 72, 80, 45].map(w => <span key={w} className="h-3 rounded" style={{ width: `${w}%`, background: 'color-mix(in srgb, var(--color-text) 8%, transparent)' }} />)}
          </div>
        )}
        {state.status === 'error' && <LoadError message={state.message} onRetry={retry} />}
        {text && (
          <div className="whitespace-pre-wrap wrap-break-word text-[13.5px] leading-relaxed" style={strong}>
            {segments.map((s, i) => {
              if (s.refs.length === 0) return <span key={i}>{s.text}</span>
              const on = isChosen(s.refs)
              // Le passage choisi garde la couleur du jugement d'où l'on vient.
              const tone = TONE[(on && s.refs.find(r => r.key === passage)?.fit) || bestFit(s.refs)]
              return (
                <span key={i}>
                  <mark ref={on ? chosen : undefined} tabIndex={on ? -1 : undefined} className="rounded-[3px] px-0.5 outline-none"
                    style={{ background: tone.bg, color: 'inherit', boxShadow: on ? `0 0 0 2px ${tone.fg}` : `inset 0 -2px ${tone.fg}` }}>
                    {s.text}
                  </mark>
                  <span className="ml-1 text-[11px] font-semibold" style={muted}>
                    <span className="sr-only">Critères jugés sur ce passage : </span>[<PassageLabels refs={s.refs} />]
                  </span>
                </span>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
