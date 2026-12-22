import 'server-only'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { getApplicationsByJob, getJobById } from '@mbc/core/appwrite/jobs'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { viewerCanOpenJob, viewerCanSeeApplication } from '@mbc/core/job-ownership'
import type { Application, Job, UserProfile } from '@mbc/core/types'
import type { Models } from 'node-appwrite'
import { getStagesForJob } from '@/lib/appwrite/funnel'
import { outStatuses, resolveStatus } from '@/lib/funnel-stage-utils'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { candidateWeightsKey, displayedScreening, withOverride } from '@/lib/scoring-weights'
import { loadWeightsForJob } from '@/lib/scoring-weights-store'
import { conversationIdOf, conversationsOfJob, getConversation, isOutreachOpenFor, type OutreachConversation } from './store'
import type { ContactFacts, OutreachMode } from './rules'

// Qui peut utiliser l'agent de contact, et sur quels candidats (ADR 0084). Appelé par chaque action du funnel.

export interface OutreachRecruiter { user: UserProfile; tenantId: string; job: Job }

/** Recruteur de la session, adresse vérifiée, organisation autorisée, offre qu'il ouvre (ADR 0043) ; sinon le refus. */
export async function outreachRecruiter(jobId: unknown): Promise<OutreachRecruiter | { error: string }> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId || !isDocumentId(jobId)) return { error: 'Non autorisé' }
  if (!isOutreachOpenFor(user.tenantId)) return { error: 'L’agent de contact n’est pas ouvert pour votre organisation.' }
  if (!user.emailVerification) return { error: 'Vérifiez votre adresse e-mail (lien reçu à l’inscription) pour utiliser l’agent de contact.' }
  const job = await getJobById(jobId)
  if (!job || !viewerCanOpenJob(job, await loadOfferViewer(user))) return { error: 'Offre introuvable' }
  return { user, tenantId: user.tenantId, job }
}

export interface OutreachCandidate { application: Application; stage: string; person: Models.Document | null; facts: ContactFacts }

/**
 * Candidatures de l'offre que l'organisation peut contacter, avec les faits de `contactRefusal`. Une candidature directe
 * à une offre partagée par la plateforme est vue de toutes les organisations : aucune ne la contacte par l'agent.
 */
export async function outreachCandidates({ user, tenantId, job }: OutreachRecruiter, mode: OutreachMode): Promise<{ candidates: OutreachCandidate[]; conversations: OutreachConversation[] }> {
  const [all, { stages }, { weights, candidates: own }, conversations, viewer] = await Promise.all([
    getApplicationsByJob(job.$id), getStagesForJob(tenantId, job.$id), loadWeightsForJob(user.userId, job.$id), conversationsOfJob(tenantId, job.$id, mode), loadOfferViewer(user),
  ])
  const applications = all.filter(a => viewerCanSeeApplication(job, a.tenantId ?? '', viewer) && (a.tenantId === tenantId || job.tenantId === tenantId))
  const people = await listAllByValues(createAdminClient().databases, DB_ID, COLLECTIONS.USERS, '$id', applications.map(a => a.candidateId), [])
  const personOf = new Map(people.map(p => [p.$id, p]))
  const contacted = new Set(conversations.filter(c => c.status !== 'failed').map(c => c.id))
  const out = new Set([...Object.values(outStatuses(stages)), resolveStatus(stages, 'accepted')])
  const candidates = applications.map(application => {
    const stage = resolveStatus(stages, application.status)
    const person = personOf.get(application.candidateId) ?? null
    // Le score que le recruteur voit sur la carte : à ses poids (scoring-weights.ts).
    const score = application.aiScore == null ? undefined
      : displayedScreening(application.aiScore, application.aiSummary ?? '', undefined, withOverride(weights, own[candidateWeightsKey({ source: 'application', id: application.$id })])).score
    return { application, stage, person, facts: { score, outOfFunnel: out.has(stage), person, alreadyContacted: contacted.has(conversationIdOf(application.$id, mode)) } }
  })
  return { candidates, conversations }
}

/** Conversation de cette offre et de cette organisation ; sinon null. */
export async function outreachConversation(me: OutreachRecruiter, conversationId: unknown): Promise<OutreachConversation | null> {
  if (!isDocumentId(conversationId)) return null
  const c = await getConversation(conversationId)
  return c && c.tenantId === me.tenantId && c.jobId === me.job.$id ? c : null
}
