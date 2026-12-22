import 'server-only'
import { ID, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { getJobById } from '@mbc/core/appwrite/jobs'
import { wrapEmailHtml } from '@mbc/core/email-template'
import { payText } from '@mbc/core/job-pay'
import type { Job } from '@mbc/core/types'
import { acquireSyncLock, releaseDailySlot, releaseSyncLock, takeDailySlotId, type SyncLock } from '@/lib/ao/state'
import { takeAllSlots } from '@/lib/daily-slots'
import { callLLM } from '@/lib/ai/llm-router'
import { logFunnelEvent } from '@/lib/appwrite/funnel'
import { readOrganisationName } from '@/lib/appwrite/organisation-name'
import { loadGenericQuestions } from '@/lib/generic-questions'
import { aiInterviewDenial } from '@/lib/interview-access'
import { DEFAULT_AVATAR_ID, resolveAvatar } from '@/lib/interview-avatars'
import { interviewPath } from '@/lib/interview-room'
import { INTERVIEW_INVITE_DAILY_LIMIT, orderInterviewQuestions, sessionInputSchema } from '@/lib/interview-rules'
import { outreachReplyPrompt, parseOutreachReply, type PublicOffer } from './prompt'
import {
  BUSY_MS, FIXED_TEXT, OUTREACH_LIMITS, STATUS_LABEL, UNREADABLE, agentAnswers, contactNumber, firstMessageText, firstMessageValues, isFirstUnanswered, isStopRequest, nameOf, pendingMessage,
  type OutreachMode, type OutreachStatus,
} from './rules'
import {
  addInbound, addOutbound, candidateNameOf, conversationIdOf, conversationLockId, conversationOfReply, getConversation, hasStopped, isOutreachOpenFor, liveConversationsWith, mayNotWrite, messagesOf,
  openConversation, phoneLockId,
  setSendResult, stopContacting, updateConversation, type OutreachConversation, type OutreachMessage,
} from './store'
import { outreachMode, sendWhatsAppTemplate, sendWhatsAppText, type SendResult } from './whatsapp-api'
import type { InboundMessage } from './whatsapp-webhook'

// Déroulé de l'agent de contact (ADR 0084). Les droits du recruteur sont vérifiés par les actions du funnel
// (outreach-actions.ts) ; la signature des notifications, par la route /api/whatsapp/webhook.

const AGENT_ACTOR = 'Agent de contact'
const LOCK_WAIT_MS = 45_000
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

export const isJobOpen = (job: Pick<Job, 'isActive' | 'expiresAt'>, now: Date) => job.isActive && (!job.expiresAt || Date.parse(job.expiresAt) > now.getTime())
export const agentName = (avatarId: string) => resolveAvatar(avatarId || DEFAULT_AVATAR_ID).name

/** Ce que l'agent sait de l'offre : ce que montre sa page publique, rien d'autre (ni client de l'AO, ni score). */
function publicOffer(job: Job): PublicOffer {
  const remote = { onsite: 'Sur site', hybrid: 'Hybride', remote: 'Télétravail complet' }
  return {
    title: job.title, location: job.location ?? '', contract: job.contractType ?? '', remote: job.remote ? remote[job.remote] ?? '' : '',
    pay: job.salary ? payText(job.salary, job.contractType) : '', skills: job.skills ?? [], description: job.description ?? '',
  }
}

async function sendResultTo(messageId: string, result: SendResult): Promise<void> {
  await setSendResult(messageId, 'waId' in result
    ? { delivery: 'sent', waId: result.waId }
    : { delivery: result.failure === 'refused' ? 'failed' : 'unknown', errorCode: result.code })
}

/** Change l'état. Un STOP écrit au même instant l'emporte toujours. */
export async function setStatus(c: OutreachConversation, status: OutreachStatus): Promise<void> {
  await updateConversation(c.id, { status })
  if (c.mode === 'live' && await hasStopped(c.phone)) await updateConversation(c.id, { status: 'stopped' })
}

/** Texte libre dans une conversation ouverte. true : parti, ou peut-être parti ; false : refusé par WhatsApp. */
export async function sendInConversation(c: OutreachConversation, author: 'agent' | 'recruiter', text: string, replyTo?: string): Promise<boolean> {
  // Un STOP a pu arriver pendant la rédaction : seule sa confirmation part encore.
  if (c.mode === 'live' && text !== FIXED_TEXT.stop && await mayNotWrite(c.phone, c.candidateId)) return false
  const at = new Date().toISOString()
  const messageId = await addOutbound(c, { author, text, at, replyTo })
  await updateConversation(c.id, { lastMessageAt: at })
  if (c.mode !== 'live') return true
  // Une conversation réelle n'écrit plus dès que l'envoi réel est coupé : c'est l'arrêt d'urgence.
  const result: SendResult = outreachMode() === 'live' ? await sendWhatsAppText(c.phone, text) : { failure: 'refused', code: null }
  await sendResultTo(messageId, result)
  return 'waId' in result || result.failure === 'uncertain'
}

export interface FirstContact { mode: OutreachMode; tenantId: string; job: Job; applicationId: string; stage: string; person: Models.Document; avatarId: string; createdBy: string }

/** Premier message d'une candidature déjà vérifiée (contactRefusal). Raison du refus, ou null. */
export async function contactCandidate(input: FirstContact, now: Date): Promise<string | null> {
  const { mode, tenantId, job, person } = input
  const phone = contactNumber(person.whatsapp) ?? ''
  if (mode === 'live' && !phone) return 'Numéro WhatsApp illisible'
  const id = conversationIdOf(input.applicationId, mode)
  const lock = await acquireSyncLock(conversationLockId(id), 'contact', now)
  if (!lock) return 'Contact déjà en cours'
  let phoneLock: SyncLock | null = null
  try {
    const existing = await getConversation(id)
    if (existing && existing.status !== 'failed') return 'Déjà contacté par l’agent'
    if (mode === 'live') {
      phoneLock = await acquireSyncLock(phoneLockId(phone), 'contact', now)
      if (!phoneLock) return 'Contact déjà en cours'
      if (await mayNotWrite(phone, person.$id)) return 'A demandé à ne plus être contacté'
      const busy = (await liveConversationsWith(phone)).some(c => c.id !== id && c.status !== 'failed' && now.getTime() - Date.parse(c.lastMessageAt) < BUSY_MS)
      if (busy) return 'Déjà en conversation avec l’agent pour une autre offre'
      const refused = await takeSlots(tenantId, [['outreachOrg', tenantId, OUTREACH_LIMITS.contactsPerOrg], ['outreachAll', 'platform', OUTREACH_LIMITS.contactsAll]], now)
      if (refused) return `Limite de ${OUTREACH_LIMITS.contactsPerOrg} candidats contactés par jour atteinte`
    }
    const conversation = {
      id, tenantId, jobId: job.$id, applicationId: input.applicationId, candidateId: person.$id, phone, mode,
      status: 'contacted' as const, avatarId: input.avatarId, createdBy: input.createdBy, lastMessageAt: now.toISOString(),
    }
    await openConversation(conversation)
    const values = firstMessageValues({
      firstName: String(person.firstName ?? ''), agent: agentName(input.avatarId), organisation: await readOrganisationName(tenantId), jobTitle: job.title,
    })
    const messageId = await addOutbound({ ...conversation, interviewId: '', lastInboundAt: '' }, { author: 'agent', text: firstMessageText(values), at: now.toISOString() })
    if (mode !== 'live') return null
    const result = await sendWhatsAppTemplate(phone, values)
    await sendResultTo(messageId, result)
    // Les réponses arrivent du numéro retenu par WhatsApp.
    if ('waId' in result && result.phone && result.phone !== phone) await updateConversation(id, { phone: result.phone })
    if ('failure' in result && result.failure === 'refused') {
      await updateConversation(id, { status: 'failed' })
      return `Message refusé par WhatsApp${result.code ? ` (code ${result.code})` : ''}`
    }
    await logFunnelEvent(input.applicationId, input.stage, 'contact', 'Contacté sur WhatsApp par l’agent')
    return null
  } finally {
    if (phoneLock) await releaseSyncLock(phoneLock)
    await releaseSyncLock(lock)
  }
}

type Slot = [counter: Parameters<typeof takeDailySlotId>[0], key: string, limit: number]
/** true : une limite est atteinte (les autres places sont rendues). */
async function takeSlots(tenantId: string, slots: Slot[], now: Date): Promise<boolean> {
  const { ok, refused } = await takeAllSlots(slots, ([counter, key, limit]) => takeDailySlotId(counter, key, now, limit), releaseDailySlot)
  if (!ok) console.warn('[agent de contact] limite du jour atteinte', tenantId, refused.map(([counter]) => counter).join(', '))
  return !ok
}

/**
 * Message reçu de WhatsApp : l'arrêt et l'enregistrement sont faits ici, avant de répondre à Meta — qui renvoie la
 * notification après une erreur ; chaque écriture peut être refaite. Rend la conversation à laquelle répondre ensuite.
 */
export async function receiveMessage(m: InboundMessage): Promise<string | null> {
  const stop = isStopRequest(m.text)
  const conversation = await conversationOfReply(m)
  if (stop) await stopContacting(m.from)
  if (!conversation) {
    console.warn('[agent de contact] message d\'un numéro sans conversation', stop ? '(arrêt enregistré)' : '(ignoré)')
    return null
  }
  await updateConversation(conversation.id, { lastInboundAt: m.at, lastMessageAt: new Date().toISOString() })
  await addInbound(conversation, m)
  return conversation.id
}

/** Réponse d'un candidat fictif, écrite par le recruteur dans une simulation. */
export async function receiveSimulatedMessage(c: OutreachConversation, text: string): Promise<void> {
  const at = new Date().toISOString()
  if (isStopRequest(text)) await updateConversation(c.id, { status: 'stopped' })
  await updateConversation(c.id, { lastInboundAt: at, lastMessageAt: at })
  await addInbound(c, { waId: `simulation:${ID.unique()}`, text, at })
  await answerCandidate(c.id)
}

/** Répond aux messages en attente d'une conversation, un passage à la fois. Ne lève pas : un échec est journalisé. */
export async function answerCandidate(conversationId: string): Promise<void> {
  let lock: SyncLock | null = null
  try {
    // Autre réponse en cours : on attend son tour, le message d'arrivée tardive ne doit pas rester sans réponse.
    const deadline = Date.now() + LOCK_WAIT_MS
    while (!(lock = await acquireSyncLock(conversationLockId(conversationId), 'agent', new Date()))) {
      if (Date.now() > deadline) throw new Error('conversation occupée')
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
    for (let pass = 0; pass < 4 && await answerOnce(conversationId, pass < 3); pass++);
  } catch (err) {
    console.error('[agent de contact] réponse impossible', conversationId, errorText(err))
  } finally {
    if (lock) await releaseSyncLock(lock).catch(err => console.error('[agent de contact] verrou non rendu', conversationId, errorText(err)))
  }
}

/** true : une réponse a été donnée, ou un nouveau message est arrivé pendant sa rédaction — à relire. */
async function answerOnce(conversationId: string, mayRetry: boolean): Promise<boolean> {
  const c = await getConversation(conversationId)
  if (!c) return false
  const messages = await messagesOf(c.id)
  const pending = pendingMessage(messages)
  if (!pending) return false

  if (isStopRequest(pending.text)) return sendInConversation(c, 'agent', FIXED_TEXT.stop, pending.id)
  if (!agentAnswers(c.status)) {
    // L'agent se tait, mais le message (disponibilités, changement d'avis…) ne doit pas passer inaperçu : le recruteur est
    // prévenu au premier message resté sans réponse.
    if (c.status === 'stopped' || c.status === 'failed' || !isFirstUnanswered(messages)) return false
    if (c.status === 'declined') await setStatus(c, 'handoff')
    await notifyRecruiter(c, await getJobById(c.jobId), { firstName: await candidateNameOf(c.candidateId) }, 'handoff', '')
    return false
  }
  if (pending.text === UNREADABLE) return sendInConversation(c, 'agent', FIXED_TEXT.textOnly, pending.id)

  const { databases } = createAdminClient()
  const [job, person, application] = await Promise.all([
    getJobById(c.jobId), databases.getDocument(DB_ID, COLLECTIONS.USERS, c.candidateId), databases.getDocument(DB_ID, COLLECTIONS.APPLICATIONS, c.applicationId),
  ])
  const reply = await composeReply(c, job, person, messages)

  // Pendant la rédaction : arrêt demandé, recruteur qui a pris la main, ou nouveau message à prendre en compte.
  const current = await getConversation(c.id)
  if (!current || !agentAnswers(current.status)) return false
  if (mayRetry && pendingMessage(await messagesOf(c.id))?.id !== pending.id) return true

  const close = async (status: OutreachStatus, text: string, detail = '') => {
    await setStatus(c, status)
    const sent = await sendInConversation(c, 'agent', text, pending.id)
    if (status !== 'declined') await notifyRecruiter(c, job, person, status, sent ? detail : 'La réponse de l’agent n’a pas pu partir.')
    if (c.mode === 'live') await logFunnelEvent(c.applicationId, String(application.status ?? ''), 'contact', `Agent de contact : ${STATUS_LABEL[status]}`, AGENT_ACTOR)
    return true
  }

  if (!reply) return close('handoff', FIXED_TEXT.human, 'L’agent n’a pas pu répondre lui-même.')
  switch (reply.intent) {
    case 'stop':
      if (c.mode === 'live') await stopContacting(c.phone)
      else await updateConversation(c.id, { status: 'stopped' })
      return sendInConversation(c, 'agent', FIXED_TEXT.stop, pending.id)
    case 'declined': return close('declined', FIXED_TEXT.declined)
    case 'callback': return close('callback', FIXED_TEXT.callback)
    case 'human': return close('handoff', FIXED_TEXT.human)
    case 'interview': {
      const link = await interviewLink(c, job, person)
      return link ? close('interested', FIXED_TEXT.interview(agentName(c.avatarId), link)) : close('callback', FIXED_TEXT.callback, 'L’entretien vidéo n’a pas pu être créé.')
    }
    case 'answer': {
      if (c.status === 'contacted') await setStatus(c, 'talking')
      return sendInConversation(c, 'agent', reply.reply, pending.id)
    }
  }
}

/** Réponse de l'IA, ou null quand un recruteur doit prendre la suite (offre fermée, limites, IA en panne ou illisible). */
async function composeReply(c: OutreachConversation, job: Job | null, person: Models.Document, messages: OutreachMessage[]) {
  const now = new Date()
  if (!job || !isJobOpen(job, now) || !isOutreachOpenFor(c.tenantId)) return null
  if (person.optedOutOfOutreach === true && c.mode === 'live') return null
  if (messages.filter(m => m.author === 'agent').length > OUTREACH_LIMITS.repliesPerConversation) return null
  try {
    if (await takeSlots(c.tenantId, [['outreachAiOrg', c.tenantId, OUTREACH_LIMITS.repliesPerOrg], ['outreachAiAll', 'platform', OUTREACH_LIMITS.repliesAll]], now)) return null
    const canInterview = !!c.avatarId
    const prompt = outreachReplyPrompt({
      agent: agentName(c.avatarId), organisation: await readOrganisationName(c.tenantId), firstName: String(person.firstName ?? ''), offer: publicOffer(job), canInterview, turns: messages,
    })
    const { content } = await callLLM([{ role: 'user', content: prompt.user }], prompt.system, {
      module: 'interview', timeoutMs: 30_000, maxTokens: 1500, usage: { feature: 'candidate-outreach', tenantId: c.tenantId },
    })
    const reply = parseOutreachReply(content, canInterview)
    if (!reply) console.error('[agent de contact] réponse de l\'IA illisible', c.id)
    return reply
  } catch (err) {
    // Le message d'erreur d'un modèle peut citer la conversation : sa nature seulement.
    console.error('[agent de contact] IA indisponible', c.id, err instanceof Error ? err.name : 'erreur')
    return null
  }
}

/** Lien de l'entretien vidéo mené par l'avatar, avec les questions par défaut de l'organisation ; null s'il ne peut pas être créé. */
async function interviewLink(c: OutreachConversation, job: Job | null, person: Models.Document): Promise<string | null> {
  if (c.mode !== 'live') return '[lien de l’entretien, créé lors d’un envoi réel]'
  const url = (id: string) => `${process.env.NEXT_PUBLIC_APP_URL ?? ''}${interviewPath(id, 'video')}`
  if (c.interviewId) return url(c.interviewId)
  try {
    const denial = await aiInterviewDenial(c.tenantId)
    if (denial) throw new Error(denial)
    const input = sessionInputSchema.parse({
      candidateName: `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim().slice(0, 120), candidateEmail: String(person.email ?? ''), jobTitle: (job?.title ?? '').slice(0, 200),
      questions: (await loadGenericQuestions(c.tenantId)).filter(q => q.enabled).map(q => ({ id: q.id, text: q.text, category: q.category, aiGenerated: false })),
    })
    if (!(await takeDailySlotId('interviewInviteOrg', c.tenantId, new Date(), INTERVIEW_INVITE_DAILY_LIMIT))) throw new Error('limite d\'invitations du jour atteinte')
    const doc = await createAdminClient().databases.createDocument(DB_ID, COLLECTIONS.INTERVIEWS, ID.unique(), {
      applicationId: c.applicationId, tenantId: c.tenantId, candidateName: input.candidateName, candidateEmail: input.candidateEmail, jobTitle: input.jobTitle,
      status: 'pending', questions: JSON.stringify(orderInterviewQuestions(input.questions)), transcript: '[]', createdAt: new Date().toISOString(),
      ...(c.avatarId === DEFAULT_AVATAR_ID ? {} : { avatarId: c.avatarId }),
    })
    await updateConversation(c.id, { interviewId: doc.$id })
    return url(doc.$id)
  } catch (err) {
    console.error('[agent de contact] entretien non créé', c.id, errorText(err).slice(0, 300))
    return null
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** E-mail au recruteur qui a lancé le contact. Jamais bloquant : la conversation montre le même état dans le funnel. */
async function notifyRecruiter(c: OutreachConversation, job: Job | null, person: Record<string, unknown>, status: OutreachStatus, detail: string): Promise<void> {
  if (c.mode !== 'live') return
  const name = nameOf(person)
  const what = status === 'interested' ? 'est intéressé et a reçu le lien de l’entretien vidéo'
    : status === 'callback' ? 'souhaite être rappelé' : 'attend votre réponse'
  const url = escapeHtml(`${process.env.NEXT_PUBLIC_APP_URL ?? ''}/recruiter/pipeline/${c.jobId}`)
  const p = 'margin:0 0 14px; font-size:14px; line-height:1.7; color:#45454A;'
  const body = `<p style="${p}"><strong>${escapeHtml(name)}</strong> ${what}, pour l’offre « ${escapeHtml(job?.title ?? '')} ».</p>${detail ? `<p style="${p}">${escapeHtml(detail)}</p>` : ''}
    <p style="${p}">La conversation est dans le funnel de l’offre, bouton « Agent de contact » : <a href="${url}">${url}</a></p>`
  const subject = `${name} ${status === 'callback' ? 'souhaite être rappelé' : status === 'interested' ? 'est intéressé' : 'attend votre réponse'}`
  await createAdminClient().messaging.createEmail(ID.unique(), subject.slice(0, 200), wrapEmailHtml(subject, body), [], [c.createdBy], [], [], [], [], false, true)
    .catch(err => console.error('[agent de contact] recruteur non prévenu par e-mail', c.id, errorText(err)))
}
