import 'server-only'
import { judgeOnCriteria, loadCriteriaContext } from '@/lib/criteria-rescore'
import { rereadPlan } from '@/lib/criteria-view'
import type { JobAccess } from '@/lib/matching-access'
import { criteriaFingerprint } from '@/lib/offer-criteria'
import { loadScoreEvidence } from '@/lib/score-evidence-store'
import { loadWeightsForJob } from '@/lib/scoring-weights-store'
import { scoreViviersForJob } from '@/lib/vivier-offer-scoring'
import { takeVivierMatchingSlot } from '@/lib/vivier-matching-quota'
import { vivierPassReport } from '@/lib/vivier-offer-pass'

// « Relever les passages du CV » (complément du 2026-12-23 de l'ADR 0085) : un CV de vivier déjà noté n'est jamais renoté
// par « Rafraîchir » (ADR 0065), donc un score d'avant les passages n'en aurait jamais. Le recruteur le demande pour le CV
// qu'il regarde : l'IA le note de nouveau, son score et ses passages sont remplacés ensemble (des passages cherchés après
// coup pour l'ancien score ne diraient pas sur quoi il repose).

export interface RereadOutcome {
  /** Un score a été remplacé : la liste est à relire. */
  scored: boolean
  /** Ce qui manque, à montrer au recruteur. */
  problem?: string
}

/**
 * Note de nouveau le CV de vivier `vivierCvId` pour l'offre, sur les critères d'où vient son score affiché de notation
 * `basis` (rereadPlan). Offre et CV déjà vérifiés (matchingCandidateRequest) ; adresse e-mail vérifiée et une place du
 * quota des comparaisons du vivier par CV relu, comme « Rafraîchir ».
 */
export async function rereadVivierCv(access: JobAccess, jobId: string, vivierCvId: string, basis: string): Promise<RereadOutcome> {
  const { tenantId, emailVerified, userId } = access
  const candidate = `v:${vivierCvId}`
  const saved = await loadWeightsForJob(userId, jobId)
  // Sans ses critères, on noterait sur ceux de l'offre un score qui vient des siens.
  if (saved.jobUnreadable || saved.candidatesUnreadable) return { scored: false, problem: 'Vos réglages pour cette offre n’ont pas pu être lus : réessayez dans quelques instants.' }
  const context = await loadCriteriaContext(jobId, saved)
  const { offer, own } = rereadPlan(context, { source: 'vivier', id: vivierCvId }, basis)
  const takeSlot = () => takeVivierMatchingSlot(tenantId, emailVerified)

  if (offer) {
    const result = await scoreViviersForJob(jobId, { tenantId, only: vivierCvId, takeSlot })
    if (result.scored === 0) {
      return { scored: false, problem: vivierPassReport(result).problem || 'Ce CV ne peut pas être noté : il a été supprimé, ou son profil n’est pas encore créé. Rechargez la page.' }
    }
  }
  if (own) {
    // Place déjà prise quand l'offre vient d'être notée : une par CV relu.
    const outcome = await judgeOnCriteria(jobId, own, { tenantId, only: [candidate], again: true }, offer ? undefined : async () => {
      const refused = await takeSlot()
      return refused && vivierPassReport({ scored: 0, matching: 0, failed: 0, refused }).problem
    })
    if (outcome.judged === 0) {
      return { scored: offer, problem: outcome.refused ?? 'Ce CV n’a pas pu être noté sur vos critères (IA indisponible ou CV illisible) : réessayez dans quelques minutes.' }
    }
  }

  // L'enregistrement des passages ne lève jamais (saveScoreEvidence) : relus, pour ne pas annoncer un succès sans eux.
  const shown = own ?? context?.general
  const evidence = await loadScoreEvidence(jobId, candidate, shown ? criteriaFingerprint(shown) : 'matching').catch(err => {
    console.error('[passages] passages d’un CV relu non vérifiés', jobId, vivierCvId, err instanceof Error ? err.message : err)
    return null
  })
  return evidence ? { scored: true } : { scored: true, problem: 'CV noté de nouveau, mais ses passages n’ont pas pu être enregistrés : réessayez dans quelques minutes.' }
}
