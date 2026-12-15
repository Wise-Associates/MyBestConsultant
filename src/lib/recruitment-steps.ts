import { parseClientSubmission } from './client-response'
import { resolveStatus, type StageLite } from './funnel-stage-utils'
import type { Application } from '@/types'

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

/** Candidature telle que la barre la lit. `atClient` : envoyée au client, qui ne l'a pas refusée. */
export interface StepApp { status: string; atClient: boolean }

export function stepApp(a: Pick<Application, 'status' | 'clientJson'>): StepApp {
  const submission = parseClientSubmission(a.clientJson)
  return { status: a.status, atClient: submission !== null && submission.response !== 'rejected' }
}

export interface RecruitmentProgress {
  /** Étape où en est le recrutement (index dans RECRUITMENT_STEPS) ; les précédentes sont faites. */
  reached: number
  /** Une recrue est validée : toutes les étapes sont faites. */
  finished: boolean
  /** Candidats du funnel, sans les sortis (refusés, vivier) ni les embauchés, comme l'indicateur du tableau de bord. */
  inFunnel: number
  atClient: number
}

/**
 * Où en est le recrutement, d'après son candidat le plus avancé : recrue validée, candidat chez le client, candidat avancé
 * dans le funnel (au-delà de la colonne où arrive toute candidature), personnes trouvées à analyser, sinon personne à trouver.
 * `found` : personnes déjà notées par l'IA pour l'offre (foundForJob, recruitment-progress-store.ts).
 */
export function recruitmentProgress(apps: StepApp[], stages: StageLite[], found: number): RecruitmentProgress {
  const slug = (status: string) => resolveStatus(stages, status)
  const [arrival, accepted] = [slug('pending'), slug('accepted')]
  const out = new Set([accepted, slug('rejected'), slug('on_hold')])
  const list = apps.map(a => ({ status: slug(a.status), atClient: a.atClient }))
  const active = list.filter(a => !out.has(a.status))
  const atClient = active.filter(a => a.atClient).length
  const finished = list.some(a => a.status === accepted)
  const step: RecruitmentStepKey = finished || atClient > 0 ? 'cv'
    : active.some(a => a.status !== arrival) ? 'funnel'
      : list.length > 0 || found > 0 ? 'analyser' : 'trouver'
  return { reached: stepIndex(step), finished, inFunnel: active.length, atClient }
}
