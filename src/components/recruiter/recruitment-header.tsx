import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Check, FileText } from 'lucide-react'
import { BackLink } from '@/components/recruiter/back-link'
import { formatDateFr } from '@/lib/format-date'
import { jobState, type JobState } from '@/lib/recruiter-dashboard'
import { RECRUITMENT_STEPS, reportHref, stepIndex, type RecruitmentProgress, type RecruitmentStepKey } from '@/lib/recruitment-steps'
import type { Job } from '@/types'

// Bandeau des pages d'une offre (demande du 2026-12-15, maquette « version A, un écran par étape ») : l'offre, les actions
// de la page et la barre des 5 étapes du recrutement. Remplace les onglets Matching IA | Funnel | Réponse client et le
// bouton « i » du 2026-11-17. Il défile avec la page : titre et étapes prendraient trop de place s'ils restaient collés.

const CONTRACT_LABELS: Record<NonNullable<Job['contractType']>, string> = {
  cdi: 'CDI', cdd: 'CDD', freelance: 'Freelance', mission: 'Mission',
}
const STATE_BADGES: Record<JobState, { label: string; style: CSSProperties }> = {
  online: { label: 'En ligne', style: { background: '#04785714', color: '#047857' } },
  expired: { label: 'Expirée', style: { background: '#b4530914', color: '#b45309' } },
  archived: { label: 'Archivée', style: { background: 'color-mix(in srgb, var(--color-text) 7%, transparent)', color: 'var(--color-text)' } },
}

/** L'offre telle que le bandeau l'affiche, préparée par la page (serveur) ; `meta` : « Paris · CDI · Publiée le 3 nov. 2026 ». */
export interface OfferHeader { id: string; title: string; meta: string; state: JobState }

export function offerHeader(job: Job, now = new Date()): OfferHeader {
  return {
    id: job.$id, title: job.title, state: jobState(job, now),
    meta: [job.location, job.contractType && CONTRACT_LABELS[job.contractType], `Publiée le ${formatDateFr(job.createdAt)}`].filter(Boolean).join(' · '),
  }
}

export function RecruitmentHeader({ offer, current, progress, width, actions, metaExtra }: {
  offer: OfferHeader
  current: RecruitmentStepKey
  /** null : candidatures illisibles ; la barre reste, sans dire ce qui est fait. */
  progress: RecruitmentProgress | null
  /** Largeur et marges du contenu de la page (mêmes classes que lui). */
  width: string
  actions?: ReactNode
  /** Complément de la ligne de l'offre (funnel : « Colonnes : … · gérer »). */
  metaExtra?: ReactNode
}) {
  const badge = STATE_BADGES[offer.state]
  // Recrutement terminé : son rapport, depuis chaque étape. Sur la dernière, le bandeau du bas le propose déjà en grand.
  const report = progress?.finished && current !== 'cv' && (
    <Link href={reportHref(offer.id)} className="h-10 px-3.5 rounded-[10px] inline-flex items-center justify-center gap-2 text-[13px] font-semibold no-underline transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--hero-fg)"
      style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
      <FileText className="h-4 w-4" aria-hidden />Voir le rapport
    </Link>
  )
  return (
    <header style={{ background: 'var(--hero-bg)', borderBottom: '1px solid var(--hero-line)' }}>
      <div className={`${width} mx-auto py-4`}>
        <BackLink fallbackHref="/recruiter/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold mb-2 no-underline transition-opacity hover:opacity-80"
          style={{ color: 'var(--hero-fg-muted)' }} />
        <div className="flex items-start justify-between gap-x-6 gap-y-3 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
              {/* En style : les règles h1–h6 de globals.css (hors couche Tailwind) l'emportent sur les classes de taille. */}
              <h1 style={{ color: 'var(--hero-fg)', fontWeight: 300, fontSize: '1.5rem', lineHeight: 1.3 }}>{offer.title}</h1>
              <span className="h-6 px-2.5 rounded-full inline-flex items-center text-xs font-semibold" style={badge.style}>{badge.label}</span>
            </div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hero-fg-muted)' }}>{offer.meta}{metaExtra && <> · {metaExtra}</>}</p>
          </div>
          {/* relative : sur mobile, le panneau « Statistiques » du funnel s’ouvre sous les boutons, à leur largeur. */}
          {(actions || report) && <div className="relative flex items-center gap-2 flex-wrap">{actions}{report}</div>}
        </div>
        <StepsBar jobId={offer.id} current={current} progress={progress} />
      </div>
    </header>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** Ligne sous le nom d'une étape : ce qu'on y fait, ou ce qu'elle contient déjà. */
function stepNote(key: RecruitmentStepKey, progress: RecruitmentProgress | null): string {
  switch (key) {
    case 'offre': return 'Diffusion'
    case 'trouver': return 'Matching'
    case 'analyser': return 'Scoring'
    case 'funnel': return progress && progress.inFunnel > 0 ? plural(progress.inFunnel, 'candidat', 'candidats') : 'Entretiens'
    case 'cv': return progress?.hired ? 'Recrue trouvée' : progress && progress.atClient > 0 ? `${progress.atClient} chez le client` : 'Réponse au client'
  }
}

/** Orange pastel de l'étape affichée (demande : pas de rond orange vif). */
const pastel: CSSProperties = {
  background: 'color-mix(in srgb, var(--color-brand-orange) 18%, white)',
  color: 'color-mix(in srgb, var(--color-brand-orange) 50%, black)',
}

// Moins de 1024 px : les ronds seuls, avec le nom de l'étape affichée ; les autres noms restent lus par un lecteur d'écran.
function StepsBar({ jobId, current, progress }: { jobId: string; current: RecruitmentStepKey; progress: RecruitmentProgress | null }) {
  return (
    <nav aria-label="Étapes du recrutement" className="mt-4 p-1.5 rounded-[14px]" style={{ border: '1px solid var(--hero-line)' }}>
      <ol className="flex gap-1">
        {RECRUITMENT_STEPS.map((step, i) => {
          const on = step.key === current
          const done = !on && !!progress && (progress.finished || i < progress.reached)
          return (
            <li key={step.key} className={on ? 'flex-1 min-w-0' : 'lg:flex-1 min-w-0'}>
              <Link href={step.href(jobId)} aria-current={on ? 'page' : undefined}
                className={`h-full min-h-13 px-2 lg:px-3 py-1.5 rounded-[10px] flex items-center gap-2.5 no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--hero-fg) ${on ? '' : 'hover:bg-[color-mix(in_srgb,var(--hero-fg)_5%,transparent)]'}`}
                style={on ? { background: 'var(--hero-fg)', color: 'var(--hero-bg)' } : { color: done ? 'var(--hero-fg)' : 'var(--hero-fg-muted)' }}>
                <span aria-hidden className="w-7 h-7 shrink-0 rounded-full inline-flex items-center justify-center text-[13px] font-bold"
                  style={on ? pastel : done ? { background: '#04785714', color: '#047857' } : { border: '1px solid var(--hero-line)' }}>
                  {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}
                </span>
                <span className={`min-w-0 leading-tight ${on ? '' : 'sr-only lg:not-sr-only'}`}>
                  <span className="sr-only">Étape {i + 1} : </span>
                  <span className="block text-[13px] font-semibold">{step.label}</span>
                  <span className="block text-xs" style={{ opacity: on ? 0.8 : undefined }}>{stepNote(step.key, progress)}</span>
                  {done && <span className="sr-only"> (faite)</span>}
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

const footButton = 'h-11 px-4 rounded-[10px] inline-flex items-center justify-center gap-2 text-sm font-semibold no-underline transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'

/** Bas de page d'une étape : la précédente et la suivante. */
export function StepFooter({ jobId, current }: { jobId: string; current: RecruitmentStepKey }) {
  const i = stepIndex(current)
  const previous = RECRUITMENT_STEPS[i - 1]
  const next = RECRUITMENT_STEPS[i + 1]
  return (
    <div className="mt-6 flex items-center justify-between gap-3 flex-wrap">
      {previous ? (
        <Link href={previous.href(jobId)} className={footButton} style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)' }}>
          <ArrowLeft className="h-4 w-4" aria-hidden />{previous.label}
        </Link>
      ) : <span />}
      {next && (
        <Link href={next.href(jobId)} className={footButton} style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
          {RECRUITMENT_STEPS[i].next}<ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
    </div>
  )
}
