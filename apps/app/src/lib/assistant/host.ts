import 'server-only'
import type { AssistantHost, ChatMessage } from '@/assistant/core/types'
import { withoutModelLinks } from '@/assistant/core/links'
import { buildSystemPrompt, monthsCutoff, retentionCutoff } from '@/assistant/core/rules'
import { LLMHttpError, callLLM } from '@/lib/ai/llm-router'
import { directCallRecord, outcomeOf } from '@/lib/ai/usage'
import { recordLlmUsage } from '@/lib/ai/usage-store'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { purgeDailyState, takeDailySlot } from '@/lib/ao/state'
import { createTicket } from '@mbc/core/support'
import { siteUrls } from '@mbc/core/site-zone'
import type { UserProfile } from '@mbc/core/types'
import {
  answerText, apiProviderName, apiRequestBody, askAssistantApi, assistantApiConfig, usesAssistantApi, withoutApiExchanges, type AssistantApiAnswer,
} from './api'
import { loadCvCards } from './cv-cards-store'
import { assistantKnowledge, ASSISTANT_RETENTION_DAYS, ASSISTANT_SAVED_RETENTION_MONTHS } from './knowledge'
import { withPageLinks } from './pages'
import { createConversationStore } from './store'

// Branchement du module assistant (src/assistant, portable) sur MyBestConsultant : session Appwrite, collection
// ASSISTANT_TURNS (store.ts ; sans permission client : seule la clé serveur y accède), quotas en compteurs atomiques, réponses de
// l'API de l'assistant (ou, tant qu'elle n'est pas réglée, du modèle de Config IA), tickets du Help Desk. Décisions :
// docs/adr/0007-assistant-ia-portable.md, docs/adr/0086-assistant-api-de-reponses.md,
// docs/adr/0088-assistant-discussions-enregistrees.md, docs/adr/0091-assistant-fiches-et-recherche-par-nom.md.

const SITE_NAME = 'MyBestConsultant'

/** Rôles qui ont l'assistant (v1) : ni les chasseurs, ni l'admin, ni les visiteurs. */
const ASSISTANT_ROLES = new Set(['candidate', 'recruiter'])

// Durée de conservation des conversations : définie avec le contenu d'aide (knowledge.ts), qui l'annonce.
export { ASSISTANT_RETENTION_DAYS, ASSISTANT_SAVED_RETENTION_MONTHS }

/** Messages par jour (UTC) : par utilisateur, et pour toute la plateforme (plafond de coût). */
export const ASSISTANT_DAILY_LIMITS = { perUser: 30, platform: 1000 } as const

/** Les places de quota (AO_STATE) sont gardées 7 jours, comme les autres compteurs quotidiens. */
const QUOTA_SLOTS_KEPT_DAYS = 7

/**
 * Collection des conversations définie : la purge et la suppression avec le compte en dépendent, que l'assistant soit
 * affiché ou non. Ne pas retirer la variable tant que la collection contient des conversations (ADR 0007).
 */
export const isAssistantStorageConfigured = () => !!COLLECTIONS.ASSISTANT_TURNS

/**
 * Assistant affiché et utilisable : collection et compteurs de quota configurés, et ASSISTANT_ENABLED à « true ».
 * Le masquer = retirer ASSISTANT_ENABLED, jamais la variable de la collection.
 */
export const isAssistantEnabled = () =>
  isAssistantStorageConfigured() && !!COLLECTIONS.AO_STATE && process.env.ASSISTANT_ENABLED === 'true'

/** Les questions vont à l'API de l'assistant : aide, offres et, pour un recruteur, CV (ADR 0086). */
export const isAssistantApiOn = () => usesAssistantApi(process.env)

function collection(): string {
  if (!COLLECTIONS.ASSISTANT_TURNS) throw new Error('Assistant indisponible : créez la collection (npm run assistant:setup) et définissez APPWRITE_COLLECTION_ASSISTANT_TURNS.')
  return COLLECTIONS.ASSISTANT_TURNS
}

/** Discussions dans la collection Appwrite, avec la clé serveur. */
const conversationStore = () => createConversationStore(createAdminClient().databases, DB_ID, collection())

/**
 * Purge quotidienne : échanges de plus de ASSISTANT_RETENTION_DAYS jours, ou de plus de ASSISTANT_SAVED_RETENTION_MONTHS mois
 * dans une discussion enregistrée ; renvoie leur nombre.
 */
export function purgeExpiredAssistantTurns(now: Date): Promise<number> {
  return conversationStore().purgeBefore({ unsaved: retentionCutoff(now, ASSISTANT_RETENTION_DAYS), saved: monthsCutoff(now, ASSISTANT_SAVED_RETENTION_MONTHS) })
}

/**
 * Places de quota de plus de 7 jours (deux par message, dans AO_STATE) : plus nombreuses que les 100 qu'efface chaque
 * passage planifié des appels d'offres, elles sont aussi purgées ici, par lots, jusqu'à `deadline` (ms).
 */
export async function purgeOldAssistantQuotaSlots(now: Date, deadline: number): Promise<number> {
  if (!COLLECTIONS.AO_STATE) return 0
  const before = retentionCutoff(now, QUOTA_SLOTS_KEPT_DAYS)
  let total = 0
  for (;;) {
    const found = await purgeDailyState(before)
    total += found
    if (found < 100 || Date.now() > deadline) return total
  }
}

/** Suppression d'un compte (admin, retrait d'un membre d'équipe) : ses conversations avec l'assistant partent avec lui. */
export function deleteAssistantTurnsForUser(userId: string): Promise<void> {
  return conversationStore().deleteForUser(userId)
}

const usageOf = (profile: UserProfile) => ({ feature: 'assistant', tenantId: profile.tenantId })

/** Réponse de l'API de l'assistant. En échec, une erreur : jamais de repli sur le modèle de Config IA (ADR 0086). */
async function answerFromApi(profile: UserProfile, question: string, history: ChatMessage[]) {
  const started = Date.now()
  const record = (outcome: string, reply?: AssistantApiAnswer) => recordLlmUsage(directCallRecord(usageOf(profile), {
    // Jetons et coût inconnus : l'API ne les donne pas.
    provider: 'assistant-api', model: reply?.modele ?? '', durationMs: Date.now() - started, tokens: null, outcome, truncated: reply?.coupee,
  }))
  let reply: AssistantApiAnswer
  try {
    reply = await askAssistantApi(assistantApiConfig(process.env), apiRequestBody({ id: profile.userId, role: profile.role, tenantId: profile.tenantId }, question, history))
  } catch (err) {
    record(outcomeOf(err))
    throw err
  }
  record('ok', reply)
  const { text, droppedLinks, withoutAddress } = answerText(reply, siteUrls())
  if (droppedLinks > 0) console.warn('[assistant] liens écartés : adresses d’un autre site que celui-ci', droppedLinks)
  // Normal pour un CV sans fichier. Sur toutes les réponses : l'index de recherche n'a pas les adresses (ADR 0086).
  if (withoutAddress > 0) console.warn('[assistant] CV ou offres cités sans adresse, affichés sans lien', withoutAddress)
  return { text, provider: apiProviderName(reply.modele) }
}

/** Réponse du modèle de Config IA à partir du seul contenu d'aide : tant que l'API de l'assistant n'est pas réglée. */
async function answerFromHelp(profile: UserProfile, question: string, history: ChatMessage[]) {
  const past = withoutApiExchanges(history).map(({ role, content }) => ({ role, content }))
  const system = buildSystemPrompt(SITE_NAME, assistantKnowledge(profile.role === 'recruiter' ? 'recruiter' : 'candidate'))
  try {
    // strict : pas de repli sur les autres modèles configurés, qui recevraient alors les conversations (ADR 0007).
    // Organisation du recruteur ; aucune pour un candidat (journal de consommation, ADR 0070).
    const { content, provider } = await callLLM([...past, { role: 'user', content: question }], system, { module: 'assistant', strict: true, usage: usageOf(profile) })
    return { text: withPageLinks(withoutModelLinks(content), siteUrls()), provider }
  } catch (err) {
    // Le corps d'une erreur HTTP peut recopier la requête (certains serveurs compatibles OpenAI), donc le texte de
    // l'utilisateur : seul le statut est gardé pour les journaux.
    if (err instanceof LLMHttpError) throw new Error(`Modèle IA : erreur HTTP ${err.status}`)
    throw err
  }
}

/** Un site hôte par requête : le profil lu par getUser sert ensuite à la réponse et au ticket de support, sans relire la session. */
export function createAssistantHost(): AssistantHost {
  let profile: UserProfile | null = null
  return {
    siteName: SITE_NAME,

    async getUser() {
      profile = await getCurrentUser()
      // Adresse vérifiée exigée : l'inscription est libre et sans limite, des comptes jetables épuiseraient sinon le
      // quota de toute la plateforme (même règle que les tests de boîtes d'appels d'offres).
      if (!profile || !ASSISTANT_ROLES.has(profile.role) || !profile.emailVerification) return null
      return { id: profile.userId, role: profile.role }
    },

    store: conversationStore(),

    async takeQuota(user, now) {
      // Quota de l'utilisateur d'abord : celui qui a épuisé le sien ne prend plus de place sur celui de la plateforme.
      if (!(await takeDailySlot('assistantUser', user.id, now, ASSISTANT_DAILY_LIMITS.perUser))) return 'user-limit'
      if (!(await takeDailySlot('assistantAll', 'platform', now, ASSISTANT_DAILY_LIMITS.platform))) {
        console.warn('[assistant] plafond quotidien de la plateforme atteint', ASSISTANT_DAILY_LIMITS.platform)
        return 'site-limit'
      }
      return 'ok'
    },

    async answer(user, question, history) {
      // getUser vient de lire ce profil (le module l'appelle toujours d'abord) ; sinon, aucune question ne part.
      if (!profile || profile.userId !== user.id) throw new Error('profil de la session absent')
      if (isAssistantApiOn()) return answerFromApi(profile, question, history)
      if (process.env.ASSISTANT_API_URL || process.env.ASSISTANT_API_TOKEN) {
        console.warn('[assistant] API de l’assistant non utilisée : ASSISTANT_API_URL et ASSISTANT_API_TOKEN vont ensemble')
      }
      return answerFromHelp(profile, question, history)
    },

    async cards(user, answers) {
      if (!profile || profile.userId !== user.id) throw new Error('profil de la session absent')
      return loadCvCards(profile, answers)
    },

    async handoff(user, transcript) {
      // getUser vient de lire ce profil (le module l'appelle toujours d'abord) ; sinon, on ne crée rien.
      if (!profile || profile.userId !== user.id) return { ok: false, error: 'Session expirée : reconnectez-vous.' }
      const res = await createTicket(
        { userId: profile.userId, name: `${profile.firstName} ${profile.lastName}`.trim() || profile.email, email: profile.email, role: profile.role, tenantId: profile.tenantId },
        { subject: 'Question posée à l’assistant IA', category: 'other', priority: 'normal', body: transcript },
      )
      if (!res.ticket) return { ok: false, error: res.error ?? 'Impossible de créer la demande, réessayez.' }
      return { ok: true, url: `/${profile.role === 'recruiter' ? 'recruiter' : 'candidate'}/support/${res.ticket.id}` }
    },
  }
}
