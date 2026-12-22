import type { Job } from '@mbc/core/types'
import type { MatchResult } from '@/lib/sourcing-core'
import { bestMatches } from '@/lib/sourcing-rules'
import { smtpConfigured } from '@/lib/smtp'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'
import { loadTenantAccess } from '@/lib/tenant-access'

// Only contact candidates the AI is genuinely confident about, and cap the volume per
// job so a single job posting can't blast the entire candidate base at once.

// Fires automatically right after a job is created (mirrors tryAutoPostJobToLinkedIn's
// call sites and its silent-failure contract — sourcing must never block job creation).
// Runs in after() for AO publications: nobody waits for it there, so failures are logged.
// `emailVerified` : adresse du compte qui publie l'offre vérifiée (null : admin de la plateforme). Non vérifiée, les viviers
// ne sont pas notés : leur quota est commun à toute la plateforme et l'inscription est libre (revue de sécurité du 2026-12-02).
export async function tryAutoSourceCandidates(job: Job & { $id: string }, { emailVerified }: { emailVerified: boolean | null }): Promise<void> {
  // Viviers de l'organisation de l'offre (ADR 0065), en même temps que la base candidats et ses e-mails : à la suite, la
  // publication d'un AO dépasserait les 300 s de ses tâches after(). Ne lève jamais (journalisé).
  const viviers = import('@/lib/vivier-offer-scoring').then(m => m.scoreViviersInBackground(job.$id, emailVerified)).catch(err =>
    console.error('[sourcing] notation des viviers non lancée', job.$id, err instanceof Error ? err.message : err))
  let ranking: MatchResult | undefined
  try {
    const { matchCandidatesForJob, generateOutreachMessageCore, sendOutreachEmailCore } = await import('@/lib/sourcing-core')

    ranking = await matchCandidatesForJob(job.$id)
    // Sans SMTP (ADR 0050), aucun e-mail ne partirait : on ne fait pas écrire les messages par l'IA pour rien.
    const canEmail = smtpConfigured()
    if (!canEmail) console.error('[sourcing] SMTP non configuré (SMTP_*) : aucun e-mail aux candidats pour l\'offre', job.$id)
    // « Sélection automatique des meilleurs profils » de la page des formules (Pro, essai ; pas Essentiel, décision du
    // 2026-12-22) : sans elle, le classement est enregistré (Matching IA) mais aucun e-mail ne part.
    const top = canEmail && await autoSelectionIncluded(job) ? bestMatches(ranking.matches) : []

    for (const match of top) {
      // « Tout arrêter » du panneau de l'offre AO (publication-stop.ts) : plus aucun e-mail, le classement reste enregistré.
      if (await emailsStopped(job.$id)) {
        console.info('[sourcing] e-mails automatiques arrêtés depuis le panneau de l\'offre', job.$id)
        break
      }
      const { subject, message, error } = await generateOutreachMessageCore(match.candidateId, job.$id)
      if (error || !message) continue
      // Revérifié juste avant l'envoi : la rédaction du message par l'IA prend plusieurs secondes.
      if (await emailsStopped(job.$id)) {
        console.info('[sourcing] e-mails automatiques arrêtés depuis le panneau de l\'offre', job.$id)
        break
      }
      const sent = await sendOutreachEmailCore(match.candidateId, job.$id, subject, message)
      if (sent.error) console.error('[sourcing] e-mail au candidat non envoyé', job.$id, match.candidateId, sent.error)
    }
  } catch (e) {
    // best-effort — a sourcing failure must never break job creation
    console.error('[sourcing] sourcing automatique échoué', job.$id, e instanceof Error ? e.message : e)
  }

  // "Matching IA" — persists the full ranked candidate pool for this job (not just the
  // top N contacted above) so the recruiter can browse it and pick who to screen. Reuses the
  // ranking above instead of a second identical AI call on the same CVs (about 1 min).
  try {
    const { runPoolMatching } = await import('@/lib/matching-core')
    const run = await runPoolMatching(job.$id, ranking)
    if (run.error) console.warn('[sourcing] matching de la base candidats non enregistré', job.$id, run.error)
  } catch (e) {
    // best-effort — a matching failure must never break job creation
    console.error('[sourcing] matching de la base candidats échoué', job.$id, e instanceof Error ? e.message : e)
  }
  await viviers
}

/**
 * Formule de l'organisation de l'offre avec la sélection automatique (offre sans organisation : la plateforme). Formule
 * illisible : journalisé, aucun e-mail — un e-mail parti ne se rappelle pas, et le classement reste enregistré.
 */
async function autoSelectionIncluded(job: Job & { $id: string }): Promise<boolean> {
  try {
    const { entitlements } = await loadTenantAccess(job.tenantId || PLATFORM_TENANT_ID)
    if (!entitlements.features.autoSelection) console.info('[sourcing] sélection automatique non comprise dans la formule : aucun e-mail aux candidats', job.$id)
    return entitlements.features.autoSelection
  } catch (e) {
    console.error('[sourcing] formule de l\'organisation illisible : aucun e-mail aux candidats', job.$id, e instanceof Error ? e.message : e)
    return false
  }
}

/** Arrêt demandé pour l'offre `jobId` ; illisible : journalisé, les e-mails partent comme sans arrêt (comportement d'avant). */
async function emailsStopped(jobId: string): Promise<boolean> {
  try {
    const { isPublicationStopped } = await import('@/lib/ao/state')
    return await isPublicationStopped(jobId, new Date())
  } catch (e) {
    console.error('[sourcing] arrêt des e-mails illisible', jobId, e instanceof Error ? e.message : e)
    return false
  }
}
