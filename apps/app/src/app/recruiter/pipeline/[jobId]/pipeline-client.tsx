'use client'

import { useMemo, useState, useTransition, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { RecruitmentHeader, StepFooter, type OfferHeader } from '@/components/recruiter/recruitment-header'
import { recruitmentProgress } from '@/lib/recruitment-steps'
import {
  FileText, ArrowDownWideNarrow, ArrowUpWideNarrow, Settings2, Plus, X,
  Brain, Video, Pencil, Trash2, Loader2, Tag as TagIcon,
  StickyNote, CheckCircle2, ChevronDown, ChevronUp, Sparkles, AlertCircle,
  ThumbsUp, Mail, Copy, ExternalLink, Send, ChevronRight, GitBranch, Search,
  SlidersHorizontal, PenLine,
} from 'lucide-react'
import {
  moveApplicationStage, saveFunnelStagesAction, updateApplicationCardAction,
  deleteApplicationAction, launchScreeningAction, sendPipelineInterviewAction,
  renameInterviewAction, getEventsAction, setApplicationStageStatusAction, validateStepAction,
} from './actions'
import { sendCandidateEmailAction, setEmailRepliedAction } from './email-actions'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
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
import type { FunnelStage, FunnelEvent } from '@mbc/core/types'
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
  STEP_TYPES, currentIndex as funnelCurrent, hasReport, isRetained, isUnfavourable, moveRefusalMessage, stepBlockingMove, type FunnelStep,
} from '@mbc/core/candidate-funnel'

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

const cardButton = 'inline-flex items-center justify-center gap-1.5 min-h-9 px-2 py-1 rounded-lg text-xs font-semibold leading-tight cursor-pointer bg-transparent transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
const toolButton = 'h-9 px-3 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold no-underline whitespace-nowrap cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'

function CandidateCard({
  candidate, jobId, jobTitle, stages, targets, stageColor, suggestedAction, autoOpenInterview, onAutoOpened, interviewTargetStage, interviewDenied,
  busyLabel, onRunScreening, onInterviewSent, onRenameInterview, onEmailSent, onQuickMove,
  onMove, onDragStart, onOpenEdit, onDelete, onOpenProcess, onNextStep, onKo, cabinetCv, ownWeights = false, weightsEnabled = false,
}: {
  candidate: PipelineCandidate
  /** Score calculé avec les poids propres au candidat (ADR 0049) ; `weightsEnabled` : la fenêtre « Modifier » les règle. */
  ownWeights?: boolean
  weightsEnabled?: boolean
  jobId: string
  jobTitle: string
  stages: FunnelStage[]
  /** Colonnes du tableau, proposées par « Déplacer vers ». */
  targets: FunnelStage[]
  stageColor: string
  suggestedAction?: 'screening' | 'interview'
  autoOpenInterview?: boolean
  onAutoOpened: () => void
  interviewTargetStage: string
  /** Formule de l'organisation sans entretiens IA : le message du refus, montré par la fenêtre à la place du formulaire. */
  interviewDenied: string | null
  busyLabel?: string
  onRunScreening: (appId: string) => void
  onInterviewSent: (appId: string, targetStage: string, info: SentInterviewInfo) => void
  onRenameInterview: (appId: string, interviewId: string, title: string) => void
  onEmailSent: (email: PipelineEmail) => void
  onQuickMove: (appId: string, stageSlug: string) => void
  /** Déplacement depuis le détail : mêmes règles que le glisser-déposer. */
  onMove: (stageSlug: string) => void
  onDragStart: (appId: string) => void
  onOpenEdit: () => void
  onDelete: () => void
  onOpenProcess: () => void
  /** « Étape suivante » : valide l'étape en cours (compte rendu rédigé), sinon ouvre le funnel du candidat. */
  onNextStep: () => void
  /** « KO » : échec du candidat, quelle que soit son étape (fenêtre KoDialog). */
  onKo: () => void
  /** Candidat embauché : « CV format cabinet » ouvre l'export ; 'setup' : modèle du cabinet à déposer d'abord (CV Thèque). */
  cabinetCv?: (() => void) | 'setup'
}) {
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

  const currentStep = candidate.funnel ? candidate.funnel[funnelCurrent(candidate.funnel)] : undefined
  const followingStep = candidate.funnel && currentStep ? candidate.funnel[funnelCurrent(candidate.funnel) + 1] : undefined
  // Avis défavorable : le candidat n'avance pas, l'échec se note avec « KO » (à côté), qui reprend le compte rendu.
  const canAdvance = !!currentStep && hasReport(currentStep) && !isUnfavourable(currentStep)
  const nextLabel = currentStep?.type === 'hired' ? 'Clôturer' : followingStep?.type === 'hired' ? 'Retenir' : 'Étape suivante'
  const screeningDone = candidate.aiScore !== undefined
  const interviewInProgress = candidate.interviews.some(i => i.status === 'pending' || i.status === 'in_progress' || i.status === 'completed')

  function runScreening() {
    if (screeningDone || busyLabel) return
    onRunScreening(candidate.appId)
  }

  const currentStage = stages.find(s => s.slug === candidate.status)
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

  // Détail ouvert : une action qui ouvre une autre fenêtre (ou lance un travail sur la carte) le referme d'abord.
  const leave = (action: () => void) => () => { setDetailsOpen(false); action() }
  const name = candidate.candidateName || candidate.candidateEmail
  const strong = { color: 'var(--color-text)' }
  const quiet = { color: 'var(--color-text-muted)' }
  const toolStyle = { border: '1px solid var(--color-border)', color: 'var(--color-text)', background: 'var(--color-surface)' }

  // « Statut dans la phase » (phases qui en proposent, /recruiter/funnel).
  const statusSelect = phaseStatuses.length > 0 && (
    <span className="inline-flex items-center gap-1.5">
      <select value={phaseStatuses.includes(subStatus) ? subStatus : ''} onChange={e => changeSubStatus(e.target.value)} aria-label="Statut dans la phase" disabled={statusSaving || !!busyLabel}
        className="h-8 px-2 rounded-lg text-[13px] max-w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-(--color-text)" style={toolStyle}>
        <option value="">À renseigner</option>
        {phaseStatuses.map(st => <option key={st} value={st}>{st}</option>)}
      </select>
      {statusSaving && <Loader2 className="h-3 w-3 animate-spin" style={quiet} aria-label="Enregistrement…" />}
    </span>
  )

  // Toutes les actions de la carte, avec leur nom (avant : des icônes sans texte).
  const tools = (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={leave(onOpenProcess)} className={toolButton} style={toolStyle} title="Étapes, comptes rendus, personnalisation"><GitBranch className="h-3.5 w-3.5" aria-hidden />Étapes du candidat</button>
      {!screeningDone && <button type="button" onClick={leave(runScreening)} disabled={!!busyLabel} className={toolButton} style={toolStyle}><Brain className="h-3.5 w-3.5" aria-hidden />Lancer le screening IA</button>}
      <button type="button" onClick={leave(() => setInterviewModalOpen(true))} className={toolButton} style={toolStyle}><Video className="h-3.5 w-3.5" aria-hidden />{interviewInProgress ? 'Nouvel entretien IA' : 'Lancer un entretien IA'}</button>
      <button type="button" onClick={leave(() => setEmailModalOpen(true))} className={toolButton} style={toolStyle}><Mail className="h-3.5 w-3.5" aria-hidden />Envoyer un e-mail</button>
      {candidate.whatsapp ? (
        <WhatsAppContact size="chip" name={candidate.candidateName} number={candidate.whatsapp} jobTitle={jobTitle} applicationId={candidate.appId}
          hunter={!!candidate.hunterName} unconfirmed={!candidate.whatsappConfirmed && !candidate.hunterName} />
      ) : (
        <span title="Aucun numéro renseigné pour ce candidat" className={`${toolButton} cursor-not-allowed opacity-50`} style={toolStyle}><WhatsAppIcon className="h-3.5 w-3.5" />WhatsApp</span>
      )}
      <button type="button" onClick={leave(() => onQuickMove(candidate.appId, 'accepted'))} disabled={!!busyLabel} className={toolButton} style={toolStyle}><ThumbsUp className="h-3.5 w-3.5" aria-hidden />Accepter</button>
      <button type="button" onClick={leave(onOpenEdit)} className={toolButton} style={toolStyle}><Pencil className="h-3.5 w-3.5" aria-hidden />{weightsEnabled ? 'Étiquettes, note, pondération' : 'Étiquettes et note'}</button>
    </div>
  )

  const interviewResults = candidate.interviews.length > 0 && (
    <ul className="flex flex-col gap-2">
      {candidate.interviews.map((iv, i) => {
        const isDone = iv.status === 'analysed' || iv.status === 'completed'
        const ivColor = INTERVIEW_COLOR[iv.status] ?? '#6b7280'
        return (
          <li key={iv.id} className="rounded-xl p-3" style={{ border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-1.5 flex-wrap">
              <Video className="h-3 w-3" style={{ color: ivColor }} aria-hidden />
              <InterviewTitle
                interview={iv}
                fallback={`Entretien${candidate.interviews.length > 1 ? ` #${candidate.interviews.length - i}` : ''}`}
                onRenamed={title => onRenameInterview(candidate.appId, iv.id, title)} />
              {iv.recommendation && RECO_LABEL[iv.recommendation] && (
                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full"
                  style={{ background: `${RECO_LABEL[iv.recommendation].color}18`, color: RECO_LABEL[iv.recommendation].color }}>
                  {RECO_LABEL[iv.recommendation].label}
                </span>
              )}
              {iv.score != null && <span className="text-xs font-semibold" style={quiet}>{iv.score}/100</span>}
            </div>
            <p className="text-[13px] mt-1 leading-snug" style={iv.summary ? strong : quiet}>{iv.summary || (INTERVIEW_STATUS_LABEL[iv.status] ?? iv.status)}</p>
            {isDone && (
              <button type="button" onClick={leave(() => setViewingInterviewId(iv.id))}
                className="inline-flex items-center gap-1 mt-1.5 text-xs font-semibold cursor-pointer hover:underline text-left" style={{ color: 'var(--color-primary)' }}>
                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />Voir l’analyse, la transcription et les enregistrements
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )

  return (
    <>
    <div
      draggable={!busyLabel}
      onDragStart={() => onDragStart(candidate.appId)}
      // Clic sur la carte, hors boutons et liens : le détail du candidat.
      onClick={e => { if (!busyLabel && !(e.target as HTMLElement).closest('a, button')) setDetailsOpen(true) }}
      aria-busy={!!busyLabel}
      className={`relative mb-2 rounded-xl p-3 transition-colors ${busyLabel ? '' : 'cursor-pointer active:cursor-grabbing hover:border-[color-mix(in_srgb,var(--color-text)_28%,transparent)]!'}`}
      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      {busyLabel && <CardLoader label={busyLabel} color={stageColor} />}
      <div className="flex items-start gap-1.5">
        <button type="button" onClick={() => setDetailsOpen(true)} aria-haspopup="dialog" title="Voir le détail et les actions"
          className="min-w-0 flex-1 text-left text-sm font-semibold leading-snug line-clamp-2 bg-transparent border-0 p-0 cursor-pointer rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)" style={strong}>
          {name}
        </button>
        {candidate.aiScore !== undefined && (
          <span title={ownWeights ? 'Score calculé avec les poids propres à ce candidat' : 'Score sur 100'} className="shrink-0 inline-flex items-center gap-1 text-[13px] font-bold tabular-nums" style={strong}>
            <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: scoreColor(candidate.aiScore) }} />{candidate.aiScore}
            {ownWeights && <><SlidersHorizontal className="h-3 w-3" aria-hidden /><span className="sr-only">, pondération propre</span></>}
          </span>
        )}
      </div>
      {candidate.hunterName && <p className="text-xs truncate mt-0.5" style={quiet} title="Profil proposé par un chasseur de têtes">Chasseur · {candidate.hunterName}</p>}

      {/* Action proposée par la phase, tant qu'elle n'est pas faite : ensuite, elle reste dans le détail. */}
      {((suggestedAction === 'screening' && !screeningDone) || (suggestedAction === 'interview' && candidate.interviews.length === 0)) && (
        <button type="button" onClick={suggestedAction === 'screening' ? runScreening : () => setInterviewModalOpen(true)} disabled={!!busyLabel}
          className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-left bg-transparent border-0 p-0 cursor-pointer hover:underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-(--color-text)" style={{ color: 'var(--color-primary)' }}>
          <Sparkles className="h-3 w-3 shrink-0" aria-hidden />{suggestedAction === 'screening' ? 'Lancer le screening IA' : 'Lancer l’entretien IA'}
        </button>
      )}

      {/* Candidat embauché (demande du 2026-11-17) : son CV dans le modèle Word du cabinet, comme depuis la CV Thèque. */}
      {cabinetCv && (cabinetCv === 'setup' ? (
        <Link href="/recruiter/cvtheque" className="flex items-center gap-1.5 mt-2 text-xs font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
          <FileText className="h-3 w-3 shrink-0" aria-hidden />CV format cabinet : déposez d’abord votre modèle
        </Link>
      ) : (
        <button type="button" onClick={cabinetCv} className="flex items-center gap-1.5 mt-2 text-xs font-semibold bg-transparent border-0 p-0 cursor-pointer hover:underline focus-visible:outline-2 focus-visible:outline-(--color-text)" style={{ color: 'var(--color-primary)' }}>
          <FileText className="h-3 w-3 shrink-0" aria-hidden />CV format cabinet
        </button>
      ))}

      {currentStep && hasReport(currentStep) && (
        <p className="text-xs leading-snug line-clamp-2 mt-2" title={currentStep.report} style={quiet}>« {currentStep.report} »</p>
      )}

      {/* Compte rendu de l'étape obligatoire (2026-11-17) : tant qu'il manque, le bouton de la carte sert à le rédiger ;
          sans lui, le serveur refuse l'étape suivante et tout déplacement (stepBlockingMove). */}
      <div className="flex gap-1.5 mt-2.5">
        {!currentStep ? (
          <button type="button" onClick={onOpenProcess} className={`${cardButton} flex-1`} style={toolStyle}>Étapes du candidat</button>
        ) : !hasReport(currentStep) ? (
          <button type="button" onClick={onOpenProcess} title={`Compte rendu de « ${currentStep.label} », obligatoire avant l’étape suivante`} aria-label={`Rédiger le compte rendu de ${name}`} className={`${cardButton} flex-1`} style={toolStyle}>
            <PenLine className="h-3.5 w-3.5 shrink-0" aria-hidden />Compte rendu
          </button>
        ) : (
          <button type="button" onClick={onNextStep} disabled={!canAdvance || !!busyLabel}
            title={canAdvance ? `Valider « ${currentStep.label} » et passer à l’étape suivante` : candidate.shared ? KO_SHARED : 'Avis défavorable : notez l’échec avec « KO »'}
            className={`${cardButton} flex-1 disabled:cursor-not-allowed`}
            style={canAdvance
              ? { background: 'var(--color-primary)', color: 'var(--color-primary-fg)', border: '1px solid var(--color-primary)' }
              : { color: 'var(--color-text-muted)', border: '1px solid var(--color-border)' }}>
            {nextLabel}
          </button>
        )}
        <button type="button" onClick={onKo} disabled={!!busyLabel || candidate.shared} title={candidate.shared ? KO_SHARED : 'Échec : mettre au vivier ou garder comme candidat'}
          className={`${cardButton} shrink-0 hover:bg-[rgba(185,28,28,0.06)] disabled:opacity-40`} style={{ border: '1px solid rgba(185,28,28,0.45)', color: '#b91c1c' }}>KO</button>
      </div>
    </div>

    <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
      <SheetContent className="sm:w-[480px]" style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>
        <CandidateDetail candidate={candidate} stages={stages} targets={targets} busyLabel={busyLabel} ownWeights={ownWeights}
          statusSelect={statusSelect} tools={tools} interviewResults={interviewResults}
          onMove={slug => leave(() => onMove(slug))()} onKo={leave(onKo)} onOpenProcess={leave(onOpenProcess)} onDelete={leave(onDelete)} />
      </SheetContent>
    </Sheet>

      {interviewModalOpen && createPortal(
        // `key` : la fenêtre repart de zéro si la formule relue (router.refresh) change pendant qu'elle est ouverte.
        <InterviewModal key={interviewDenied ?? ''} jobId={jobId} candidate={candidate} targetStage={interviewTargetStage} notIncluded={interviewDenied}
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
    </>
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

function InterviewModal({ jobId, candidate, targetStage, notIncluded, onClose, onSent }: {
  jobId: string; candidate: PipelineCandidate; targetStage: string; notIncluded: string | null; onClose: () => void; onSent: (info: SentInterviewInfo) => void
}) {
  // Formule sans entretiens IA (Essentiel, décision du 2026-12-22) : la fenêtre, ouverte aussi d'elle-même à la validation
  // d'une étape, le dit tout de suite au lieu d'un formulaire que le serveur refuserait à l'envoi.
  const [step, setStep] = useState<'loading' | 'config' | 'questions' | 'sent' | 'error' | 'notIncluded'>(notIncluded ? 'notIncluded' : 'loading')
  const [error, setError] = useState('')
  const [form, setForm] = useState<InterviewConfig>(EMPTY_INTERVIEW_CONFIG)
  const [questions, setQuestions] = useState<InterviewQuestion[]>([])
  const [title, setTitle] = useState('')
  const [avatarId, setAvatarId] = useState<AvatarId>(DEFAULT_AVATAR_ID)
  const [sent, setSent] = useState<{ sessionId: string; emailError?: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    if (notIncluded) return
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
  }, [candidate.appId, notIncluded])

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

          {step === 'notIncluded' && (
            <div className="space-y-3 text-sm px-4 py-3 rounded-xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
              <p>{notIncluded}</p>
              <Link href="/recruiter/abonnement#formules" className="inline-flex font-semibold no-underline hover:underline" style={{ color: '#7c3aed' }}>Voir les formules</Link>
            </div>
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
          ) : step === 'sent' || step === 'error' || step === 'notIncluded' ? (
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

/** E-mails envoyés aux candidats de l'offre et leurs réponses ; ceux qui attendent une réponse en tête. */
function EmailsPanel({ candidates, emails, onReplied }: {
  candidates: PipelineCandidate[]; emails: PipelineEmail[]; onReplied: (emailId: string, repliedAt: string | undefined) => void
}) {
  const byApp = new Map<string, PipelineEmail[]>()
  for (const e of emails) { if (!byApp.has(e.applicationId)) byApp.set(e.applicationId, []); byApp.get(e.applicationId)!.push(e) }
  const waiting = (c: PipelineCandidate) => byApp.get(c.appId)!.some(e => !e.repliedAt)
  const cards = candidates.filter(c => byApp.has(c.appId)).sort((a, b) => Number(waiting(b)) - Number(waiting(a)))
  return (
    <div className="p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <SheetTitle style={{ color: 'var(--color-text)', fontSize: 19, fontWeight: 700, lineHeight: 1.3 }}>E-mails envoyés</SheetTitle>
        <SheetClose aria-label="Fermer" className="-mr-2 h-10 w-10 shrink-0 rounded-[10px] inline-flex items-center justify-center bg-transparent border-0 cursor-pointer hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)">
          <X className="h-4 w-4" aria-hidden />
        </SheetClose>
      </div>
      {cards.map(c => <EmailCard key={c.appId} candidate={c} emails={byApp.get(c.appId)!} onReplied={onReplied} />)}
    </div>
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
  interviewDenied,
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
  /** Refus des entretiens IA par la formule de l'organisation ; null : compris (ou formule illisible, le serveur revérifie). */
  interviewDenied: string | null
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
  const [query, setQuery] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [emailsOpen, setEmailsOpen] = useState(false)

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

  // Chiffres par phase : tous les candidats de l'offre, sans la recherche ni le score minimal.
  const stageStats = [...stages].sort((a, b) => a.order - b.order).map(stage => {
    const inStage = candidates.filter(c => c.status === stage.slug)
    const scores = inStage.flatMap(c => (c.aiScore === undefined ? [] : [c.aiScore]))
    return { stage, count: inStage.length, average: scores.length > 0 ? Math.round(scores.reduce((s, x) => s + x, 0) / scores.length) : null }
  })

  const editingCandidate = candidates.find(c => c.appId === editingId)

  // Déplacement depuis le détail d'un candidat : même règle que le glisser-déposer (pas de retour avant une étape déjà faite).
  function moveFromDetail(appId: string, stageSlug: string) {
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

  const card = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
  const plain = { ...card, color: 'var(--color-text)' }
  const muted = { color: 'var(--color-text-muted)' }
  const settingTitle = { color: 'var(--color-text)', fontSize: 13, fontWeight: 600, lineHeight: 1.5, marginBottom: 8 }
  const unanswered = emails.filter(e => !e.repliedAt).length
  const hiddenByScore = minScore > 0 ? candidates.filter(c => c.aiScore !== undefined && c.aiScore < minScore).length : 0

  // Réglages, repliés par défaut : affichage, chiffres par phase, pondération et colonnes.
  const settings = settingsOpen && (
    <div id="reglages-funnel" className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3 items-start">
      <section className="rounded-2xl p-4" style={card}>
        <h3 style={settingTitle}>Affichage</h3>
        <label className="block text-[13px]" style={{ color: 'var(--color-text)' }}>
          <span className="flex items-center justify-between mb-1.5">Score minimal <b className="tabular-nums">{minScore}</b></span>
          <input type="range" min={0} max={100} step={5} value={minScore} onChange={e => setMinScore(Number(e.target.value))} className="w-full accent-(--color-primary)" />
        </label>
        <button type="button" onClick={() => setSortDir(d => (d === 'desc' ? 'asc' : 'desc'))} className={`${toolButton} mt-3`} style={plain}>
          {sortDir === 'desc' ? <ArrowDownWideNarrow className="h-3.5 w-3.5" aria-hidden /> : <ArrowUpWideNarrow className="h-3.5 w-3.5" aria-hidden />}
          {sortDir === 'desc' ? 'Meilleurs scores d’abord' : 'Scores les plus bas d’abord'}
        </button>
      </section>
      <section className="rounded-2xl p-4" style={card}>
        <h3 style={settingTitle}>Candidats par phase · {candidates.length}</h3>
        <StageStats stats={stageStats} />
      </section>
      <section className="rounded-2xl p-4" style={card}>
        <h3 style={settingTitle}>Notation et colonnes</h3>
        <div className="flex flex-col items-start gap-2.5 text-[13px]">
          <ScoringWeightsButton scale="final" weights={weights.final} unreadable={weightsUnreadable} label="Pondération du score" />
          <Link href={`/recruiter/funnel?tab=phases${pipeline ? `&pipeline=${pipeline.id}` : ''}`} className="font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
            Colonnes : {pipeline?.name ?? 'Pipeline par défaut'} · gérer
          </Link>
          <a href={`/jobs/${jobId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
            Voir l’offre publiée <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        </div>
      </section>
    </div>
  )

  const width = 'max-w-[1400px] min-[90rem]:max-w-[1920px] px-4 sm:px-6 min-[90rem]:px-8'
  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <RecruitmentHeader offer={offer} current="funnel" width={width}
        progress={recruitmentProgress(candidates.map(c => {
          const { refused = false, atClient = false, closed = false } = clientSide[c.appId] ?? {}
          return { status: c.status, atClient, closed, retained: !refused && isRetained(c.funnel ?? [], c.status, resolveStatus(stages, 'accepted')) }
        }), stages, found)} />

      <div className={`${width} mx-auto py-6`}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-80">
            {/* En style : les règles h1–h6 de globals.css l'emportent sur les classes de taille. */}
            <h2 style={{ color: 'var(--color-text)', fontSize: 20, fontWeight: 700, lineHeight: 1.3 }}>Funnel de recrutement</h2>
            <p className="text-sm mt-1" style={muted}>À chaque étape, rédigez le compte rendu, puis faites avancer le candidat ou passez-le en échec (KO). Cliquez sur une carte pour son détail et les autres actions.</p>
          </div>
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            <label className="relative block w-full sm:w-56">
              <span className="sr-only">Rechercher un candidat</span>
              <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={muted} />
              <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Rechercher un candidat…"
                className="h-10 w-full pl-9 pr-3 rounded-[10px] text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--color-text)" style={plain} />
            </label>
            {emails.length > 0 && (
              <button type="button" onClick={() => setEmailsOpen(true)} aria-haspopup="dialog" className={`${toolButton} h-10!`} style={plain}>
                <Mail className="h-4 w-4" aria-hidden />E-mails envoyés
                <span style={unanswered > 0 ? { color: '#b45309' } : muted}>{unanswered > 0 ? `${unanswered} sans réponse` : emails.length}</span>
              </button>
            )}
            <button type="button" onClick={() => setConfigOpen(true)} aria-haspopup="dialog" className={`${toolButton} h-10!`} style={plain}><Plus className="h-4 w-4" aria-hidden />Ajouter une étape</button>
            <button type="button" onClick={() => setSettingsOpen(o => !o)} aria-expanded={settingsOpen} aria-controls="reglages-funnel" className={`${toolButton} h-10!`} style={plain}>
              <Settings2 className="h-4 w-4" aria-hidden />{settingsOpen ? 'Fermer les réglages' : 'Réglages'}
            </button>
          </div>
        </div>
        {settings}

        <div className="mt-5">
        {hiddenByScore > 0 && (
          <p className="mb-3 text-[13px] flex flex-wrap items-center gap-2" style={muted}>
            {hiddenByScore} candidat{hiddenByScore > 1 ? 's' : ''} sous {minScore} masqué{hiddenByScore > 1 ? 's' : ''}
            <button type="button" onClick={() => setMinScore(0)} className="font-semibold underline cursor-pointer" style={{ color: 'var(--color-text)' }}>Tout afficher</button>
          </p>
        )}
        {savedWeightsUnreadable && (
          <p role="status" className="mb-4 px-4 py-2.5 rounded-lg text-[13px]" style={{ background: 'rgba(245,158,11,0.12)', color: '#b45309' }}>
            {'Certains poids enregistrés pour cette offre n’ont pas pu être lus : pour ces candidats, les poids du niveau au-dessus s’appliquent. Rechargez la page dans un instant.'}
          </p>
        )}
        {globalError && (
          <div role="alert" className="flex items-center gap-2 mb-4 px-4 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'rgba(239,68,68,0.08)', color: '#b91c1c' }}>
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden /> {globalError}
          </div>
        )}
        {/* Colonnes l'une sous l'autre sur téléphone ; côte à côte ensuite, les vides plus étroites, sans défilement tant
            que la place suffit. */}
        <div className="flex flex-col sm:flex-row gap-2 sm:overflow-x-auto pb-2">
          {boardStages.map(stage => {
            const list = byStage.get(stage.slug) ?? []
            const isOver = dragOverStage === stage.slug
            return (
              <section key={stage.slug} aria-label={`${stage.label} : ${list.length} candidat${list.length > 1 ? 's' : ''}`}
                className={`rounded-2xl p-2 sm:min-h-64 transition-colors ${list.length > 0 ? 'sm:flex-[3_0_240px] lg:flex-[3_1_0%] lg:min-w-[164px]' : 'sm:flex-[2_0_136px] lg:flex-[2_1_0%] lg:min-w-[136px]'}`}
                style={{ background: isOver ? `${stage.color}14` : 'color-mix(in srgb, var(--color-text) 3.5%, transparent)', boxShadow: isOver ? `inset 0 0 0 2px ${stage.color}80` : undefined }}
                onDragOver={e => { e.preventDefault(); setDragOverStage(stage.slug) }}
                onDragLeave={() => setDragOverStage(prev => (prev === stage.slug ? null : prev))}
                onDrop={() => handleDrop(stage.slug)}>
                <h3 className="flex items-start gap-2 px-1.5 py-1.5" style={{ color: 'var(--color-text)', fontSize: 13, fontWeight: 700, lineHeight: 1.4 }}>
                  <span aria-hidden className="w-2 h-2 mt-[5px] rounded-full shrink-0" style={{ background: stage.color }} />
                  <span className="flex-1 min-w-0 wrap-break-word">{stage.label}</span>
                  <span className="font-normal tabular-nums" style={muted}>{list.length}</span>
                </h3>
                {list.length === 0 ? (
                  <p className="px-1.5 pb-1.5 text-xs" style={muted}>Personne pour l’instant</p>
                ) : (
                  <div className="mt-1 sm:max-h-[calc(100vh-200px)] sm:overflow-y-auto">
                    {list.map(c => (
                      <CandidateCard key={c.appId} candidate={c} jobId={jobId} jobTitle={jobTitle} stages={stages} targets={boardStages} stageColor={stage.color}
                        suggestedAction={getStageAutoAction(stage)}
                        autoOpenInterview={autoOpenInterviewFor === c.appId}
                        onAutoOpened={() => setAutoOpenInterviewFor(null)}
                        interviewTargetStage={interviewTargetStage} interviewDenied={interviewDenied}
                        busyLabel={busy[c.appId]} onRunScreening={appId => triggerScreening(appId)} onInterviewSent={handleInterviewSent} onRenameInterview={handleRenameInterview} onEmailSent={handleEmailSent}
                        onQuickMove={moveCard} onMove={slug => moveFromDetail(c.appId, slug)} onKo={() => setKoFor({ appId: c.appId })} onDragStart={setDragging}
                        onOpenEdit={() => setEditingId(c.appId)}
                        onOpenProcess={() => setProcessFor(c.appId)} onNextStep={() => nextStep(c.appId)}
                        // Profil d'un chasseur : pas de compte candidat, l'export ne le connaît pas (loadCandidate).
                        cabinetCv={c.status === 'accepted' && !c.hunterName && cvExport ? (cvExport.template ? () => setExportFor(c) : 'setup') : undefined}
                        ownWeights={hasOwnWeights(c)} weightsEnabled={!!candidateWeights}
                        onDelete={() => handleDelete(c.appId)} />
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
        <KoList jobId={jobId} candidates={[...new Set([out.candidate, out.vivier])].flatMap(slug => byStage.get(slug) ?? [])} vivierStatus={out.vivier} inVivier={inVivier}
          onRestored={(appId, res) => { handleFunnelChange(appId, res.funnel, res.stages); handleMoved(appId, res.status) }}
          onAddedToVivier={markInVivier} onDelete={handleDelete} onError={showError} />
        </div>
        <StepFooter jobId={jobId} current="funnel" />
      </div>

      <Sheet open={emailsOpen} onOpenChange={setEmailsOpen}>
        <SheetContent className="sm:w-[480px]" style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>
          <EmailsPanel candidates={candidates} emails={emails} onReplied={handleEmailReplied} />
        </SheetContent>
      </Sheet>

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
      <style>{`
        @keyframes mbc-ring { to { transform: rotate(360deg); } }
        @keyframes mbc-sweep { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }
        @keyframes mbc-dot { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-2px); } }
        @keyframes mbc-fade-in { from { opacity: 0; } to { opacity: 1; } }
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

// Détail d'un candidat, ouvert par un clic sur sa carte (panneau à droite, à toutes les largeurs) : phase, score, compte
// rendu, toutes les actions avec leur nom, résultats, déplacements et historique.
function CandidateDetail({ candidate, stages, targets, busyLabel, ownWeights, statusSelect, tools, interviewResults, onMove, onKo, onOpenProcess, onDelete }: {
  candidate: PipelineCandidate; stages: FunnelStage[]; busyLabel?: string; ownWeights: boolean
  /** Colonnes du tableau : les seules proposées par « Déplacer vers » (un échec passe par « KO »). */
  targets: FunnelStage[]
  statusSelect: ReactNode; tools: ReactNode; interviewResults: ReactNode
  onMove: (stageSlug: string) => void; onKo: () => void; onOpenProcess: () => void; onDelete: () => void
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
  const funnel = candidate.funnel ?? []
  const stepIndex = funnelCurrent(funnel)
  const currentStep = funnel[stepIndex]
  // Phrase de l’IA puis ses critères en clair ; un résumé d’un ancien format est montré tel quel.
  const opinion = candidate.aiSummary ? scoreBreakdown(candidate.aiSummary) : null
  const stageLabel = (slug: string) => stages.find(s => s.slug === slug)?.label ?? slug
  const muted = { color: 'var(--color-text-muted)' }
  const strong = { color: 'var(--color-text)' }
  const headingStyle = { color: 'var(--color-text)', fontSize: 14, fontWeight: 700, lineHeight: 1.4, marginBottom: 8 }
  const bordered = { border: '1px solid var(--color-border)', color: 'var(--color-text)' }
  const name = candidate.candidateName || candidate.candidateEmail

  return (
    <div className="min-h-full flex flex-col">
      <div className="flex-1 p-5 flex flex-col gap-5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <SheetTitle style={{ color: 'var(--color-text)', fontSize: 19, fontWeight: 700, lineHeight: 1.3 }}>{name}</SheetTitle>
            {candidate.candidateEmail && <p className="text-[13px] wrap-break-word" style={muted}>{candidate.candidateEmail}</p>}
          </div>
          <SheetClose aria-label="Fermer" className="-mr-2 -mt-2 h-10 w-10 shrink-0 rounded-[10px] inline-flex items-center justify-center bg-transparent border-0 cursor-pointer hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)" style={strong}>
            <X className="h-4 w-4" aria-hidden />
          </SheetClose>
        </div>

        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5 text-[13px]">
          <dt style={muted}>Phase</dt>
          <dd className="font-medium inline-flex items-center gap-1.5" style={strong}>
            <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: current?.color ?? '#9ca3af' }} />{current?.label ?? candidate.status}
          </dd>
          {statusSelect ? <><dt style={muted}>Statut</dt><dd>{statusSelect}</dd></>
            : candidate.stageStatus && <><dt style={muted}>Statut</dt><dd style={strong}>{candidate.stageStatus}</dd></>}
          {funnel.length > 0 && (
            <>
              <dt style={muted}>Étape</dt>
              <dd style={strong}>
                {currentStep ? `${stepIndex + 1} sur ${funnel.length} · ${currentStep.label}` : 'Parcours terminé'}
                <span aria-hidden className="flex gap-1 mt-1">
                  {funnel.map((st, i) => {
                    const done = st.status === 'validated' || st.status === 'skipped'
                    const c = STEP_TYPES[st.type].color
                    return <span key={st.id} title={st.label} className="h-1.5 flex-1 rounded-full" style={{ background: done ? c : i === stepIndex ? `${c}88` : 'rgba(0,0,0,0.08)' }} />
                  })}
                </span>
              </dd>
            </>
          )}
          <dt style={muted}>Score</dt>
          <dd style={strong}>
            {candidate.aiScore !== undefined ? <b className="tabular-nums">{candidate.aiScore}/100</b> : 'Pas encore noté'}
            {reco && <span className="font-semibold" style={{ color: reco.color }}> · {reco.label}</span>}
            {ownWeights && ' · Pondération propre'}
          </dd>
          {candidate.hunterName && <><dt style={muted}>Proposé par</dt><dd style={strong}>{candidate.hunterName}</dd></>}
          <dt style={muted}>Candidature</dt><dd style={strong}>{new Date(candidate.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
        </dl>
        {busyLabel && <p className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--color-primary)' }}><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{busyLabel}</p>}

        {/* Compte rendu de l'étape en cours (obligatoire pour avancer, 2026-11-17) : rédigé dans la fenêtre du funnel. */}
        {currentStep && (
          <section>
            <h3 style={headingStyle}>Compte rendu · {currentStep.label}</h3>
            {hasReport(currentStep)
              ? <p className="text-[13px] leading-relaxed whitespace-pre-line" style={strong}>{currentStep.report}</p>
              : <p className="text-[13px]" style={muted}>À rédiger avant de faire avancer ou de déplacer le candidat.</p>}
            <button type="button" onClick={onOpenProcess} className={`${toolButton} mt-2`} style={hasReport(currentStep) ? bordered : { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
              <PenLine className="h-3.5 w-3.5" aria-hidden />{hasReport(currentStep) ? 'Modifier ou valider l’étape' : 'Rédiger le compte rendu'}
            </button>
          </section>
        )}

        <section>
          <h3 style={headingStyle}>Actions</h3>
          {tools}
        </section>

        {(candidate.tags.length > 0 || candidate.note) && (
          <section>
            <h3 style={headingStyle}>Étiquettes et note</h3>
            {candidate.tags.length > 0 && <div className="flex flex-wrap gap-1.5">{candidate.tags.map(t => <span key={t} className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(0,0,0,0.05)', color: 'var(--color-text)' }}>{t}</span>)}</div>}
            {candidate.note && <p className="mt-2 text-[13px] whitespace-pre-line" style={strong}>{candidate.note}</p>}
          </section>
        )}
        {candidate.aiSummary && (
          <section>
            <h3 style={headingStyle}>Avis de l’IA</h3>
            {opinion?.rest
              ? <>
                  <p className="text-[13px] leading-relaxed" style={strong}>{opinion.rest}</p>
                  <p className="mt-1.5 text-xs leading-relaxed" style={muted}>{opinion.parts.map(part => `${part.label} ${part.percent} %`).join(' · ')}</p>
                </>
              : <p className="text-[13px] leading-relaxed" style={strong}>{candidate.aiSummary}</p>}
          </section>
        )}
        {interviewResults && <section><h3 style={headingStyle}>Entretiens IA</h3>{interviewResults}</section>}

        <section>
          <h3 style={headingStyle}>Déplacer vers</h3>
          <div className="flex flex-wrap gap-1.5">
            {sorted.filter(s => s.slug !== candidate.status).map(s => {
              const blocked = s.order < minOrder
              return (
                <button key={s.slug} type="button" disabled={blocked || !!busyLabel} onClick={() => onMove(s.slug)} title={blocked ? 'Étape déjà dépassée' : undefined}
                  className={`${toolButton} disabled:opacity-40 disabled:cursor-not-allowed`} style={bordered}>
                  <span aria-hidden className="w-1.5 h-1.5 rounded-full" style={{ background: s.color }} />{s.label}
                </button>
              )
            })}
            <button type="button" disabled={!!busyLabel || candidate.shared} onClick={onKo} title={candidate.shared ? KO_SHARED : 'Échec : mettre au vivier ou garder comme candidat'}
              className={`${toolButton} disabled:opacity-40`} style={{ border: '1px solid rgba(185,28,28,0.45)', color: '#b91c1c' }}>KO</button>
          </div>
        </section>

        <section>
          <h3 style={headingStyle}>Historique</h3>
          {events === null ? (
            <p className="text-[13px] inline-flex items-center gap-1.5" style={muted}><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Chargement…</p>
          ) : events.length === 0 ? (
            <p className="text-[13px]" style={muted}>Aucun évènement pour l’instant.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {events.map(ev => (
                <li key={ev.$id} className="text-[13px]" style={strong}>
                  {EVENT_LABEL[ev.kind] ?? ev.kind}{ev.kind === 'stage_change' ? ` → ${stageLabel(ev.stageSlug)}` : ''}
                  <span style={muted}> · {new Date(ev.$createdAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  {ev.note && <span className="block text-xs" style={muted}>{ev.note}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>
        <button type="button" onClick={onDelete} disabled={!!busyLabel} className="self-start inline-flex items-center gap-1.5 min-h-10 text-[13px] font-semibold bg-transparent border-0 p-0 cursor-pointer hover:underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-(--color-text)" style={{ color: '#b91c1c' }}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden />Supprimer la candidature
        </button>
      </div>

      <div className="sticky bottom-0 p-4 flex gap-2" style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)' }}>
        {candidate.cvFileId && <a href={`/api/cv/${candidate.cvFileId}`} target="_blank" rel="noopener noreferrer" className={`${toolButton} flex-1 h-11!`} style={bordered}><FileText className="h-4 w-4" aria-hidden />Voir le CV</a>}
        <Link href={`/recruiter/candidates/${candidate.appId}`} className={`${toolButton} flex-1 h-11!`} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>Fiche candidat</Link>
      </div>
    </div>
  )
}

/** Nombre de candidats et score moyen par phase, dans les réglages : sur tous les candidats de l'offre, sans les filtres. */
function StageStats({ stats }: { stats: { stage: FunnelStage; count: number; average: number | null }[] }) {
  const peak = Math.max(1, ...stats.map(s => s.count))
  return (
    <ul className="flex flex-col gap-1.5">
      {stats.map(({ stage, count, average }) => (
        <li key={stage.slug} className="flex items-center gap-2.5 text-[13px]" style={{ color: count > 0 ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
          <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: stage.color }} />
          <span className="flex-1 min-w-0 truncate">{stage.label}</span>
          {average !== null && <span className="text-xs whitespace-nowrap" style={{ color: 'var(--color-text-muted)' }}>moyenne {average}</span>}
          <span aria-hidden className="w-16 shrink-0 h-1.5 rounded-full" style={{ background: 'color-mix(in srgb, var(--color-text) 6%, transparent)' }}>
            {count > 0 && <span className="block h-1.5 rounded-full" style={{ width: `${(count / peak) * 100}%`, background: stage.color }} />}
          </span>
          <span className="w-5 text-right font-semibold tabular-nums">{count}</span>
        </li>
      ))}
    </ul>
  )
}
