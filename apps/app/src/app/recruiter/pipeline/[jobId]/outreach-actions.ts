'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { isAvatarId } from '@/lib/interview-avatars'
import { aiInterviewDenial } from '@/lib/interview-access'
import { mapLimit } from '@/lib/concurrency'
import { readOrganisationName } from '@/lib/appwrite/organisation-name'
import { outreachCandidates, outreachConversation, outreachRecruiter } from '@/lib/candidate-outreach/access'
import {
  FIRST_MESSAGE, OUTREACH_LIMITS, canWriteFreely, contactRefusal, nameOf, pendingMessage, validMinScore,
  type OutreachMode, type OutreachStatus,
} from '@/lib/candidate-outreach/rules'
import { contactCandidate, isJobOpen, receiveSimulatedMessage, sendInConversation, setStatus } from '@/lib/candidate-outreach/service'
import { candidateNameOf, getConversation, messagesOf, type OutreachMessage } from '@/lib/candidate-outreach/store'
import { outreachMode } from '@/lib/candidate-outreach/whatsapp-api'

// Agent de contact d'une offre (panneau du funnel, ADR 0084). Chaque action vérifie elle-même le recruteur, son
// organisation et l'offre (outreachRecruiter) ; les règles sont dans lib/candidate-outreach/rules.ts.

export interface OutreachRow { applicationId: string; name: string; score?: number; refusal: string | null; consent: boolean }
export interface OutreachConversationRow { id: string; name: string; status: OutreachStatus; at: string }
export interface OutreachPanelData {
  mode: OutreachMode
  organisation: string
  jobTitle: string
  jobOpen: boolean
  interviews: boolean
  firstMessage: string
  rows: OutreachRow[]
  conversations: OutreachConversationRow[]
}
export interface OutreachThread {
  id: string; name: string; mode: OutreachMode; status: OutreachStatus
  /** WhatsApp n'accepte un texte libre que 24 h après le dernier message du candidat. */
  canReply: boolean
  messages: Pick<OutreachMessage, 'id' | 'author' | 'text' | 'at' | 'delivery'>[]
}

const failed = (what: string, err: unknown) => {
  console.error(`[agent de contact] ${what}`, err instanceof Error ? err.message : String(err))
  return { error: 'Une erreur est survenue. Réessayez.' }
}

/** Candidats de l'offre au score demandé, et conversations du mode en cours. */
export async function loadOutreachAction(jobId: string, minScore: number): Promise<OutreachPanelData | { error: string }> {
  if (!validMinScore(minScore)) return { error: 'Score minimum invalide' }
  try {
    const me = await outreachRecruiter(jobId)
    if ('error' in me) return me
    const mode = outreachMode()
    const [{ candidates, conversations }, organisation, denial] = await Promise.all([outreachCandidates(me, mode), readOrganisationName(me.tenantId), aiInterviewDenial(me.tenantId)])
    const names = new Map(candidates.map(c => [c.application.$id, nameOf(c.person)]))
    return {
      mode, organisation: organisation || 'MyBestConsultant', jobTitle: me.job.title, jobOpen: isJobOpen(me.job, new Date()), interviews: !denial, firstMessage: FIRST_MESSAGE,
      rows: candidates
        .filter(c => !c.facts.alreadyContacted && !c.facts.outOfFunnel && c.facts.score !== undefined && c.facts.score >= minScore)
        .sort((a, b) => (b.facts.score ?? 0) - (a.facts.score ?? 0))
        .map(c => {
          const refusal = contactRefusal(c.facts, minScore)
          return { applicationId: c.application.$id, name: nameOf(c.person), score: c.facts.score, refusal: refusal?.reason ?? null, consent: refusal?.consent ?? false }
        }),
      conversations: conversations.map(c => ({ id: c.id, name: names.get(c.applicationId) ?? 'Candidat', status: c.status, at: c.lastMessageAt })),
    }
  } catch (err) { return failed('panneau illisible', err) }
}

const launchSchema = z.object({
  applicationIds: z.array(z.string().min(1).max(36)).min(1).max(OUTREACH_LIMITS.batch),
  minScore: z.number().refine(validMinScore),
  /** Avatar de l'entretien vidéo proposé ; null : pas d'entretien. */
  avatarId: z.string().refine(isAvatarId).nullable(),
  /** Mode affiché au recruteur : un clic sur « Simuler » ne doit jamais envoyer de vrais messages. */
  mode: z.enum(['simulation', 'live']),
})

/** Contacte les candidats cochés. Tout est revérifié ici : score, funnel, accord du candidat. */
export async function launchOutreachAction(jobId: string, input: unknown): Promise<{ contacted: number; refused: { name: string; reason: string }[] } | { error: string }> {
  const parsed = launchSchema.safeParse(input)
  if (!parsed.success) return { error: `Choisissez de 1 à ${OUTREACH_LIMITS.batch} candidats.` }
  const { applicationIds, minScore, avatarId, mode } = parsed.data
  try {
    const me = await outreachRecruiter(jobId)
    if ('error' in me) return me
    if (mode !== outreachMode()) return { error: 'Le mode de l’agent a changé : rechargez la page.' }
    const now = new Date()
    if (!isJobOpen(me.job, now)) return { error: 'L’offre n’est plus en ligne : l’agent ne contacte personne.' }
    if (avatarId) {
      const denial = await aiInterviewDenial(me.tenantId)
      if (denial) return { error: denial }
    }
    const { candidates } = await outreachCandidates(me, mode)
    const byId = new Map(candidates.map(c => [c.application.$id, c]))
    const results = await mapLimit([...new Set(applicationIds)], 4, async id => {
      const c = byId.get(id)
      if (!c) return { name: 'Candidat', reason: 'Candidature introuvable' }
      const name = nameOf(c.person)
      const refusal = contactRefusal(c.facts, minScore)
      if (refusal && !(refusal.consent && mode === 'simulation')) return { name, reason: refusal.reason }
      if (!c.person) return { name, reason: 'Fiche du candidat introuvable' }
      try {
        const reason = await contactCandidate({ mode, tenantId: me.tenantId, job: me.job, applicationId: id, stage: c.stage, person: c.person, avatarId: avatarId ?? '', createdBy: me.user.userId }, new Date())
        return reason ? { name, reason } : null
      } catch (err) { return { name, reason: failed('candidat non contacté', err).error } }
    })
    const refused = results.filter(r => r !== null)
    if (mode === 'live') revalidatePath(`/recruiter/pipeline/${me.job.$id}`)
    return { contacted: results.length - refused.length, refused }
  } catch (err) { return failed('contact impossible', err) }
}

/** Conversation avec son état et ses messages. */
export async function loadOutreachThreadAction(jobId: string, conversationId: string): Promise<OutreachThread | { error: string }> {
  try {
    const me = await outreachRecruiter(jobId)
    if ('error' in me) return me
    const c = await outreachConversation(me, conversationId)
    if (!c) return { error: 'Conversation introuvable' }
    const [messages, name] = await Promise.all([messagesOf(c.id), candidateNameOf(c.candidateId)])
    return {
      id: c.id, name, mode: c.mode, status: c.status,
      canReply: c.status !== 'stopped' && c.status !== 'failed' && c.mode === outreachMode() && (c.mode === 'simulation' || canWriteFreely(c.lastInboundAt, new Date())),
      messages: messages.map(({ id, author, text, at, delivery }) => ({ id, author, text, at, delivery })),
    }
  } catch (err) { return failed('conversation illisible', err) }
}

const textSchema = z.string().trim().min(1).max(OUTREACH_LIMITS.message)

/** Le recruteur prend la main : l'agent n'écrit plus dans cette conversation. */
export async function replyAsRecruiterAction(jobId: string, conversationId: string, text: string): Promise<{ error?: string }> {
  const parsed = textSchema.safeParse(text)
  if (!parsed.success) return { error: `Écrivez un message de ${OUTREACH_LIMITS.message} caractères au plus.` }
  try {
    const thread = await loadOutreachThreadAction(jobId, conversationId)
    if ('error' in thread) return thread
    if (!thread.canReply) return { error: 'WhatsApp n’accepte plus de message libre dans cette conversation.' }
    // D'abord l'état : une réponse de l'agent en cours de rédaction le relit avant de partir.
    const c = await getConversation(thread.id)
    if (!c) return { error: 'Conversation introuvable' }
    await setStatus(c, 'handoff')
    const sent = await sendInConversation(c, 'recruiter', parsed.data, pendingMessage(await messagesOf(c.id))?.id)
    return sent ? {} : { error: 'Message non envoyé : refusé par WhatsApp, ou le candidat ne veut plus être contacté.' }
  } catch (err) { return failed('réponse du recruteur non envoyée', err) }
}

/** Simulation : le recruteur écrit à la place du candidat, l'agent répond comme en vrai. */
export async function simulateCandidateAction(jobId: string, conversationId: string, text: string): Promise<{ error?: string }> {
  const parsed = textSchema.safeParse(text)
  if (!parsed.success) return { error: `Écrivez un message de ${OUTREACH_LIMITS.message} caractères au plus.` }
  try {
    const me = await outreachRecruiter(jobId)
    if ('error' in me) return me
    const c = await outreachConversation(me, conversationId)
    if (!c || c.mode !== 'simulation') return { error: 'Conversation introuvable' }
    await receiveSimulatedMessage(c, parsed.data)
    return {}
  } catch (err) { return failed('simulation en échec', err) }
}
