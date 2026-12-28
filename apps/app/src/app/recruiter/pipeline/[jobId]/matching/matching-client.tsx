'use client'

import { useEffect, useRef, useState, useTransition, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  RefreshCw, Loader2, Brain, Check, FileText, ChevronLeft, ChevronRight, X,
  ExternalLink, UserPlus, CheckCircle2, Kanban, Search, Sparkles, SlidersHorizontal,
} from 'lucide-react'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { LocalTime } from '@/components/shared/local-time'
import { getMatchesAction, refreshPoolMatchingAction, refreshVivierMatchingAction, addToFunnelAction, runApplicationMatchingAction, setMatchReviewAction } from '../matching-actions'
import type { RereadResponse } from '@/app/api/recruiter/matching/[jobId]/passages/route'
import type { JobMatchResult } from '@/lib/matching-core'
import {
  EMPTY_MATCHING_FILTERS, filterPeople, isFilteringMatches, matchingFiltersFromSearchParams, reviewOf, withMatchingFilters,
  type MatchingFilters, type MatchReviewFilter, type MatchScoreFilter, type MatchSourceFilter,
} from '@/lib/matching-filters'
import { REVIEW_STATUSES, REVIEW_STATUS_LABEL, type ReviewStatus } from '@/lib/match-review'
import { initialUrlListSync, noteListWrite, syncFromUrl } from '@/lib/url-list-state'
import { scoreBreakdown, type ScoreBreakdown } from '@/lib/score-breakdown'
import { DEFAULT_WEIGHTS, candidateWeightsKey, mergeOverride, withOverride, type RecruiterWeights, type ScaleWeights, type WeightsOverride } from '@/lib/scoring-weights'
import type { ActiveScale } from '@/lib/match-scoring'
import { ScoringGuide } from './score-detail'
import { ScoreExplanation, passagesUrl } from './score-passages'
import { RecruitmentHeader, StepFooter, type OfferHeader } from '@/components/recruiter/recruitment-header'
import { PERSON_SOURCE_LABEL, groupByPerson, matchProfileHref, rowToAdd, type MatchPerson, type PersonSource } from '@/lib/found-people'
import type { RecruitmentProgress } from '@/lib/recruitment-steps'
import { ScoringWeightsButton } from '../scoring-weights-dialog'
import { CandidateWeightsPanel, JobWeightsPanel } from '../weights-override-panel'
import { CandidateCriteriaEditor, CriteriaPanel, type MatchingCriteria } from './criteria-detail'
import { rowCriteria } from '@/lib/criteria-view'
import { criteriaBreakdown, isCriteriaSummary, reasonWithoutCriteria } from '@/lib/criteria-scoring'
import type { OfferCriteriaSet } from '@/lib/offer-criteria'
import { SOURCING_MIN_SCORE } from '@/lib/sourcing-rules'
import { POLL_MS, nextWatch, startWatch, type ScoringWatch } from '@/lib/matching-progress'

const PAGE_SIZE = 25

// Barre de filtres : mêmes champs que « Mes offres » du tableau de bord (jobs-list-client.tsx).
const muted: CSSProperties = { color: 'var(--color-text-muted)' }

/** Notations en cours sur une ligne : libellé complet (détail du candidat) et court (liste). */
const WORK_LABELS = {
  matching: ['Matching en cours…', 'En cours…'],
  recalcul: ['Recalcul en cours…', 'Recalcul…'],
  renotation: ['Renotation en cours…', 'Renotation…'],
  mine: ['Notation sur vos critères…', 'Notation…'],
  relecture: ['Relecture du CV…', 'Relecture…'],
} as const
type Work = keyof typeof WORK_LABELS

/** Notation en cours pour une ligne ; `short` : libellé court, complet au survol. */
function WorkBadge({ work, short = false }: { work: Work; short?: boolean }) {
  const [label, brief] = WORK_LABELS[work]
  return (
    <span title={short ? label : undefined} className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold" style={{ color: '#1d4ed8' }}>
      <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />{short ? brief : label}
    </span>
  )
}
const field = 'h-11 sm:h-10 px-3 rounded-xl text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--color-text)'
const fieldStyle: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }
const SCORE_OPTIONS: Record<MatchScoreFilter, string> = {
  all: 'Tous', match: 'Correspondent', below: 'Moins de 65', pending: 'Non notés',
}

function scoreColor(s: number) {
  return s >= 85 ? '#10b981' : s >= 70 ? '#3b82f6' : s >= 55 ? '#f59e0b' : '#ef4444'
}

// Trois types : candidature reçue, base candidats de la plateforme, viviers de l'organisation (« Vivier de <nom> » de celui qui a importé le CV, ADR 0066).
const SOURCE_LABEL: Record<JobMatchResult['source'], string> = { pool: 'Base candidats', vivier: 'Vivier', application: 'Candidature' }

const sourceLabel = (m: JobMatchResult) => {
  const label = m.source === 'vivier' && m.vivierOwner ? `Vivier de ${m.vivierOwner}` : SOURCE_LABEL[m.source]
  // Profil de MBC Search gardé dans un vivier : compté à part, comme sur « Trouver un candidat ».
  return m.source === 'vivier' && !m.cvFileId ? `${PERSON_SOURCE_LABEL.mbcSearch} · ${label}` : label
}

/** Une personne de la liste, avec toutes ses notations (sa source et sa candidature, par exemple). */
type Person = MatchPerson<JobMatchResult>
/** Sources du filtre, dans l'ordre et avec les noms de « Trouver un candidat ». */
const PERSON_SOURCES: PersonSource[] = ['vivier', 'mbcSearch', 'pool', 'application']

// Revue d'une correspondance de la base candidats (ADR 0047) : couleurs des statuts, actions proposées (un statut
// actif recliqué revient à « Nouveau »).
const REVIEW_TONE: Record<ReviewStatus, { bg: string; fg: string }> = {
  nouveau: { bg: 'color-mix(in srgb, var(--color-primary) 14%, transparent)', fg: 'var(--color-text)' },
  retenu: { bg: 'rgba(16,185,129,0.14)', fg: '#047857' },
  contacte: { bg: 'rgba(59,130,246,0.14)', fg: '#1d4ed8' },
  ecarte: { bg: 'rgba(107,114,128,0.14)', fg: '#4b5563' },
}
const REVIEW_ACTIONS: { status: Exclude<ReviewStatus, 'nouveau'>; label: string }[] = [
  { status: 'retenu', label: 'Retenir' }, { status: 'contacte', label: 'Contacté' }, { status: 'ecarte', label: 'Écarter' },
]

/** Boutons de revue d'une correspondance de la base ; le statut actif est enfoncé, le recliquer revient à « Nouveau ». */
function ReviewButtons({ m, busy, onReview, className = '' }: { m: JobMatchResult; busy: boolean; onReview: (status: ReviewStatus) => void; className?: string }) {
  const review = m.review ?? 'nouveau'
  return (
    <div role="group" aria-label={`Revue de ${m.name}`} className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {REVIEW_ACTIONS.map(a => {
        const on = review === a.status
        return (
          <button key={a.status} type="button" aria-pressed={on} disabled={busy} onClick={e => { e.stopPropagation(); onReview(a.status) }}
            className="h-8 px-2.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)"
            style={on
              ? { background: REVIEW_TONE[a.status].bg, color: REVIEW_TONE[a.status].fg, border: `1px solid ${REVIEW_TONE[a.status].fg}` }
              : { background: 'transparent', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>
            {on && <Check className="inline h-3 w-3 mr-1 -mt-0.5" aria-hidden />}{a.label}
          </button>
        )
      })}
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" style={muted} aria-label="Enregistrement…" />}
    </div>
  )
}

/** Pastilles d'une correspondance de la base : « Proposé par l'IA » (trouvé au premier CV) et statut de revue. */
/** Score calculé avec les poids propres au candidat (ADR 0049) : il ne se compare plus tout à fait aux autres. */
function OwnWeightsBadge() {
  return (
    <span title="Score calculé avec les poids propres à ce candidat" className="inline-flex items-center gap-1 text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: 'color-mix(in srgb, var(--color-brand-orange) 14%, transparent)', color: 'var(--color-text)' }}>
      <SlidersHorizontal className="h-2.5 w-2.5" aria-hidden />Pondération propre
    </span>
  )
}

function ReviewChips({ m, reviewEnabled }: { m: JobMatchResult; reviewEnabled: boolean }) {
  if (m.source !== 'pool') return null
  const review = m.review ?? 'nouveau'
  return (
    <>
      {m.origin === 'auto' && (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full" title="Trouvé automatiquement à l’inscription du candidat : ce n’est pas une candidature"
          style={{ background: 'color-mix(in srgb, var(--color-brand-orange) 14%, transparent)', color: '#c2410c' }}>
          <Sparkles className="h-2.5 w-2.5" aria-hidden />Proposé par l’IA
        </span>
      )}
      {reviewEnabled && (
        <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full" style={{ background: REVIEW_TONE[review].bg, color: REVIEW_TONE[review].fg }}>
          {REVIEW_STATUS_LABEL[review]}
        </span>
      )}
    </>
  )
}

function cvHref(m: JobMatchResult): string | null {
  if (!m.cvFileId) return null
  return m.cvBucket === 'vivier' ? `/api/vivier-cv/${m.cvFileId}` : `/api/cv/${m.cvFileId}`
}

/** `now` : heure du rendu par le serveur (ISO), avancée à chaque actualisation de la liste. */
export function MatchingClient({
  jobId, offer, progress, jobSkills, initialMatches, weights, weightsUnreadable, globalWeights, jobWeights, criteria, criteriaStart, canEditCriteria, now, reviewEnabled, passagesEnabled,
}: {
  jobId: string
  /** Offre et avancement du recrutement : bandeau et barre des étapes. */
  offer: OfferHeader; progress: RecruitmentProgress | null
  /** Revue des correspondances de la base activée (ADR 0047, AI_AUTO_MATCHING_ENABLED). */
  reviewEnabled: boolean
  /** Passages du CV enregistrés avec les scores (ADR 0085, collection score_evidence). */
  passagesEnabled: boolean
  /** Poids du recruteur pour cette offre : les scores reçus en tiennent déjà compte, le détail de chaque score aussi. */
  weights: RecruiterWeights; weightsUnreadable: boolean
  /** Poids globaux du recruteur (bouton du bandeau). */
  globalWeights: RecruiterWeights
  /**
   * Poids propres à l'offre (matching) et à ses candidats (par clé candidateWeightsKey), ADR 0049 ; absent : réglages par
   * offre et par candidat non activés (collection non configurée).
   */
  jobWeights?: { weights: ScaleWeights | null; unreadable: boolean; candidates: Record<string, WeightsOverride>; candidatesUnreadable: boolean }
  /** Compétences de l'offre : rappel de l'offre sur grand écran. */
  jobSkills: string[]
  initialMatches: JobMatchResult[]; now: string
  /**
   * Critères de l'offre et les miens (ADR 0061) : ses scores « matching » sont notés sur eux, leur détail relu avec ceux
   * qui s'appliquent au candidat ; les poids du barème (globaux, par offre, par candidat) ne s'appliquent pas à ces scores.
   * null : offre notée sur le barème.
   */
  criteria: MatchingCriteria | null
  /** Premiers critères proposés pour une offre qui n'en a pas (critères par défaut de l'offre). */
  criteriaStart: OfferCriteriaSet
  /** Le recruteur peut modifier l'offre (« Modifier ») : il règle ses critères généraux. */
  canEditCriteria: boolean
}) {
  const [matches, setMatches] = useState(initialMatches)
  // Liste relue par le serveur (router.refresh après un enregistrement de critères, « Noter la suite », « Actualiser ») :
  // elle remplace celle de l'état, scores recalculés par le serveur (ADR 0061 phase 3).
  const [seed, setSeed] = useState(initialMatches)
  if (seed !== initialMatches) {
    setSeed(initialMatches)
    setMatches(initialMatches)
  }
  // Une ligne par personne, comme « Trouver un candidat » : tout ce que la page compte ou liste part de là.
  const people = groupByPerson(matches)
  // Poids propres aux candidats : mis à jour sur place à l'enregistrement, puis la liste est relue (scores recalculés par le serveur).
  const [candWeights, setCandWeights] = useState(() => jobWeights?.candidates ?? {})
  const rowWeights = (m: JobMatchResult) => withOverride(weights, candWeights[candidateWeightsKey(m)])
  /** Détail d'un score noté sur les critères de l'offre ; null pour un score du barème ou noté sur d'autres critères. */
  const criteriaDetailOf = (m: JobMatchResult) => (criteria && m.score != null ? criteriaBreakdown(m.reason, rowCriteria(criteria, m)) : null)
  /** Pourquoi un score noté sur critères n'a pas de détail : en attente d'un jugement sur mes libellés, ou noté sur d'autres. */
  const noDetailText = (m: JobMatchResult) => (m.criteriaPending
    ? 'Notation sur vos critères en cours : score de l’offre affiché en attendant'
    : m.criteriaStale ? 'Score calculé sur les anciens critères généraux, renotation en cours ou interrompue'
      : `Détail du score indisponible : score calculé ${isCriteriaSummary(m.reason) ? 'sur d’autres critères' : 'avant la notation par critères'}`)
  const pendingCount = people.filter(p => p.rows.some(m => m.criteriaPending)).length
  const staleCount = people.filter(p => p.rows.some(m => m.criteriaStale)).length
  /** Raison affichée : la phrase de l'IA, sans le résumé des jugements (lettres pour un score noté sur critères). */
  const reasonOf = (m: JobMatchResult, b: { rest: string } | null) => (b ? b.rest : reasonWithoutCriteria(m.reason))
  /** Le candidat a ses propres poids pour le barème de son score. */
  const ownWeights = (m: JobMatchResult, b: ScoreBreakdown | null) => !!b && b.scale !== 'legacy' && !!candWeights[candidateWeightsKey(m)]?.[b.scale]
  const saveCandidateWeights = (m: JobMatchResult, scale: ActiveScale) => async (saved: ScaleWeights | null) => {
    const key = candidateWeightsKey(m)
    setCandWeights(all => {
      const { [key]: previous, ...others } = all
      const own = mergeOverride(previous, scale, saved)
      return own ? { ...others, [key]: own } : others
    })
    try {
      setMatches(await getMatchesAction(jobId))
    } catch (err) {
      console.error('[poids] liste non relue après l’enregistrement', err)
      setFlash('Poids enregistrés ; rechargez la page pour voir les scores recalculés.')
    }
  }
  const [nowMs, setNowMs] = useState(() => new Date(now).getTime())
  const [limit, setLimit] = useState(PAGE_SIZE)
  // Filtres repris de l'adresse (« Retour » depuis un profil les retrouve) ; adresse changée sans la liste : reprise.
  const searchParams = useSearchParams()
  const urlFilters = matchingFiltersFromSearchParams(searchParams)
  const urlQuery = withMatchingFilters(new URLSearchParams(), urlFilters).toString()
  const [filters, setFilters] = useState<MatchingFilters>(urlFilters)
  const [urlSync, setUrlSync] = useState(() => initialUrlListSync(urlQuery))
  if (urlQuery !== urlSync.seen) {
    const step = syncFromUrl(urlSync, urlQuery)
    setUrlSync(step.sync)
    if (step.adopt) {
      setFilters(urlFilters)
      setLimit(PAGE_SIZE)
    }
  }
  const update = (patch: Partial<MatchingFilters>) => {
    const next = { ...filters, ...patch }
    setFilters(next)
    setLimit(PAGE_SIZE)
    setUrlSync(sync => noteListWrite(sync, withMatchingFilters(new URLSearchParams(), next).toString()))
    // Adresse mise à jour sans relire la page ni ajouter d'étape à l'historique.
    const query = withMatchingFilters(new URLSearchParams(window.location.search), next).toString()
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname)
  }
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [isRefreshing, startRefreshing] = useTransition()
  const [isAdding, startAdding] = useTransition()
  const [flash, setFlash] = useState<string | null>(null)
  const [justAdded, setJustAdded] = useState(false)
  const [running, setRunning] = useState<Set<string>>(new Set())
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // Candidature très récente non encore analysée : le matching tourne (automatiquement dès la réception).
  // On actualise la liste toutes les 8 s (2 min max) pour afficher le résultat sans recharger la page.
  const analysing = (m: JobMatchResult) => m.source === 'application' && m.score === null && !!m.receivedAt && nowMs - new Date(m.receivedAt).getTime() < 10 * 60_000
  const anyAnalysing = matches.some(analysing)
  useEffect(() => {
    if (!anyAnalysing) return
    let tries = 0
    const t = setInterval(async () => {
      if (++tries > 15) { clearInterval(t); return }
      setNowMs(Date.now())
      try { setMatches(await getMatchesAction(jobId)) } catch { /* on réessaie au prochain tour */ }
    }, 8000)
    return () => clearInterval(t)
  }, [anyAnalysing, jobId])

  // Notations lancées depuis cette page qui tournent sur le serveur après la réponse (matching-progress.ts) : renotation
  // sur les nouveaux libellés de l'offre (lignes `criteriaStale`), jugement de mes libellés (`criteriaPending`). Pendant
  // leur suivi, ces lignes montrent « … en cours » et la liste est relue ; une relecture à la fois (les Server Actions
  // passent l'une après l'autre : derrière une action longue, les relectures ne s'empilent pas).
  const [rescoring, setRescoring] = useState<ScoringWatch | null>(null)
  const [judgingOwn, setJudgingOwn] = useState<ScoringWatch | null>(null)
  const rescoringOn = !!rescoring && staleCount > 0
  const judgingOn = !!judgingOwn && pendingCount > 0
  const watching = rescoringOn || judgingOn
  const reading = useRef(false)
  useEffect(() => {
    if (!watching) return
    const t = setInterval(async () => {
      if (reading.current) return
      reading.current = true
      try {
        const list = await getMatchesAction(jobId)
        const at = Date.now()
        setMatches(list)
        setRescoring(w => nextWatch(w, list.filter(m => m.criteriaStale).length, at))
        setJudgingOwn(w => nextWatch(w, list.filter(m => m.criteriaPending).length, at))
      } catch (err) {
        // Relecture manquée : la suivante réessaie ; l'échéance arrête quand même le suivi.
        console.warn('[matching] liste non relue pendant une notation', err)
        const at = Date.now()
        setRescoring(w => w && nextWatch(w, w.left, at))
        setJudgingOwn(w => w && nextWatch(w, w.left, at))
      } finally {
        reading.current = false
      }
    }, POLL_MS)
    return () => clearInterval(t)
  }, [watching, jobId])
  /** Notation lancée par le panneau des critères : `offre` = renotation sur ses libellés, `mine` = mes libellés jugés. */
  const onScoring = (kind: 'offre' | 'mine') => {
    if (kind === 'offre') setRescoring(startWatch(Date.now(), false))
    else setJudgingOwn(startWatch(Date.now(), true))
  }

  // « Relever les passages du CV » d'un CV de vivier (ADR 0085), par candidat (candidateWeightsKey). Suivi ici et non dans
  // le détail, démonté quand on passe au candidat suivant. `runs` : relectures finies, pour relire les passages d'un score
  // resté le même.
  const [rereads, setRereads] = useState<Record<string, { running: boolean; runs: number; done?: string; problem?: string }>>({})
  async function rereadCv(m: JobMatchResult) {
    const key = candidateWeightsKey(m)
    setRereads(all => ({ ...all, [key]: { running: true, runs: all[key]?.runs ?? 0 } }))
    const end = (result: { done: string } | { problem: string }) => {
      setRereads(all => ({ ...all, [key]: { running: false, runs: (all[key]?.runs ?? 0) + 1, ...result } }))
      // Aussi sur la page : le détail se ferme si le nouveau score sort du filtre, ou montre déjà un autre candidat.
      setFlash(`${m.name} : ${'done' in result ? result.done : result.problem}`)
    }
    let reply: RereadResponse
    try {
      const res = await fetch(passagesUrl(jobId, m), { method: 'POST' })
      const body = await res.json().catch(() => null) as (RereadResponse & { error?: string }) | null
      if (!res.ok || !body) return end({ problem: body?.error ?? 'Le CV n’a pas pu être relu pour le moment : réessayez dans quelques minutes.' })
      reply = body
    } catch (err) {
      console.error('[passages] relecture d’un CV sans réponse', err)
      return end({ problem: 'Connexion au serveur interrompue : rechargez la page dans une minute, la relecture a pu aboutir.' })
    }
    try {
      const list = await getMatchesAction(jobId)
      const score = list.find(x => candidateWeightsKey(x) === key)?.score
      setMatches(list)
      end(reply.problem ? { problem: reply.problem }
        : { done: score === m.score ? 'CV relu par l’IA, score inchangé.' : `CV relu par l’IA, score passé de ${m.score} à ${score ?? '« non noté »'}.` })
    } catch (err) {
      console.error('[passages] liste non relue après la relecture d’un CV', err)
      end({ problem: 'CV relu par l’IA ; rechargez la page pour voir son score et ses passages.' })
    }
  }

  /** Notation en cours pour cette ligne, sinon null. */
  const workOf = (m: JobMatchResult): Work | null =>
    rereads[candidateWeightsKey(m)]?.running ? 'relecture' : analysing(m) || (m.applicationId && running.has(m.applicationId)) ? 'matching'
      : isRefreshing && m.source === 'pool' ? 'recalcul'
        : rescoringOn && m.criteriaStale ? 'renotation'
          : judgingOn && m.criteriaPending ? 'mine'
            : null
  const refreshingCount = isRefreshing ? matches.filter(m => m.source === 'pool').length : 0
  const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`
  const workStatus = [
    isRefreshing && `Recalcul des scores en cours (${plural(refreshingCount, 'candidat')} de la base, marqués dans la liste) ; les nouveaux candidats apparaîtront à la fin, dans quelques minutes.`,
    rescoringOn && `Renotation sur les nouveaux critères généraux en cours : ${plural(staleCount, 'candidat')}, marqués dans la liste.`,
    judgingOn && `Notation sur vos critères en cours : ${plural(pendingCount, 'candidat')} en attente, marqués dans la liste.`,
    watching && 'La liste se met à jour seule.',
  ].filter(Boolean).join(' ')

  async function runMatching(m: JobMatchResult) {
    if (!m.applicationId) return
    setRunning(prev => new Set(prev).add(m.applicationId!))
    const res = await runApplicationMatchingAction(jobId, m.applicationId)
    if (res.matches) setMatches(res.matches)
    // Liste à jour et analyse sans score (CV sans texte, IA indisponible) : la raison est affichée.
    if (res.error) setFlash(res.error)
    setRunning(prev => { const n = new Set(prev); n.delete(m.applicationId!); return n })
  }

  // Revue d'une correspondance de la base : affichée tout de suite, rétablie si l'enregistrement échoue.
  const [reviewing, setReviewing] = useState<string | null>(null)
  async function setReview(m: JobMatchResult, status: ReviewStatus) {
    const previous = m.review ?? 'nouveau'
    const next = previous === status ? 'nouveau' : status
    const apply = (review: ReviewStatus) => setMatches(list => list.map(x => (x.source === 'pool' && x.id === m.id ? { ...x, review } : x)))
    setFlash(null)
    setReviewing(m.id)
    apply(next)
    const res = await setMatchReviewAction(jobId, m.id, next).catch(() => ({ error: 'Statut non enregistré : réessayez dans quelques instants.' }))
    if (res.error) {
      apply(previous)
      setFlash(res.error)
    }
    setReviewing(null)
  }
  const reviewCounts = REVIEW_STATUSES.map(status => ({ status, n: people.filter(p => reviewOf(p) === status).length }))
  const hasPool = matches.some(m => m.source === 'pool')
  const newFromAi = matches.filter(m => m.source === 'pool' && m.origin === 'auto' && (m.review ?? 'nouveau') === 'nouveau').length

  const shown = filterPeople(people, filters)
  const filtering = isFilteringMatches(filters)
  const types: { source: MatchSourceFilter; label: string; n: number }[] = [
    { source: 'all', label: 'Toutes les sources', n: people.length },
    ...PERSON_SOURCES.map(source => ({ source, label: PERSON_SOURCE_LABEL[source], n: people.filter(p => p.source === source).length })),
    { source: 'funnel', label: 'Dans le funnel', n: people.filter(p => p.inFunnel).length },
  ]

  const isSelected = (p: Person) => p.rows.some(m => selected.has(m.id))
  /** Sélectionne la personne par une seule de ses notations (celle affichée, `m`), ou la retire : jamais deux ajouts au funnel pour elle. */
  function toggle(p: Person, m: JobMatchResult = p.main) {
    if (p.inFunnel) return
    const on = isSelected(p)
    setSelected(prev => {
      const s = new Set(prev)
      for (const r of p.rows) s.delete(r.id)
      if (!on) s.add(rowToAdd(p, m).id)
      return s
    })
  }

  // « Rafraîchir » recalcule tout (demande du 2026-11-04 ; plus de bouton « Recalculer tout » ni de confirmation) : les
  // scores déjà calculés de la base candidats, puis les candidats pas encore notés, puis les CV de mes viviers pas encore
  // notés pour l'offre (ADR 0065 : vivier de l'offre sans score, vivier général préfiltré par l'index). Trois requêtes,
  // chacune dans les 300 s de la page (page.tsx) : réunies, jusqu'à 160 notations n'y tiendraient pas. Une candidature se
  // recalcule sur sa carte (« Relancer »).
  function refresh() {
    setFlash(null)
    startRefreshing(async () => {
      try {
        const rescored = await refreshPoolMatchingAction(jobId, 'all')
        // Premier passage en échec complet (IA indisponible, aucun CV) : le second échouerait de même. Les viviers passent
        // quand même : une base candidats vide n'empêche pas de noter mes CV.
        let added: { matched?: number; error?: string; notice?: string } = {}
        if (rescored.matched || !rescored.error) added = await refreshPoolMatchingAction(jobId, 'new')
        const viviers = await refreshVivierMatchingAction(jobId)
        const s = (n: number) => (n > 1 ? 's' : '')
        const done = [
          rescored.matched ? `${rescored.matched} score${s(rescored.matched)} recalculé${s(rescored.matched)}` : '',
          added.matched ? `${added.matched} nouveau${added.matched > 1 ? 'x' : ''} candidat${s(added.matched)} noté${s(added.matched)}` : '',
          viviers.done ?? '',
        ].filter(Boolean).join(', ')
        // Même explication pour la base candidats et les viviers : dite une fois.
        const notices = new Set([rescored.notice, added.notice, viviers.notice])
        setFlash([done && `${done}.`, rescored.error, added.error, viviers.error, ...notices].filter(Boolean).join(' ') || null)
        setMatches(await getMatchesAction(jobId))
        setLimit(PAGE_SIZE)
      } catch (e) {
        setFlash(`Le recalcul n’a pas abouti (${e instanceof Error ? e.message : 'erreur inconnue'}). Réessayez dans quelques minutes.`)
      }
    })
  }

  function addToFunnel() {
    const selections = matches
      .filter(m => selected.has(m.id))
      .map(m => ({ source: m.source, id: m.id, candidateId: m.candidateId }))
    if (selections.length === 0) return

    startAdding(async () => {
      const result = await addToFunnelAction(jobId, selections)
      setFlash(
        result.errors.length > 0
          ? `${result.added} candidat(s) ajouté(s), ${result.errors.length} erreur(s) : ${result.errors[0]}`
          : `${result.added} candidat(s) ajouté(s) au funnel, avec leur score final`
      )
      setJustAdded(result.added > 0)
      setSelected(new Set())
      setMatches(await getMatchesAction(jobId))
    })
  }

  const keyOf = (m: JobMatchResult) => `${m.source}-${m.id}`
  // Personne ouverte dans le panneau de droite (`openKey` : celle de ses notations qui est affichée) ; « Précédent » et
  // « Suivant » suivent la liste filtrée.
  const openIndex = openKey === null ? -1 : shown.findIndex(p => p.rows.some(m => keyOf(m) === openKey))
  const opened = shown[openIndex] ?? null
  const scoreCounts = (['all', 'match', 'below', 'pending'] as const).map(score => ({ score, n: filterPeople(people, { ...filters, score }).length }))
  // Histogramme des scores (tranches de 10), dans les réglages : où se situe le seuil de 65 pour cette offre.
  const histogram = Array.from({ length: 10 }, (_, i) => people.filter(p => p.main.score !== null && Math.min(9, Math.floor(p.main.score / 10)) === i).length)
  const histogramPeak = Math.max(1, ...histogram)
  const selectedMatches = matches.filter(m => selected.has(m.id))
  const appliedCriteria = criteria && (criteria.own ?? criteria.general)
  const criteriaLabels = appliedCriteria?.criteria.flatMap(c => (c.labels.length > 0 ? c.labels : [{ label: c.name, required: false }])) ?? []

  const card: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
  const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
  const button = `h-10 px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold no-underline cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50 ${focusRing}`
  const plain: CSSProperties = { ...card, color: 'var(--color-text)' }

  // Réglages de la notation, repliés : critères, poids, répartition des scores, rappel de l'offre, mode de calcul. Masqués
  // et non retirés quand ils sont fermés : des critères en cours de modification ne sont pas perdus.
  // Poids du recruteur (globaux ou de l’offre) : ses scores diffèrent de ceux d’un collègue, l’écran le dit.
  const ownScale = Object.entries(DEFAULT_WEIGHTS.matching).some(([key, weight]) => weights.matching[key as keyof typeof weights.matching] !== weight)

  const settings = (
    <div id="reglages-score" className={settingsOpen ? 'mt-4 flex flex-col gap-4' : 'hidden'}>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <CriteriaPanel jobId={jobId} criteria={criteria} start={criteriaStart} canEdit={canEditCriteria} pending={pendingCount} onScoring={onScoring} />
        <div className="flex flex-col gap-4">
          {!criteria && jobWeights && <JobWeightsPanel jobId={jobId} global={globalWeights.matching} job={jobWeights.weights} unreadable={jobWeights.unreadable} />}
          <section aria-labelledby="repartition-scores" className="rounded-[20px] p-4" style={card}>
            <h3 id="repartition-scores" style={{ color: 'var(--color-text)', fontSize: 13, fontWeight: 600, lineHeight: 1.5 }}>Répartition des scores</h3>
            <div aria-hidden className="flex items-end gap-0.75 h-11 mt-2">
              {histogram.map((n, i) => (
                <span key={i} className="flex-1 rounded-[2px]" style={{
                  height: `${Math.max(4, (n / histogramPeak) * 100)}%`,
                  background: i * 10 >= SOURCING_MIN_SCORE - 5 ? 'var(--color-primary)' : 'color-mix(in srgb, var(--color-text) 12%, transparent)',
                }} />
              ))}
            </div>
            <div aria-hidden className="flex justify-between text-[11px] mt-1" style={muted}><span>0</span><span>{SOURCING_MIN_SCORE}</span><span>100</span></div>
            {jobSkills.length > 0 && (
              <p className="text-[13px] mt-3" style={{ color: 'var(--color-text)' }}><span style={muted}>Compétences de l’offre : </span>{jobSkills.join(', ')}</p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3">
              <a href={`/jobs/${jobId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
                Voir l’offre <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
              {/* Poids du barème : sans effet sur une offre notée sur ses critères. */}
              {!criteria && <ScoringWeightsButton scale="matching" weights={globalWeights.matching} unreadable={weightsUnreadable} label={jobWeights ? 'Pondération globale' : 'Pondération'} />}
            </div>
          </section>
        </div>
      </div>
      {/* Offre notée sur ses critères : le guide du barème ne la décrit pas. */}
      {!criteria && <ScoringGuide weights={weights} />}
    </div>
  )

  const checkbox = (p: Person) => {
    const on = isSelected(p)
    return p.inFunnel ? (
      <span title="Déjà dans le funnel" className="w-5 h-5 inline-flex items-center justify-center"><CheckCircle2 className="h-4 w-4" style={{ color: '#047857' }} aria-label="Déjà dans le funnel" /></span>
    ) : (
      <button type="button" role="checkbox" aria-checked={on} aria-label={`Sélectionner ${p.main.name}`} onClick={e => { e.stopPropagation(); toggle(p) }}
        // Zone de clic plus grande que la case (doigt).
        className={`relative w-5 h-5 rounded-md flex items-center justify-center cursor-pointer before:absolute before:-inset-3 before:content-[''] ${focusRing}`}
        style={{ background: on ? 'var(--color-primary)' : 'transparent', border: `1.5px solid ${on ? 'var(--color-primary)' : 'color-mix(in srgb, var(--color-text) 30%, transparent)'}` }}>
        {on && <Check className="h-3 w-3" style={{ color: 'var(--color-primary-fg)' }} aria-hidden />}
      </button>
    )
  }

  const canRun = (m: JobMatchResult) => m.source === 'application' && !!m.applicationId && !analysing(m)
  const runButton = (m: JobMatchResult) => {
    const busy = !!m.applicationId && running.has(m.applicationId)
    return (
      <button type="button" disabled={busy} onClick={e => { e.stopPropagation(); void runMatching(m) }}
        className={`inline-flex items-center gap-1 text-xs font-semibold underline bg-transparent border-0 p-0 cursor-pointer disabled:opacity-50 rounded-sm ${focusRing}`} style={{ color: 'var(--color-primary)' }}>
        <Brain className="h-3 w-3" aria-hidden />{busy ? 'Matching en cours…' : m.matchedAt ? 'Relancer le matching' : 'Lancer le matching'}
      </button>
    )
  }

  const row = (p: Person) => {
    const m = p.main
    const breakdown = m.score != null ? scoreBreakdown(m.reason, rowWeights(m)) : null
    const reasonText = reasonOf(m, breakdown ?? criteriaDetailOf(m))
    const work = p.rows.map(workOf).find(w => w !== null) ?? null
    const cv = cvHref(m)
    const pool = p.rows.find(r => r.source === 'pool')
    // Ajoutée au funnel depuis sa source : le score final de sa candidature, calculé autrement, reste visible à côté.
    const application = p.rows.find(r => r.source === 'application' && r !== m)
    return (
      <li key={keyOf(m)} onClick={() => setOpenKey(keyOf(m))}
        className="grid grid-cols-[20px_minmax(0,1fr)_auto] lg:grid-cols-[20px_230px_minmax(0,1fr)_132px_44px] items-center gap-x-4 gap-y-1.5 px-4 py-3.5 cursor-pointer transition-colors hover:bg-[color-mix(in_srgb,var(--color-text)_2.5%,transparent)]"
        // Écartée par le recruteur : gardée dans la liste (le statut se change dans son détail), en retrait.
        style={{ borderTop: '1px solid var(--color-border)', opacity: reviewOf(p) === 'ecarte' ? 0.6 : undefined }}>
        {checkbox(p)}
        <div className="min-w-0">
          <button type="button" onClick={e => { e.stopPropagation(); setOpenKey(keyOf(m)) }} aria-haspopup="dialog"
            className={`block max-w-full truncate text-left text-[15px] font-semibold bg-transparent border-0 p-0 cursor-pointer rounded-sm ${focusRing}`} style={{ color: 'var(--color-text)' }}>{m.name}</button>
          <p className="text-xs truncate" style={muted}>{sourceLabel(m)}{p.inFunnel && <span style={{ color: '#047857' }}> · Dans le funnel</span>}</p>
          {pool && <span className="flex flex-wrap gap-1 mt-1 empty:hidden"><ReviewChips m={pool} reviewEnabled={reviewEnabled} /></span>}
        </div>
        <p className="col-start-2 col-span-2 row-start-2 lg:col-span-1 lg:col-start-3 lg:row-start-1 text-[13px] leading-snug line-clamp-2" style={{ color: 'var(--color-text)' }}>{reasonText}</p>
        <div className="col-start-3 row-start-1 lg:col-start-4 flex flex-col items-end lg:items-start gap-1">
          {m.score != null ? (
            <span className="inline-flex items-center gap-2.5">
              <b className="text-[17px] tabular-nums" style={{ color: 'var(--color-text)' }}>{m.score}</b>
              <span aria-hidden className="hidden sm:block w-16 h-1.5 rounded-full overflow-hidden" style={{ background: 'color-mix(in srgb, var(--color-text) 8%, transparent)' }}>
                <span className="block h-full rounded-full" style={{ width: `${m.score}%`, background: scoreColor(m.score) }} />
              </span>
            </span>
          ) : !work && <span className="text-[13px]" style={muted}>Non noté</span>}
          {work && <WorkBadge work={work} short />}
          {application && application.score !== null && <span className="text-xs whitespace-nowrap" style={muted}>Score final <span className="tabular-nums">{application.score}</span></span>}
          {m.score == null && !work && canRun(m) && runButton(m)}
          {ownWeights(m, breakdown) && <OwnWeightsBadge />}
        </div>
        {cv ? (
          <a href={cv} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
            className={`hidden lg:inline-flex items-center gap-1 text-[13px] font-semibold no-underline hover:underline rounded-sm ${focusRing}`} style={{ color: 'var(--color-primary)' }}>
            CV <ExternalLink className="h-3 w-3" aria-hidden /><span className="sr-only"> de {m.name}</span>
          </a>
        ) : <span className="hidden lg:block" />}
      </li>
    )
  }

  // Détail d'un candidat (clic sur sa ligne) : score critère par critère, ses propres réglages, revue, CV et fiche.
  const detail = (p: Person) => {
    const m = p.rows.find(r => keyOf(r) === openKey) ?? p.main
    const breakdown = m.score != null ? scoreBreakdown(m.reason, rowWeights(m)) : null
    const criteriaDetail = breakdown ? null : criteriaDetailOf(m)
    const reasonText = reasonOf(m, breakdown ?? criteriaDetail)
    const work = workOf(m)
    const reread = rereads[candidateWeightsKey(m)]
    const cv = cvHref(m)
    const profile = matchProfileHref(m)
    const iconButton = `h-10 w-10 rounded-[10px] inline-flex items-center justify-center bg-transparent border-0 cursor-pointer disabled:opacity-30 disabled:cursor-default hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] ${focusRing}`
    const step = (to: number, label: string, icon: ReactNode) => (
      <button type="button" disabled={!shown[to]} onClick={() => setOpenKey(keyOf(shown[to].main))} aria-label={label} title={label} className={iconButton}>{icon}</button>
    )
    return (
      <div className="min-h-full flex flex-col">
        <div className="flex items-center gap-1 px-3 py-2" style={{ borderBottom: '1px solid var(--color-border)' }}>
          {step(openIndex - 1, 'Candidat précédent', <ChevronLeft className="h-4 w-4" aria-hidden />)}
          {step(openIndex + 1, 'Candidat suivant', <ChevronRight className="h-4 w-4" aria-hidden />)}
          <span className="text-[13px] tabular-nums" style={muted}>{openIndex + 1} sur {shown.length}</span>
          <SheetClose aria-label="Fermer" className={`ml-auto ${iconButton}`}><X className="h-4 w-4" aria-hidden /></SheetClose>
        </div>
        <div className="flex-1 p-5 flex flex-col gap-4">
          <div>
            <SheetTitle style={{ color: 'var(--color-text)', fontSize: 19, fontWeight: 700, lineHeight: 1.3 }}>{m.name}</SheetTitle>
            {m.email && <p className="text-[13px] wrap-break-word" style={muted}>{m.email}</p>}
            <p className="flex flex-wrap items-center gap-1.5 text-[13px] mt-1" style={muted}>
              {sourceLabel(m)}{p.inFunnel && <span style={{ color: '#047857' }}>· Dans le funnel</span>}
              <ReviewChips m={m} reviewEnabled={reviewEnabled} />
            </p>
          </div>
          {p.rows.length > 1 && (
            <div role="group" aria-label={`Notations de ${p.main.name}`} className="flex flex-wrap gap-1.5">
              {p.rows.map(r => {
                const on = r === m
                return (
                  <button key={keyOf(r)} type="button" aria-pressed={on} onClick={() => setOpenKey(keyOf(r))}
                    className={`min-h-9 px-3 py-1 rounded-[10px] inline-flex items-center gap-1.5 text-left text-[13px] font-semibold cursor-pointer transition-colors ${focusRing}`}
                    style={on ? { background: 'var(--color-text)', color: 'var(--color-surface)', border: '1px solid var(--color-text)' } : plain}>
                    {r.source === 'application' ? 'Candidature, score final' : sourceLabel(r)} <span className="tabular-nums font-normal" style={{ opacity: 0.75 }}>{r.score ?? 'non noté'}</span>
                  </button>
                )
              })}
            </div>
          )}
          {m.score != null ? (
            <p className="flex items-baseline gap-2 flex-wrap">
              <span className="font-bold tabular-nums" style={{ color: 'var(--color-text)', fontSize: 32, lineHeight: 1, letterSpacing: '-0.02em' }}>{m.score}</span>
              <span className="text-sm" style={muted}>/100</span>
              <span className="text-[13px] font-semibold" style={{ color: m.score >= SOURCING_MIN_SCORE ? '#047857' : '#b45309' }}>
                {m.score >= SOURCING_MIN_SCORE ? 'Correspond' : `Sous le seuil de ${SOURCING_MIN_SCORE}`}
              </span>
              {ownWeights(m, breakdown) && <OwnWeightsBadge />}
              {work && <WorkBadge work={work} />}
            </p>
          ) : <p className="text-[13px]" style={muted}>{work ? <WorkBadge work={work} /> : 'Pas encore noté.'}</p>}
          {reasonText && <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text)' }}>{reasonText}</p>}
          {/* Avant le détail : long, et complété après l'ouverture par les passages du CV, il déplacerait ces boutons. */}
          {m.source === 'pool' && reviewEnabled && <ReviewButtons m={m} busy={reviewing === m.id} onReview={status => void setReview(m, status)} />}
          {/* Toujours présent : son texte est annoncé quand il change. */}
          <p role="status" className={reread?.problem || reread?.done ? 'text-[13px]' : 'sr-only'} style={{ color: reread?.problem ? '#b45309' : '#047857' }}>{reread?.problem ?? reread?.done}</p>
          {m.score != null && (breakdown || criteriaDetail) && (
            // Remonté avec une autre notation : ses passages du CV sont relus.
            <ScoreExplanation key={`${keyOf(m)} ${reread?.runs ?? 0} ${m.reason}`} jobId={jobId} match={{ ...m, score: m.score }} breakdown={breakdown} criteriaBreakdown={criteriaDetail} enabled={passagesEnabled}
              // Offre partagée par la plateforme : ses CV de vivier ne sont pas notés (scoreViviersForJob).
              reread={m.source === 'vivier' && canEditCriteria ? { running: !!reread?.running, blocked: isRefreshing, start: () => void rereadCv(m) } : undefined} />
          )}
          {m.score != null && !breakdown && !criteriaDetail && (
            <p className="text-xs" style={muted}>
              {noDetailText(m)}{m.criteriaPending ? '' : m.source === 'pool' ? ' ; « Rafraîchir » le recalcule' : m.source === 'application' ? ' ; « Relancer le matching » le recalcule' : ''}.
            </p>
          )}
          {(m.recommendation || m.hunterName) && (
            <div className="flex flex-wrap gap-1.5">
              {m.recommendation && <span title={m.recommendation.matched.map(x => `${x.expertise} ×${x.count}`).join(', ')} className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(232,163,61,0.16)', color: '#8a6a1f' }}>★ Recommandé +{m.recommendation.points}</span>}
              {m.hunterName && <span title="Profil proposé par un chasseur de têtes" className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(20,184,166,0.14)', color: '#0f766e' }}>Proposé par {m.hunterName}</span>}
            </div>
          )}
          {criteria && m.score != null && m.source !== 'application' && isCriteriaSummary(m.reason) && (
            <CandidateCriteriaEditor key={keyOf(m)} jobId={jobId} candidateKey={candidateWeightsKey(m)} criteria={criteria} assistant={canEditCriteria} onScoring={onScoring} />
          )}
          {jobWeights && m.score != null && breakdown && breakdown.scale !== 'legacy' && (
            <CandidateWeightsPanel key={keyOf(m)} jobId={jobId} candidateKey={candidateWeightsKey(m)} scale={breakdown.scale}
              reference={weights[breakdown.scale]} own={candWeights[candidateWeightsKey(m)]?.[breakdown.scale] ?? null}
              onSaved={saveCandidateWeights(m, breakdown.scale)} />
          )}
          {(m.receivedAt || m.matchedAt || canRun(m)) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={muted}>
              {m.receivedAt && <span>{m.source === 'application' ? (m.hunterName ? 'Proposé le' : 'Reçue le') : 'Importé le'} <LocalTime iso={m.receivedAt} /></span>}
              {m.matchedAt && <span>Matching le <LocalTime iso={m.matchedAt} /></span>}
              {canRun(m) && runButton(m)}
            </div>
          )}
        </div>
        <div className="sticky bottom-0 p-4 flex flex-wrap gap-2" style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)' }}>
          {cv && <a href={cv} target="_blank" rel="noopener noreferrer" className={button} style={plain}><FileText className="h-4 w-4" aria-hidden />Voir le CV</a>}
          {profile && <a href={profile} target="_blank" rel="noopener noreferrer" className={button} style={plain}>Fiche candidat <ExternalLink className="h-3 w-3" aria-hidden /></a>}
          {!p.inFunnel && (
            <button type="button" onClick={() => toggle(p, m)} aria-pressed={isSelected(p)} className={`${button} flex-1 whitespace-nowrap`}
              style={isSelected(p) ? plain : { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
              {isSelected(p) ? <><Check className="h-4 w-4" aria-hidden />Sélectionné</> : 'Sélectionner'}
            </button>
          )}
        </div>
      </div>
    )
  }

  const width = 'max-w-[1400px] min-[90rem]:max-w-[1920px] px-4 sm:px-6 min-[90rem]:px-8'
  return (
    <div className={selected.size > 0 || justAdded ? 'pb-[88px]' : undefined} style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <RecruitmentHeader offer={offer} current="analyser" progress={progress} width={width} />

      <div className={`${width} mx-auto py-6`}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-80">
            {/* En style : les règles h1–h6 de globals.css l'emportent sur les classes de taille. */}
            <h2 style={{ color: 'var(--color-text)', fontSize: 20, fontWeight: 700, lineHeight: 1.3 }}>Analyse des candidats</h2>
            <p className="text-sm mt-1" style={muted}>L’IA note chaque candidat sur 100, d’après les expériences de son CV. Il correspond à partir de {SOURCING_MIN_SCORE}.</p>
            <p className="text-[13px] mt-1" style={muted}>
              Critères : <span style={{ color: 'var(--color-text)' }}>{criteria
                ? `${criteriaLabels.slice(0, 6).map(l => `${l.label}${l.required ? ' ★' : ''}`).join(', ')}${criteriaLabels.length > 6 ? ` et ${plural(criteriaLabels.length - 6, 'autre')}` : ''}${criteria.own ? ' (les vôtres)' : ''}`
                : ownScale ? 'barème par défaut, avec vos poids' : 'barème par défaut'}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setSettingsOpen(o => !o)} aria-expanded={settingsOpen} aria-controls="reglages-score" className={button} style={plain}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden />{settingsOpen ? 'Fermer les réglages' : 'Régler la notation'}
            </button>
            <button type="button" onClick={refresh} disabled={isRefreshing} className={button} style={plain}
              title="Recalcule les scores de la base candidats pour cette offre, puis note les nouveaux candidats et les CV de vos viviers. Une candidature se recalcule dans son détail (« Relancer le matching »).">
              {isRefreshing ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}Rafraîchir
            </button>
          </div>
        </div>
        {settings}

        <div className="mt-5">
          {flash && (
            <div role="status" className="mb-4 px-4 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'rgba(232,163,61,0.1)', color: '#8a6a1f' }}>
              {flash}
            </div>
          )}
          {workStatus && (
            <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px] flex items-start gap-2" style={{ background: 'rgba(59,130,246,0.08)', color: '#1d4ed8' }}>
              <Loader2 className="h-4 w-4 mt-px shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{workStatus}
            </p>
          )}
          {pendingCount > 0 && !judgingOn && !settingsOpen && (
            <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px]" style={{ background: 'rgba(180,83,9,0.08)', color: '#b45309' }}>
              {plural(pendingCount, 'candidat')} pas encore noté{pendingCount > 1 ? 's' : ''} sur vos critères.{' '}
              <button type="button" onClick={() => setSettingsOpen(true)} className="font-semibold underline cursor-pointer">Voir les réglages</button>
            </p>
          )}
          {jobWeights?.candidatesUnreadable && (
            <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px]" style={{ background: 'rgba(245,158,11,0.12)', color: '#b45309' }}>
              {'Les poids enregistrés pour certains candidats n’ont pas pu être lus : les poids de l’offre leur sont appliqués. Rechargez la page dans un instant.'}
            </p>
          )}

          {matches.length === 0 ? (
            <div className="text-center py-16 px-4 rounded-2xl" style={card}>
              <Brain className="h-10 w-10 mx-auto mb-3 opacity-30" style={muted} aria-hidden />
              <p style={muted}>Aucune correspondance pour l’instant.</p>
              <p className="text-xs mt-1" style={muted}>Ajoutez des CV aux viviers ou cliquez sur « Rafraîchir ».</p>
            </div>
          ) : (
            <>
              <div role="search" aria-label="Filtrer les candidats" className="mb-3 flex flex-col md:flex-row md:flex-wrap md:items-center gap-2.5">
                <div role="group" aria-label="Score" className="flex flex-wrap gap-1.5">
                  {scoreCounts.map(({ score, n }) => {
                    const on = filters.score === score
                    return (
                      <button key={score} type="button" aria-pressed={on} onClick={() => update({ score })}
                        className={`h-10 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${focusRing}`}
                        style={on ? { background: 'var(--color-text)', color: 'var(--color-surface)', border: '1px solid var(--color-text)' } : plain}>
                        {SCORE_OPTIONS[score]} <span className="tabular-nums font-normal" style={{ opacity: 0.75 }}>{n}</span>
                      </button>
                    )
                  })}
                </div>
                <label className="relative block md:flex-1 md:min-w-56 md:ml-auto md:max-w-sm">
                  <span className="sr-only">Rechercher un candidat</span>
                  <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={muted} />
                  <input type="search" value={filters.q} onChange={e => update({ q: e.target.value })}
                    placeholder="Nom, e-mail, ville, compétence…" className={`${field} w-full pl-9 font-normal text-sm`} style={fieldStyle} />
                </label>
                <select aria-label="Source des candidats" value={filters.source} onChange={e => update({ source: e.target.value as MatchSourceFilter })} className={field} style={fieldStyle}>
                  {types.map(t => <option key={t.source} value={t.source}>{t.label} ({t.n})</option>)}
                </select>
                {reviewEnabled && hasPool && (
                  <select aria-label="Revue des candidats de la base" value={filters.review} onChange={e => update({ review: e.target.value as MatchReviewFilter })} className={field} style={fieldStyle}>
                    <option value="all">Toutes les revues</option>
                    {reviewCounts.map(({ status, n }) => <option key={status} value={status}>{REVIEW_STATUS_LABEL[status]} ({n})</option>)}
                  </select>
                )}
              </div>
              {reviewEnabled && newFromAi > 0 && (
                <p className="flex items-center gap-1.5 text-[13px] mb-3" style={{ color: 'var(--color-text)' }}>
                  <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: '#c2410c' }} aria-hidden />
                  {newFromAi} nouveau{newFromAi > 1 ? 'x' : ''} candidat{newFromAi > 1 ? 's' : ''} proposé{newFromAi > 1 ? 's' : ''} par l’IA
                </p>
              )}
              {filtering && (
                <p className="mb-3 text-[13px] flex items-center gap-2 flex-wrap" style={muted}>
                  {plural(shown.length, 'candidat')} sur {people.length}
                  <button type="button" onClick={() => update(EMPTY_MATCHING_FILTERS)} className={`font-semibold underline cursor-pointer rounded-sm ${focusRing}`} style={{ color: 'var(--color-text)' }}>
                    Réinitialiser les filtres
                  </button>
                </p>
              )}
              {shown.length === 0 ? (
                <div className="text-center py-12 rounded-2xl" style={card}>
                  <p className="text-sm" style={muted}>Aucun candidat pour ces filtres.</p>
                </div>
              ) : (
                <ul aria-label="Candidats" className="rounded-2xl overflow-hidden [&>li:first-child]:border-t-0!" style={card}>
                  {shown.slice(0, limit).map(row)}
                </ul>
              )}
              {shown.length > limit && (
                <div className="flex justify-center mt-4">
                  <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)} className={button} style={plain}>
                    Afficher {plural(Math.min(PAGE_SIZE, shown.length - limit), 'candidat')} de plus
                    <span className="font-normal" style={muted}>({limit} sur {shown.length})</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        <StepFooter jobId={jobId} current="analyser" />
      </div>

      <Sheet open={opened !== null} onOpenChange={open => { if (!open) setOpenKey(null) }}>
        {opened && (
          // scroll-pb : hauteur de la barre collée en bas, sinon elle cache l'élément qui prend le focus au clavier.
          <SheetContent className="sm:w-[480px] scroll-pb-34 sm:scroll-pb-22" style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>{detail(opened)}</SheetContent>
        )}
      </Sheet>

      {(selected.size > 0 || justAdded) && (
        // Commence après le menu latéral de l'espace recruteur (--recruiter-sidebar-w, globals.css).
        <section aria-label="Sélection" className="fixed bottom-0 right-0 py-3 z-30" style={{ left: 'var(--recruiter-sidebar-w, 0px)', background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)' }}>
          <div className={`${width} mx-auto flex items-center justify-between gap-x-6 gap-y-2 flex-wrap`}>
            {selected.size > 0 ? (
              <>
                <p className="min-w-0 flex-1 text-sm truncate" style={muted}>
                  <b style={{ color: 'var(--color-text)' }}>{plural(selected.size, 'candidat')} sélectionné{selected.size > 1 ? 's' : ''}</b>
                  <span className="hidden sm:inline"> · {selectedMatches.map(m => m.name).join(', ')}</span>
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setSelected(new Set())} disabled={isAdding} className={button} style={plain}>Vider</button>
                  <button type="button" onClick={addToFunnel} disabled={isAdding} className={button} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
                    {isAdding ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Ajout…</> : <><UserPlus className="h-4 w-4" aria-hidden />Ajouter dans le funnel</>}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm" style={muted}>Ajout terminé.</p>
                <Link href={`/recruiter/pipeline/${jobId}`} className={button} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}><Kanban className="h-4 w-4" aria-hidden />Passer au funnel</Link>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
