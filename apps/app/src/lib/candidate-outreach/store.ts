import 'server-only'
import { createHash } from 'node:crypto'
import { AppwriteException, ID, Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { listAllDocuments } from '@mbc/core/appwrite/list-all'
import { OUTREACH_RETENTION_DAYS, OUTREACH_STATUSES, contactNumber, nameOf, outreachTenants, type OutreachMode, type OutreachStatus } from './rules'
import { isNewerDelivery, type Delivery, type InboundMessage } from './whatsapp-webhook'

// Conversations de l'agent de contact (collections `outreach_conversations` et `outreach_messages`, sans permission
// client ; ADR 0084). Une conversation par candidature et par mode, d'identifiant déduit des deux : un candidat n'est
// jamais contacté deux fois pour la même offre. L'identifiant d'un message reçu est déduit du sien chez WhatsApp : une
// notification répétée par Meta ne crée pas de doublon.

export interface OutreachConversation {
  id: string; tenantId: string; jobId: string; applicationId: string; candidateId: string
  phone: string; mode: OutreachMode; status: OutreachStatus
  /** Avatar de l'entretien vidéo proposé ; vide : pas d'entretien. */
  avatarId: string; interviewId: string
  /** Compte Auth du recruteur qui a lancé le contact, prévenu par e-mail. */
  createdBy: string
  lastInboundAt: string; lastMessageAt: string
}
/** `sending` puis l'accusé de WhatsApp ; `unknown` : pas de réponse à l'envoi ; vide : message reçu ou simulé. */
export interface OutreachMessage { id: string; author: 'agent' | 'candidate' | 'recruiter'; text: string; at: string; delivery: string; replyTo?: string }

const CONVERSATIONS = () => COLLECTIONS.OUTREACH_CONVERSATIONS
const MESSAGES = () => COLLECTIONS.OUTREACH_MESSAGES
const STOPS = () => COLLECTIONS.OUTREACH_STOPS
const hash = (value: string, length: number) => createHash('sha256').update(value).digest('hex').slice(0, length)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const db = () => createAdminClient().databases
const hasCode = (err: unknown, code: number) => err instanceof AppwriteException && err.code === code

export const isOutreachConfigured = () => !!CONVERSATIONS() && !!MESSAGES() && !!STOPS()
export const isOutreachOpenFor = (tenantId: string) => isOutreachConfigured() && outreachTenants(process.env.CANDIDATE_OUTREACH_TENANTS).includes(tenantId)

export const conversationIdOf = (applicationId: string, mode: OutreachMode) => `wo${hash(`${mode}:${applicationId}`, 34)}`
/** Verrou d'un numéro : deux offres, ou deux organisations, ne le contactent pas au même instant. */
export const phoneLockId = (phone: string) => `wn${hash(phone, 34)}`
/** Verrou d'une conversation (AO_STATE). */
export const conversationLockId = (conversationId: string) => `wl${conversationId.slice(2)}`

function toConversation(d: Models.Document): OutreachConversation {
  return {
    id: d.$id, tenantId: str(d.tenantId), jobId: str(d.jobId), applicationId: str(d.applicationId), candidateId: str(d.candidateId),
    phone: str(d.phone), mode: d.mode === 'live' ? 'live' : 'simulation',
    // État illisible : l'agent se tait, un recruteur regarde.
    status: OUTREACH_STATUSES.find(s => s === d.status) ?? 'handoff',
    avatarId: str(d.avatarId), interviewId: str(d.interviewId), createdBy: str(d.createdBy),
    lastInboundAt: str(d.lastInboundAt), lastMessageAt: str(d.lastMessageAt),
  }
}
const toMessage = (d: Models.Document): OutreachMessage => ({
  id: d.$id, author: d.author === 'candidate' || d.author === 'recruiter' ? d.author : 'agent',
  text: str(d.text), at: str(d.sentAt), delivery: str(d.delivery), replyTo: str(d.replyTo) || undefined,
})

export async function getConversation(id: string): Promise<OutreachConversation | null> {
  try {
    return toConversation(await db().getDocument(DB_ID, CONVERSATIONS(), id))
  } catch (err) {
    if (hasCode(err, 404)) return null
    throw err
  }
}

export async function candidateNameOf(candidateId: string): Promise<string> {
  try {
    return nameOf(await db().getDocument(DB_ID, COLLECTIONS.USERS, candidateId))
  } catch (err) {
    if (hasCode(err, 404)) return nameOf(null)
    throw err
  }
}

/** Crée la conversation, ou reprend celle dont le premier envoi avait échoué. Appelé sous son verrou. */
export async function openConversation(c: Omit<OutreachConversation, 'lastInboundAt' | 'interviewId'>): Promise<void> {
  const { id, ...data } = c
  try {
    await db().createDocument(DB_ID, CONVERSATIONS(), id, data)
  } catch (err) {
    if (!hasCode(err, 409)) throw err
    await db().updateDocument(DB_ID, CONVERSATIONS(), id, data)
  }
}

export async function updateConversation(id: string, patch: Partial<Pick<OutreachConversation, 'status' | 'interviewId' | 'phone' | 'lastInboundAt' | 'lastMessageAt'>>): Promise<void> {
  await db().updateDocument(DB_ID, CONVERSATIONS(), id, patch)
}

export async function conversationsOfJob(tenantId: string, jobId: string, mode: OutreachMode): Promise<OutreachConversation[]> {
  const docs = await listAllDocuments(db(), DB_ID, CONVERSATIONS(), [
    Query.equal('tenantId', tenantId), Query.equal('jobId', jobId), Query.equal('mode', mode), Query.orderDesc('lastMessageAt'),
  ])
  return docs.map(toConversation)
}

/** Conversations réelles avec ce numéro, la plus récente d'abord : une réponse WhatsApp ne dit que le numéro. */
export async function liveConversationsWith(phone: string): Promise<OutreachConversation[]> {
  const { documents } = await db().listDocuments(DB_ID, CONVERSATIONS(), [
    Query.equal('phone', phone), Query.equal('mode', 'live'), Query.orderDesc('lastMessageAt'), Query.limit(100),
  ])
  return documents.map(toConversation)
}

/** Conversation d'un message reçu : celle du message cité, sinon la plus récente (une conversation « envoi impossible » en dernier). */
export async function conversationOfReply(m: Pick<InboundMessage, 'from' | 'quoted'>): Promise<OutreachConversation | null> {
  const all = await liveConversationsWith(m.from)
  if (m.quoted && all.length > 1) {
    const { documents: [doc] } = await db().listDocuments(DB_ID, MESSAGES(), [Query.equal('waId', m.quoted), Query.limit(1)])
    const quoted = doc && all.find(c => c.id === doc.conversationId)
    if (quoted) return quoted
  }
  return all.find(c => c.status !== 'failed') ?? all[0] ?? null
}

export async function messagesOf(conversationId: string): Promise<OutreachMessage[]> {
  // Ordre d'arrivée en base : l'heure donnée par WhatsApp est arrondie à la seconde.
  const docs = await listAllDocuments(db(), DB_ID, MESSAGES(), [Query.equal('conversationId', conversationId), Query.orderAsc('$createdAt')])
  return docs.map(toMessage)
}

/** Enregistre un message reçu ; sans effet s'il l'est déjà. */
export async function addInbound(c: OutreachConversation, m: Pick<InboundMessage, 'waId' | 'text' | 'at'>): Promise<void> {
  try {
    await db().createDocument(DB_ID, MESSAGES(), `wi${hash(m.waId, 34)}`, {
      conversationId: c.id, tenantId: c.tenantId, author: 'candidate', text: m.text, sentAt: m.at, waId: m.waId,
    })
  } catch (err) {
    if (!hasCode(err, 409)) throw err
  }
}

/** Enregistré AVANT l'envoi : interrompu entre les deux, le message n'est jamais envoyé une seconde fois. */
export async function addOutbound(c: OutreachConversation, m: { author: 'agent' | 'recruiter'; text: string; at: string; replyTo?: string }): Promise<string> {
  const doc = await db().createDocument(DB_ID, MESSAGES(), ID.unique(), {
    conversationId: c.id, tenantId: c.tenantId, author: m.author, text: m.text, sentAt: m.at,
    delivery: c.mode === 'live' ? 'sending' : null, replyTo: m.replyTo ?? null,
  })
  return doc.$id
}

export async function setSendResult(messageId: string, patch: { delivery: string; waId?: string; errorCode?: number | null }): Promise<void> {
  await db().updateDocument(DB_ID, MESSAGES(), messageId, patch)
}

/** Accusé de WhatsApp. Un premier message non remis referme la conversation (« Envoi impossible »), qui peut être retentée. */
export async function applyDelivery(waId: string, delivery: Delivery, errorCode: number | null): Promise<void> {
  const { documents: [doc] } = await db().listDocuments(DB_ID, MESSAGES(), [Query.equal('waId', waId), Query.limit(1)])
  if (!doc || !isNewerDelivery(str(doc.delivery), delivery)) return
  await db().updateDocument(DB_ID, MESSAGES(), doc.$id, { delivery, errorCode })
  if (delivery !== 'failed') return
  const conversation = await getConversation(str(doc.conversationId))
  if (conversation?.status === 'contacted') await updateConversation(conversation.id, { status: 'failed' })
}

const stopIdOf = (phone: string) => `ws${hash(phone, 34)}`

/** Ce numéro a demandé l'arrêt. Sa fiche ou ses conversations supprimées n'y changent rien : seule son empreinte est gardée. */
export async function hasStopped(phone: string): Promise<boolean> {
  try {
    await db().getDocument(DB_ID, STOPS(), stopIdOf(phone))
    return true
  } catch (err) {
    if (hasCode(err, 404)) return false
    throw err
  }
}

/** Arrêt demandé par ce numéro, ou refus de toute prise de contact posé sur la fiche du candidat. Relu avant chaque envoi réel. */
export async function mayNotWrite(phone: string, candidateId: string): Promise<boolean> {
  if (await hasStopped(phone)) return true
  try {
    return (await db().getDocument(DB_ID, COLLECTIONS.USERS, candidateId)).optedOutOfOutreach === true
  } catch (err) {
    if (hasCode(err, 404)) return true // compte supprimé
    throw err
  }
}

/**
 * « Ne plus contacter » : le numéro d'abord (relu avant chaque envoi), puis les fiches des candidats (toute prise de
 * contact, e-mails de sourcing compris) et les conversations. Peut être refait.
 */
export async function stopContacting(phone: string): Promise<void> {
  const stop = (n: string) => db().createDocument(DB_ID, STOPS(), stopIdOf(n), { stoppedAt: new Date().toISOString() }).catch(err => { if (!hasCode(err, 409)) throw err })
  await stop(phone)
  const conversations = await liveConversationsWith(phone)
  // Ancienne saisie « +33 (0)6… » : voir contactNumber.
  const { documents: people } = await db().listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('whatsapp', [phone, phone.replace(/^\+33/, '+330')]), Query.equal('role', 'candidate'), Query.select(['$id']), Query.limit(100)])
  const ids = new Set([...people.map(p => p.$id), ...conversations.map(c => c.candidateId)])
  for (const id of ids) {
    try {
      const person = await db().updateDocument(DB_ID, COLLECTIONS.USERS, id, { optedOutOfOutreach: true })
      const own = contactNumber(person.whatsapp)
      if (own && own !== phone) await stop(own)
    } catch (err) { if (!hasCode(err, 404)) throw err }
  }
  for (const c of conversations) if (c.status !== 'stopped') await updateConversation(c.id, { status: 'stopped' })
}

/** Supprime les conversations trouvées, leurs messages d'abord. Lève en cas d'échec. */
async function deleteWhere(queries: string[], deadline = Number.POSITIVE_INFINITY): Promise<number> {
  if (!isOutreachConfigured()) return 0
  let count = 0
  while (Date.now() < deadline) {
    const { documents } = await db().listDocuments(DB_ID, CONVERSATIONS(), [...queries, Query.select(['$id']), Query.limit(50)])
    if (documents.length === 0) break
    for (const c of documents) {
      await deleteMessagesOf(c.$id)
      await db().deleteDocument(DB_ID, CONVERSATIONS(), c.$id).catch(err => { if (!hasCode(err, 404)) throw err })
      count++
    }
  }
  return count
}

export async function deleteMessagesOf(conversationId: string): Promise<void> {
  if (!MESSAGES()) return
  const docs = await listAllDocuments(db(), DB_ID, MESSAGES(), [Query.equal('conversationId', conversationId), Query.select(['$id'])])
  for (const d of docs) await db().deleteDocument(DB_ID, MESSAGES(), d.$id).catch(err => { if (!hasCode(err, 404)) throw err })
}

export const deleteOutreachOfCandidate = (candidateId: string) => deleteWhere([Query.equal('candidateId', candidateId)])
export const deleteOutreachOfApplication = (applicationId: string) => deleteWhere([Query.equal('applicationId', applicationId)])
/** Offre supprimée : jamais bloquant, un échec est journalisé (la purge des 90 jours supprime le reste). */
export async function deleteOutreachOfJob(jobId: string): Promise<void> {
  await deleteWhere([Query.equal('jobId', jobId)]).catch(err => console.error('[agent de contact] conversations de l\'offre supprimée non effacées', jobId, err instanceof Error ? err.message : err))
}
export async function purgeOldOutreach(now: Date, deadline: number): Promise<number> {
  const before = new Date(now.getTime() - OUTREACH_RETENTION_DAYS * 86_400_000).toISOString()
  const count = await deleteWhere([Query.lessThan('lastMessageAt', before)], deadline)
  // Message écrit pendant la suppression de sa conversation : il n'est plus rattaché à rien, seul son âge le retrouve.
  while (Date.now() < deadline) {
    const { documents } = await db().listDocuments(DB_ID, MESSAGES(), [Query.lessThan('$createdAt', before), Query.select(['$id']), Query.limit(100)])
    if (documents.length === 0) break
    for (const d of documents) await db().deleteDocument(DB_ID, MESSAGES(), d.$id).catch(err => { if (!hasCode(err, 404)) throw err })
  }
  return count
}
