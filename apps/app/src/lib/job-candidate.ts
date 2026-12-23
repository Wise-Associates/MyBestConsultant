import { isCriteriaSummary } from './criteria-scoring'
import { parseOfferScores } from './vivier-matching'

// Candidats qu'une offre montre à un recruteur (Matching IA, pipeline) : règles d'accès pures, testées
// (job-candidate.test.ts) ; documents lus par matching-access.ts.

/**
 * Candidature : de cette offre, reçue par l'organisation du recruteur ou directement par une offre de la plateforme ('').
 */
export const applicationIsOfJob = (app: Readonly<Record<string, unknown>>, jobId: string, tenantId: string): boolean =>
  app.jobId === jobId && (app.tenantId === tenantId || app.tenantId === '')

/**
 * CV d'un vivier : de l'organisation du recruteur, quel que soit celui qui l'a importé (viviers partagés, ADR 0066), du
 * vivier de cette offre ou du vivier général. `criteriaScoredOnly` : un CV du vivier général seulement s'il est noté sur
 * les critères de l'offre (matching de l'offre, ADR 0065), jamais sur le barème (comparaison à l'import).
 */
export function vivierCvIsOfJob(
  cv: Readonly<Record<string, unknown>>, jobId: string, tenantId: string, criteriaScoredOnly = false,
): boolean {
  if (cv.tenantId !== tenantId) return false
  if (cv.jobId) return cv.jobId === jobId
  if (!criteriaScoredOnly) return true
  const stored = parseOfferScores(typeof cv.offerMatchesJson === 'string' ? cv.offerMatchesJson : null).find(s => s.jobId === jobId)
  return !!stored && isCriteriaSummary(stored.reason)
}
