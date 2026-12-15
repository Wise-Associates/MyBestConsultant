'use client'

import { Fragment, useId, useMemo, useRef, useState, useTransition, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { RecruitmentHeader, StepFooter, type OfferHeader } from '@/components/recruiter/recruitment-header'
import { recruitmentProgress } from '@/lib/recruitment-steps'
import {
  FileText, ArrowDownWideNarrow, ArrowUpWideNarrow, Settings2, Plus, X,
  Brain, Video, Pencil, Trash2, History, Loader2, GripVertical, Tag as TagIcon,
  StickyNote, CheckCircle2, ChevronDown, ChevronUp, Sparkles, AlertCircle,
  ThumbsUp, Mail, Copy, ExternalLink, Send, ChevronRight, GitBranch, Search, ChartColumn, Lock,
  SlidersHorizontal, PenLine,
} from 'lucide-react'
import {
  moveApplicationStage, saveFunnelStagesAction, updateApplicationCardAction,
  deleteApplicationAction, launchScreeningAction, sendPipelineInterviewAction,
  renameInterviewAction, getEventsAction, setApplicationStageStatusAction, validateStepAction,
} from './actions'
import { sendCandidateEmailAction, setEmailRepliedAction } from './email-actions'
import { WhatsAppContact, WhatsAppIcon } from '@/components/recruiter/whatsapp-contact'
import type { PipelineEmail } from '@/lib/appwrite/application-emails'
import { generateInterviewQuestions, getInterviewPrefillData, type InterviewQuestion } from '@/app/recruiter/interviews/actions'
import { getEnabledGenericQuestions } from '@/app/recruiter/interviews/generic-questions-actions'
import { InterviewConfigForm, skillsOf, type InterviewConfig } from '@/components/interviews/interview-config-form'
import { DEFAULT_AVATAR_ID, type AvatarId } from '@/lib/interview-avatars'
import { interviewPath } from '@/lib/interview-room'
import { InterviewQuestionsEditor } from '@/components/interviews/interview-questions-editor'
import { InterviewDetailModal } from '@/app/admin/interviews/interview-detail-modal'
import { getInterviewDetailForRecruiter, analyzeInterviewForRecruiter } from './interview-detail-actions'
import type { FunnelStage, FunnelEvent } from '@/types'
import { outStatuses, resolveStatus, withOrphanStages } from '@/lib/funnel-stage-utils'
import { FunnelModal } from './funnel-modal'
import { KO_SHARED, KoDialog, KoList, type KoResult } from './ko-section'
import { EsnExportDialog } from '@/components/cv-export/esn-export-dialog'
import { getRecruiterCvExportVersions } from '@/app/recruiter/cvtheque/actions'
import type { CvExportAccess } from '@/lib/cv-export/recruiter'
import { ScoringWeightsButton } from './scoring-weights-dialog'
import { candidateWeightsKey, displayedScreening, mergeOverride, withOverride, type RecruiterWeights, type ScaleWeights, type WeightsOverride } from '@/lib/scoring-weights'
import type { ActiveScale } from '@/lib/match-scoring'
import { scoreBreakdown } from '@/lib/score-breakdown'
import { CandidateWeightsPanel } from './weights-override-panel'
import {
  progress as funnelProgress, STEP_TYPES, currentIndex as funnelCurrent, hasReport, isRetained, isUnfavourable, moveRefusalMessage, stepBlockingMove, type FunnelStep,
} from '@/lib/candidate-funnel'

export interface PipelineInterview {
  id: string
  title?: string
  status: string
  score?: number
  recommendation?: string
  summary?: string
  createdAt: string
  completedAt?: string
  candidateName: string
  candidateEmail: string
  jobTitle: string
  questionCount: number
  transcriptLength: number
}

export interface PipelineCandidate {
  appId: string
  /** Document « users » du candidat (export « CV format cabinet »). */
  candidateId: string
  candidateName: string
  candidateEmail: string
  photoUrl?: string
  /** WhatsApp joignable : celui du candidat (opt-in), ou du chasseur qui le propose. */
  whatsapp?: string
  /** true = numéro WhatsApp confirmé par le candidat ; false = simple numéro de téléphone. */
  whatsappConfirmed?: boolean
  /** Renseigné pour un profil proposé par un chasseur de têtes. */
  hunterName?: string
  /** Candidature directe à une offre de la plateforme : commune à toutes les organisations, son échec n'est pas noté ici. */
  shared?: boolean
  cvFileId?: string
  status: string
  /** Statut à l'intérieur de la phase (ex. « Planifié »). */
  stageStatus?: string
  /** Funnel du candidat : ses étapes et leur avancement. */
  funnel?: FunnelStep[]
  /** Score et avis affichés : aux poids du recruteur pour ce candidat (displayedScreening). */
  aiScore?: number
  aiSummary?: string
  aiRecommendation?: string
  /** Score et avis enregistrés (poids par défaut) : de quoi recalculer l'affichage quand les poids du candidat changent. */
  storedScore?: number
  storedRecommendation?: string
  interviews: PipelineInterview[]
  tags: string[]
  note: string
  createdAt: string
}

const INTERVIEW_COLOR: Record<string, string> = {
  pending: '#f59e0b', in_progress: '#3b82f6', completed: '#8b5cf6', analysed: '#10b981',
}

const RECO_LABEL: Record<string, { label: string; color: string }> = {
  top: { label: 'Top profil', color: '#10b981' },
  good: { label: 'Bon profil', color: '#3b82f6' },
  average: { label: 'Profil moyen', color: '#f59e0b' },
  weak: { label: 'Profil faible', color: '#e8a33d' },
  reject: { label: 'À rejeter', color: '#ef4444' },
  hire: { label: 'Recommandé', color: '#10b981' },
  consider: { label: 'À considérer', color: '#f59e0b' },
}

const AUTO_ACTION_LABEL: Record<string, string> = {
  screening: 'Screening', interview: 'Entretien IA',
}

// Funnels created before "action suggérée" existed have no autoAction saved on their
// stage documents — fall back to the well-known default slugs so drag & drop into
// "Screening IA"/"Entretien" works immediately without the recruiter having to open
// "Étapes" and set it manually first.
function getStageAutoAction(stage: FunnelStage | undefined): FunnelStage['autoAction'] {
  if (!stage) return undefined
  if (stage.autoAction) return stage.autoAction
  if (stage.slug === 'screening') return 'screening'
  if (stage.slug === 'interview') return 'interview'
  return undefined
}

// A card can't be dragged backward past a step it has actually completed — once screened,
// it can no longer sit in the pre-screening column; once an interview was sent, it can no
// longer sit in the pre-interview column. Manual decisions (Accepter, KO) go
// through onQuickMove or « KO » instead, which bypass this gate — those are always allowed.
function minAllowedOrder(candidate: PipelineCandidate, stages: FunnelStage[]): number {
  const interviewStage = stages.find(s => getStageAutoAction(s) === 'interview')
  const screeningStage = stages.find(s => getStageAutoAction(s) === 'screening')
  if (candidate.interviews.length > 0 && interviewStage) return interviewStage.order
  if (candidate.aiScore !== undefined && screeningStage) return screeningStage.order
  return 0
}

const INTERVIEW_STATUS_LABEL: Record<string, string> = {
  pending: 'Invitation envoyée — en attente que le candidat passe l\'entretien',
  in_progress: 'Le candidat est en train de passer l\'entretien',
  completed: 'Entretien terminé — analyse IA en cours…',
  analysed: 'Entretien terminé',
}

function scoreColor(s: number) {
  return s >= 85 ? '#10b981' : s >= 70 ? '#3b82f6' : s >= 55 ? '#f59e0b' : '#ef4444'
}

function slugify(label: string): string {
  return label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || `stage_${Date.now()}`
}

const EVENT_LABEL: Record<string, string> = {
  stage_change: 'Étape changée', screening: 'Screening IA lancé', interview: 'Entretien lancé',
}

function Initials({ name }: { name: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() ?? '').join('') || '?'
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold mt-0.5"
      style={{ background: 'rgba(249,115,22,0.14)', color: '#F97316' }}
    >
      {initials}
    </span>
  )
}

// Interview name with inline rename (pencil → input → Enter/blur saves) — e.g. "Entretien
// test technique" instead of the default "Entretien #1".
function InterviewTitle({ interview, fallback, onRenamed }: {
  interview: PipelineInterview; fallback: string; onRenamed: (title: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(interview.title ?? '')
  const [saving, startSaving] = useTransition()

  function save() {
    const next = value.trim()
    setEditing(false)
    if (next === (interview.title ?? '')) return
    startSaving(async () => {
      const res = await renameInterviewAction(interview.id, next)
      if (!res.error) onRenamed(next)
    })
  }

  if (editing) {
    return (
      <input autoFocus value={value} maxLength={120} placeholder={fallback}
        onChange={e => setValue(e.target.value)} onBlur={save}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setValue(interview.title ?? ''); setEditing(false) } }}
        className="text-[11px] font-bold px-1.5 py-0.5 rounded outline-none min-w-0 flex-1"
        style={{ background: 'var(--color-background)', border: '1px solid var(--color-primary)', color: 'var(--color-text)' }} />
    )
  }
  return (
    <button onClick={() => setEditing(true)} title="Renommer l'entretien" disabled={saving}
      className="group flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide max-w-full"
      style={{ color: 'var(--color-text-muted)' }}>
      <span className="truncate">{interview.title || fallback}</span>
      {saving ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Pencil className="h-2.5 w-2.5 opacity-40 group-hover:opacity-100" />}
    </button>
  )
}

// Covers the whole card while a server action is running on it (screening can take minutes):
// nothing underneath is clickable, and the recruiter sees exactly what's happening.
function CardLoader({ label, color }: { label: string; color: string }) {
  return (
    <div className="absolute inset-0 z-10 rounded-2xl flex flex-col items-center justify-center gap-3 overflow-hidden"
      role="status" aria-live="polite"
      style={{ background: 'rgba(255,255,255,0.86)', backdropFilter: 'blur(3px)', animation: 'mbc-fade-in 0.2s ease-out' }}>
      <div className="relative w-12 h-12 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full"
          style={{ background: `conic-gradient(from 0deg, transparent 0%, ${color} 100%)`, animation: 'mbc-ring 1s linear infinite',
            WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3px))',
            mask: 'radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3px))' }} />
        <div className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: `${color}1f`, boxShadow: `0 0 18px ${color}55` }}>
          <Sparkles className="h-4 w-4" style={{ color }} />
        </div>
      </div>
      <p className="text-[12px] font-bold flex items-center gap-1" style={{ color: 'var(--color-text)' }}>
        {label}
        <span className="flex gap-0.5">
          {[0, 1, 2].map(i => (
            <span key={i} className="w-1 h-1 rounded-full" style={{ background: color, animation: `mbc-dot 1.2s ease-in-out ${i * 0.2}s infinite` }} />
          ))}
        </span>
      </p>
      <div className="w-24 h-1 rounded-full overflow-hidden" style={{ background: 'rgba(0,0,0,0.08)' }}>
        <div className="h-full w-1/3 rounded-full" style={{ background: color, animation: 'mbc-sweep 1.3s ease-in-out infinite' }} />
      </div>
    </div>
  )
}

function CandidateCard({
  candidate, jobId, jobTitle, stages, stageColor, suggestedAction, autoOpenInterview, onAutoOpened, interviewTargetStage,
  busyLabel, onRunScreening, onInterviewSent, onRenameInterview, onEmailSent, onQuickMove,
  onDragStart, onOpenEdit, onOpenHistory, onDelete, onOpenProcess, onNextStep, onKo, cabinetCv, ownWeights = false, weightsEnabled = false,
}: {
  candidate: PipelineCandidate
  /** Score calculé avec les poids propres au candidat (ADR 0049) ; `weightsEnabled` : la fenêtre « Modifier » les règle. */
  ownWeights?: boolean
  weightsEnabled?: boolean
  jobId: string
  jobTitle: string
  stages: FunnelStage[]
  stageColor: string
  suggestedAction?: 'screening' | 'interview'
  autoOpenInterview?: boolean
  onAutoOpened: () => void
  interviewTargetStage: string
  busyLabel?: string
  onRunScreening: (appId: string) => void
  onInterviewSent: (appId: string, targetStage: string, info: SentInterviewInfo) => void
  onRenameInterview: (appId: string, interviewId: string, title: string) => void
  onEmailSent: (email: PipelineEmail) => void
  onQuickMove: (appId: string, stageSlug: string) => void
  onDragStart: (appId: string) => void
  onOpenEdit: () => void
  onOpenHistory: () => void
  onDelete: () => void
  onOpenProcess: () => void
  /** « Étape suivante » : valide l'étape en cours (compte rendu rédigé), sinon ouvre le funnel du candidat. */
  onNextStep: () => void
  /** « KO » : échec du candidat, quelle que soit son étape (fenêtre KoDialog). */
  onKo: () => void
  /** Candidat embauché : « CV format cabinet » ouvre l'export ; 'setup' : modèle du cabinet à déposer d'abord (CV Thèque). */
  cabinetCv?: (() => void) | 'setup'
}) {
  const [expanded, setExpanded] = useState(false)
  // Carte repliée par défaut (demande du 2026-11-06) : nom, score, étape et poignée ; le reste (parcours, contacts,
  // statut, étiquettes, résultats, actions) se déplie avec le chevron.
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [interviewModalOpen, setInterviewModalOpen] = useState(false)
  const [emailModalOpen, setEmailModalOpen] = useState(false)
  const [viewingInterviewId, setViewingInterviewId] = useState<string | null>(null)

  // Dropping the card into a stage configured with "Suggérer : Entretien" opens the module
  // straight away instead of leaving a suggestion pill to notice — still requires an
  // explicit click inside the modal to actually send anything to the candidate.
  // Opened while rendering when the request arrives (React's "adjust state when a prop changes"), then the parent is
  // told so that it clears the request.
  const [autoOpenSeen, setAutoOpenSeen] = useState(false)
  if (!!autoOpenInterview !== autoOpenSeen) {
    setAutoOpenSeen(!!autoOpenInterview)
    if (autoOpenInterview) setInterviewModalOpen(true)
  }
  useEffect(() => {
    if (autoOpenInterview) onAutoOpened()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenInterview])

  const hasResults = candidate.aiSummary || candidate.interviews.length > 0
  const stepLabel = candidate.funnel && candidate.funnel.length > 0 ? (funnelProgress(candidate.funnel).current ? `Étape ${funnelCurrent(candidate.funnel) + 1}/${candidate.funnel.length} · ${funnelProgress(candidate.funnel).current!.label}` : 'Parcours terminé') : null
  const currentStep = candidate.funnel ? candidate.funnel[funnelCurrent(candidate.funnel)] : undefined
  const followingStep = candidate.funnel && currentStep ? candidate.funnel[funnelCurrent(candidate.funnel) + 1] : undefined
  // Avis défavorable : le candidat n'avance pas, l'échec se note avec « KO » (à côté), qui reprend le compte rendu.
  const canAdvance = !!currentStep && hasReport(currentStep) && !isUnfavourable(currentStep)
  const nextLabel = currentStep?.type === 'hired' ? 'Clôturer' : followingStep?.type === 'hired' ? 'Retenir' : 'Étape suivante'
  const koButton = (
    <button type="button" onClick={onKo} disabled={!!busyLabel || candidate.shared} title={candidate.shared ? KO_SHARED : 'Échec : mettre au vivier ou garder comme candidat'}
      className="shrink-0 inline-flex items-center justify-center h-8 px-2 rounded-lg text-[11.5px] font-semibold cursor-pointer bg-transparent transition-colors hover:bg-[rgba(185,28,28,0.06)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-(--color-text)"
      style={{ border: '1px solid rgba(185,28,28,0.45)', color: '#b91c1c' }}>KO</button>
  )
  const screeningDone = candidate.aiScore !== undefined
  const latestInterview = candidate.interviews[0]
  const interviewInProgress = candidate.interviews.some(i => i.status === 'pending' || i.status === 'in_progress' || i.status === 'completed')

  function runScreening() {
    if (screeningDone || busyLabel) return
    onRunScreening(candidate.appId)
  }

  const interviewsPending = candidate.interviews.filter(i => i.status === 'pending').length
  const interviewsInProgress = candidate.interviews.filter(i => i.status === 'in_progress').length
  const interviewsDone = candidate.interviews.filter(i => i.status === 'completed' || i.status === 'analysed').length

  const interviewBadgeColor = INTERVIEW_COLOR[latestInterview?.status ?? ''] ?? '#3b82f6'
  const sortedStages = [...stages].sort((a, b) => a.order - b.order)
  const currentStage = stages.find(s => s.slug === candidate.status)
  const currentStageOrder = currentStage?.order ?? 0
  const phaseStatuses = currentStage?.statuses ?? []
  const [subStatus, setSubStatus] = useState(candidate.stageStatus ?? '')
  const [statusSaving, startStatusSave] = useTransition()
  // Statut repris de la candidature quand elle change (déplacée, relue) : ajusté pendant le rendu, sans effet.
  const [syncedStatus, setSyncedStatus] = useState({ status: candidate.status, stageStatus: candidate.stageStatus })
  if (syncedStatus.status !== candidate.status || syncedStatus.stageStatus !== candidate.stageStatus) {
    setSyncedStatus({ status: candidate.status, stageStatus: candidate.stageStatus })
    setSubStatus(candidate.stageStatus ?? '')
  }
  function changeSubStatus(value: string) {
    const previous = subStatus
    setSubStatus(value)
    startStatusSave(async () => {
      const res = await setApplicationStageStatusAction(candidate.appId, jobId, value)
      if (res.error) setSubStatus(previous)
    })
  }

  return (
    <div
      draggable={!busyLabel}
      onDragStart={() => onDragStart(candidate.appId)}
      aria-busy={!!busyLabel}
      className={`mbc-pipe-card relative mb-2.5 rounded-2xl p-3.5 ${busyLabel ? '' : 'cursor-grab active:cursor-grabbing'}`}
      style={{
        background: 'var(--color-surface)', border: `1px solid var(--color-border)`,
        borderLeft: `4px solid ${stageColor}`, boxShadow: '0 1px 2px rgba(11,29,81,0.04), 0 8px 20px -6px rgba(11,29,81,0.08)',
      }}>
      {busyLabel && <CardLoader label={busyLabel} color={stageColor} />}
      <div className="flex items-start gap-2">
        <Initials name={candidate.candidateName || candidate.candidateEmail} />
        <div className="min-w-0 flex-1">
          <Link href={`/recruiter/candidates/${candidate.appId}`}
            className="text-[13.5px] font-semibold no-underline hover:underline block truncate" style={{ color: 'var(--color-text)' }}>
            {candidate.candidateName || candidate.candidateEmail}
          </Link>
          {candidate.hunterName
            ? <p className="text-[11px] truncate font-semibold" style={{ color: '#7c3aed' }} title="Profil proposé par un chasseur de têtes">🎯 Chasseur · {candidate.hunterName}</p>
            : <p className="text-[11px] truncate" style={{ color: 'var(--color-text-muted)' }}>{candidate.candidateEmail}</p>}
        </div>
        <button type="button" onClick={() => setDetailsOpen(o => !o)} aria-expanded={detailsOpen}
          title={detailsOpen ? 'Masquer les détails' : 'Afficher les détails'}
          className="p-1 -m-0.5 rounded-md shrink-0 transition-colors hover:bg-[color-mix(in_srgb,var(--color-text)_7%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
          style={{ color: 'var(--color-text-muted)' }}>
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} aria-hidden />
          <span className="sr-only">{detailsOpen ? 'Masquer' : 'Afficher'} les détails de {candidate.candidateName || candidate.candidateEmail}</span>
        </button>
        <GripVertical aria-hidden className="h-3.5 w-3.5 mt-0.5 shrink-0" style={{ color: 'var(--color-text-muted)', opacity: 0.45 }} />
      </div>

      <div className="flex items-center gap-1.5 mt-2 min-w-0">
        {candidate.aiScore !== undefined ? (
          <span className="shrink-0 flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full"
            style={{ background: `${scoreColor(candidate.aiScore)}16`, color: scoreColor(candidate.aiScore) }}>
            <Brain className="h-2.5 w-2.5" /> {candidate.aiScore}/100
            {ownWeights && (
              <span title="Score calculé avec les poids propres à ce candidat" className="inline-flex">
                <SlidersHorizontal className="h-2.5 w-2.5" aria-hidden /><span className="sr-only">, pondération propre</span>
              </span>
            )}
          </span>
        ) : (
          <span className="shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ background: 'rgba(0,0,0,0.04)', color: 'var(--color-text-muted)' }}>
            Pas encore screené
          </span>
        )}
        {stepLabel && <span className="text-[10.5px] font-semibold truncate" style={{ color: 'var(--color-text-muted)' }}>{stepLabel}</span>}
      </div>

      {suggestedAction && !(suggestedAction === 'screening' && screeningDone) && (
        <button
          onClick={suggestedAction === 'screening' ? runScreening : () => setInterviewModalOpen(true)}
          disabled={suggestedAction === 'screening' && !!busyLabel}
          className="flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
          style={{ background: 'rgba(232,163,61,0.12)', color: '#b8862f', border: '1px dashed rgba(232,163,61,0.4)' }}>
          <Sparkles className="h-3 w-3" /> Action suggérée : {AUTO_ACTION_LABEL[suggestedAction]}
        </button>
      )}

      {/* Candidat embauché (demande du 2026-11-17) : son CV dans le modèle Word du cabinet, comme depuis la CV Thèque. */}
      {cabinetCv && (cabinetCv === 'setup' ? (
        <Link href="/recruiter/cvtheque" className="flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg text-[11px] font-semibold no-underline transition-opacity hover:opacity-80"
          style={{ color: 'var(--color-primary)', border: '1px dashed color-mix(in srgb, var(--color-primary) 40%, transparent)' }}>
          <FileText className="h-3 w-3" aria-hidden /> CV format cabinet : déposez d’abord votre modèle
        </Link>
      ) : (
        <button type="button" onClick={cabinetCv}
          className="flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-opacity hover:opacity-80"
          style={{ background: 'color-mix(in srgb, var(--color-primary) 8%, transparent)', color: 'var(--color-primary)', border: '1px solid color-mix(in srgb, var(--color-primary) 25%, transparent)' }}>
          <FileText className="h-3 w-3" aria-hidden /> CV format cabinet
        </button>
      ))}

      {/* Compte rendu de l'étape en cours (obligatoire depuis le 2026-11-17) : sans lui, « Étape suivante » est verrouillé et
          tout déplacement de la carte refusé (stepBlockingMove). */}
      {currentStep && (
        <div className="mt-2.5 flex flex-col gap-2">
          {hasReport(currentStep) ? (
            <p className="text-[11px] leading-snug line-clamp-3 rounded-lg px-2.5 py-1.5" title={currentStep.report}
              style={{ background: 'rgba(16,185,129,0.08)', color: 'var(--color-text)' }}>
              « {currentStep.report} »
            </p>
          ) : (
            <button type="button" onClick={onOpenProcess} title="Ouvrir le funnel du candidat pour rédiger le compte rendu"
              className="flex items-start gap-1.5 text-left text-[11px] font-semibold leading-snug rounded-lg px-2.5 py-1.5 cursor-pointer hover:opacity-85 focus-visible:outline-2 focus-visible:outline-(--color-text)"
              style={{ border: '1px dashed rgba(220,38,38,0.45)', background: 'rgba(220,38,38,0.05)', color: '#b91c1c' }}>
              <Lock className="h-3 w-3 mt-px shrink-0" aria-hidden />Compte rendu de « {currentStep.label} » à rédiger avant l’étape suivante
            </button>
          )}
          <div className="flex gap-1.5">
            <button type="button" onClick={onOpenProcess} title="Funnel de recrutement du candidat : étapes, comptes rendus, personnalisation" aria-label="Funnel du candidat"
              className="shrink-0 inline-flex items-center justify-center h-8 w-8 rounded-lg transition-colors hover:bg-[color-mix(in_srgb,var(--color-text)_5%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
              style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
              <GitBranch className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button type="button" onClick={onNextStep} disabled={!canAdvance || !!busyLabel}
              title={canAdvance ? `Valider « ${currentStep.label} » et passer à l’étape suivante` : !hasReport(currentStep) ? `Rédigez d’abord le compte rendu de « ${currentStep.label} »` : candidate.shared ? KO_SHARED : 'Avis défavorable : notez l’échec avec « KO »'}
              className="flex-1 min-w-0 inline-flex items-center justify-center gap-1 h-8 px-1.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-90 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)"
              style={canAdvance
                ? { background: 'var(--color-primary)', color: 'var(--color-primary-fg)', border: '1px solid var(--color-primary)' }
                : { background: 'transparent', color: 'var(--color-text-muted)', border: '1px solid var(--color-border)' }}>
              {nextLabel}
            </button>
            {koButton}
          </div>
        </div>
      )}

      {detailsOpen && (<>
      {/* Progression sur le funnel — une barre segmentée, un segment par étape, colorée
          jusqu'à l'étape actuelle de la carte. */}
      {candidate.funnel && candidate.funnel.length > 0 ? (
        <div className="mt-2.5">
          <div className="flex items-center gap-1">
            {candidate.funnel.map((st, i) => {
              const done = st.status === 'validated' || st.status === 'skipped'
              const isCur = i === funnelCurrent(candidate.funnel!)
              const c = STEP_TYPES[st.type].color
              return <div key={st.id} title={st.label} className="h-1.5 flex-1 rounded-full transition-colors" style={{ background: done ? c : isCur ? `${c}88` : 'rgba(0,0,0,0.08)' }} />
            })}
          </div>
        </div>
      ) : sortedStages.length > 1 && (
        <div className="flex items-center gap-1 mt-2.5" title={`Étape : ${sortedStages.find(s => s.order === currentStageOrder)?.label ?? ''}`}>
          {sortedStages.map(s => (
            <div key={s.slug} className="h-1.5 flex-1 rounded-full transition-colors" style={{ background: s.order <= currentStageOrder ? s.color : 'rgba(0,0,0,0.08)' }} />
          ))}
        </div>
      )}

      {/* Status chips — every launched functionality is a colored pill, visible at a glance */}
      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
        {candidate.interviews.length > 0 && (
          <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full" style={{ background: `${interviewBadgeColor}16`, color: interviewBadgeColor }}>
            <Video className="h-2.5 w-2.5" />
            {latestInterview.status === 'analysed' ? 'Entretien ✓' : latestInterview.status === 'completed' ? 'Analyse…' : 'Entretien…'}
            {candidate.interviews.length > 1 ? ` ×${candidate.interviews.length}` : ''}
          </span>
        )}
        {candidate.cvFileId && (
          <a href={`/api/cv/${candidate.cvFileId}`} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full no-underline transition-opacity hover:opacity-75"
            style={{ background: 'rgba(0,0,0,0.04)', color: 'var(--color-text-muted)' }}>
            <FileText className="h-2.5 w-2.5" /> CV
          </a>
        )}
        {!currentStep && (
          <button type="button" onClick={e => { e.stopPropagation(); onOpenProcess() }} title="Funnel de recrutement du candidat : étapes, comptes rendus, personnalisation"
            className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full transition-opacity hover:opacity-80" style={{ background: `${stageColor}16`, color: stageColor }}>
            <GitBranch className="h-2.5 w-2.5" /> Funnel{candidate.funnel ? ` ${funnelProgress(candidate.funnel).done}/${candidate.funnel.length}` : ''}
          </button>
        )}
        {/* Contact direct WhatsApp — toujours visible ; grisé quand aucun numéro n'est renseigné */}
        {candidate.whatsapp ? (
          <WhatsAppContact size="chip" name={candidate.candidateName} number={candidate.whatsapp} jobTitle={jobTitle} applicationId={candidate.appId}
            hunter={!!candidate.hunterName} unconfirmed={!candidate.whatsappConfirmed && !candidate.hunterName} />
        ) : (
          <span title="Aucun numéro renseigné pour ce candidat" className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full cursor-not-allowed"
            style={{ background: 'rgba(0,0,0,0.05)', color: 'var(--color-text-muted)', opacity: 0.6 }}>
            <WhatsAppIcon className="h-3.5 w-3.5" /> WhatsApp
          </span>
        )}
      </div>

      {phaseStatuses.length > 0 && (
        <div className="mt-2.5 flex items-center gap-1.5" onMouseDown={e => e.stopPropagation()}>
          <select value={phaseStatuses.includes(subStatus) ? subStatus : ''} onChange={e => changeSubStatus(e.target.value)} aria-label="Statut dans la phase" disabled={statusSaving || !!busyLabel}
            className="text-[11px] font-semibold px-2 py-1 rounded-full outline-none max-w-full cursor-pointer"
            style={subStatus && phaseStatuses.includes(subStatus)
              ? { background: `${stageColor}18`, color: stageColor, border: `1px solid ${stageColor}55` }
              : { background: 'transparent', color: 'var(--color-text-muted)', border: '1px dashed var(--color-border)' }}>
            <option value="">Statut…</option>
            {phaseStatuses.map(st => <option key={st} value={st}>{st}</option>)}
          </select>
          {statusSaving && <Loader2 className="h-3 w-3 animate-spin" style={{ color: 'var(--color-text-muted)' }} />}
        </div>
      )}

      {/* Dès 1800 px, le panneau de droite montre le résumé de l'IA, les étiquettes et la note de la carte cliquée
          (demande du 2026-11-06 : pas deux fois la même information) ; la carte ne les répète pas. */}
      {candidate.tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2 min-[112.5rem]:hidden">
          {candidate.tags.map(t => (
            <span key={t} className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
              style={{ background: 'rgba(232,163,61,0.12)', color: '#b8862f' }}>{t}</span>
          ))}
        </div>
      )}
      {candidate.note && (
        <p className="flex items-start gap-1 text-[11px] mt-2 leading-snug min-[112.5rem]:hidden" style={{ color: 'var(--color-text-muted)' }}>
          <StickyNote className="h-3 w-3 mt-0.5 shrink-0" /> {candidate.note}
        </p>
      )}


      {hasResults && (
        <div className={`flex items-center gap-1.5 mt-2.5 flex-wrap ${candidate.interviews.length === 0 ? 'min-[112.5rem]:hidden' : ''}`}>
          <button onClick={() => setExpanded(v => !v)}
            className="flex items-center gap-1 text-[11px] font-semibold transition-opacity hover:opacity-70"
            style={{ color: 'var(--color-text-muted)' }}>
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} Résultats
          </button>
          {candidate.interviews.length > 0 && (
            <>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(11,29,81,0.07)', color: 'var(--color-text)' }}>
                {candidate.interviews.length} entretien{candidate.interviews.length > 1 ? 's' : ''} envoyé{candidate.interviews.length > 1 ? 's' : ''}
              </span>
              {interviewsPending > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${INTERVIEW_COLOR.pending}1f`, color: INTERVIEW_COLOR.pending }}>
                  {interviewsPending} en attente
                </span>
              )}
              {interviewsInProgress > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${INTERVIEW_COLOR.in_progress}1f`, color: INTERVIEW_COLOR.in_progress }}>
                  {interviewsInProgress} en cours
                </span>
              )}
              {interviewsDone > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${INTERVIEW_COLOR.analysed}1f`, color: INTERVIEW_COLOR.analysed }}>
                  {interviewsDone} terminé{interviewsDone > 1 ? 's' : ''}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {expanded && hasResults && (
        <div className="mt-2 space-y-2">
          {candidate.aiSummary && (
            <div className="rounded-xl p-2.5 min-[112.5rem]:hidden" style={{ background: 'var(--color-surface)', boxShadow: '0 1px 2px rgba(11,29,81,0.04), 0 4px 10px -4px rgba(11,29,81,0.12)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center gap-1.5">
                <Brain className="h-3 w-3" style={{ color: '#8b5cf6' }} />
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--color-text-muted)' }}>Screening</span>
                {candidate.aiRecommendation && RECO_LABEL[candidate.aiRecommendation] && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                    style={{ background: `${RECO_LABEL[candidate.aiRecommendation].color}18`, color: RECO_LABEL[candidate.aiRecommendation].color }}>
                    {RECO_LABEL[candidate.aiRecommendation].label}
                  </span>
                )}
              </div>
              <p className="text-[11px] mt-1 leading-snug" style={{ color: 'var(--color-text)' }}>{candidate.aiSummary}</p>
            </div>
          )}
          {candidate.interviews.map((iv, i) => {
            const isDone = iv.status === 'analysed' || iv.status === 'completed'
            const ivColor = INTERVIEW_COLOR[iv.status] ?? '#6b7280'
            return (
              <div key={i} className="rounded-xl p-2.5" style={{
                background: 'var(--color-surface)', borderLeft: `3px solid ${ivColor}`,
                boxShadow: '0 1px 2px rgba(11,29,81,0.04), 0 4px 10px -4px rgba(11,29,81,0.12)', border: '1px solid var(--color-border)',
              }}>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Video className="h-3 w-3" style={{ color: ivColor }} />
                  <InterviewTitle
                    interview={iv}
                    fallback={`Entretien${candidate.interviews.length > 1 ? ` #${candidate.interviews.length - i}` : ''}`}
                    onRenamed={title => onRenameInterview(candidate.appId, iv.id, title)} />
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase" style={{ background: `${ivColor}18`, color: ivColor }}>
                    {iv.status === 'analysed' ? 'Terminé' : iv.status === 'completed' ? 'Analyse…' : iv.status === 'in_progress' ? 'En cours' : 'En attente'}
                  </span>
                  {iv.recommendation && RECO_LABEL[iv.recommendation] && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                      style={{ background: `${RECO_LABEL[iv.recommendation].color}18`, color: RECO_LABEL[iv.recommendation].color }}>
                      {RECO_LABEL[iv.recommendation].label}
                    </span>
                  )}
                  {iv.score != null && (
                    <span className="text-[10px] font-bold" style={{ color: 'var(--color-text-muted)' }}>{iv.score}/100</span>
                  )}
                </div>
                {iv.summary ? (
                  <p className="text-[11px] mt-1 leading-snug" style={{ color: 'var(--color-text)' }}>{iv.summary}</p>
                ) : (
                  <p className="text-[11px] mt-1" style={{ color: 'var(--color-text-muted)' }}>
                    {INTERVIEW_STATUS_LABEL[iv.status] ?? iv.status}
                  </p>
                )}
                {isDone && (
                  <button onClick={() => setViewingInterviewId(iv.id)}
                    className="flex items-center gap-1 mt-1.5 text-[10px] font-bold transition-opacity hover:opacity-70"
                    style={{ color: 'var(--color-primary)' }}>
                    <ExternalLink className="h-2.5 w-2.5" /> Voir l&apos;analyse, la transcription et les enregistrements
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="flex items-center gap-1 mt-2.5 flex-wrap">
        <button onClick={runScreening} disabled={!!busyLabel || screeningDone}
          title={screeningDone ? 'Screening déjà terminé' : 'Lancer un screening IA'}
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70 disabled:opacity-40"
          style={{ background: 'rgba(139,92,246,0.1)', color: '#8b5cf6' }}>
          <Brain className="h-3.5 w-3.5" />
        </button>
        <button onClick={() => setInterviewModalOpen(true)} title={interviewInProgress ? 'Lancer un nouvel entretien IA' : 'Lancer un entretien IA'}
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70"
          style={{ background: 'rgba(16,185,129,0.1)', color: '#10b981' }}>
          <Video className="h-3.5 w-3.5" />
        </button>
        <button onClick={() => onQuickMove(candidate.appId, 'accepted')} title="Valider / accepter"
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70"
          style={{ background: 'rgba(16,185,129,0.1)', color: '#10b981' }}>
          <ThumbsUp className="h-3.5 w-3.5" />
        </button>
        {!currentStep && koButton}
        <button onClick={() => setEmailModalOpen(true)} title="Envoyer un email personnalisé"
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70"
          style={{ background: 'rgba(59,130,246,0.1)', color: '#3b82f6' }}>
          <Mail className="h-3.5 w-3.5" />
        </button>
        <button onClick={onOpenEdit} title={weightsEnabled ? 'Modifier (étiquettes, note, pondération)' : 'Modifier (étiquettes, note)'}
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70 min-[112.5rem]:hidden"
          style={{ background: 'rgba(59,130,246,0.1)', color: '#3b82f6' }}>
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button onClick={onOpenHistory} title="Historique"
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70 min-[112.5rem]:hidden"
          style={{ background: 'rgba(107,114,128,0.1)', color: '#6b7280' }}>
          <History className="h-3.5 w-3.5" />
        </button>
        <button onClick={onDelete} title="Supprimer la candidature"
          className="p-1.5 rounded-lg transition-opacity hover:opacity-70 ml-auto"
          style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      </>)}

      {interviewModalOpen && createPortal(
        <InterviewModal jobId={jobId} candidate={candidate} targetStage={interviewTargetStage}
          onClose={() => setInterviewModalOpen(false)}
          onSent={info => onInterviewSent(candidate.appId, interviewTargetStage, info)} />,
        document.body
      )}
      {emailModalOpen && createPortal(
        <EmailModal candidate={candidate} jobId={jobId} onSent={onEmailSent} onClose={() => setEmailModalOpen(false)} />,
        document.body
      )}
      {viewingInterviewId && (() => {
        const iv = candidate.interviews.find(x => x.id === viewingInterviewId)
        if (!iv) return null
        return createPortal(
          <InterviewDetailModal
            row={{
              id: iv.id, candidateName: iv.candidateName || candidate.candidateName, candidateEmail: iv.candidateEmail || candidate.candidateEmail,
              jobTitle: iv.jobTitle, status: iv.status as 'pending' | 'in_progress' | 'completed' | 'analysed',
              createdAt: iv.createdAt, completedAt: iv.completedAt,
              questionCount: iv.questionCount, transcriptLength: iv.transcriptLength,
            }}
            onClose={() => setViewingInterviewId(null)}
            getDetail={getInterviewDetailForRecruiter}
            onAnalyze={analyzeInterviewForRecruiter}
          />,
          document.body
        )
      })()}
    </div>
  )
}

// Même écran que /recruiter/interviews/new (ADR 0054) : configuration pré-remplie depuis la candidature, questions
// générées par l'IA ou écrites / importées par le recruteur (puis ajustées par l'IA s'il le veut), relues, et envoi
// explicite. Rien n'est créé ni envoyé avant « Envoyer l'invitation » (sendPipelineInterviewAction) : fermer la fenêtre
// avant ne laisse rien. useEffect (pas un effet pendant le rendu) : une seule lecture de la candidature par ouverture.
interface SentInterviewInfo {
  id: string; createdAt: string; candidateName: string; candidateEmail: string; jobTitle: string; questionCount: number; title?: string
}

const EMPTY_INTERVIEW_CONFIG: InterviewConfig = {
  candidateName: '', candidateEmail: '', jobTitle: '', jobDescription: '', jobSkills: '', cvSummary: '', questionCount: 8,
}

function InterviewModal({ jobId, candidate, targetStage, onClose, onSent }: {
  jobId: string; candidate: PipelineCandidate; targetStage: string; onClose: () => void; onSent: (info: SentInterviewInfo) => void
}) {
  const [step, setStep] = useState<'loading' | 'config' | 'questions' | 'sent' | 'error'>('loading')
  const [error, setError] = useState('')
  const [form, setForm] = useState<InterviewConfig>(EMPTY_INTERVIEW_CONFIG)
  const [questions, setQuestions] = useState<InterviewQuestion[]>([])
  const [title, setTitle] = useState('')
  const [avatarId, setAvatarId] = useState<AvatarId>(DEFAULT_AVATAR_ID)
  const [sent, setSent] = useState<{ sessionId: string; emailError?: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    let ignore = false
    getInterviewPrefillData(candidate.appId).then(
      res => {
        if (ignore) return
        if ('error' in res) { setError(res.error); setStep('error'); return }
        setForm(f => ({ ...f, ...res }))
        setStep('config')
      },
      err => {
        if (ignore) return
        console.error('Candidature illisible pour l’entretien IA :', err)
        setError('La candidature n’a pas pu être lue : fermez la fenêtre et réessayez.')
        setStep('error')
      },
    )
    return () => { ignore = true }
  }, [candidate.appId])

  const kept = questions.filter(q => q.text.trim())
  // Entretien du pipeline : toujours en vidéo (demande du 2026-11-21), dans la salle /v2.
  const link = sent ? `${window.location.origin}${interviewPath(sent.sessionId, 'video')}` : ''
  // Des questions en cours de rédaction ne se perdent pas d'un clic à côté de la fenêtre : il faut « Annuler » ou ✕.
  const closableByBackdrop = !isPending && step !== 'questions'

  function set(key: keyof InterviewConfig, value: string | number) {
    setForm(f => ({ ...f, [key]: value }))
  }

  function generate() {
    setError('')
    startTransition(async () => {
      const res = await generateInterviewQuestions(form.jobTitle, form.jobDescription, skillsOf(form), form.cvSummary, form.questionCount)
      if ('error' in res) { setError(res.error); return }
      setQuestions(res)
      setStep('questions')
    })
  }

  function writeOwn() {
    setError('')
    startTransition(async () => {
      const defaults = await getEnabledGenericQuestions()
      setQuestions(defaults.map(q => ({ id: q.id, text: q.text, category: q.category, aiGenerated: false })))
      setStep('questions')
    })
  }

  function send() {
    setError('')
    startTransition(async () => {
      // Candidat et poste relus par le serveur sur la candidature (champs en lecture seule dans la fenêtre).
      const res = await sendPipelineInterviewAction({
        applicationId: candidate.appId, jobId, targetStage, questions: kept, title: title.trim() || undefined, avatarId,
      })
      if ('error' in res) { setError(res.error); return }
      setSent(res)
      setStep('sent')
      // Invitation non partie : la carte ne change pas de colonne (le lien est à copier).
      if (!res.emailError) {
        onSent({
          id: res.sessionId, createdAt: new Date().toISOString(),
          candidateName: form.candidateName, candidateEmail: form.candidateEmail, jobTitle: form.jobTitle,
          questionCount: kept.length, title: title.trim() || undefined,
        })
      }
    })
  }

  function copyLink() {
    navigator.clipboard.writeText(link).then(
      () => { setCopied(true); setTimeout(() => setCopied(false), 2000) },
      err => console.error('Copie du lien impossible :', err),
    )
  }

  return (
    // Au-dessus de la barre du site (z-index 9000, site-navbar-client.tsx), comme la fenêtre du funnel : sinon le haut de
    // la fenêtre passait sous la barre.
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={e => { if (e.target === e.currentTarget && closableByBackdrop) onClose() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="interview-modal-title"
        className="w-full max-w-2xl rounded-3xl overflow-hidden max-h-[90vh] flex flex-col" style={{ background: 'var(--page-bg, var(--color-background))', border: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-3 px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: 'rgba(124,58,237,0.14)' }}>
            <Brain className="h-5 w-5" style={{ color: '#7c3aed' }} aria-hidden />
          </div>
          <div className="flex-1 min-w-0">
            {/* Tailles écrites ici : la règle globale des titres (globals.css) l'emporte sur les classes. */}
            <h2 id="interview-modal-title" className="truncate" style={{ color: 'var(--color-text)', fontSize: '0.95rem', fontWeight: 600, lineHeight: 1.4, letterSpacing: 0 }}>
              Entretien IA — {candidate.candidateName || candidate.candidateEmail}
            </h2>
            <p className="text-xs truncate" style={{ color: 'var(--color-text-muted)' }}>L&apos;IA génère ou ajuste les questions et analyse les réponses</p>
          </div>
          {!isPending && (
            <button onClick={onClose} aria-label="Fermer" className="text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"><X className="h-5 w-5" /></button>
          )}
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {step === 'loading' && (
            <div className="flex flex-col items-center gap-3 py-8">
              <Loader2 className="h-6 w-6 animate-spin" style={{ color: '#7c3aed' }} aria-hidden />
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>Chargement de la candidature…</p>
            </div>
          )}

          {step === 'error' && (
            <p role="alert" className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.08)', color: '#b91c1c' }}>{error}</p>
          )}

          {step === 'config' && (
            <>
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl" style={{ background: 'var(--color-surface)', border: '1px solid rgba(16,185,129,0.35)' }}>
                <Sparkles className="h-4 w-4 shrink-0" style={{ color: '#10b981' }} aria-hidden />
                <p className="text-sm" style={{ color: '#047857' }}>Pré-rempli depuis la candidature : le candidat et le poste sont ceux de la candidature ; ajustez le reste si besoin.</p>
              </div>
              <InterviewConfigForm value={form} onChange={set} readOnly={['candidateName', 'candidateEmail', 'jobTitle']}
                avatarId={avatarId} onAvatarChange={setAvatarId} />
              {error && <p role="alert" className="text-sm" style={{ color: '#b91c1c' }}>{error}</p>}
              <div className="space-y-3">
                <button onClick={generate} disabled={!form.candidateName || !form.jobTitle || isPending}
                  className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl font-semibold text-sm disabled:opacity-40 transition-all"
                  style={{ background: '#7c3aed', color: 'white', boxShadow: '0 8px 20px rgba(124,58,237,0.3)' }}>
                  {isPending ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Préparation des questions…</>
                    : <><Brain className="h-4 w-4" aria-hidden />Générer les questions <ChevronRight className="h-4 w-4" aria-hidden /></>}
                </button>
                <button onClick={writeOwn} disabled={!form.candidateName || !form.jobTitle || isPending}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl font-semibold text-sm disabled:opacity-40 transition-all"
                  style={{ background: 'var(--color-surface)', color: '#7c3aed', border: '1.5px solid rgba(124,58,237,0.35)' }}>
                  <PenLine className="h-4 w-4" aria-hidden />Écrire ou importer mes questions
                </button>
              </div>
            </>
          )}

          {step === 'questions' && (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 style={{ color: 'var(--color-text)', fontSize: '1rem', fontWeight: 700, lineHeight: 1.4, letterSpacing: 0 }}>Questions de l&apos;entretien</h3>
                  <p className="text-sm mt-0.5 truncate" style={{ color: 'var(--color-text-muted)' }}>{form.candidateName} · {form.jobTitle}</p>
                </div>
                <button onClick={() => { setError(''); setStep('config') }} disabled={isPending}
                  className="text-sm px-3 py-1.5 rounded-lg transition-all shrink-0"
                  style={{ color: 'var(--color-text-muted)', border: '1px solid var(--color-border)', background: 'none', cursor: 'pointer' }}>
                  ← Modifier
                </button>
              </div>
              <div>
                <label htmlFor="interview-title" className="block text-xs font-semibold mb-1.5 uppercase tracking-widest" style={{ color: 'var(--color-text-muted)' }}>Titre de l&apos;entretien (facultatif)</label>
                <input id="interview-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={120}
                  placeholder="Ex. Entretien test technique"
                  className="w-full px-3 py-2 rounded-xl text-sm outline-none"
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
              </div>
              <InterviewQuestionsEditor questions={questions} onChange={setQuestions} disabled={isPending}
                tuning={{ jobTitle: form.jobTitle, jobDescription: form.jobDescription, jobSkills: skillsOf(form), cvSummary: form.cvSummary, questionCount: form.questionCount }} />
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                {kept.length} question{kept.length > 1 ? 's' : ''} — le candidat recevra exactement cette liste.
              </p>
              {error && <p role="alert" className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.08)', color: '#b91c1c' }}>{error}</p>}
            </>
          )}

          {step === 'sent' && sent && (
            <div className="text-center py-2">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ background: 'rgba(16,185,129,0.12)' }}>
                {sent.emailError ? <Brain className="h-6 w-6" style={{ color: '#10b981' }} aria-hidden /> : <Mail className="h-6 w-6" style={{ color: '#10b981' }} aria-hidden />}
              </div>
              <p className="text-base font-bold mb-1" style={{ color: 'var(--color-text)' }}>Entretien créé pour {form.candidateName}</p>
              {sent.emailError ? (
                <p role="alert" className="text-sm mb-5" style={{ color: '#b45309' }}>
                  L&apos;email n&apos;a pas pu être envoyé ({sent.emailError}). Copiez le lien ci-dessous et envoyez-le vous-même au candidat ; la carte reste dans sa colonne.
                </p>
              ) : (
                <p className="text-sm mb-5" style={{ color: 'var(--color-text-muted)' }}>
                  L&apos;invitation a été envoyée à <span style={{ color: 'var(--color-text)' }}>{form.candidateEmail}</span>.
                </p>
              )}
              <div className="flex items-center gap-2 p-3 rounded-xl text-left" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <span className="flex-1 text-xs font-mono truncate" style={{ color: 'var(--color-text-muted)' }}>{link}</span>
                <button onClick={copyLink}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-all"
                  style={{ background: copied ? 'rgba(16,185,129,0.14)' : 'rgba(124,58,237,0.12)', color: copied ? '#047857' : '#7c3aed' }}>
                  {copied ? <><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />Copié</> : <><Copy className="h-3.5 w-3.5" aria-hidden />Copier le lien</>}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="p-6 pt-0 shrink-0 flex gap-3">
          {step === 'questions' ? (
            <>
              <button onClick={onClose} disabled={isPending} className="flex-1 py-3 rounded-2xl text-sm font-semibold transition-opacity hover:opacity-70 disabled:opacity-40"
                style={{ background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>Annuler</button>
              <button onClick={send} disabled={isPending || kept.length === 0}
                className="flex-[2] flex items-center justify-center gap-2 py-3 rounded-2xl text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
                style={{ background: '#7c3aed', color: 'white', boxShadow: '0 8px 20px rgba(124,58,237,0.3)' }}>
                {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />} Envoyer l&apos;invitation
              </button>
            </>
          ) : step === 'sent' || step === 'error' ? (
            <button onClick={onClose} className="w-full py-3 rounded-2xl text-sm font-semibold transition-opacity hover:opacity-90"
              style={{ background: '#7c3aed', color: 'white' }}>Fermer</button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function EmailModal({ candidate, jobId, onSent, onClose }: { candidate: PipelineCandidate; jobId: string; onSent: (email: PipelineEmail) => void; onClose: () => void }) {
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  function send() {
    setError('')
    if (!subject.trim() || !message.trim()) { setError('Objet et message requis'); return }
    startTransition(async () => {
      const res = await sendCandidateEmailAction({ applicationId: candidate.appId, jobId, subject, message })
      if (res.error || !res.email) setError(res.error ?? 'Erreur')
      else { onSent(res.email); setSent(true) }
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden" style={{ background: 'var(--color-background)', border: '1px solid var(--color-border)' }}>
        <div className="flex items-center justify-between px-6 py-4" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <h2 className="font-semibold text-[var(--color-text)] text-sm flex items-center gap-2">
            <Mail className="h-4 w-4" /> Email à {candidate.candidateName || candidate.candidateEmail}
          </h2>
          <button onClick={onClose} className="text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"><X className="h-5 w-5" /></button>
        </div>
        {sent ? (
          <div className="p-6 text-center space-y-3">
            <CheckCircle2 className="h-8 w-8 mx-auto" style={{ color: '#10b981' }} />
            <p className="text-sm" style={{ color: 'var(--color-text)' }}>Email envoyé avec succès.</p>
            <button onClick={onClose} className="w-full py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-80"
              style={{ background: 'var(--color-primary)', color: 'white' }}>Fermer</button>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5 uppercase tracking-widest" style={{ color: 'var(--color-text-muted)' }}>Objet</label>
              <input value={subject} onChange={e => setSubject(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5 uppercase tracking-widest" style={{ color: 'var(--color-text-muted)' }}>Message</label>
              <textarea value={message} onChange={e => setMessage(e.target.value)} rows={6}
                className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid var(--color-border)', color: 'var(--color-text)', resize: 'vertical' }} />
            </div>
            {error && <p className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.08)', color: '#ef4444' }}>{error}</p>}
            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-70"
                style={{ background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>Annuler</button>
              <button onClick={send} disabled={isPending}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-80"
                style={{ background: 'var(--color-primary)', color: 'white' }}>
                {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />} Envoyer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const DELIVERY_UI: Record<PipelineEmail['delivery'], { label: string; color: string }> = {
  sent: { label: 'Envoyé', color: '#10b981' },
  failed: { label: 'Échec d\'envoi', color: '#ef4444' },
  processing: { label: 'Envoi en cours', color: '#f59e0b' },
}

// Side column (not a funnel stage): one card per candidate who received a personalised
// email, showing delivery state and whether they answered — via the "Répondre" button in
// the email (tracked automatically) or marked by hand by the recruiter.
function EmailsColumn({ candidates, emails, onReplied, className = '' }: {
  candidates: PipelineCandidate[]; emails: PipelineEmail[]; onReplied: (emailId: string, repliedAt: string | undefined) => void; className?: string
}) {
  const byApp = new Map<string, PipelineEmail[]>()
  for (const e of emails) { if (!byApp.has(e.applicationId)) byApp.set(e.applicationId, []); byApp.get(e.applicationId)!.push(e) }
  const cards = candidates.filter(c => byApp.has(c.appId))
  const awaiting = emails.filter(e => !e.repliedAt).length

  return (
    <div className={`shrink-0 snap-start rounded-2xl flex flex-col w-[86vw] sm:w-[300px] max-h-[calc(100vh-220px)] ${className}`}
      style={{ background: '#F5F3EE', border: '1px solid rgba(0,0,0,0.05)' }}>
      <div className="flex items-center justify-between px-3.5 py-3 shrink-0">
        <span className="text-[13px] font-bold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
          <Mail className="h-3.5 w-3.5" style={{ color: '#3b82f6' }} />
          Emails envoyés
          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(0,0,0,0.06)', color: 'var(--color-text-muted)' }}>{cards.length}</span>
        </span>
        {awaiting > 0 && <span className="text-[11px] font-semibold" style={{ color: '#f59e0b' }}>{awaiting} sans réponse</span>}
      </div>
      <div className="flex-1 overflow-y-auto px-2.5 pb-2.5" style={{ minHeight: 140 }}>
        {cards.length === 0 ? (
          <p className="text-xs text-center py-8" style={{ color: 'var(--color-text-muted)', opacity: 0.6 }}>Aucun email envoyé</p>
        ) : cards.map(c => <EmailCard key={c.appId} candidate={c} emails={byApp.get(c.appId)!} onReplied={onReplied} />)}
      </div>
    </div>
  )
}

// Grand écran (dès 1440 px) : les e-mails quittent le tableau pour le rail de gauche, mêmes cartes (échanges, « Marquer
// comme répondu »), celles qui attendent une réponse en tête. Le tableau gagne une colonne.
function EmailsRail({ candidates, emails, onReplied }: {
  candidates: PipelineCandidate[]; emails: PipelineEmail[]; onReplied: (emailId: string, repliedAt: string | undefined) => void
}) {
  const byApp = new Map<string, PipelineEmail[]>()
  for (const e of emails) { if (!byApp.has(e.applicationId)) byApp.set(e.applicationId, []); byApp.get(e.applicationId)!.push(e) }
  const waiting = (c: PipelineCandidate) => byApp.get(c.appId)!.some(e => !e.repliedAt)
  const cards = candidates.filter(c => byApp.has(c.appId)).sort((a, b) => Number(waiting(b)) - Number(waiting(a)))
  const awaiting = emails.filter(e => !e.repliedAt).length
  return (
    <section aria-label="E-mails envoyés" className="rounded-2xl p-3.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      <h2 className="flex items-center justify-between gap-2 mb-2.5 font-semibold uppercase" style={{ color: 'var(--color-text-muted)', fontSize: 11, letterSpacing: '0.06em', lineHeight: 1.4 }}>
        <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" aria-hidden />E-mails envoyés</span>
        {awaiting > 0 && <span className="normal-case tracking-normal text-[11px]" style={{ color: '#b45309' }}>{awaiting} sans réponse</span>}
      </h2>
      {cards.length === 0
        ? <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Aucun e-mail envoyé.</p>
        : <div className="max-h-[42vh] overflow-y-auto -mx-1 px-1">{cards.map(c => <EmailCard key={c.appId} candidate={c} emails={byApp.get(c.appId)!} onReplied={onReplied} />)}</div>}
    </section>
  )
}

function EmailCard({ candidate, emails, onReplied }: {
  candidate: PipelineCandidate; emails: PipelineEmail[]; onReplied: (emailId: string, repliedAt: string | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const answered = emails.filter(e => e.repliedAt).length
  const failed = emails.some(e => e.delivery === 'failed')

  async function toggle(e: PipelineEmail) {
    setBusyId(e.id)
    const res = await setEmailRepliedAction(e.id, !e.repliedAt)
    setBusyId(null)
    if (!res.error) onReplied(e.id, res.repliedAt)
  }

  return (
    <div className="mb-2.5 rounded-2xl p-3.5" style={{
      background: 'var(--color-surface)', border: '1px solid var(--color-border)',
      borderLeft: `4px solid ${failed ? '#ef4444' : answered === emails.length ? '#10b981' : '#f59e0b'}`,
      boxShadow: '0 1px 2px rgba(11,29,81,0.04), 0 8px 20px -6px rgba(11,29,81,0.08)',
    }}>
      <div className="flex items-start gap-2">
        <Initials name={candidate.candidateName || candidate.candidateEmail} />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold truncate" style={{ color: 'var(--color-text)' }}>{candidate.candidateName || candidate.candidateEmail}</p>
          <p className="text-[11px] truncate" style={{ color: 'var(--color-text-muted)' }}>{emails[0].subject}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(11,29,81,0.07)', color: 'var(--color-text)' }}>
          {emails.length} email{emails.length > 1 ? 's' : ''}
        </span>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
          style={answered > 0 ? { background: 'rgba(16,185,129,0.14)', color: '#10b981' } : { background: 'rgba(245,158,11,0.14)', color: '#f59e0b' }}>
          {answered > 0 ? `${answered} réponse${answered > 1 ? 's' : ''}` : 'En attente de réponse'}
        </span>
        {failed && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(239,68,68,0.14)', color: '#ef4444' }}>Échec d&apos;envoi</span>}
      </div>
      <button onClick={() => setOpen(v => !v)} className="flex items-center gap-1 mt-2.5 text-[11px] font-semibold transition-opacity hover:opacity-70" style={{ color: 'var(--color-text-muted)' }}>
        {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} Échanges
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {emails.map(e => (
            <div key={e.id} className="rounded-xl p-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: '0 4px 10px -4px rgba(11,29,81,0.12)' }}>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold truncate max-w-full" style={{ color: 'var(--color-text)' }}>{e.subject}</span>
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase" style={{ background: `${DELIVERY_UI[e.delivery].color}18`, color: DELIVERY_UI[e.delivery].color }}>
                  {DELIVERY_UI[e.delivery].label}
                </span>
              </div>
              <p className="text-[10px] mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
                {new Date(e.sentAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
              <p className="text-[11px] mt-1.5 leading-snug whitespace-pre-line" style={{ color: 'var(--color-text)' }}>{e.message}</p>
              {e.reply && (
                <div className="mt-2 rounded-lg p-2" style={{ background: 'rgba(16,185,129,0.08)', borderLeft: '3px solid #10b981' }}>
                  <p className="text-[9px] font-bold uppercase tracking-wide mb-0.5" style={{ color: '#059669' }}>Réponse du candidat</p>
                  <p className="text-[11px] leading-snug whitespace-pre-line" style={{ color: 'var(--color-text)' }}>{e.reply}</p>
                </div>
              )}
              {!e.reply && (
                <button onClick={() => toggle(e)} disabled={busyId === e.id}
                  className="flex items-center gap-1 mt-2 text-[10px] font-bold transition-opacity hover:opacity-70 disabled:opacity-50"
                  style={{ color: e.repliedAt ? '#059669' : 'var(--color-primary)' }}>
                  {busyId === e.id ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <CheckCircle2 className="h-2.5 w-2.5" />}
                  {e.repliedAt ? 'Marqué comme répondu — annuler' : 'Marquer comme répondu'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function PipelineClient({
  jobId, offer, initialCandidates, initialStages, initialEmails, clientSide, found, pipeline = null, weights, weightsUnreadable, candidateWeights, savedWeightsUnreadable = false, cvExport, initialInVivier,
}: {
  jobId: string; tenantId: string
  offer: OfferHeader
  initialCandidates: PipelineCandidate[]; initialStages: FunnelStage[]; initialEmails: PipelineEmail[]; pipeline?: { id: string; name: string } | null
  /** Candidatures chez le client et personnes notées par l'IA : avancement du recrutement (recruitment-steps.ts). */
  clientSide: Record<string, { atClient: boolean; closed: boolean; refused: boolean }>; found: number
  /** Poids personnels du recruteur (scoring-weights.ts) : scores reçus déjà recalculés, nouveaux scores recalculés ici. */
  weights: RecruiterWeights; weightsUnreadable: boolean
  /** Poids propres aux candidats de l'offre, par clé candidateWeightsKey (ADR 0049) ; absent : réglage non activé. */
  candidateWeights?: Record<string, WeightsOverride>
  /** Poids de l'offre ou d'un candidat enregistrés mais illisibles : ceux du niveau au-dessus s'appliquent, la page le dit. */
  savedWeightsUnreadable?: boolean
  /** Export « CV format cabinet » de l'organisation ; null : indisponible (stockage non configuré ou état illisible). */
  cvExport: CvExportAccess | null
  /** Candidatures mises au vivier dont le CV est dans les viviers de l'organisation ; null : viviers illisibles. */
  initialInVivier: string[] | null
}) {
  const jobTitle = offer.title
  const [candidates, setCandidates] = useState(initialCandidates)
  const [candWeights, setCandWeights] = useState(() => candidateWeights ?? {})
  const appKey = (appId: string) => candidateWeightsKey({ source: 'application', id: appId })
  const appWeights = (appId: string) => withOverride(weights, candWeights[appKey(appId)])
  /** Barème du score d'une candidature (résumé de ses jugements) ; null : pas de détail, pas de pondération possible. */
  const scaleOf = (c: PipelineCandidate): ActiveScale | null => {
    const scale = c.aiSummary ? scoreBreakdown(c.aiSummary)?.scale : undefined
    return scale && scale !== 'legacy' ? scale : null
  }
  const hasOwnWeights = (c: PipelineCandidate) => { const scale = scaleOf(c); return !!scale && !!candWeights[appKey(c.appId)]?.[scale] }
  /** Poids d'un candidat enregistrés : son score et son avis affichés sont recalculés sur place. */
  function handleCandidateWeightsSaved(appId: string, scale: ActiveScale, saved: ScaleWeights | null) {
    const key = appKey(appId)
    const { [key]: previous, ...others } = candWeights
    const own = mergeOverride(previous, scale, saved)
    const next = own ? { ...others, [key]: own } : others
    setCandWeights(next)
    setCandidates(cs => cs.map(c => {
      if (c.appId !== appId || c.storedScore === undefined || !c.aiSummary) return c
      const shown = displayedScreening(c.storedScore, c.aiSummary, c.storedRecommendation, withOverride(weights, next[key]))
      return { ...c, aiScore: shown.score, aiRecommendation: shown.recommendation }
    }))
  }
  const [exportFor, setExportFor] = useState<PipelineCandidate | null>(null)
  const [emails, setEmails] = useState(initialEmails)
  const [stages, setStages] = useState(initialStages)
  const [minScore, setMinScore] = useState(0)
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')
  const [dragging, setDragging] = useState<string | null>(null)
  const [dragOverStage, setDragOverStage] = useState<string | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const [processFor, setProcessFor] = useState<string | null>(null)
  const [koFor, setKoFor] = useState<{ appId: string; report?: string } | null>(null)
  // Candidats mis au vivier dont le CV y est vraiment (null : viviers illisibles).
  const [inVivier, setInVivier] = useState<ReadonlySet<string> | null>(() => initialInVivier && new Set(initialInVivier))
  const [editingId, setEditingId] = useState<string | null>(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  // Grand écran (demande du 2026-11-06) : recherche du rail, phases vides réduites à une bande (dépliées une à une au
  // clic), candidat affiché dans le panneau de droite (dès 1800 px).
  const [query, setQuery] = useState('')
  const [collapseEmpty, setCollapseEmpty] = useState(true)
  const [openedEmpty, setOpenedEmpty] = useState<Set<string>>(new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Texte d'aide du panneau de droite fermé par le recruteur : écran seulement, il revient au rechargement (demande du 2026-11-17).
  const [hintClosed, setHintClosed] = useState(false)

  const [globalError, setGlobalError] = useState<string | null>(null)
  const [autoOpenInterviewFor, setAutoOpenInterviewFor] = useState<string | null>(null)

  function handleMoved(appId: string, status: string) {
    setCandidates(cs => cs.map(c => (c.appId === appId ? { ...c, status, stageStatus: undefined } : c)))
  }

  // Le funnel d'un candidat a changé (étapes validées, personnalisation) : la carte le reflète, et les colonnes créées par le funnel apparaissent.
  function handleFunnelChange(appId: string, steps: FunnelStep[], nextStages?: FunnelStage[]) {
    setCandidates(cs => cs.map(c => (c.appId === appId ? { ...c, funnel: steps } : c)))
    if (nextStages) setStages(withOrphans(nextStages))
  }

  // La candidature suit son funnel : elle passe dans la colonne de l'étape suivante (screening / entretien IA : la fenêtre correspondante s'ouvre).
  function moveFromFunnel(appId: string, column: string, autoAction?: string) {
    if (autoAction === 'interview') { setAutoOpenInterviewFor(appId); return }
    // Étape validée à l'instant par le serveur, avec son compte rendu : la copie locale du candidat n'est pas encore à
    // jour (elle n'a pas le compte rendu saisi dans la fenêtre), sa vérification refuserait le passage à tort.
    moveCard(appId, column, { validated: true })
  }

  // « Étape suivante » d'une carte : valide l'étape en cours avec son résultat et son compte rendu enregistrés, puis la
  // carte suit son funnel ; sans résultat enregistré, le funnel du candidat s'ouvre pour le choisir.
  function nextStep(appId: string) {
    const steps = candidates.find(c => c.appId === appId)?.funnel
    const step = steps?.[funnelCurrent(steps)]
    if (!step || busy[appId]) return
    if (!step.result || !hasReport(step)) { setProcessFor(appId); return }
    setCardBusy(appId, 'Validation en cours')
    const fail = (message: string) => {
      setCardBusy(appId, null)
      setGlobalError(message)
      setTimeout(() => setGlobalError(null), 6000)
    }
    validateStepAction(appId, jobId, step.id, {}).then(res => {
      if (res.error || !res.funnel) { fail(res.error ?? 'Validation impossible. Réessayez.'); return }
      setCardBusy(appId, null)
      handleFunnelChange(appId, res.funnel, res.stages)
      if (res.next) moveFromFunnel(appId, res.next.column, res.next.autoAction)
    }, () => fail('Validation impossible. Réessayez.'))
  }

  // Après une modification des phases : une candidature dont la phase a disparu garde sa colonne (elle ne doit jamais « disparaître »).
  function withOrphans(list: FunnelStage[]): FunnelStage[] {
    return withOrphanStages(list, candidates.map(c => c.status)).map(x =>
      list.find(l => l.slug === x.slug) ?? { $id: `orphan-${x.slug}`, tenantId: list[0]?.tenantId ?? '', slug: x.slug, label: x.label, color: x.color, order: x.order })
  }

  // Cards with a server action in flight — the card shows a loader and can't be touched
  // (dragged, clicked, deleted) until the action settles.
  const [busy, setBusy] = useState<Record<string, string>>({})
  function setCardBusy(appId: string, label: string | null) {
    setBusy(b => {
      const next = { ...b }
      if (label) next[appId] = label
      else delete next[appId]
      return next
    })
  }

  function triggerScreening(appId: string, toStage?: string) {
    // Colonne de destination : la phase « screening » de ce pipeline (jamais un identifiant écrit en dur).
    const target = toStage ?? stages.find(s => getStageAutoAction(s) === 'screening')?.slug
    setCardBusy(appId, 'Screening IA en cours')
    launchScreeningAction(appId, jobId, target).then(res => {
      if (res.error) { setGlobalError(res.error); setTimeout(() => setGlobalError(null), 5000); return }
      handleScreeningDone(appId, res.score!, res.recommendation, res.summary, target)
    }).finally(() => setCardBusy(appId, null))
  }

  // Shared by drag-and-drop and the card's quick-action button (Accepter) —
  // optimistic update with rollback if the server call fails. If the target stage has a
  // suggested action configured, drop it straight into that action instead of leaving the
  // recruiter to notice and click a separate suggestion pill.
  function moveCard(appId: string, stageSlug: string, { validated = false }: { validated?: boolean } = {}) {
    const autoAction = getStageAutoAction(stages.find(s => s.slug === stageSlug))
    const candidate = candidates.find(c => c.appId === appId)

    // Compte rendu obligatoire avant de quitter l'étape en cours (règle vérifiée aussi par le serveur, qui seul juge après
    // une validation : `validated`).
    const blocking = !validated && candidate?.funnel ? stepBlockingMove(candidate.funnel, stages, candidate.status, stageSlug) : null
    if (blocking) {
      setGlobalError(moveRefusalMessage(blocking))
      setTimeout(() => setGlobalError(null), 6000)
      return
    }

    // Interview: never move the card just because it was dropped here — the card only
    // really belongs in this stage once the invite is actually sent (handleInterviewSent
    // does the real move then). Opening the modal without moving means a cancel simply
    // leaves the card exactly where it was, nothing to roll back.
    if (autoAction === 'interview') {
      setAutoOpenInterviewFor(appId)
      return
    }

    const previousStatus = candidate?.status
    handleMoved(appId, stageSlug)

    const screeningFollows = autoAction === 'screening' && candidate?.aiScore === undefined
    // When a screening follows, its loader takes over the card (and clears itself) — the
    // plain move only shows its own loader when nothing longer is about to run.
    if (!screeningFollows) setCardBusy(appId, 'Déplacement en cours')
    moveApplicationStage(appId, jobId, stageSlug, true).then(res => {
      if (res.error) {
        setGlobalError(res.error)
        if (previousStatus) handleMoved(appId, previousStatus)
        setTimeout(() => setGlobalError(null), 5000)
      }
    }).finally(() => { if (!screeningFollows) setCardBusy(appId, null) })

    if (screeningFollows) triggerScreening(appId, stageSlug)
  }

  function handleDrop(stageSlug: string) {
    setDragOverStage(null)
    if (!dragging) return
    const appId = dragging
    setDragging(null)

    if (busy[appId]) return
    const candidate = candidates.find(c => c.appId === appId)
    const targetStage = stages.find(s => s.slug === stageSlug)
    if (candidate && targetStage && targetStage.order < minAllowedOrder(candidate, stages)) {
      setGlobalError('Cette candidature a déjà dépassé cette étape — impossible de revenir en arrière.')
      setTimeout(() => setGlobalError(null), 4000)
      return
    }

    moveCard(appId, stageSlug)
  }

  function handleScreeningDone(appId: string, stored: number, recommendation?: string, summary?: string, stageSlug?: string) {
    // Score enregistré aux poids par défaut : affiché aux poids du recruteur pour ce candidat, comme au chargement de la page.
    const shown = summary ? displayedScreening(stored, summary, recommendation, appWeights(appId)) : { score: stored, recommendation }
    setCandidates(cs => cs.map(c => c.appId === appId
      ? {
          ...c, status: stageSlug && stages.some(s => s.slug === stageSlug) ? stageSlug : c.status, aiScore: shown.score,
          aiRecommendation: shown.recommendation ?? c.aiRecommendation, aiSummary: summary ?? c.aiSummary,
          storedScore: stored, storedRecommendation: recommendation ?? c.storedRecommendation,
        }
      : c))
  }

  // Fires only once the invite is actually sent (never on prepare/cancel) — this is the
  // single moment the card both gains its interview entry and moves into the target stage.
  function handleInterviewSent(appId: string, targetStage: string, info: SentInterviewInfo) {
    setCandidates(cs => cs.map(c => c.appId === appId
      ? {
          ...c, status: targetStage,
          interviews: [{ id: info.id, title: info.title, status: 'pending', createdAt: info.createdAt, candidateName: info.candidateName, candidateEmail: info.candidateEmail, jobTitle: info.jobTitle, questionCount: info.questionCount, transcriptLength: 0 }, ...c.interviews],
        }
      : c))
  }

  function handleEmailSent(email: PipelineEmail) {
    setEmails(es => [email, ...es])
  }

  function handleEmailReplied(emailId: string, repliedAt: string | undefined) {
    setEmails(es => es.map(e => e.id === emailId ? { ...e, repliedAt } : e))
  }

  function handleRenameInterview(appId: string, interviewId: string, title: string) {
    setCandidates(cs => cs.map(c => c.appId === appId
      ? { ...c, interviews: c.interviews.map(iv => iv.id === interviewId ? { ...iv, title: title || undefined } : iv) }
      : c))
  }

  const koCandidate = koFor ? candidates.find(c => c.appId === koFor.appId) ?? null : null
  const processCandidate = processFor ? candidates.find(c => c.appId === processFor) ?? null : null
  const interviewTargetStage = stages.find(s => getStageAutoAction(s) === 'interview')?.slug ?? 'interview'

  function handleDelete(appId: string) {
    if (!window.confirm('Supprimer définitivement cette candidature du pipeline ?')) return
    setCardBusy(appId, 'Suppression en cours')
    deleteApplicationAction(appId, jobId).then(res => {
      if (res.error) {
        setGlobalError(res.error)
        setTimeout(() => setGlobalError(null), 5000)
        return
      }
      setCandidates(cs => cs.filter(c => c.appId !== appId))
    }).finally(() => setCardBusy(appId, null))
  }

  // Échec (KO, ADR 0077) : le candidat quitte les colonnes pour la liste affichée dessous.
  const out = outStatuses(stages)
  const boardStages = stages.filter(s => s.slug !== out.vivier && s.slug !== out.candidate)
  function showError(message: string) {
    setGlobalError(message)
    setTimeout(() => setGlobalError(null), 8000)
  }
  function handleKo(appId: string, result: KoResult) {
    setKoFor(null)
    setSelectedId(id => (id === appId ? null : id))
    setCandidates(cs => cs.map(c => (c.appId === appId ? { ...c, status: result.status, stageStatus: undefined, funnel: result.funnel } : c)))
    if (result.inVivier) markInVivier(appId)
    if (result.notice) showError(result.notice)
  }
  const markInVivier = (appId: string) => setInVivier(prev => prev && new Set(prev).add(appId))

  const byStage = useMemo(() => {
    const map = new Map<string, PipelineCandidate[]>()
    for (const stage of stages) map.set(stage.slug, [])
    const q = query.trim().toLocaleLowerCase('fr')
    for (const c of candidates) {
      if (c.aiScore !== undefined && c.aiScore < minScore) continue
      if (q && !`${c.candidateName} ${c.candidateEmail}`.toLocaleLowerCase('fr').includes(q)) continue
      if (!map.has(c.status)) map.set(c.status, []) // unknown/legacy status → its own column
      map.get(c.status)!.push(c)
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const av = a.aiScore ?? -1
        const bv = b.aiScore ?? -1
        return sortDir === 'desc' ? bv - av : av - bv
      })
    }
    return map
  }, [candidates, minScore, sortDir, stages, query])

  // Stats bar — total counts per stage, always unfiltered (independent of the score slider
  // above, which only affects which cards are visible in the columns).
  const sortedStagesForStats = [...stages].sort((a, b) => a.order - b.order)
  const stageStats = sortedStagesForStats.map(stage => ({
    stage, count: candidates.filter(c => c.status === stage.slug).length,
  }))

  const editingCandidate = candidates.find(c => c.appId === editingId)
  const selected = candidates.find(c => c.appId === selectedId) ?? null

  // Déplacement depuis le panneau : même règle que le glisser-déposer (pas de retour avant une étape déjà faite).
  function moveFromPanel(appId: string, stageSlug: string) {
    const candidate = candidates.find(c => c.appId === appId)
    const target = stages.find(s => s.slug === stageSlug)
    if (busy[appId] || !candidate || !target) return
    if (target.order < minAllowedOrder(candidate, stages)) {
      setGlobalError('Cette candidature a déjà dépassé cette étape — impossible de revenir en arrière.')
      setTimeout(() => setGlobalError(null), 4000)
      return
    }
    moveCard(appId, stageSlug)
  }

  // ── Grand écran (dès 1440 px, demande du 2026-11-06) : recherche, score minimum, tri, phases vides réduites, e-mails
  // et raccourcis dans un rail à gauche ; le tableau gagne la colonne des e-mails.
  const railCard = 'rounded-2xl p-3.5'
  const railCardStyle = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
  const railHeadingStyle = { color: 'var(--color-text-muted)', fontSize: 11, letterSpacing: '0.06em', lineHeight: 1.4 }
  const railRow = 'w-full flex items-center justify-between gap-2 py-1.5 text-[13px] bg-transparent border-0 p-0 cursor-pointer rounded-sm no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
  const rail = (
    <aside aria-label="Filtres et e-mails" className="hidden min-[90rem]:flex flex-col gap-3 sticky top-[84px]">
      <label className="relative block">
        <span className="sr-only">Rechercher un candidat</span>
        <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={{ color: 'var(--color-text-muted)' }} />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Rechercher un candidat…"
          className="h-10 w-full pl-9 pr-3 rounded-xl text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--color-text)"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
      </label>
      <div className={railCard} style={railCardStyle}>
        <h2 className="font-semibold uppercase mb-2" style={railHeadingStyle}>Affichage</h2>
        <label className="block text-[13px]" style={{ color: 'var(--color-text)' }}>
          <span className="flex items-center justify-between mb-1.5">Score min. <b className="tabular-nums">{minScore}</b></span>
          <input type="range" min={0} max={100} step={5} value={minScore} onChange={e => setMinScore(Number(e.target.value))} className="w-full accent-(--color-primary)" />
        </label>
        <button type="button" onClick={() => setSortDir(d => (d === 'desc' ? 'asc' : 'desc'))} className={`${railRow} mt-1.5`} style={{ color: 'var(--color-text)' }}>
          Tri par score
          <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>
            {sortDir === 'desc' ? <><ArrowDownWideNarrow className="h-3.5 w-3.5" aria-hidden />décroissant</> : <><ArrowUpWideNarrow className="h-3.5 w-3.5" aria-hidden />croissant</>}
          </span>
        </button>
        <button type="button" aria-pressed={collapseEmpty} onClick={() => { setCollapseEmpty(v => !v); setOpenedEmpty(new Set()) }} className={railRow} style={{ color: 'var(--color-text)' }}>
          Phases vides
          <span className="text-xs font-semibold" style={{ color: collapseEmpty ? 'var(--color-primary)' : 'var(--color-text-muted)' }}>{collapseEmpty ? 'réduites' : 'affichées'}</span>
        </button>
      </div>
      <EmailsRail candidates={candidates} emails={emails} onReplied={handleEmailReplied} />
      <div className={railCard} style={railCardStyle}>
        <h2 className="font-semibold uppercase mb-1" style={railHeadingStyle}>Raccourcis</h2>
        <Link href={`/recruiter/pipeline/${jobId}/matching`} className={railRow} style={{ color: 'var(--color-text)' }}>
          <span className="inline-flex items-center gap-2"><Brain className="h-3.5 w-3.5" aria-hidden />Matching IA</span><ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
        <a href={`/jobs/${jobId}`} target="_blank" rel="noopener noreferrer" className={railRow} style={{ color: 'var(--color-text)' }}>
          <span className="inline-flex items-center gap-2"><ExternalLink className="h-3.5 w-3.5" aria-hidden />Voir l’offre publiée</span>
        </a>
        <button type="button" onClick={() => setConfigOpen(true)} className={railRow} style={{ color: 'var(--color-text)' }}>
          <span className="inline-flex items-center gap-2"><Settings2 className="h-3.5 w-3.5" aria-hidden />Étapes de cette offre</span>
        </button>
      </div>
    </aside>
  )

  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <RecruitmentHeader offer={offer} current="funnel" width="max-w-[1400px] min-[90rem]:max-w-[1920px] px-6 min-[90rem]:px-8"
        progress={recruitmentProgress(candidates.map(c => {
          const { refused = false, atClient = false, closed = false } = clientSide[c.appId] ?? {}
          return { status: c.status, atClient, closed, retained: !refused && isRetained(c.funnel ?? [], c.status, resolveStatus(stages, 'accepted')) }
        }), stages, found)}
        metaExtra={
          <Link href={`/recruiter/funnel?tab=phases${pipeline ? `&pipeline=${pipeline.id}` : ''}`} className="font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
            Colonnes : {pipeline?.name ?? 'Pipeline par défaut'} · gérer
          </Link>
        }
        actions={<>
          <label className="flex min-[90rem]:hidden items-center gap-2 text-xs font-medium" style={{ color: 'var(--hero-fg-muted)' }}>
            Score min.
            <input type="range" min={0} max={100} step={5} value={minScore}
              onChange={e => setMinScore(Number(e.target.value))} />
            <span style={{ color: 'var(--hero-fg)', fontWeight: 700, minWidth: 26, display: 'inline-block' }}>{minScore}</span>
          </label>
          <button onClick={() => setSortDir(d => (d === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex min-[90rem]:hidden items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80"
            style={{ background: 'var(--hero-control)', color: 'var(--hero-fg)', border: '1px solid var(--hero-line)' }}>
            {sortDir === 'desc' ? <ArrowDownWideNarrow className="h-3.5 w-3.5" /> : <ArrowUpWideNarrow className="h-3.5 w-3.5" />}
            Score
          </button>
          <StageStatsButton stats={stageStats} total={candidates.length} />
          <ScoringWeightsButton scale="final" weights={weights.final} unreadable={weightsUnreadable} />
          <button onClick={() => setConfigOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80"
            style={{ background: 'rgba(232,163,61,0.15)', color: 'var(--hero-accent)', border: '1px solid rgba(232,163,61,0.3)' }}>
            <Settings2 className="h-3.5 w-3.5" /> Étapes
          </button>
        </>} />

      <div className={`max-w-[1400px] min-[90rem]:max-w-[1920px] mx-auto px-6 min-[90rem]:px-8 py-8 min-[90rem]:py-5 min-[90rem]:grid min-[90rem]:grid-cols-[256px_minmax(0,1fr)] ${selected || !hintClosed ? 'min-[112.5rem]:grid-cols-[256px_minmax(0,1fr)_340px]' : ''} min-[90rem]:gap-5 min-[90rem]:items-start`}>
        {rail}
        <div className="min-w-0">
        <p className="flex items-start gap-2 mb-4 px-4 py-2.5 rounded-xl text-[13px]" style={{ background: '#b4530910', color: '#92400e', border: '1px solid #b4530933' }}>
          <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />
          <span>À chaque étape, un compte rendu explique pourquoi le candidat avance : sans lui, « Étape suivante » et les déplacements de sa carte restent bloqués. Les comptes rendus sont repris dans la réponse au client.</span>
        </p>
        {savedWeightsUnreadable && (
          <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px]" style={{ background: 'rgba(245,158,11,0.12)', color: '#b45309' }}>
            {'Certains poids enregistrés pour cette offre n’ont pas pu être lus\u00a0: pour ces candidats, les poids du niveau au-dessus s’appliquent. Rechargez la page dans un instant.'}
          </p>
        )}
        {globalError && (
          <div className="flex items-center gap-2 mb-4 px-4 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'rgba(239,68,68,0.08)', color: '#ef4444' }}>
            <AlertCircle className="h-4 w-4 shrink-0" /> {globalError}
          </div>
        )}
        <div className="flex gap-4 min-[90rem]:gap-2.5 overflow-x-auto pb-4 snap-x snap-mandatory mbc-board">
          {boardStages.map((stage, stageIndex) => {
            const isFirstStage = stageIndex === 0
            const list = byStage.get(stage.slug) ?? []
            const scored = list.filter(c => c.aiScore !== undefined)
            const avg = scored.length > 0
              ? Math.round(scored.reduce((s, c) => s + (c.aiScore ?? 0), 0) / scored.length)
              : null
            const isOver = dragOverStage === stage.slug
            // Grand écran : une phase vide devient une bande étroite, qui reste une zone de dépôt et se déplie au clic.
            const slim = collapseEmpty && list.length === 0 && !openedEmpty.has(stage.slug)
            return (
              <Fragment key={stage.slug}>
              {slim && (
                <button type="button" title={`${stage.label} : aucun candidat. Cliquez pour déplier la colonne.`}
                  onClick={() => setOpenedEmpty(prev => new Set(prev).add(stage.slug))}
                  onDragOver={e => { e.preventDefault(); setDragOverStage(stage.slug) }}
                  onDragLeave={() => setDragOverStage(prev => (prev === stage.slug ? null : prev))}
                  onDrop={() => handleDrop(stage.slug)}
                  className="hidden min-[90rem]:flex shrink-0 w-11 flex-col items-center gap-2.5 py-3 rounded-2xl cursor-pointer max-h-[calc(100vh-220px)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
                  style={{ background: isOver ? `${stage.color}14` : '#F5F3EE', border: `1px dashed ${isOver ? stage.color : 'rgba(0,0,0,0.14)'}`, color: 'var(--color-text-muted)', minHeight: 320 }}>
                  <span aria-hidden className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: stage.color }} />
                  <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(0,0,0,0.06)' }}>0</span>
                  <span className="text-xs font-semibold whitespace-nowrap [writing-mode:vertical-rl] rotate-180">{stage.label}</span>
                </button>
              )}
              <div
                className={`shrink-0 snap-start rounded-2xl flex flex-col w-[86vw] sm:w-[300px] min-[90rem]:w-[232px] max-h-[calc(100vh-220px)] ${slim ? 'min-[90rem]:hidden' : ''}`}
                style={{ background: '#F5F3EE', border: '1px solid rgba(0,0,0,0.05)' }}
                onDragOver={e => { e.preventDefault(); setDragOverStage(stage.slug) }}
                onDragLeave={() => setDragOverStage(prev => (prev === stage.slug ? null : prev))}
                onDrop={() => handleDrop(stage.slug)}>
                <div className="flex items-center justify-between px-3.5 py-3 shrink-0">
                  <span className="text-[13px] font-bold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: stage.color }} />
                    {stage.label}
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(0,0,0,0.06)', color: 'var(--color-text-muted)' }}>
                      {list.length}
                    </span>
                  </span>
                  {avg !== null && (
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--color-text-muted)' }}>Ø {avg}/100</span>
                  )}
                </div>
                {isFirstStage && (
                  <div className="px-2.5 pb-2 shrink-0">
                    <Link href={`/recruiter/pipeline/${jobId}/matching`}
                      className="group flex items-center justify-center gap-2 w-full py-2 rounded-xl text-xs font-bold no-underline transition-all hover:-translate-y-px"
                      style={{ background: 'rgba(139,92,246,0.1)', color: '#7c3aed', border: '1px dashed rgba(139,92,246,0.45)' }}>
                      <Brain className="h-3.5 w-3.5" /> Voir la liste du Matching IA
                      <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </div>
                )}
                <div className="flex-1 overflow-y-auto px-2.5 pb-2.5 transition-colors rounded-b-2xl" style={{
                  background: isOver ? `${stage.color}14` : 'transparent',
                  boxShadow: isOver ? `inset 0 0 0 2px ${stage.color}80` : 'inset 0 0 0 2px transparent',
                  minHeight: 140,
                }}>
                  {list.length === 0 ? (
                    <p className="text-xs text-center py-8" style={{ color: 'var(--color-text-muted)', opacity: 0.6 }}>Aucun candidat</p>
                  ) : list.map(c => (
                    // Clic sur la carte (hors boutons et liens) : le candidat s'affiche dans le panneau de droite (dès 1800 px).
                    <div key={c.appId} data-selected={selectedId === c.appId || undefined}
                      onClick={e => { if (!(e.target as HTMLElement).closest('a, button, select, input, textarea, label')) setSelectedId(c.appId) }}
                      className="rounded-2xl min-[112.5rem]:data-selected:[&>div]:outline-2 min-[112.5rem]:data-selected:[&>div]:outline-(--color-primary)">
                    <CandidateCard candidate={c} jobId={jobId} jobTitle={jobTitle} stages={stages} stageColor={stage.color}
                      suggestedAction={getStageAutoAction(stage)}
                      autoOpenInterview={autoOpenInterviewFor === c.appId}
                      onAutoOpened={() => setAutoOpenInterviewFor(null)}
                      interviewTargetStage={interviewTargetStage}
                      busyLabel={busy[c.appId]} onRunScreening={appId => triggerScreening(appId)} onInterviewSent={handleInterviewSent} onRenameInterview={handleRenameInterview} onEmailSent={handleEmailSent}
                      onQuickMove={moveCard} onKo={() => setKoFor({ appId: c.appId })} onDragStart={setDragging}
                      onOpenEdit={() => setEditingId(c.appId)} onOpenHistory={() => setHistoryId(c.appId)}
                      onOpenProcess={() => setProcessFor(c.appId)} onNextStep={() => nextStep(c.appId)}
                      // Profil d'un chasseur : pas de compte candidat, l'export ne le connaît pas (loadCandidate).
                      cabinetCv={c.status === 'accepted' && !c.hunterName && cvExport ? (cvExport.template ? () => setExportFor(c) : 'setup') : undefined}
                      ownWeights={hasOwnWeights(c)} weightsEnabled={!!candidateWeights}
                      onDelete={() => handleDelete(c.appId)} />
                    </div>
                  ))}
                </div>
              </div>
              </Fragment>
            )
          })}
          <EmailsColumn candidates={candidates} emails={emails} onReplied={handleEmailReplied} className="min-[90rem]:hidden" />
        </div>
        <KoList jobId={jobId} candidates={[...new Set([out.candidate, out.vivier])].flatMap(slug => byStage.get(slug) ?? [])} vivierStatus={out.vivier} inVivier={inVivier}
          onRestored={(appId, res) => { handleFunnelChange(appId, res.funnel, res.stages); handleMoved(appId, res.status) }}
          onAddedToVivier={markInVivier} onDelete={handleDelete} onError={showError} />
        </div>
        {selected ? (
          <CandidatePanel key={selected.appId} candidate={selected} stages={stages} targets={boardStages} onKo={() => setKoFor({ appId: selected.appId })} busyLabel={busy[selected.appId]}
            ownWeights={hasOwnWeights(selected)} weightsEnabled={!!candidateWeights}
            onMove={slug => moveFromPanel(selected.appId, slug)}
            onOpenProcess={() => setProcessFor(selected.appId)} onOpenEdit={() => setEditingId(selected.appId)} onClose={() => setSelectedId(null)} />
        ) : !hintClosed && (
          <aside className="hidden min-[112.5rem]:flex items-start gap-2 sticky top-[84px] rounded-[20px] p-4 text-[13px]" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-muted)' }}>
            <p className="flex-1">Cliquez sur une carte pour afficher le candidat ici : sa phase, son score, les déplacements possibles et son historique.</p>
            <button type="button" onClick={() => setHintClosed(true)} aria-label="Fermer l’aide" title="Fermer l’aide"
              className="w-8 h-8 -mr-1.5 -mt-1 shrink-0 rounded-lg inline-flex items-center justify-center cursor-pointer bg-transparent border-0 hover:bg-[color-mix(in_srgb,var(--color-text)_7%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
              style={{ color: 'var(--color-text-muted)' }}>
              <X className="h-4 w-4" aria-hidden />
            </button>
          </aside>
        )}
      </div>
      <div className="max-w-[1400px] min-[90rem]:max-w-[1920px] mx-auto px-6 min-[90rem]:px-8 pb-8"><StepFooter jobId={jobId} current="funnel" /></div>

      {cvExport?.template && (
        // key : choix et compte rendu remis à zéro pour chaque candidat
        <EsnExportDialog key={exportFor?.appId ?? 'none'} candidate={exportFor && { id: exportFor.candidateId, name: exportFor.candidateName }}
          onClose={() => setExportFor(null)} endpoint="/api/recruiter/cv-export" loadVersions={getRecruiterCvExportVersions}
          esn={cvExport.template.esn} generationDenied={cvExport.generationDenied} quotaLimited />
      )}
      {configOpen && (
        <StagesConfigModal jobId={jobId} stages={stages} onClose={() => setConfigOpen(false)} onSaved={saved => setStages(withOrphans(saved))} />
      )}
      {processCandidate && (
        <FunnelModal key={processCandidate.appId} jobId={jobId} candidate={processCandidate} stages={stages} pipelineName={pipeline?.name ?? 'Pipeline par défaut'}
          onClose={() => setProcessFor(null)}
          onFunnelChange={handleFunnelChange}
          onMoveTo={(column, autoAction) => moveFromFunnel(processCandidate.appId, column, autoAction)}
          onKo={report => { setProcessFor(null); setKoFor({ appId: processCandidate.appId, report }) }} />
      )}
      {koCandidate && (
        <KoDialog key={koCandidate.appId} jobId={jobId} candidate={koCandidate} report={koFor?.report} onClose={() => setKoFor(null)} onDone={res => handleKo(koCandidate.appId, res)} />
      )}
      {editingCandidate && (
        <EditCardModal jobId={jobId} candidate={editingCandidate} onClose={() => setEditingId(null)}
          onSaved={(tags, note) => setCandidates(cs => cs.map(c => c.appId === editingCandidate.appId ? { ...c, tags, note } : c))}
          weightsPanel={(() => {
            const scale = candidateWeights ? scaleOf(editingCandidate) : null
            return scale && (
              <CandidateWeightsPanel jobId={jobId} candidateKey={appKey(editingCandidate.appId)} scale={scale} reference={weights[scale]}
                own={candWeights[appKey(editingCandidate.appId)]?.[scale] ?? null}
                onSaved={saved => handleCandidateWeightsSaved(editingCandidate.appId, scale, saved)} />
            )
          })()} />
      )}
      {historyId && (
        <HistoryModal applicationId={historyId} stages={stages} onClose={() => setHistoryId(null)} />
      )}

      <style>{`
        @keyframes mbc-ring { to { transform: rotate(360deg); } }
        @keyframes mbc-sweep { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }
        @keyframes mbc-dot { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-2px); } }
        @keyframes mbc-fade-in { from { opacity: 0; } to { opacity: 1; } }
        .mbc-pipe-card { transition: transform 0.15s ease, box-shadow 0.15s ease; }
        .mbc-pipe-card:hover { transform: translateY(-2px); box-shadow: 0 8px 20px rgba(11,29,81,0.12); }
      `}</style>
    </div>
  )
}

function StagesConfigModal({ jobId, stages, onClose, onSaved }: {
  jobId: string; stages: FunnelStage[]; onClose: () => void; onSaved: (s: FunnelStage[]) => void
}) {
  const [rows, setRows] = useState(stages.map(s => ({ slug: s.slug, label: s.label, color: s.color, autoAction: s.autoAction ?? '' })))
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState('')

  function update(i: number, field: 'label' | 'color' | 'autoAction', value: string) {
    setRows(r => r.map((row, idx) => idx === i ? { ...row, [field]: value } : row))
  }
  function addStage() {
    setRows(r => [...r, { slug: slugify(`nouvelle_etape_${r.length}`), label: 'Nouvelle étape', color: '#6b7280', autoAction: '' }])
  }
  function removeStage(i: number) {
    setRows(r => r.filter((_, idx) => idx !== i))
  }
  function move(i: number, dir: -1 | 1) {
    setRows(r => {
      const next = [...r]
      const j = i + dir
      if (j < 0 || j >= next.length) return next
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }
  function save() {
    setError('')
    if (rows.length === 0) { setError('Il faut au moins une étape'); return }
    startTransition(async () => {
      const payload = rows.map(r => ({
        ...r, slug: r.slug || slugify(r.label),
        autoAction: (r.autoAction || undefined) as FunnelStage['autoAction'],
      }))
      const res = await saveFunnelStagesAction(jobId, payload)
      if (res.error) setError(res.error)
      else if (res.stages) { onSaved(res.stages); onClose() }
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-lg rounded-2xl overflow-hidden max-h-[85vh] flex flex-col" style={{ background: 'var(--color-background)', border: '1px solid var(--color-border)' }}>
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--hero-bg)' }}>
          <h2 className="font-semibold text-[var(--hero-fg)] text-sm">Configurer les étapes du pipeline</h2>
          <button onClick={onClose} className="text-[var(--hero-fg-muted)] hover:text-[var(--hero-fg)] transition-colors"><X className="h-5 w-5" /></button>
        </div>
        <div className="p-6 space-y-2.5 overflow-y-auto">
          {rows.map((row, i) => (
            <div key={i} className="flex items-center gap-2 flex-wrap">
              <div className="flex flex-col gap-0.5">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0}
                  className="disabled:opacity-30" style={{ color: 'var(--color-text-muted)' }}>▲</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1}
                  className="disabled:opacity-30" style={{ color: 'var(--color-text-muted)' }}>▼</button>
              </div>
              <input type="color" value={row.color} onChange={e => update(i, 'color', e.target.value)}
                className="w-8 h-8 rounded cursor-pointer shrink-0" style={{ border: '1px solid var(--color-border)' }} />
              <input value={row.label} onChange={e => update(i, 'label', e.target.value)}
                className="flex-1 min-w-[100px] px-3 py-2 rounded-lg text-sm outline-none"
                style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
              <select value={row.autoAction} onChange={e => update(i, 'autoAction', e.target.value)}
                title="Action suggérée sur les cartes de cette étape"
                className="px-2 py-2 rounded-lg text-xs outline-none"
                style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                <option value="">Aucune action suggérée</option>
                <option value="screening">Suggérer : Screening</option>
                <option value="interview">Suggérer : Entretien</option>
              </select>
              <button type="button" onClick={() => removeStage(i)} className="p-2 rounded-lg" style={{ color: '#ef4444' }}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <button type="button" onClick={addStage}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold transition-opacity hover:opacity-80"
            style={{ background: 'rgba(232,163,61,0.1)', color: '#b8862f', border: '1px dashed rgba(232,163,61,0.4)' }}>
            <Plus className="h-3.5 w-3.5" /> Ajouter une étape
          </button>
          {error && <p className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.08)', color: '#ef4444' }}>{error}</p>}
        </div>
        <div className="flex gap-3 p-6 pt-0 shrink-0">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-70"
            style={{ background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>Annuler</button>
          <button onClick={save} disabled={isPending}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-80"
            style={{ background: 'var(--color-primary)', color: 'white' }}>
            {isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Enregistrement…</> : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  )
}

function EditCardModal({ jobId, candidate, onClose, onSaved, weightsPanel }: {
  jobId: string; candidate: PipelineCandidate; onClose: () => void; onSaved: (tags: string[], note: string) => void
  /** Pondération de ce candidat (ADR 0049), enregistrée à part ; absente : réglage non activé ou score sans détail. */
  weightsPanel?: ReactNode
}) {
  const [tagsInput, setTagsInput] = useState(candidate.tags.join(', '))
  const [note, setNote] = useState(candidate.note)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState('')

  function save() {
    setError('')
    const tags = tagsInput.split(',').map(t => t.trim()).filter(Boolean)
    startTransition(async () => {
      const res = await updateApplicationCardAction(candidate.appId, jobId, { tags, note })
      if (res.error) setError(res.error)
      else { onSaved(tags, note); onClose() }
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl" style={{ background: 'var(--color-background)', border: '1px solid var(--color-border)' }}>
        <div className="flex items-center justify-between px-6 py-4" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--hero-bg)' }}>
          <h2 className="font-semibold text-[var(--hero-fg)] text-sm">{candidate.candidateName || candidate.candidateEmail}</h2>
          <button onClick={onClose} className="text-[var(--hero-fg-muted)] hover:text-[var(--hero-fg)] transition-colors"><X className="h-5 w-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5 uppercase tracking-widest" style={{ color: 'var(--color-text-muted)' }}>
              <TagIcon className="h-3 w-3" /> Étiquettes (séparées par virgule)
            </label>
            <input value={tagsInput} onChange={e => setTagsInput(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm outline-none"
              style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              placeholder="urgent, top profil, relance" />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5 uppercase tracking-widest" style={{ color: 'var(--color-text-muted)' }}>
              <StickyNote className="h-3 w-3" /> Note interne
            </label>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={4}
              className="w-full px-3 py-2 rounded-lg text-sm outline-none" style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid var(--color-border)', color: 'var(--color-text)', resize: 'vertical' }} />
          </div>
          {error && <p className="text-sm px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.08)', color: '#ef4444' }}>{error}</p>}
          <div className="flex gap-3">
            <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-70"
              style={{ background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>Annuler</button>
            <button onClick={save} disabled={isPending}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-80"
              style={{ background: 'var(--color-primary)', color: 'white' }}>
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Enregistrer
            </button>
          </div>
          {weightsPanel}
        </div>
      </div>
    </div>
  )
}

// Panneau du candidat choisi, à droite du tableau dès 1800 px (demande du 2026-11-06) : phase, score, résumé de l'IA,
// déplacements possibles, historique, CV et fiche. Les actions de la carte (screening, entretien, e-mail…) restent sur
// la carte ; « Processus » et « Modifier » ouvrent les mêmes fenêtres qu'elle.
function CandidatePanel({ candidate, stages, targets, onKo, busyLabel, onMove, onOpenProcess, onOpenEdit, onClose, ownWeights = false, weightsEnabled = false }: {
  ownWeights?: boolean; weightsEnabled?: boolean
  candidate: PipelineCandidate; stages: FunnelStage[]; busyLabel?: string
  /** Colonnes du tableau : les seules proposées par « Déplacer vers » (un échec passe par « KO »). */
  targets: FunnelStage[]; onKo: () => void
  onMove: (stageSlug: string) => void; onOpenProcess: () => void; onOpenEdit: () => void; onClose: () => void
}) {
  const [events, setEvents] = useState<FunnelEvent[] | null>(null)
  useEffect(() => {
    let ignore = false
    getEventsAction(candidate.appId).then(list => { if (!ignore) setEvents(list) })
    return () => { ignore = true }
  }, [candidate.appId, candidate.status])
  const sorted = [...targets].sort((a, b) => a.order - b.order)
  const current = stages.find(s => s.slug === candidate.status)
  const minOrder = minAllowedOrder(candidate, stages)
  const reco = candidate.aiRecommendation ? RECO_LABEL[candidate.aiRecommendation] : undefined
  const currentStep = candidate.funnel ? candidate.funnel[funnelCurrent(candidate.funnel)] : undefined
  const stageLabel = (slug: string) => stages.find(s => s.slug === slug)?.label ?? slug
  const muted = { color: 'var(--color-text-muted)' }
  const heading = 'font-semibold uppercase mt-4 mb-2'
  const headingStyle = { ...muted, fontSize: 11, letterSpacing: '0.06em', lineHeight: 1.4 }
  const button = 'h-10 px-3 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold no-underline cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
  const name = candidate.candidateName || candidate.candidateEmail

  return (
    <aside aria-label={`Candidat : ${name}`} className="hidden min-[112.5rem]:block sticky top-[84px] max-h-[calc(100vh-100px)] overflow-y-auto rounded-[20px] p-4"
      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      <div className="flex items-start gap-2.5">
        <Initials name={name} />
        <div className="min-w-0 flex-1">
          <h2 className="font-bold truncate" style={{ color: 'var(--color-text)', fontSize: 17, lineHeight: 1.35 }}>{name}</h2>
          {candidate.candidateEmail && <p className="text-xs truncate" style={muted}>{candidate.candidateEmail}</p>}
        </div>
        {candidate.aiScore !== undefined && (
          <span className="shrink-0 text-[13px] font-bold px-2 py-0.5 rounded-full tabular-nums" style={{ background: `${scoreColor(candidate.aiScore)}18`, color: scoreColor(candidate.aiScore) }}>{candidate.aiScore}/100</span>
        )}
        <button type="button" onClick={onClose} aria-label="Fermer le panneau" className="shrink-0 -mr-1 p-1 rounded-md bg-transparent border-0 cursor-pointer hover:opacity-70" style={muted}><X className="h-4 w-4" /></button>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px] mt-3">
        <dt style={muted}>Phase</dt>
        <dd className="font-medium inline-flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
          <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: current?.color ?? '#9ca3af' }} />{current?.label ?? candidate.status}
        </dd>
        {candidate.stageStatus && <><dt style={muted}>Statut</dt><dd className="font-medium" style={{ color: 'var(--color-text)' }}>{candidate.stageStatus}</dd></>}
        {reco && <><dt style={muted}>Avis IA</dt><dd className="font-semibold" style={{ color: reco.color }}>{reco.label}</dd></>}
        {ownWeights && <><dt style={muted}>Score</dt><dd className="inline-flex items-center gap-1 font-medium" style={{ color: 'var(--color-text)' }}><SlidersHorizontal className="h-3 w-3" aria-hidden />Pondération propre</dd></>}
        {candidate.hunterName && <><dt style={muted}>Proposé par</dt><dd style={{ color: 'var(--color-text)' }}>{candidate.hunterName}</dd></>}
        <dt style={muted}>Candidature</dt><dd style={{ color: 'var(--color-text)' }}>{new Date(candidate.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
      </dl>
      {busyLabel && <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--color-primary)' }}><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{busyLabel}</p>}

      {candidate.aiSummary && (
        <p className="mt-3 text-[12.5px] leading-relaxed rounded-xl px-3 py-2.5" style={{ color: 'var(--color-text)', background: 'color-mix(in srgb, var(--color-text) 3%, transparent)' }}>{candidate.aiSummary}</p>
      )}
      {(candidate.tags.length > 0 || candidate.note) && (
        <div className="mt-3">
          {candidate.tags.length > 0 && <div className="flex flex-wrap gap-1.5">{candidate.tags.map(t => <span key={t} className="text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(0,0,0,0.05)', color: 'var(--color-text)' }}>{t}</span>)}</div>}
          {candidate.note && <p className="mt-2 text-xs whitespace-pre-line" style={muted}>{candidate.note}</p>}
        </div>
      )}

      {/* Compte rendu de l'étape en cours (obligatoire pour avancer, 2026-11-17) : rédigé dans la fenêtre du funnel. */}
      {currentStep && (
        <>
          <h3 className={heading} style={headingStyle}>Compte rendu · {currentStep.label}</h3>
          {hasReport(currentStep) ? (
            <div className="rounded-xl px-3 py-2.5" style={{ background: 'rgba(16,185,129,0.08)' }}>
              <p className="text-[12.5px] leading-relaxed whitespace-pre-line line-clamp-4" style={{ color: 'var(--color-text)' }}>{currentStep.report}</p>
              <button type="button" onClick={onOpenProcess} className="mt-1.5 text-xs font-semibold underline bg-transparent border-0 p-0 cursor-pointer" style={{ color: 'var(--color-text)' }}>
                Modifier ou valider l’étape
              </button>
            </div>
          ) : (
            <div className="rounded-xl px-3 py-2.5 flex flex-col gap-2" style={{ border: '1px dashed rgba(220,38,38,0.45)', background: 'rgba(220,38,38,0.05)' }}>
              <p className="flex items-start gap-1.5 text-xs font-semibold leading-snug" style={{ color: '#b91c1c' }}>
                <Lock className="h-3 w-3 mt-0.5 shrink-0" aria-hidden />À rédiger avant de déplacer le candidat
              </p>
              <button type="button" onClick={onOpenProcess} className={`${button} self-start`} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
                <Pencil className="h-3.5 w-3.5" aria-hidden />Rédiger le compte rendu
              </button>
            </div>
          )}
        </>
      )}

      <h3 className={heading} style={headingStyle}>Déplacer vers</h3>
      <div className="flex flex-wrap gap-1.5">
        {sorted.filter(s => s.slug !== candidate.status).map(s => {
          const blocked = s.order < minOrder
          return (
            <button key={s.slug} type="button" disabled={blocked || !!busyLabel} onClick={() => onMove(s.slug)}
              title={blocked ? 'Étape déjà dépassée' : undefined}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer bg-transparent disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[color-mix(in_srgb,var(--color-text)_4%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
              style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
              <span aria-hidden className="w-1.5 h-1.5 rounded-full" style={{ background: s.color }} />{s.label}
            </button>
          )
        })}
        <button type="button" disabled={!!busyLabel || candidate.shared} onClick={onKo} title={candidate.shared ? KO_SHARED : 'Échec : mettre au vivier ou garder comme candidat'}
          className="inline-flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer bg-transparent disabled:opacity-40 hover:bg-[rgba(185,28,28,0.06)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
          style={{ border: '1px solid rgba(185,28,28,0.45)', color: '#b91c1c' }}>KO</button>
      </div>

      <h3 className={heading} style={headingStyle}>Historique</h3>
      {events === null ? (
        <p className="text-xs inline-flex items-center gap-1.5" style={muted}><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Chargement…</p>
      ) : events.length === 0 ? (
        <p className="text-xs" style={muted}>Aucun évènement pour l’instant.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {events.slice(0, 8).map(ev => (
            <li key={ev.$id} className="flex items-start gap-2.5 text-[12.5px]">
              <span aria-hidden className="w-1.75 h-1.75 rounded-full mt-1.5 shrink-0" style={{ background: 'var(--color-primary)' }} />
              <span className="min-w-0 flex-1" style={{ color: 'var(--color-text)' }}>
                {EVENT_LABEL[ev.kind] ?? ev.kind}{ev.kind === 'stage_change' ? ` → ${stageLabel(ev.stageSlug)}` : ''}
                {ev.note && <span className="block text-[11.5px]" style={muted}>{ev.note}</span>}
              </span>
              <span className="shrink-0 text-[11px]" style={muted}>{new Date(ev.$createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
            </li>
          ))}
        </ol>
      )}

      <div className="grid grid-cols-2 gap-2 mt-4">
        <button type="button" onClick={onOpenProcess} className={`${button} bg-transparent`} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}><GitBranch className="h-3.5 w-3.5" aria-hidden />Funnel</button>
        <button type="button" onClick={onOpenEdit} className={`${button} bg-transparent`} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}><Pencil className="h-3.5 w-3.5" aria-hidden />{weightsEnabled ? 'Tags, note, pondération' : 'Tags et note'}</button>
        {candidate.cvFileId && <a href={`/api/cv/${candidate.cvFileId}`} target="_blank" rel="noopener noreferrer" className={button} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}><FileText className="h-3.5 w-3.5" aria-hidden />Voir le CV</a>}
        <Link href={`/recruiter/candidates/${candidate.appId}`} className={button} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>Fiche candidat</Link>
      </div>
    </aside>
  )
}

function HistoryModal({ applicationId, stages, onClose }: { applicationId: string; stages: FunnelStage[]; onClose: () => void }) {
  const [events, setEvents] = useState<FunnelEvent[] | null>(null)
  useEffect(() => {
    let ignore = false
    getEventsAction(applicationId).then(result => { if (!ignore) setEvents(result) })
    return () => { ignore = true }
  }, [applicationId])
  const stageLabel = (slug: string) => stages.find(s => s.slug === slug)?.label ?? slug

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden max-h-[75vh] flex flex-col" style={{ background: 'var(--color-background)', border: '1px solid var(--color-border)' }}>
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--hero-bg)' }}>
          <h2 className="font-semibold text-[var(--hero-fg)] text-sm flex items-center gap-2"><History className="h-4 w-4" /> Historique</h2>
          <button onClick={onClose} className="text-[var(--hero-fg-muted)] hover:text-[var(--hero-fg)] transition-colors"><X className="h-5 w-5" /></button>
        </div>
        <div className="p-6 overflow-y-auto">
          {events === null ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--color-text-muted)' }} /></div>
          ) : events.length === 0 ? (
            <p className="text-sm text-center py-8" style={{ color: 'var(--color-text-muted)' }}>Aucun évènement pour l&apos;instant.</p>
          ) : (
            <div className="space-y-3">
              {events.map(ev => (
                <div key={ev.$id} className="flex items-start gap-3">
                  <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: 'var(--color-primary)' }} />
                  <div>
                    <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                      {EVENT_LABEL[ev.kind] ?? ev.kind}{ev.kind === 'stage_change' ? ` → ${stageLabel(ev.stageSlug)}` : ''}
                    </p>
                    {ev.note && <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{ev.note}</p>}
                    <p className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                      {new Date(ev.$createdAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Nombre de candidats par phase, ouvert au clic sur « Statistiques » (demande du 2026-11-06 : la ligne de pastilles
 * agrandissait le bandeau). Toujours sur tous les candidats de l'offre, sans les filtres de la page.
 */
function StageStatsButton({ stats, total }: { stats: { stage: FunnelStage; count: number }[]; total: number }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const peak = Math.max(1, ...stats.map(s => s.count))

  useEffect(() => {
    if (!open) return
    const onOutside = (e: Event) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('focusin', onOutside)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      document.removeEventListener('focusin', onOutside)
    }
  }, [open])

  return (
    <div ref={rootRef} className="sm:relative"
      onKeyDown={e => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
          triggerRef.current?.focus()
        }
      }}>
      <button ref={triggerRef} type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-controls={panelId}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hero-fg)]"
        style={{ background: open ? 'var(--color-surface)' : 'var(--hero-control)', color: open ? 'var(--color-text)' : 'var(--hero-fg)', border: '1px solid var(--hero-line)' }}>
        <ChartColumn className="h-3.5 w-3.5" aria-hidden /> Statistiques
        <span className="tabular-nums" style={{ opacity: 0.7 }}>{total}</span>
      </button>
      {open && (
        <div id={panelId} role="dialog" aria-label="Candidats par phase"
          className="absolute left-0 right-0 sm:right-auto top-full mt-1.5 z-30 sm:w-72 p-3 rounded-[14px]"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: '0 16px 40px rgba(28,28,30,0.18)' }}>
          <p className="text-[11px] font-semibold uppercase mb-2" style={{ color: 'var(--color-text-muted)', letterSpacing: '0.06em' }}>
            Candidats par phase · {total}
          </p>
          <ul className="flex flex-col gap-1.5">
            {stats.map(({ stage, count }) => (
              <li key={stage.slug} className="flex items-center gap-2.5 text-[13px]" style={{ color: count > 0 ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
                <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: stage.color }} />
                <span className="flex-1 min-w-0 truncate">{stage.label}</span>
                <span aria-hidden className="w-16 shrink-0 h-1.5 rounded-full" style={{ background: 'color-mix(in srgb, var(--color-text) 6%, transparent)' }}>
                  {count > 0 && <span className="block h-1.5 rounded-full" style={{ width: `${(count / peak) * 100}%`, background: stage.color }} />}
                </span>
                <span className="w-5 text-right font-semibold tabular-nums">{count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
