import { ID, Query, type Databases, type Models } from 'node-appwrite'
import type { ChatMessage, ConversationStore, Filing, TurnRecord } from '@/assistant/core/types'
import { listAllDocuments } from '@mbc/core/appwrite/list-all'
import { mapLimit } from '@/lib/concurrency'

// Discussions de l'assistant IA dans Appwrite (ADR 0007, 0088) : un document par échange. Le client est donné par host.ts
// (clé serveur) ; les règles de conservation et de rangement sont testées avec une base fictive (store.test.ts).

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const codeOf = (err: unknown) => (err as { code?: number }).code
const typeOf = (err: unknown) => (err as { type?: string }).type

/** Un document par échange (question + réponse) : enregistrés ensemble, jamais l'un sans l'autre. */
function toMessages(docs: Models.Document[]): ChatMessage[] {
  return docs.flatMap(d => [{ role: 'user' as const, content: str(d.question) }, { role: 'assistant' as const, content: str(d.answer), provider: str(d.provider) }])
}

/** Rangement porté par un échange : `savedAt` (date d'enregistrement) et `groupName`, vides pour une discussion ordinaire. */
const filingOf = (d: Models.Document): Filing => ({ saved: !!d.savedAt, group: d.savedAt ? str(d.groupName) || null : null })

const sameFiling = (a: Filing, b: Filing) => a.saved === b.saved && a.group === b.group

const filingData = (filing: Filing, savedAt: string) => ({ savedAt: filing.saved ? savedAt : null, groupName: filing.group })

const ownConversation = (userId: string, conversationId: string) => [Query.equal('userId', userId), Query.equal('conversationId', conversationId)]

/** Échanges d'une discussion rangés en même temps. */
const FILING_CONCURRENCY = 8

type TurnsDatabase = Pick<Databases, 'listDocuments' | 'createDocument' | 'updateDocument' | 'deleteDocument'>

export function createConversationStore(databases: TurnsDatabase, databaseId: string, collectionId: string): ConversationStore {
  /**
   * Supprime par lots de 100 les documents qui répondent à `queries`, jusqu'à `deadline` (ms) ; `done: false` s'il en
   * reste. Collection absente (variable définie avant sa création) : rien n'est stocké, donc rien à supprimer.
   */
  async function deleteAll(queries: string[], deadline: number): Promise<{ deleted: number; done: boolean }> {
    let deleted = 0
    for (;;) {
      let page: Models.DocumentList<Models.Document>
      try {
        page = await databases.listDocuments(databaseId, collectionId, [...queries, Query.select(['$id']), Query.limit(100)])
      } catch (err) {
        if (typeOf(err) !== 'collection_not_found') throw err
        console.warn('[assistant] collection des conversations absente : rien à supprimer')
        return { deleted, done: true }
      }
      // Jusqu'à une page vide : un échange écrit pendant la suppression est supprimé aussi (followConversation fait le reste).
      if (page.documents.length === 0) return { deleted, done: true }
      let progress = 0
      for (const doc of page.documents) {
        try {
          await databases.deleteDocument(databaseId, collectionId, doc.$id)
          progress++
        } catch (err) {
          // 404 : déjà supprimé par un autre passage (purge et suppression de compte simultanées).
          if (codeOf(err) !== 404) throw err
        }
      }
      deleted += progress
      // Aucun progrès (lot entièrement déjà supprimé) ou temps écoulé : on s'arrête, le passage suivant reprendra.
      if (progress === 0 || Date.now() > deadline) return { deleted, done: false }
    }
  }

  /**
   * Discussion enregistrée, rangée ou supprimée entre la lecture de son rangement et l'écriture de l'échange : l'échange
   * suit. Sinon, étant le dernier, il ferait passer toute la discussion pour non enregistrée, ou la ferait réapparaître.
   */
  async function followConversation(userId: string, conversationId: string, created: Models.Document, written: Filing) {
    const { documents } = await databases.listDocuments(databaseId, collectionId, [
      ...ownConversation(userId, conversationId), Query.orderDesc('$createdAt'), Query.limit(2),
    ])
    const previous = documents.find(d => d.$id !== created.$id)
    if (!previous) {
      await databases.deleteDocument(databaseId, collectionId, created.$id)
      throw new Error('discussion supprimée pendant la réponse')
    }
    const current = filingOf(previous)
    if (!sameFiling(current, written)) await databases.updateDocument(databaseId, collectionId, created.$id, filingData(current, new Date().toISOString()))
  }

  const store: ConversationStore = {
    newId: () => ID.unique(),

    async list(userId, conversationId, maxTurns) {
      // userId dans la requête : la conversation d'un autre utilisateur ne renvoie rien (« introuvable »).
      const res = await databases.listDocuments(databaseId, collectionId, [
        ...ownConversation(userId, conversationId), Query.orderDesc('$createdAt'), Query.limit(maxTurns),
      ])
      return toMessages(res.documents.reverse())
    },

    async latestId(userId) {
      const last = await databases.listDocuments(databaseId, collectionId, [
        Query.equal('userId', userId), Query.orderDesc('$createdAt'), Query.select(['conversationId']), Query.limit(1),
      ])
      return str(last.documents[0]?.conversationId) || null
    },

    async append(user, { conversationId, isNew, question, answer, provider }) {
      const filing = isNew ? null : await store.filing(user.id, conversationId)
      if (!isNew && !filing) throw new Error('discussion supprimée pendant la réponse')
      const created = await databases.createDocument(databaseId, collectionId, ID.unique(), {
        conversationId, userId: user.id, question, answer, provider: provider.slice(0, 60),
        // Discussion ordinaire : rien, pour marcher aussi sur une base qui n'a pas encore ces attributs.
        ...(filing?.saved ? filingData(filing, new Date().toISOString()) : {}),
      })
      if (filing) await followConversation(user.id, conversationId, created, filing)
    },

    async scan(userId, withAnswers, visit) {
      // Page par page, sans tout garder : avec les réponses, un an de discussions peut peser plusieurs mégaoctets.
      const select = ['$id', '$createdAt', 'conversationId', 'question', 'savedAt', 'groupName', ...(withAnswers ? ['answer'] : [])]
      const size = 200
      let cursor: string[] = []
      for (;;) {
        const { documents } = await databases.listDocuments(databaseId, collectionId, [
          Query.equal('userId', userId), Query.select(select), Query.limit(size), ...cursor,
        ])
        for (const d of documents) {
          const turn: TurnRecord = {
            conversationId: str(d.conversationId), question: str(d.question), answer: str(d.answer), createdAt: d.$createdAt, ...filingOf(d),
          }
          visit(turn)
        }
        if (documents.length < size) return
        cursor = [Query.cursorAfter(documents[documents.length - 1].$id)]
      }
    },

    async filing(userId, conversationId) {
      // Sans Query.select : sur une base qui n'a pas encore `savedAt`, le nommer ferait échouer aussi l'envoi d'un message.
      const last = await databases.listDocuments(databaseId, collectionId, [
        ...ownConversation(userId, conversationId), Query.orderDesc('$createdAt'), Query.limit(1),
      ])
      return last.documents[0] ? filingOf(last.documents[0]) : null
    },

    async file(userId, conversationId, filing, now) {
      const update = async (d: Models.Document) => {
        try {
          // La date du premier enregistrement est gardée quand la discussion change seulement de groupe.
          await databases.updateDocument(databaseId, collectionId, d.$id, filingData(filing, str(d.savedAt) || now.toISOString()))
        } catch (err) {
          // 404 : échange supprimé entre-temps (purge, autre onglet), plus rien à ranger.
          if (codeOf(err) !== 404) throw err
        }
      }
      // Relu après chaque passage : une réponse arrivée pendant le rangement a pu être enregistrée avec l'ancien.
      for (let pass = 0; pass < 5; pass++) {
        const turns = await listAllDocuments(databases, databaseId, collectionId, [
          ...ownConversation(userId, conversationId), Query.select(['$id', '$createdAt', 'savedAt', 'groupName']),
        ])
        const stale = turns
          .filter(d => !sameFiling(filingOf(d), filing))
          .sort((a, b) => (a.$createdAt < b.$createdAt ? -1 : 1))
        const last = stale.pop()
        if (!last) return
        // Le dernier échange en dernier : c'est lui qui donne le rangement affiché (summarizeTurns). Interrompu avant,
        // la liste montre encore l'ancien et l'utilisateur recommence.
        await mapLimit(stale, FILING_CONCURRENCY, update)
        await update(last)
      }
      throw new Error('rangement de la discussion inachevé : nouveaux échanges à chaque passage')
    },

    async remove(userId, conversationId) {
      const { done } = await deleteAll(ownConversation(userId, conversationId), Date.now() + 60_000)
      if (!done) throw new Error('suppression de la discussion inachevée')
    },

    async purgeBefore({ unsaved, saved }) {
      // 4 min au plus en tout (la route en a 5) : un passage interrompu reprend au suivant, rien n'est perdu.
      const deadline = Date.now() + 240_000
      const old = await deleteAll([Query.lessThan('$createdAt', saved.toISOString())], deadline)
      const ordinary = await deleteAll([Query.isNull('savedAt'), Query.lessThan('$createdAt', unsaved.toISOString())], deadline)
      const deleted = old.deleted + ordinary.deleted
      if (!old.done || !ordinary.done) console.warn('[assistant] purge incomplète, suite au prochain passage', deleted)
      return deleted
    },

    async deleteForUser(userId) {
      const { done } = await deleteAll([Query.equal('userId', userId)], Date.now() + 120_000)
      if (!done) throw new Error('Suppression des conversations avec l’assistant inachevée : recommencez.')
    },
  }

  return store
}
