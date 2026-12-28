// Points d'entrée de « Mes discussions » : liste, ouverture, enregistrement, groupes, suppression et recherche. Comme
// ceux de turn.ts, chacun vérifie lui-même l'utilisateur ; toute lecture et toute écriture portent sur ses discussions.

import { z } from 'zod'
import {
  MAX_SEARCH_LENGTH, createSearch, inGroup, parseGroupName, planFiling, searchTerms, summarizeTurns, type SearchHit,
} from './conversations'
import { isConversationId } from './rules'
import { ASSISTANT_ERRORS, fail, readConversation, type AssistantError, type OpenConversation } from './turn'
import type { AssistantHost, AssistantUser, ConversationSummary, TurnRecord } from './types'

/** La liste à jour accompagne chaque changement : la fenêtre affiche toujours l'état de la base. */
export type ConversationsResult = { ok: true; conversations: ConversationSummary[] } | AssistantError
export type OpenResult = { ok: true; conversation: OpenConversation } | AssistantError
export type SearchResult = { ok: true; conversations: ConversationSummary[]; hits: SearchHit[] } | AssistantError

const FilingInput = z.object({ saved: z.boolean(), group: z.string().max(500).nullable().optional() })

async function readSummaries(host: AssistantHost, user: AssistantUser): Promise<ConversationSummary[]> {
  const turns: TurnRecord[] = []
  await host.store.scan(user.id, false, turn => turns.push(turn))
  return summarizeTurns(turns)
}

const listed = async (host: AssistantHost, user: AssistantUser): Promise<ConversationsResult> =>
  ({ ok: true, conversations: await readSummaries(host, user) })

export async function listConversations(host: AssistantHost): Promise<ConversationsResult> {
  const user = await host.getUser()
  return user ? listed(host, user) : ASSISTANT_ERRORS.unauthorized
}

export async function openConversation(host: AssistantHost, rawId: unknown): Promise<OpenResult> {
  const user = await host.getUser()
  if (!user) return ASSISTANT_ERRORS.unauthorized
  if (!isConversationId(rawId)) return fail('invalid', 'Discussion invalide.')
  const conversation = await readConversation(host, user.id, rawId)
  return conversation ? { ok: true, conversation } : ASSISTANT_ERRORS.notFound
}

/** Enregistre une discussion, la range dans un groupe (créé s'il n'existe pas), ou retire l'enregistrement. */
export async function fileConversation(host: AssistantHost, rawId: unknown, rawFiling: unknown, now: Date): Promise<ConversationsResult> {
  const user = await host.getUser()
  if (!user) return ASSISTANT_ERRORS.unauthorized
  const wanted = FilingInput.safeParse(rawFiling)
  if (!isConversationId(rawId) || !wanted.success) return fail('invalid', 'Discussion invalide.')
  let { group } = wanted.data
  if (typeof group === 'string') {
    const parsed = parseGroupName(group)
    if (!parsed.ok) return fail('invalid', parsed.error)
    group = parsed.name
  }
  const conversations = await readSummaries(host, user)
  if (!conversations.some(c => c.id === rawId)) return ASSISTANT_ERRORS.notFound
  const plan = planFiling(conversations, rawId, { saved: wanted.data.saved, group })
  if (!plan.ok) return fail('refused', plan.error)
  await host.store.file(user.id, rawId, plan.filing, now)
  return listed(host, user)
}

/**
 * Renomme un groupe, ou le supprime (`rawName` null) : ses discussions restent alors enregistrées, sans groupe. Vers le
 * nom d'un groupe existant, les deux sont réunis (la fenêtre le dit avant) : un renommage interrompu, dont une partie des
 * discussions a déjà le nouveau nom, se termine ainsi en recommençant.
 */
export async function changeGroup(host: AssistantHost, rawGroup: unknown, rawName: unknown, now: Date): Promise<ConversationsResult> {
  const user = await host.getUser()
  if (!user) return ASSISTANT_ERRORS.unauthorized
  const from = parseGroupName(rawGroup)
  if (!from.ok) return fail('invalid', from.error)
  const to = rawName === null ? null : parseGroupName(rawName)
  if (to && !to.ok) return fail('invalid', to.error)
  const conversations = await readSummaries(host, user)
  const members = conversations.filter(c => inGroup(c, from.name))
  if (members.length === 0) return fail('not_found', 'Ce groupe n’existe plus.')
  // Un autre groupe porte déjà ce nom : son écriture est gardée.
  const name = to && (conversations.find(c => !inGroup(c, from.name) && inGroup(c, to.name))?.group ?? to.name)
  for (const { id } of members) await host.store.file(user.id, id, { saved: true, group: name }, now)
  return listed(host, user)
}

export async function deleteConversation(host: AssistantHost, rawId: unknown): Promise<ConversationsResult> {
  const user = await host.getUser()
  if (!user) return ASSISTANT_ERRORS.unauthorized
  if (!isConversationId(rawId)) return fail('invalid', 'Discussion invalide.')
  // Déjà supprimée (autre onglet, purge) : le résultat demandé est atteint, la liste à jour suffit.
  await host.store.remove(user.id, rawId)
  return listed(host, user)
}

/** Discussions qui contiennent tous les mots cherchés, dans les questions ou les réponses, la plus récente d'abord. */
export async function searchConversations(host: AssistantHost, rawText: unknown): Promise<SearchResult> {
  const user = await host.getUser()
  if (!user) return ASSISTANT_ERRORS.unauthorized
  if (typeof rawText !== 'string' || rawText.length > MAX_SEARCH_LENGTH) {
    return fail('invalid', `Recherche trop longue : ${MAX_SEARCH_LENGTH} caractères au plus.`)
  }
  const terms = searchTerms(rawText)
  if (terms.length === 0) return fail('invalid', 'Écrivez un mot à chercher.')
  const turns: TurnRecord[] = []
  const search = createSearch(terms)
  await host.store.scan(user.id, true, turn => {
    search.visit(turn)
    turns.push({ ...turn, answer: '' })
  })
  const conversations = summarizeTurns(turns)
  const excerpts = new Map(search.hits().map(hit => [hit.id, hit]))
  return { ok: true, conversations, hits: conversations.flatMap(c => excerpts.get(c.id) ?? []) }
}
