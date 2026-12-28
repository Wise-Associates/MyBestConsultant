import { Query } from 'node-appwrite'
import { retentionCutoff } from '../../assistant/core/rules'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { listAllByValues, listAllDocuments } from '@mbc/core/appwrite/list-all'
import { ASSISTANT_RETENTION_DAYS } from '../assistant/knowledge'
import { ASSISTANT_QUESTIONS, assistantSystemPrompt } from './assistant-questions'
import { ASSISTANT_QUESTIONS_EN } from './assistant-questions-en'
import type { CollectStats } from './collect-scoring'
import { maskLeftoverContacts } from './cv-classification-dataset'
import { itemId, type DatasetItem } from './mbc-dataset'

// Demandes de l'assistant IA (ADR 0063) : mêmes consignes que l'assistant (nom du site, contenu d'aide du rôle), pour
// les questions inventées (assistant-questions.ts) et les quelques questions réelles encore conservées (coordonnées
// masquées). Réponses de l'enseignant à partir du seul contenu d'aide, comme l'assistant.

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function assistantItem(project: string, role: 'candidate' | 'recruiter', question: string, followUps?: string[]): DatasetItem {
  const system = assistantSystemPrompt(role)
  return {
    // Consignes dans l'identifiant : quand elles changent (règle, contenu d'aide), l'enseignant répond à nouveau au lieu
    // de reprendre une réponse écrite pour d'anciennes consignes (en v4, une question anglaise avait sa réponse en français).
    id: itemId('assistant', role, question, system), group: `assistant:${role}:${question}`, project,
    system,
    messages: [{ role: 'user', content: question }],
    ctx: { task: 'assistant', role, ...(followUps?.length ? { followUps } : {}) },
  }
}

/** 30 derniers jours seulement : une discussion enregistrée est gardée 12 mois pour son auteur, pas pour l'affinage (ADR 0088). */
export const recentTurnsQueries = (now: Date) => [
  Query.greaterThanEqual('$createdAt', retentionCutoff(now, ASSISTANT_RETENTION_DAYS).toISOString()), Query.select(['$id', 'userId', 'question']),
]

export async function collectAssistant(project: string, now: Date): Promise<{ items: DatasetItem[]; stats: CollectStats }> {
  const { databases } = createAdminClient()
  const turns = await listAllDocuments(databases, DB_ID, COLLECTIONS.ASSISTANT_TURNS, recentTurnsQueries(now))
  const users = await listAllByValues(databases, DB_ID, COLLECTIONS.USERS, 'userId', turns.map(t => str(t.userId)), [Query.select(['$id', 'userId', 'role'])])
  const roleOf = new Map(users.map(u => [str(u.userId), str(u.role)]))
  const real = turns.flatMap(t => {
    const role = roleOf.get(str(t.userId))
    const question = maskLeftoverContacts(str(t.question)).trim()
    return (role === 'candidate' || role === 'recruiter') && question ? [assistantItem(project, role, question)] : []
  })
  const invented = [...ASSISTANT_QUESTIONS, ...ASSISTANT_QUESTIONS_EN].map(q => assistantItem('fictif', q.role, q.question, q.followUps))
  return {
    items: [...invented, ...real],
    stats: { tasks: { assistant: { kept: invented.length + real.length, skipped: {} } }, info: [`${real.length} question(s) réelle(s), ${invented.length} inventée(s)`] },
  }
}
