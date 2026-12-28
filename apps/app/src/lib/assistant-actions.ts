'use server'

import { revalidatePath } from 'next/cache'
import {
  changeGroup, deleteConversation, fileConversation, listConversations, openConversation, searchConversations,
  type ConversationsResult, type OpenResult, type SearchResult,
} from '@/assistant/core/manage'
import { fail, handoffToSupport, loadLatest, type AssistantError, type HandoffOutcome, type LatestResult } from '@/assistant/core/turn'
import type { AssistantHost, FilingRequest } from '@/assistant/core/types'
import { guardAssistant } from '@/lib/assistant/guard'
import { createAssistantHost } from '@/lib/assistant/host'
import { takeBurstSlot } from '@/lib/mbc-search/burst'

// Actions de l'assistant IA (espaces candidat et recruteur), sauf l'envoi d'un message : une route (/api/assistant), car
// une réponse peut prendre deux minutes et le navigateur exécute les Server Actions une par une. Utilisateur, propriété
// de la discussion et saisie (les types ne valent que pour le navigateur) sont vérifiés par le module à chaque appel.

const LATER = 'Réessayez dans quelques minutes.'

/**
 * Débit par utilisateur et par minute, par processus serveur (ADR 0027) : une recherche relit toutes ses discussions, un
 * changement en réécrit chaque échange, dans une base partagée par toute la plateforme.
 */
const BURSTS = {
  search: { limit: 20, log: new Map<string, number[]>() },
  change: { limit: 30, log: new Map<string, number[]>() },
}

async function withinBurst<T>(kind: keyof typeof BURSTS, fn: (host: AssistantHost) => Promise<T>): Promise<T | AssistantError> {
  const host = createAssistantHost()
  const user = await host.getUser()
  const { limit, log } = BURSTS[kind]
  if (user && !takeBurstSlot(log, user.id, Date.now(), limit)) return fail('quota', 'Trop de demandes à la suite. Réessayez dans une minute.')
  return fn(host)
}

export async function loadAssistantConversation(): Promise<LatestResult> {
  return guardAssistant('lecture', `Impossible de charger la discussion. ${LATER}`, () => loadLatest(createAssistantHost()))
}

export async function listAssistantConversations(): Promise<ConversationsResult> {
  return guardAssistant('liste des discussions', `Impossible de charger vos discussions. ${LATER}`, () => listConversations(createAssistantHost()))
}

export async function openAssistantConversation(id: string): Promise<OpenResult> {
  return guardAssistant('ouverture d’une discussion', `Impossible d’ouvrir la discussion. ${LATER}`, () => openConversation(createAssistantHost(), id))
}

/** Enregistre une discussion, la range dans un groupe, ou retire l'enregistrement. */
export async function fileAssistantConversation(id: string, filing: FilingRequest): Promise<ConversationsResult> {
  return guardAssistant('rangement d’une discussion', `La discussion n’a pas pu être rangée en entier. ${LATER}`,
    () => withinBurst('change', host => fileConversation(host, id, filing, new Date())))
}

/** Renomme un groupe de l'utilisateur, ou le supprime (`name` null) sans supprimer ses discussions. */
export async function changeAssistantGroup(group: string, name: string | null): Promise<ConversationsResult> {
  return guardAssistant('modification d’un groupe', `Le groupe n’a pas pu être modifié en entier. ${LATER}`,
    () => withinBurst('change', host => changeGroup(host, group, name, new Date())))
}

export async function deleteAssistantConversation(id: string): Promise<ConversationsResult> {
  return guardAssistant('suppression d’une discussion', `La discussion n’a pas pu être supprimée en entier. ${LATER}`,
    () => withinBurst('change', host => deleteConversation(host, id)))
}

export async function searchAssistantConversations(text: string): Promise<SearchResult> {
  return guardAssistant('recherche', `La recherche n’a pas pu aboutir. ${LATER}`, () => withinBurst('search', host => searchConversations(host, text)))
}

export async function sendAssistantConversationToSupport(conversationId: string): Promise<HandoffOutcome> {
  return guardAssistant('transmission au support', 'La discussion n’a pas pu être transmise au support. Réessayez, ou écrivez-nous depuis la page Aide & support.', async () => {
    const res = await handoffToSupport(createAssistantHost(), conversationId)
    if (res.ok) { revalidatePath('/recruiter/support'); revalidatePath('/candidate/support'); revalidatePath('/admin/support') }
    return res
  })
}
