'use client'

import { useEffect, useRef, useState, useTransition, type CSSProperties } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { BackLink } from '@/components/recruiter/back-link'
import {
  RefreshCw, Loader2, Brain, Users, FolderOpen, Send, Check, FileText,
  ExternalLink, UserPlus, CheckCircle2, Kanban, Clock, Target, Search, Sparkles, SlidersHorizontal,
} from 'lucide-react'
import { LocalTime } from '@/components/shared/local-time'
import { getMatchesAction, refreshPoolMatchingAction, refreshVivierMatchingAction, addToFunnelAction, runApplicationMatchingAction, setMatchReviewAction } from '../matching-actions'
import type { JobMatchResult } from '@/lib/matching-core'
import {
  EMPTY_MATCHING_FILTERS, filterMatches, isFilteringMatches, matchingFiltersFromSearchParams, withMatchingFilters,
  type MatchingFilters, type MatchReviewFilter, type MatchScoreFilter, type MatchSourceFilter,
} from '@/lib/matching-filters'
import { REVIEW_STATUSES, REVIEW_STATUS_LABEL, type ReviewStatus } from '@/lib/match-review'
import { initialUrlListSync, noteListWrite, syncFromUrl } from '@/lib/url-list-state'
import { scoreBreakdown, type ScoreBreakdown } from '@/lib/score-breakdown'
import { candidateWeightsKey, mergeOverride, withOverride, type RecruiterWeights, type ScaleWeights, type WeightsOverride } from '@/lib/scoring-weights'
import type { ActiveScale } from '@/lib/match-scoring'
import { ScoreDetail, ScoringGuide, ScoreCriteriaList, criterionTone } from './score-detail'
import { JobHeaderGrid, JobTabs } from '@/components/recruiter/job-tabs'
import { JobInfoButton } from '@/components/recruiter/job-info-button'
import { ScoringWeightsButton } from '../scoring-weights-dialog'
import { CandidateWeightsPanel, JobWeightsPanel } from '../weights-override-panel'
import { CandidateCriteriaEditor, CriteriaPanel, CriteriaScoreDetail, type MatchingCriteria } from './criteria-detail'
import { rowCriteria } from '@/lib/criteria-view'
import { criteriaBreakdown, isCriteriaSummary, reasonWithoutCriteria } from '@/lib/criteria-scoring'
import type { OfferCriteriaSet } from '@/lib/offer-criteria'
import { SOURCING_MIN_SCORE } from '@/lib/sourcing-rules'
import { POLL_MS, nextWatch, startWatch, type ScoringWatch } from '@/lib/matching-progress'

const PAGE_SIZE = 25

// Barre de filtres : mêmes champs que « Mes offres » du tableau de bord (jobs-list-client.tsx).
const muted: CSSProperties = { color: 'var(--color-text-muted)' }

/** Notations en cours sur une ligne : libellé complet (cartes, panneau du candidat) et court (colonne Score du tableau). */
const WORK_LABELS = {
  matching: ['Matching en cours…', 'En cours…'],
  recalcul: ['Recalcul en cours…', 'Recalcul…'],
  renotation: ['Renotation en cours…', 'Renotation…'],
  mine: ['Notation sur vos critères…', 'Notation…'],
} as const
type Work = keyof typeof WORK_LABELS

/** Notation en cours pour une ligne ; `pill` : pastille des cartes ; `short` : libellé court, complet au survol. */
function WorkBadge({ work, pill = false, short = false }: { work: Work; pill?: boolean; short?: boolean }) {
  const [label, brief] = WORK_LABELS[work]
  return (
    <span title={short ? label : undefined} className={`inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold ${pill ? 'px-2 py-0.5 rounded-full' : ''}`}
      style={{ color: '#1d4ed8', background: pill ? 'rgba(59,130,246,0.12)' : undefined }}>
      <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />{short ? brief : label}
    </span>
  )
}
const field = 'h-11 sm:h-10 px-3 rounded-xl text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--color-text)'
const fieldStyle: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }
const SCORE_OPTIONS: Record<MatchScoreFilter, string> = {
  all: 'Tous les scores', match: 'Correspond (65 et plus)', below: 'Moins de 65', pending: 'Non analysés',
}

function scoreColor(s: number) {
  return s >= 85 ? '#10b981' : s >= 70 ? '#3b82f6' : s >= 55 ? '#f59e0b' : '#ef4444'
}

// Trois types : candidature reçue, base candidats de la plateforme, viviers de l'organisation (« Vivier de <nom> » de celui qui a importé le CV, ADR 0066).
const SOURCE_LABEL: Record<JobMatchResult['source'], { label: string; icon: typeof Users; color: string }> = {
  pool: { label: 'Base candidats', icon: Users, color: '#3b82f6' },
  vivier: { label: 'Vivier', icon: FolderOpen, color: '#E8A33D' },
  application: { label: 'Candidature', icon: Send, color: '#10b981' },
}

const sourceLabel = (m: JobMatchResult) => m.source === 'vivier' && m.vivierOwner ? `Vivier de ${m.vivierOwner}` : SOURCE_LABEL[m.source].label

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
const REVIEW_OPTIONS: Record<MatchReviewFilter, string> = { all: 'Toutes les revues', ...REVIEW_STATUS_LABEL }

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

function profileHref(m: JobMatchResult): string | null {
  if (m.source === 'application') return m.applicationId ? `/recruiter/candidates/${m.applicationId}` : null
  if (m.source === 'pool') return m.candidateId ? `/recruiter/candidate-preview/pool/${m.candidateId}` : null
  return `/recruiter/candidate-preview/vivier/${m.id}`
}

/** `now` : heure du rendu par le serveur (ISO), avancée à chaque actualisation de la liste. */
export function MatchingClient({
  jobId, jobTitle, jobMeta, jobSkills, initialMatches, tabCounts, weights, weightsUnreadable, globalWeights, jobWeights, criteria, criteriaStart, canEditCriteria, now, reviewEnabled,
}: {
  jobId: string; jobTitle: string
  /** Revue des correspondances de la base activée (ADR 0047, AI_AUTO_MATCHING_ENABLED). */
  reviewEnabled: boolean
  /** Poids du recruteur pour cette offre : les scores reçus en tiennent déjà compte, le détail de chaque score aussi. */
  weights: RecruiterWeights; weightsUnreadable: boolean
  /** Poids globaux du recruteur (bouton du bandeau). */
  globalWeights: RecruiterWeights
  /**
   * Poids propres à l'offre (matching) et à ses candidats (par clé candidateWeightsKey), ADR 0049 ; absent : réglages par
   * offre et par candidat non activés (collection non configurée).
   */
  jobWeights?: { weights: ScaleWeights | null; unreadable: boolean; candidates: Record<string, WeightsOverride>; candidatesUnreadable: boolean }
  /** « Paris · CDI · Publiée le 3 nov. 2026 », et compétences de l'offre : rappel de l'offre sur grand écran. */
  jobMeta: string; jobSkills: string[]
  initialMatches: JobMatchResult[]; now: string
  /** Pastilles des onglets Funnel et Réponse client (absentes si illisibles). */
  tabCounts?: { funnel: number; client: number }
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
  // Poids propres aux candidats : mis à jour sur place à l'enregistrement, puis la liste est relue (scores recalculés par le serveur).
  const [candWeights, setCandWeights] = useState(() => jobWeights?.candidates ?? {})
  const rowWeights = (m: JobMatchResult) => withOverride(weights, candWeights[candidateWeightsKey(m)])
  /** Détail d'un score noté sur les critères de l'offre ; null pour un score du barème ou noté sur d'autres critères. */
  const criteriaDetailOf = (m: JobMatchResult) => (criteria && m.score != null ? criteriaBreakdown(m.reason, rowCriteria(criteria, m)) : null)
  /** Pourquoi un score noté sur critères n'a pas de détail : en attente d'un jugement sur mes libellés, ou noté sur d'autres. */
  const noDetailText = (m: JobMatchResult) => (m.criteriaPending
    ? 'Notation sur vos critères en cours : score de l’offre affiché en attendant'
    : m.criteriaStale ? 'Score calculé sur les anciens critères de l’offre, renotation en cours ou interrompue'
      : `Détail du score indisponible : score calculé ${isCriteriaSummary(m.reason) ? 'sur d’autres critères de l’offre' : 'avant la notation par critères'}`)
  const pendingCount = matches.filter(m => m.criteriaPending).length
  const staleCount = matches.filter(m => m.criteriaStale).length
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
  const [page, setPage] = useState(1)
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
      setPage(1)
    }
  }
  const update = (patch: Partial<MatchingFilters>) => {
    const next = { ...filters, ...patch }
    setFilters(next)
    setPage(1)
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
  // Grand écran : candidat affiché dans le panneau de droite (clic sur sa ligne) ; par défaut, le premier de la page.
  const [focusKey, setFocusKey] = useState<string | null>(null)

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

  /** Notation en cours pour cette ligne, sinon null. */
  const workOf = (m: JobMatchResult): Work | null =>
    analysing(m) || (m.applicationId && running.has(m.applicationId)) ? 'matching'
      : isRefreshing && m.source === 'pool' ? 'recalcul'
        : rescoringOn && m.criteriaStale ? 'renotation'
          : judgingOn && m.criteriaPending ? 'mine'
            : null
  const refreshingCount = isRefreshing ? matches.filter(m => m.source === 'pool').length : 0
  const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`
  const workStatus = [
    isRefreshing && `Recalcul des scores en cours (${plural(refreshingCount, 'candidat')} de la base, marqués dans la liste) ; les nouveaux candidats apparaîtront à la fin, dans quelques minutes.`,
    rescoringOn && `Renotation sur les nouveaux critères de l’offre en cours : ${plural(staleCount, 'candidat')}, marqués dans la liste.`,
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
  const reviewCounts = REVIEW_STATUSES.map(status => ({ status, n: matches.filter(m => m.source === 'pool' && (m.review ?? 'nouveau') === status).length }))
  const hasPool = matches.some(m => m.source === 'pool')
  const newFromAi = matches.filter(m => m.source === 'pool' && m.origin === 'auto' && (m.review ?? 'nouveau') === 'nouveau').length

  const shown = filterMatches(matches, filters)
  const filtering = isFilteringMatches(filters)
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageItems = shown.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const types: { source: MatchSourceFilter; label: string; n: number }[] = [
    { source: 'all', label: 'Tous', n: matches.length },
    { source: 'application', label: 'Candidatures', n: matches.filter(m => m.source === 'application').length },
    { source: 'pool', label: 'Base candidats', n: matches.filter(m => m.source === 'pool').length },
    { source: 'vivier', label: 'Vivier', n: matches.filter(m => m.source === 'vivier').length },
  ]

  function toggle(m: JobMatchResult) {
    if (m.alreadyInFunnel) return
    setSelected(prev => {
      const s = new Set(prev)
      s.has(m.id) ? s.delete(m.id) : s.add(m.id)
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
        let added: { matched?: number; error?: string } = {}
        if (rescored.matched || !rescored.error) added = await refreshPoolMatchingAction(jobId, 'new')
        const viviers = await refreshVivierMatchingAction(jobId)
        const s = (n: number) => (n > 1 ? 's' : '')
        const done = [
          rescored.matched ? `${rescored.matched} score${s(rescored.matched)} recalculé${s(rescored.matched)}` : '',
          added.matched ? `${added.matched} nouveau${added.matched > 1 ? 'x' : ''} candidat${s(added.matched)} noté${s(added.matched)}` : '',
          viviers.done ?? '',
        ].filter(Boolean).join(', ')
        setFlash([done && `${done}.`, rescored.error, added.error, viviers.error].filter(Boolean).join(' ') || null)
        setMatches(await getMatchesAction(jobId))
        setPage(1)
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
  const focused = pageItems.find(m => keyOf(m) === focusKey) ?? pageItems[0] ?? null
  const focusedWork = focused && workOf(focused)
  const scoreCounts = (['match', 'below', 'pending'] as const).map(score => ({ score, n: filterMatches(matches, { ...filters, score }).length }))
  // Histogramme des scores (tranches de 10) du rail : où se situe le seuil de 65 pour cette offre.
  const histogram = Array.from({ length: 10 }, (_, i) => matches.filter(m => m.score !== null && Math.min(9, Math.floor(m.score / 10)) === i).length)
  const histogramPeak = Math.max(1, ...histogram)
  const selectedMatches = matches.filter(m => selected.has(m.id))

  // ── Grand écran (dès 1440 px, demande du 2026-11-06) : rail de filtres à gauche, tableau au centre, panneau du
  // candidat et sélection à droite (colonne « Pourquoi » dès 1800 px ; avant, la raison est dans le panneau). En dessous,
  // les cartes et la barre du bas d'avant.
  const railCard = 'rounded-2xl p-3.5'
  const railCardStyle: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
  const railHeading = 'font-semibold uppercase mb-2'
  const railHeadingStyle: CSSProperties = { ...muted, fontSize: 11, letterSpacing: '0.06em', lineHeight: 1.4 }
  const railItem = (on: boolean) => `w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border-0 text-left text-[13px] cursor-pointer focus-visible:outline-2 focus-visible:outline-(--color-text) ${on ? 'font-semibold' : 'bg-transparent hover:bg-[color-mix(in_srgb,var(--color-text)_4%,transparent)]'}`
  const railItemStyle = (on: boolean): CSSProperties => on ? { background: 'color-mix(in srgb, var(--color-primary) 12%, transparent)', color: 'var(--color-text)' } : { color: 'var(--color-text)' }

  const rail = (
    <aside aria-label="Filtres" className="hidden min-[90rem]:flex flex-col gap-3 sticky top-[84px]">
      <label className="relative block">
        <span className="sr-only">Rechercher un candidat</span>
        <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={muted} />
        <input type="search" value={filters.q} onChange={e => update({ q: e.target.value })}
          placeholder="Nom, e-mail, ville, compétence…" className={`${field} w-full pl-9 font-normal text-sm`} style={fieldStyle} />
      </label>
      <div className={railCard} style={railCardStyle}>
        <h2 className={railHeading} style={railHeadingStyle}>Type</h2>
        <div role="group" aria-label="Type de candidat" className="flex flex-col gap-0.5">
          {types.map(t => {
            const on = filters.source === t.source
            return (
              <button key={t.source} type="button" aria-pressed={on} onClick={() => update({ source: t.source })} className={railItem(on)} style={railItemStyle(on)}>
                <span>{t.source === 'vivier' ? 'Votre vivier' : t.label}</span><span className="text-xs tabular-nums" style={muted}>{t.n}</span>
              </button>
            )
          })}
        </div>
      </div>
      <div className={railCard} style={railCardStyle}>
        <h2 className={railHeading} style={railHeadingStyle}>Score</h2>
        <div aria-hidden className="flex items-end gap-0.75 h-11 mt-1">
          {histogram.map((n, i) => (
            <span key={i} className="flex-1 rounded-[2px]" style={{
              height: `${Math.max(4, (n / histogramPeak) * 100)}%`,
              background: i * 10 >= SOURCING_MIN_SCORE - 5 ? 'var(--color-primary)' : 'color-mix(in srgb, var(--color-text) 12%, transparent)',
            }} />
          ))}
        </div>
        <div aria-hidden className="flex justify-between text-[10.5px] mt-1 mb-2" style={muted}><span>0</span><span>{SOURCING_MIN_SCORE}</span><span>100</span></div>
        <div role="group" aria-label="Score" className="flex flex-col gap-0.5">
          {scoreCounts.map(({ score, n }) => {
            const on = filters.score === score
            return (
              <button key={score} type="button" aria-pressed={on} onClick={() => update({ score: on ? 'all' : score })} className={railItem(on)} style={railItemStyle(on)}>
                <span>{SCORE_OPTIONS[score]}</span><span className="text-xs tabular-nums" style={muted}>{n}</span>
              </button>
            )
          })}
        </div>
      </div>
      {reviewEnabled && hasPool && (
        <div className={railCard} style={railCardStyle}>
          <h2 className={railHeading} style={railHeadingStyle}>Revue · base candidats</h2>
          {newFromAi > 0 && (
            <p className="flex items-center gap-1.5 text-xs mb-2" style={{ color: 'var(--color-text)' }}>
              <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: '#c2410c' }} aria-hidden />
              {newFromAi} nouveau{newFromAi > 1 ? 'x' : ''} candidat{newFromAi > 1 ? 's' : ''} proposé{newFromAi > 1 ? 's' : ''} par l’IA
            </p>
          )}
          <div role="group" aria-label="Revue" className="flex flex-col gap-0.5">
            {reviewCounts.map(({ status, n }) => {
              const on = filters.review === status
              return (
                <button key={status} type="button" aria-pressed={on} onClick={() => update({ review: on ? 'all' : status })} className={railItem(on)} style={railItemStyle(on)}>
                  <span>{REVIEW_STATUS_LABEL[status]}</span><span className="text-xs tabular-nums" style={muted}>{n}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
      {jobSkills.length > 0 && (
        <div className={railCard} style={railCardStyle}>
          <h2 className={railHeading} style={railHeadingStyle}>L’offre en bref</h2>
          <ul className="flex flex-wrap gap-1.5">
            {jobSkills.slice(0, 8).map(skill => (
              <li key={skill} className="text-[11.5px] rounded-md px-2 py-0.5" style={{ background: 'color-mix(in srgb, var(--color-text) 5%, transparent)', color: 'var(--color-text)' }}>{skill}</li>
            ))}
            {jobSkills.length > 8 && <li className="text-[11.5px] px-1 py-0.5" style={muted}>+{jobSkills.length - 8}</li>}
          </ul>
          <a href={`/jobs/${jobId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 mt-2.5 text-xs font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
            Voir l’offre <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        </div>
      )}
      {/* Offre notée sur ses critères : le guide du barème ne la décrit pas (ses critères sont dans la colonne de droite). */}
      {!criteria && <ScoringGuide className="" weights={weights} />}
    </aside>
  )

  const table = (
    <div className="hidden min-[90rem]:block rounded-2xl overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      <table className="w-full border-collapse table-fixed">
        <caption className="sr-only">Correspondances : cliquez une ligne pour afficher le détail du candidat</caption>
        <thead>
          <tr className="text-left text-[11.5px]" style={{ ...muted, background: 'color-mix(in srgb, var(--color-text) 2%, transparent)', borderBottom: '1px solid var(--color-border)' }}>
            <th scope="col" className="w-[52px] py-2 pl-4 font-semibold"><span className="sr-only">Sélection</span></th>
            <th scope="col" className="py-2 px-3 font-semibold">Candidat</th>
            <th scope="col" className="w-[140px] min-[112.5rem]:w-[150px] py-2 px-3 font-semibold">Type</th>
            <th scope="col" className="w-[124px] py-2 px-3 font-semibold">Score</th>
            <th scope="col" className="w-[118px] py-2 px-3 font-semibold" title="Critères du barème : matching ou score final">Critères</th>
            <th scope="col" className="hidden min-[112.5rem]:table-cell py-2 px-3 font-semibold">Pourquoi</th>
            <th scope="col" className="w-[64px] py-2 pr-4 font-semibold"><span className="sr-only">CV</span></th>
          </tr>
        </thead>
        <tbody>
          {pageItems.map(m => {
            const src = SOURCE_LABEL[m.source]
            const isSelected = selected.has(m.id)
            const isFocused = focused !== null && keyOf(focused) === keyOf(m)
            const cv = cvHref(m)
            const breakdown = m.score != null ? scoreBreakdown(m.reason, rowWeights(m)) : null
            const work = workOf(m)
            const reasonText = reasonOf(m, breakdown ?? criteriaDetailOf(m))
            return (
              <tr key={keyOf(m)} onClick={() => setFocusKey(keyOf(m))} aria-selected={isFocused}
                className="cursor-pointer transition-colors hover:bg-[color-mix(in_srgb,var(--color-text)_2.5%,transparent)]"
                style={{
                  borderTop: '1px solid var(--color-border)',
                  background: isFocused ? 'color-mix(in srgb, var(--color-primary) 7%, transparent)' : undefined,
                  boxShadow: isFocused ? 'inset 3px 0 0 var(--color-primary)' : undefined,
                  // Écartée par le recruteur : gardée dans la liste (le statut se change ici), en retrait.
                  opacity: m.source === 'pool' && m.review === 'ecarte' ? 0.6 : undefined,
                }}>
                <td className="py-2.5 pl-4">
                  {m.alreadyInFunnel ? (
                    <span title="Déjà dans le funnel" className="inline-flex"><CheckCircle2 className="h-4 w-4" style={{ color: '#10b981' }} aria-label="Déjà dans le funnel" /></span>
                  ) : (
                    <button type="button" role="checkbox" aria-checked={isSelected} aria-label={`Sélectionner ${m.name}`}
                      onClick={e => { e.stopPropagation(); toggle(m) }}
                      className="w-5 h-5 rounded-md flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)"
                      style={{ background: isSelected ? 'var(--color-primary)' : 'transparent', border: `1.5px solid ${isSelected ? 'var(--color-primary)' : 'var(--color-border)'}` }}>
                      {isSelected && <Check className="h-3 w-3 text-white" aria-hidden />}
                    </button>
                  )}
                </td>
                <td className="py-2.5 px-3 min-w-0" style={{ opacity: m.alreadyInFunnel ? 0.6 : 1 }}>
                  <button type="button" onClick={e => { e.stopPropagation(); setFocusKey(keyOf(m)) }}
                    className="block max-w-full truncate text-left text-[13.5px] font-semibold bg-transparent border-0 p-0 cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)"
                    style={{ color: 'var(--color-text)' }}>{m.name}</button>
                  {m.email && <p className="text-[11.5px] truncate" style={muted}>{m.email}</p>}
                </td>
                <td className="py-2.5 px-3">
                  <span className="inline-flex items-center gap-1 max-w-full text-[10.5px] font-bold px-2 py-0.5 rounded-full truncate" style={{ background: `${src.color}18`, color: src.color }} title={sourceLabel(m)}>
                    <src.icon className="h-2.5 w-2.5 shrink-0" aria-hidden /><span className="truncate">{sourceLabel(m)}</span>
                  </span>
                  {m.source === 'pool' && <span className="flex flex-wrap gap-1 mt-1"><ReviewChips m={m} reviewEnabled={reviewEnabled} /></span>}
                </td>
                <td className="py-2.5 px-3">
                  {m.score != null ? (
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                      <b className="w-6 text-[15px] tabular-nums" style={{ color: 'var(--color-text)' }}>{m.score}</b>
                      <span aria-hidden className="w-14 h-1.5 rounded-full overflow-hidden" style={{ background: 'color-mix(in srgb, var(--color-text) 8%, transparent)' }}>
                        <span className="block h-full rounded-full" style={{ width: `${m.score}%`, background: scoreColor(m.score) }} />
                      </span>
                      {ownWeights(m, breakdown) && <OwnWeightsBadge />}
                      {work && <WorkBadge work={work} short />}
                    </span>
                  ) : work ? (
                    <WorkBadge work={work} short />
                  ) : (
                    <span className="text-[11px] font-semibold" style={muted}>Non analysé</span>
                  )}
                </td>
                <td className="py-2.5 px-3">
                  {breakdown ? (
                    <span className="flex w-full gap-0.5" title={breakdown.parts.map(p => `${p.label} : ${p.percent} %`).join(' · ')}>
                      {breakdown.parts.map(p => <span key={p.key} aria-hidden className="flex-1 max-w-4 h-2 rounded-[2px]" style={{ background: criterionTone(p.percent) }} />)}
                      <span className="sr-only">{breakdown.parts.map(p => `${p.label} ${p.percent} %`).join(', ')}</span>
                    </span>
                  ) : <span className="text-[11px]" style={muted}>—</span>}
                </td>
                <td className="hidden min-[112.5rem]:table-cell py-2.5 px-3">
                  <p className="text-xs truncate" style={{ color: 'var(--color-text)' }} title={reasonText}>{reasonText || '—'}</p>
                </td>
                <td className="py-2.5 pr-4 text-right">
                  {cv && (
                    <a href={cv} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                      className="inline-flex items-center gap-1 text-xs font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
                      CV <ExternalLink className="h-3 w-3" aria-hidden /><span className="sr-only"> de {m.name}</span>
                    </a>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  const focusedBreakdown = focused && focused.score != null ? scoreBreakdown(focused.reason, rowWeights(focused)) : null
  const focusedCriteria = focused && !focusedBreakdown ? criteriaDetailOf(focused) : null
  const focusedProfile = focused ? profileHref(focused) : null
  const focusedCv = focused ? cvHref(focused) : null
  const panelButton = 'h-10 px-3 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold no-underline transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
  const panel = (
    <aside aria-label="Candidat et sélection" className="hidden min-[90rem]:flex flex-col gap-3 sticky top-[84px]">
      <CriteriaPanel jobId={jobId} criteria={criteria} start={criteriaStart} canEdit={canEditCriteria} pending={pendingCount} onScoring={onScoring} />
      {!criteria && jobWeights && <JobWeightsPanel jobId={jobId} global={globalWeights.matching} job={jobWeights.weights} unreadable={jobWeights.unreadable} />}
      {focused && (
        <section aria-label={`Détail de ${focused.name}`} className="rounded-[20px] p-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-bold truncate" style={{ color: 'var(--color-text)', fontSize: 17, lineHeight: 1.35 }}>{focused.name}</h2>
              {focused.email && <p className="text-xs truncate" style={muted}>{focused.email}</p>}
            </div>
            <span className="shrink-0 inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${SOURCE_LABEL[focused.source].color}18`, color: SOURCE_LABEL[focused.source].color }}>
              {sourceLabel(focused)}
            </span>
          </div>
          {focused.score != null ? (
            <p className="flex items-baseline gap-2 mt-3 mb-3">
              <span className="font-bold tabular-nums" style={{ color: 'var(--color-text)', fontSize: 32, lineHeight: 1, letterSpacing: '-0.02em' }}>{focused.score}</span>
              <span className="text-sm" style={muted}>/100</span>
              <span className="text-xs font-semibold" style={{ color: focused.score >= SOURCING_MIN_SCORE ? '#047857' : '#b45309' }}>
                {focused.score >= SOURCING_MIN_SCORE ? 'Correspond' : `Sous le seuil de ${SOURCING_MIN_SCORE}`}
              </span>
              {ownWeights(focused, focusedBreakdown) && <OwnWeightsBadge />}
              {focusedWork && <WorkBadge work={focusedWork} />}
            </p>
          ) : (
            <p className="text-[13px] mt-3 mb-3" style={muted}>{focusedWork ? <WorkBadge work={focusedWork} /> : 'Pas encore analysé.'}</p>
          )}
          {focused.score != null && focusedBreakdown && <ScoreCriteriaList breakdown={focusedBreakdown} match={{ ...focused, score: focused.score }} />}
          {focused.score != null && focusedCriteria && <CriteriaScoreDetail breakdown={focusedCriteria} match={{ ...focused, score: focused.score }} variant="list" />}
          {criteria && focused.score != null && focused.source !== 'application' && isCriteriaSummary(focused.reason) && (
            <CandidateCriteriaEditor key={keyOf(focused)} jobId={jobId} candidateKey={candidateWeightsKey(focused)} criteria={criteria} assistant={canEditCriteria} onScoring={onScoring} />
          )}
          {jobWeights && focused.score != null && focusedBreakdown && focusedBreakdown.scale !== 'legacy' && (
            <CandidateWeightsPanel key={keyOf(focused)} className="mt-3" jobId={jobId} candidateKey={candidateWeightsKey(focused)} scale={focusedBreakdown.scale}
              reference={weights[focusedBreakdown.scale]} own={candWeights[candidateWeightsKey(focused)]?.[focusedBreakdown.scale] ?? null}
              onSaved={saveCandidateWeights(focused, focusedBreakdown.scale)} />
          )}
          {focused.score != null && !focusedBreakdown && !focusedCriteria && (
            <p className="text-[11.5px]" style={muted}>
              {noDetailText(focused)}{!focused.criteriaPending && isCriteriaSummary(focused.reason) ? ' ; « Rafraîchir » le recalcule' : ''}.
            </p>
          )}
          {reasonOf(focused, focusedBreakdown ?? focusedCriteria) && (
            <p className="text-[12.5px] leading-relaxed mt-3 pt-3" style={{ color: 'var(--color-text)', borderTop: '1px solid var(--color-border)' }}>
              {reasonOf(focused, focusedBreakdown ?? focusedCriteria)}
            </p>
          )}
          {(focused.recommendation || focused.hunterName) && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {focused.recommendation && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(232,163,61,0.16)', color: '#8a6a1f' }}>★ Recommandé +{focused.recommendation.points}</span>}
              {focused.hunterName && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(20,184,166,0.14)', color: '#0d9488' }}>Proposé par {focused.hunterName}</span>}
            </div>
          )}
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] mt-3" style={muted}>
            {focused.receivedAt && <span>{focused.source === 'application' ? 'Reçue le' : 'Importé le'} <LocalTime iso={focused.receivedAt} /></span>}
            {focused.matchedAt && <span>Matching le <LocalTime iso={focused.matchedAt} /></span>}
          </p>
          {focused.source === 'pool' && (
            <div className="flex flex-wrap gap-1.5 mt-3"><ReviewChips m={focused} reviewEnabled={reviewEnabled} /></div>
          )}
          {focused.source === 'pool' && reviewEnabled && (
            <ReviewButtons m={focused} busy={reviewing === focused.id} onReview={status => void setReview(focused, status)} className="mt-3" />
          )}
          {focused.source === 'application' && focused.applicationId && !analysing(focused) && (
            <button type="button" disabled={running.has(focused.applicationId)} onClick={() => void runMatching(focused)}
              className="mt-2 inline-flex items-center gap-1 text-xs font-bold underline bg-transparent border-0 p-0 cursor-pointer disabled:opacity-50" style={{ color: 'var(--color-primary)' }}>
              <Brain className="h-3 w-3" aria-hidden />{running.has(focused.applicationId) ? 'Matching en cours…' : focused.matchedAt ? 'Relancer le matching' : 'Lancer le matching'}
            </button>
          )}
          {(focusedCv || focusedProfile) && (
            <div className="grid grid-cols-2 gap-2 mt-4">
              {focusedCv && <a href={focusedCv} target="_blank" rel="noopener noreferrer" className={panelButton} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}><FileText className="h-3.5 w-3.5" aria-hidden />Voir le CV</a>}
              {focusedProfile && <a href={focusedProfile} target="_blank" rel="noopener noreferrer" className={panelButton} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>Fiche candidat <ExternalLink className="h-3 w-3" aria-hidden /></a>}
            </div>
          )}
        </section>
      )}
      {/* Sélection : à la place de la barre fixe du bas, qui masquait les dernières lignes. */}
      <section aria-label="Sélection" className="rounded-[20px] p-4" style={{ background: 'var(--hero-bg)', color: 'var(--hero-fg)', border: '1px solid var(--hero-line)' }}>
        {selected.size > 0 ? (
          <>
            <p className="text-sm"><b className="text-xl tabular-nums" style={{ color: 'var(--hero-accent)' }}>{selected.size}</b> candidat{selected.size > 1 ? 's' : ''} sélectionné{selected.size > 1 ? 's' : ''}</p>
            <p className="text-xs mt-1 truncate" style={{ color: 'var(--hero-fg-muted)' }}>{selectedMatches.map(m => m.name).join(', ')}</p>
            <div className="flex gap-2 mt-3">
              <button type="button" onClick={addToFunnel} disabled={isAdding}
                className={`${panelButton} flex-1 border-0 cursor-pointer disabled:opacity-50`} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
                {isAdding ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Ajout…</> : <><UserPlus className="h-4 w-4" aria-hidden /> Ajouter dans le funnel</>}
              </button>
              <button type="button" onClick={() => setSelected(new Set())} className={`${panelButton} bg-transparent cursor-pointer`} style={{ border: '1px solid var(--hero-line)', color: 'var(--hero-fg)' }}>Vider</button>
            </div>
          </>
        ) : justAdded ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm">Ajout terminé.</p>
            <Link href={`/recruiter/pipeline/${jobId}`} className={panelButton} style={{ background: '#10b981', color: 'white' }}><Kanban className="h-4 w-4" aria-hidden /> Passer au funnel</Link>
          </div>
        ) : (
          <p className="text-[13px]" style={{ color: 'var(--hero-fg-muted)' }}>Cochez des candidats dans la liste pour les ajouter au funnel de l’offre.</p>
        )}
      </section>
    </aside>
  )

  return (
    <div className={selected.size > 0 || justAdded ? 'pb-[88px] min-[90rem]:pb-0' : undefined} style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className="sticky top-0 z-20 min-[90rem]:static" style={{ background: 'var(--hero-bg)', borderBottom: '1px solid var(--hero-line)' }}>
        <div className="max-w-[1000px] min-[90rem]:max-w-[1920px] mx-auto px-6 min-[90rem]:px-8 pt-6 min-[90rem]:pt-4">
          <JobHeaderGrid
            back={<BackLink fallbackHref={`/recruiter/offres/${jobId}`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold mb-3 min-[90rem]:mb-1.5 no-underline transition-opacity hover:opacity-80"
              style={{ color: 'var(--hero-fg-muted)' }} />}
            main={<>
              <h1 className="sr-only">{jobTitle}</h1>
              <div className="flex items-center gap-2 flex-wrap lg:justify-end">
                <JobInfoButton view="Matching IA" title={jobTitle} meta={jobMeta} />
                <button type="button" onClick={refresh} disabled={isRefreshing}
                  title="Recalcule les scores de la base candidats pour cette offre, puis note les nouveaux candidats. Une candidature se recalcule sur sa carte (« Relancer »)."
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
                  style={{ background: 'var(--hero-control)', color: 'var(--hero-fg)', border: '1px solid var(--hero-line)' }}>
                  {isRefreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
                  Rafraîchir
                </button>
                {/* Poids du barème : sans effet sur une offre notée sur ses critères. */}
                {!criteria && (
                  <ScoringWeightsButton scale="matching" weights={globalWeights.matching} unreadable={weightsUnreadable}
                    label={jobWeights ? 'Pondération globale' : 'Pondération'} />
                )}
                <Link href={`/recruiter/pipeline/${jobId}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold no-underline transition-opacity hover:opacity-85"
                  style={{ background: '#10b981', color: 'white', boxShadow: '0 6px 16px -6px rgba(16,185,129,0.6)' }}>
                  <Kanban className="h-3.5 w-3.5" /> Passer au funnel
                </Link>
              </div>
            </>}
            tabs={<JobTabs jobId={jobId} current="matching" counts={tabCounts} />} />
        </div>
      </div>

      <div className="max-w-[1000px] min-[90rem]:max-w-[1920px] mx-auto px-6 min-[90rem]:px-8 py-8 min-[90rem]:py-5 min-[90rem]:grid min-[90rem]:grid-cols-[240px_minmax(0,1fr)_320px] min-[112.5rem]:grid-cols-[264px_minmax(0,1fr)_360px] min-[90rem]:gap-5 min-[90rem]:items-start">
        {rail}
        <div className="min-w-0">
        <div className="min-[90rem]:hidden">
          <p className="text-sm mb-3" style={{ color: 'var(--color-text-muted)' }}>
            L&apos;IA a comparé cette offre aux candidatures reçues, à la base de candidats et aux viviers de votre organisation (celui de l&apos;offre et les viviers généraux). Sélectionnez qui vous intéresse puis lancez (ou relancez) le screening.
          </p>
          <CriteriaPanel className="mb-4" jobId={jobId} criteria={criteria} start={criteriaStart} canEdit={canEditCriteria} pending={pendingCount} onScoring={onScoring} />
          {!criteria && (
            <>
              {jobWeights && (
                <JobWeightsPanel className="mb-4" jobId={jobId} global={globalWeights.matching} job={jobWeights.weights} unreadable={jobWeights.unreadable} />
              )}
              <ScoringGuide weights={weights} />
            </>
          )}
        </div>

        {flash && (
          <div role="status" className="mb-4 px-4 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'rgba(232,163,61,0.1)', color: '#b8862f' }}>
            {flash}
          </div>
        )}
        {workStatus && (
          <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px] flex items-start gap-2" style={{ background: 'rgba(59,130,246,0.08)', color: '#1d4ed8' }}>
            <Loader2 className="h-4 w-4 mt-px shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{workStatus}
          </p>
        )}
        {jobWeights?.candidatesUnreadable && (
          <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px]" style={{ background: 'rgba(245,158,11,0.12)', color: '#b45309' }}>
            {'Les poids enregistrés pour certains candidats n’ont pas pu être lus\u00a0: les poids de l’offre leur sont appliqués. Rechargez la page dans un instant.'}
          </p>
        )}

        {matches.length === 0 ? (
          <div className="text-center py-16 rounded-2xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <Brain className="h-10 w-10 mx-auto mb-3 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
            <p style={{ color: 'var(--color-text-muted)' }}>Aucune correspondance pour l&apos;instant.</p>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>Ajoutez des CV aux viviers ou cliquez sur « Rafraîchir ».</p>
          </div>
        ) : (
          <>
            <div role="search" aria-label="Filtrer les correspondances" className="mb-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 min-[90rem]:hidden">
              <label className="relative block flex-1 min-w-0 sm:min-w-56">
                <span className="sr-only">Rechercher un candidat</span>
                <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={muted} />
                <input type="search" value={filters.q} onChange={e => update({ q: e.target.value })}
                  placeholder="Nom, e-mail, ville, compétence…" className={`${field} w-full pl-9 font-normal text-sm`} style={fieldStyle} />
              </label>
              <div role="group" aria-label="Type de candidat" className="grid grid-cols-2 sm:flex gap-0.5 p-0.75 rounded-xl"
                style={{ background: 'color-mix(in srgb, var(--color-text) 6%, transparent)' }}>
                {types.map(t => {
                  const on = filters.source === t.source
                  return (
                    <button key={t.source} type="button" aria-pressed={on} onClick={() => update({ source: t.source })}
                      className="h-9.5 sm:h-8.5 px-3 rounded-lg border-0 inline-flex items-center justify-center gap-1.5 text-[13px] whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-(--color-text)"
                      style={{
                        background: on ? 'var(--color-surface)' : 'transparent', color: 'var(--color-text)', fontWeight: on ? 600 : 500,
                        boxShadow: on ? '0 1px 2px rgba(28,28,30,0.08), 0 0 0 1px rgba(28,28,30,0.04)' : undefined,
                      }}>
                      {t.label} <span className="text-xs tabular-nums" style={muted}>{t.n}</span>
                    </button>
                  )
                })}
              </div>
              <select aria-label="Score" value={filters.score} onChange={e => update({ score: e.target.value as MatchScoreFilter })} className={field} style={fieldStyle}>
                {Object.entries(SCORE_OPTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {reviewEnabled && hasPool && (
                <select aria-label="Revue des candidats de la base" value={filters.review} onChange={e => update({ review: e.target.value as MatchReviewFilter })} className={field} style={fieldStyle}>
                  {Object.entries(REVIEW_OPTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              )}
            </div>
            {filtering && (
              <p className="mb-3 text-[13px] flex items-center gap-2 flex-wrap" style={muted}>
                {shown.length} correspondance{shown.length > 1 ? 's' : ''} sur {matches.length}
                <button type="button" onClick={() => update(EMPTY_MATCHING_FILTERS)}
                  className="font-semibold underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)"
                  style={{ color: 'var(--color-text)' }}>
                  Réinitialiser les filtres
                </button>
              </p>
            )}
            {shown.length === 0 ? (
              <div className="text-center py-12 rounded-2xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <p className="text-sm" style={muted}>Aucune correspondance pour ces filtres.</p>
              </div>
            ) : (
            <>
            <div className="max-h-[65vh] overflow-y-auto pr-1 space-y-2.5 min-[90rem]:hidden">
              {pageItems.map(m => {
                const src = SOURCE_LABEL[m.source]
                const isSelected = selected.has(m.id)
                const cv = cvHref(m)
                const profile = profileHref(m)
                const breakdown = m.score != null ? scoreBreakdown(m.reason, rowWeights(m)) : null
                const work = workOf(m)
                const criteriaDetail = breakdown ? null : criteriaDetailOf(m)
                const reasonText = reasonOf(m, breakdown ?? criteriaDetail)
                const disabled = m.alreadyInFunnel
                return (
                  <div key={`${m.source}-${m.id}`} onClick={() => toggle(m)}
                    className="flex items-start gap-3 rounded-2xl p-4 transition-all"
                    style={{
                      background: disabled ? 'rgba(0,0,0,0.02)' : 'var(--color-surface)',
                      border: isSelected ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                      boxShadow: disabled ? 'none' : '0 4px 14px rgba(11,29,81,0.06)',
                      opacity: disabled ? 0.55 : m.source === 'pool' && m.review === 'ecarte' ? 0.7 : 1,
                      cursor: disabled ? 'default' : 'pointer',
                    }}>
                    {disabled ? (
                      <span className="flex items-center gap-1 shrink-0 mt-0.5 text-[10px] font-bold px-2 py-1 rounded-full"
                        style={{ background: 'rgba(16,185,129,0.14)', color: '#10b981' }}>
                        <CheckCircle2 className="h-3 w-3" /> Dans le funnel
                      </span>
                    ) : (
                      <div className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5"
                        style={{ background: isSelected ? 'var(--color-primary)' : 'rgba(0,0,0,0.05)', border: '1px solid var(--color-border)' }}>
                        {isSelected && <Check className="h-3 w-3 text-white" />}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {profile ? (
                          <a href={profile} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                            className="text-sm font-semibold no-underline hover:underline flex items-center gap-1"
                            style={{ color: 'var(--color-text)' }}>
                            {m.name} <ExternalLink className="h-3 w-3 opacity-50" />
                          </a>
                        ) : (
                          <span className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{m.name}</span>
                        )}
                        <span className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${src.color}18`, color: src.color }}>
                          <src.icon className="h-2.5 w-2.5" /> {sourceLabel(m)}
                        </span>
                        <ReviewChips m={m} reviewEnabled={reviewEnabled} />
                        {m.score != null ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${scoreColor(m.score)}18`, color: scoreColor(m.score) }}>
                              {m.score}/100
                            </span>
                            {ownWeights(m, breakdown) && <OwnWeightsBadge />}
                            {work && <WorkBadge work={work} pill />}
                          </span>
                        ) : work ? (
                          <WorkBadge work={work} pill />
                        ) : (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(107,114,128,0.12)', color: '#9ca3af' }}>
                            Non analysé
                          </span>
                        )}
                        {m.recommendation ? (
                          <span title={m.recommendation.matched.map(x => `${x.expertise} ×${x.count}`).join(', ')} className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(232,163,61,0.16)', color: '#8a6a1f' }}>
                            ★ Recommandé +{m.recommendation.points}
                          </span>
                        ) : null}
                        {m.hunterName && (
                          <span className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(20,184,166,0.14)', color: '#0d9488' }} title="Profil proposé par un chasseur de têtes">
                            <Target className="h-2.5 w-2.5" /> Proposé par un chasseur · {m.hunterName}
                          </span>
                        )}
                        {cv && (
                          <a href={cv} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                            className="flex items-center gap-1 text-[11px] font-semibold no-underline hover:underline"
                            style={{ color: 'var(--color-primary)' }}>
                            <FileText className="h-3 w-3" /> Voir le CV
                          </a>
                        )}
                      </div>
                      {m.email && <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{m.email}</p>}
                      {(m.receivedAt || m.matchedAt || (m.source === 'application' && m.score === null)) && (
                        <p className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-[11px] mt-1.5" style={{ color: 'var(--color-text-muted)' }}>
                          {m.receivedAt && (
                            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{m.source === 'application' ? (m.hunterName ? 'Proposé le' : 'Reçue le') : 'Importé le'} <LocalTime iso={m.receivedAt} className="font-semibold" style={{ color: 'var(--color-text)' }} /></span>
                          )}
                          {m.matchedAt ? (
                            <span className="inline-flex items-center gap-1"><Brain className="h-3 w-3" />Matching le <LocalTime iso={m.matchedAt} className="font-semibold" style={{ color: 'var(--color-text)' }} />
                              {/* Score d'une candidature calculé avant une évolution de la notation : se recalcule ici, sans
                                  nouvel e-mail au candidat (envoyé à la première analyse seulement). */}
                              {m.source === 'application' && m.applicationId && (
                                <button type="button" disabled={running.has(m.applicationId)} onClick={e => { e.stopPropagation(); void runMatching(m) }}
                                  className="ml-1 font-bold underline disabled:opacity-50" style={{ color: 'var(--color-primary)' }}>
                                  {running.has(m.applicationId) ? 'Matching en cours…' : 'Relancer'}
                                </button>
                              )}
                            </span>
                          ) : m.source === 'application' && m.score === null && !analysing(m) && m.applicationId ? (
                            <button type="button" disabled={running.has(m.applicationId)} onClick={e => { e.stopPropagation(); void runMatching(m) }}
                              className="inline-flex items-center gap-1 font-bold underline disabled:opacity-50" style={{ color: 'var(--color-primary)' }}>
                              <Brain className="h-3 w-3" />Lancer le matching
                            </button>
                          ) : null}
                        </p>
                      )}
                      {m.score != null && breakdown && <ScoreDetail breakdown={breakdown} match={{ ...m, score: m.score }} />}
                      {m.score != null && criteriaDetail && <CriteriaScoreDetail breakdown={criteriaDetail} match={{ ...m, score: m.score }} variant="card" />}
                      {jobWeights && m.score != null && breakdown && breakdown.scale !== 'legacy' && (
                        // Formulaire dans la carte, qui coche le candidat au clic : le clic reste dans le formulaire.
                        <div onClick={e => e.stopPropagation()} className="mt-2.5">
                          <CandidateWeightsPanel jobId={jobId} candidateKey={candidateWeightsKey(m)} scale={breakdown.scale}
                            reference={weights[breakdown.scale]} own={candWeights[candidateWeightsKey(m)]?.[breakdown.scale] ?? null}
                            onSaved={saveCandidateWeights(m, breakdown.scale)} />
                        </div>
                      )}
                      {m.score != null && !breakdown && !criteriaDetail && (
                        <p className="text-[11px] mt-1.5" style={{ color: 'var(--color-text-muted)' }}>
                          {noDetailText(m)}{m.criteriaPending ? '' : m.source === 'pool' ? ' ; « Rafraîchir » le recalcule' : m.source === 'application' ? ' ; « Relancer » le recalcule' : ''}.
                        </p>
                      )}
                      {reasonText && <p className="text-xs mt-1.5 leading-snug" style={{ color: 'var(--color-text-muted)' }}>{reasonText}</p>}
                      {m.source === 'pool' && reviewEnabled && (
                        <ReviewButtons m={m} busy={reviewing === m.id} onReview={status => void setReview(m, status)} className="mt-2.5" />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {table}
            </>
            )}

            {pageCount > 1 && (
              <div className="flex items-center justify-center gap-2 mt-5">
                <button onClick={() => setPage(Math.max(1, currentPage - 1))} disabled={currentPage === 1}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity disabled:opacity-30"
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                  Précédent
                </button>
                <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Page {currentPage} / {pageCount}</span>
                <button onClick={() => setPage(Math.min(pageCount, currentPage + 1))} disabled={currentPage === pageCount}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity disabled:opacity-30"
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                  Suivant
                </button>
              </div>
            )}
          </>
        )}
        </div>
        {panel}
      </div>

      {(selected.size > 0 || justAdded) && (
        // Commence après le menu latéral de l'espace recruteur (--recruiter-sidebar-w, globals.css).
        <div className="fixed bottom-0 right-0 px-6 py-4 z-30 min-[90rem]:hidden" style={{ left: 'var(--recruiter-sidebar-w, 0px)', background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)', boxShadow: '0 -8px 24px rgba(11,29,81,0.1)' }}>
          <div className="max-w-[1000px] mx-auto flex items-center justify-between gap-3 flex-wrap">
            <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
              {selected.size > 0
                ? <><span className="font-bold" style={{ color: 'var(--color-text)' }}>{selected.size}</span> candidat{selected.size > 1 ? 's' : ''} sélectionné{selected.size > 1 ? 's' : ''}</>
                : 'Ajout terminé.'}
            </p>
            <div className="flex items-center gap-3">
              {selected.size > 0 && (
                <button onClick={addToFunnel} disabled={isAdding}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                  style={{ background: 'var(--color-primary)', color: 'white' }}>
                  {isAdding ? <><Loader2 className="h-4 w-4 animate-spin" /> Ajout…</> : <><UserPlus className="h-4 w-4" /> Ajouter dans le funnel</>}
                </button>
              )}
              {justAdded && selected.size === 0 && (
                <Link href={`/recruiter/pipeline/${jobId}`}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold no-underline transition-opacity hover:opacity-85"
                  style={{ background: '#10b981', color: 'white' }}>
                  <Kanban className="h-4 w-4" /> Passer au funnel
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
