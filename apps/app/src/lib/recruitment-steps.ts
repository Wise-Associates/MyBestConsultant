import { funnelForCandidate, isRetained } from '@mbc/core/candidate-funnel'
import { parseClientSubmission } from '@mbc/core/client-response'
import { resolveStatus, type StageLite } from './funnel-stage-utils'
import type { Application } from '@mbc/core/types'

// Recrutement en 5 étapes (demande du 2026-12-15, maquette « version A, un écran par étape ») : une offre publiée avance de
// « Mon annonce » au CV du candidat présenté au client. Chaque étape est une page de l'offre ; la barre des étapes
// (recruitment-header.tsx) et « Mes offres » du tableau de bord disent où en est le recrutement. Rien n'est verrouillé : le
// recruteur ouvre l'étape qu'il veut. Règles pures, testées dans recruitment-steps.test.ts.

export type RecruitmentStepKey = 'offre' | 'trouver' | 'analyser' | 'funnel' | 'cv'

export const RECRUITMENT_STEPS: { key: RecruitmentStepKey; label: string; href: (jobId: string) => string; next?: string }[] = [
  { key: 'offre', label: 'Mon annonce', href: id => `/recruiter/offres/${id}`, next: 'Trouver un candidat' },
  { key: 'trouver', label: 'Trouver un candidat', href: id => `/recruiter/pipeline/${id}/trouver`, next: 'Analyser les candidats' },
  { key: 'analyser', label: 'Analyser', href: id => `/recruiter/pipeline/${id}/matching`, next: 'Voir le funnel' },
  { key: 'funnel', label: 'Funnel', href: id => `/recruiter/pipeline/${id}`, next: 'Préparer le CV' },
  // Page « Réponse client » : elle donne déjà le CV format cabinet de chaque candidat envoyé.
  { key: 'cv', label: 'CV format cabinet', href: id => `/recruiter/pipeline/${id}/client` },
]

export const stepIndex = (key: RecruitmentStepKey) => RECRUITMENT_STEPS.findIndex(s => s.key === key)

/** Rapport final du recrutement (ADR 0078) : pas une étape, il les récapitule. */
export const reportHref = (jobId: string) => `/recruiter/pipeline/${jobId}/rapport`

/** Candidature telle que la barre la lit. */
export interface StepApp {
  status: string
  /** Envoyée au client, qui ne l'a pas refusée. */
  atClient: boolean
  /** Au bout de ses entretiens, et le client ne l'a pas refusée : il reste son CV à préparer. */
  retained: boolean
  /** Plus rien à préparer pour elle : son CV format cabinet est prêt, ou le client l'a déjà retenue. */
  closed: boolean
}

/**
 * `cvReady` : candidats dont le CV format cabinet est prêt (français et anglais) ; null : versions non enregistrées sur ce
 * site, une recrue suffit alors à terminer le recrutement.
 */
export function stepApp(a: Pick<Application, 'status' | 'clientJson' | 'funnelJson' | 'candidateId'>, stages: StageLite[], cvReady: ReadonlySet<string> | null): StepApp {
  const submission = parseClientSubmission(a.clientJson)
  const status = resolveStatus(stages, a.status)
  const refused = submission?.response === 'rejected'
  return {
    status, atClient: submission !== null && !refused,
    retained: !refused && isRetained(funnelForCandidate(a.funnelJson, status).steps, status, resolveStatus(stages, 'accepted')),
    closed: submission?.response === 'retained' || cvReady === null || cvReady.has(a.candidateId),
  }
}

export interface RecruitmentProgress {
  /** Étape où en est le recrutement (index dans RECRUITMENT_STEPS) ; les précédentes sont faites. */
  reached: number
  /** Une recrue est validée, et le client ne l'a pas refusée. */
  hired: boolean
  /** Les cinq étapes sont faites : une recrue, et son CV est prêt ou le client l'a retenue. */
  finished: boolean
  /** Candidats du funnel, sans les sortis (refusés, vivier) ni les embauchés, comme l'indicateur du tableau de bord. */
  inFunnel: number
  atClient: number
}

/**
 * Où en est le recrutement, d'après son candidat le plus avancé : recrue validée, candidat retenu ou chez le client, candidat avancé
 * dans le funnel (au-delà de la colonne où arrive toute candidature), personnes trouvées à analyser, sinon personne à trouver.
 * `found` : personnes déjà notées par l'IA pour l'offre (stepsInput, recruitment-progress-store.ts).
 */
export function recruitmentProgress(apps: StepApp[], stages: StageLite[], found: number): RecruitmentProgress {
  const slug = (status: string) => resolveStatus(stages, status)
  const [arrival, accepted] = [slug('pending'), slug('accepted')]
  const out = new Set([accepted, slug('rejected'), slug('on_hold')])
  const list = apps.map(a => ({ ...a, status: slug(a.status) }))
  const active = list.filter(a => !out.has(a.status))
  const atClient = active.filter(a => a.atClient).length
  // Recrue que le client a refusée : elle reste dans « Embauchés », mais il faut quelqu'un d'autre (retour au funnel).
  const recruits = list.filter(a => a.status === accepted && a.retained)
  const hired = recruits.length > 0
  const step: RecruitmentStepKey = hired || atClient > 0 || active.some(a => a.retained) ? 'cv'
    : list.some(a => a.status === accepted) || active.some(a => a.status !== arrival) ? 'funnel'
      : list.length > 0 || found > 0 ? 'analyser' : 'trouver'
  return { reached: stepIndex(step), hired, finished: recruits.some(a => a.closed), inFunnel: active.length, atClient }
}
