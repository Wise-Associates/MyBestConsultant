import { useRef, useState } from 'react'
import type { SearchHit } from '../core/conversations'
import type { ConversationsResult, OpenResult, SearchResult } from '../core/manage'
import type { OpenConversation } from '../core/turn'
import type { ConversationSummary, FilingRequest } from '../core/types'

/** Actions serveur du site pour « Mes discussions » ; chacune vérifie l'utilisateur (core/manage.ts). */
export interface DiscussionActions {
  list(): Promise<ConversationsResult>
  open(id: string): Promise<OpenResult>
  file(id: string, filing: FilingRequest): Promise<ConversationsResult>
  /** `name` null : supprime le groupe, pas ses discussions. */
  changeGroup(group: string, name: string | null): Promise<ConversationsResult>
  remove(id: string): Promise<ConversationsResult>
  search(text: string): Promise<SearchResult>
}

type Outcome = { ok: true; conversations?: ConversationSummary[] } | { ok: false; code: string; error: string }

const UNREACHABLE = 'Connexion interrompue ou délai dépassé. Réessayez.'

/** État de la liste des discussions : la dernière reçue du serveur, une seule action à la fois. */
export function useDiscussions(actions: DiscussionActions) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [found, setFound] = useState<{ text: string; hits: SearchHit[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Une actualisation partie avant une action, et arrivée après elle, ne doit pas remettre l'ancienne liste.
  const version = useRef(0)
  /** Une liste a déjà été demandée ; lu à l'arrivée d'une réponse, deux minutes peut-être après l'envoi. */
  const wanted = useRef(false)
  /** La recherche effacée ou remplacée pendant qu'elle tourne ne s'affiche pas. */
  const searching = useRef(0)

  function apply(next: ConversationSummary[]) {
    version.current++
    setConversations(next)
    setStatus('ready')
  }

  async function refresh() {
    wanted.current = true
    const mine = ++version.current
    setStatus(s => (s === 'ready' ? s : 'loading'))
    let result: ConversationsResult | null = null
    try {
      result = await actions.list()
    } catch (err) {
      console.error('[assistant] liste des discussions en échec', err)
    }
    if (mine !== version.current) return
    if (result?.ok) { setError(null); apply(result.conversations); return }
    setError(result ? result.error : UNREACHABLE)
    setStatus(s => (s === 'ready' ? s : 'error'))
  }

  /** Après un échec, la liste affichée peut être périmée : écriture faite en partie, ou discussion disparue. */
  async function reread() {
    try {
      const list = await actions.list()
      if (list.ok) apply(list.conversations)
    } catch (err) {
      // L'erreur de l'action est déjà affichée ; la liste sera relue à la prochaine ouverture.
      console.error('[assistant] relecture des discussions en échec', err)
    }
  }

  /** Lance une action ; null en échec, l'erreur est alors dans `error`. `writes` : elle modifie des discussions. */
  async function run<T extends Outcome>(what: string, writes: boolean, call: () => Promise<T>): Promise<Extract<T, { ok: true }> | null> {
    setBusy(true)
    setError(null)
    try {
      const result = await call()
      if (!result.ok) {
        setError(result.error)
        if (writes || result.code === 'not_found') await reread()
        return null
      }
      if (result.conversations) apply(result.conversations)
      return result as Extract<T, { ok: true }>
    } catch (err) {
      console.error(`[assistant] ${what} en échec`, err)
      setError(UNREACHABLE)
      if (writes) await reread()
      return null
    } finally {
      setBusy(false)
    }
  }

  return {
    status, conversations, found, busy, error, refresh,
    /** Après un nouvel échange : la liste suit, si elle a déjà été affichée. */
    refreshIfShown() { if (wanted.current) void refresh() },
    async open(id: string): Promise<OpenConversation | null> {
      const conversation = (await run('ouverture', false, () => actions.open(id)))?.conversation
      if (!conversation) return null
      // Rangement plus récent que celui de la liste (autre onglet).
      const { saved, group } = conversation
      setConversations(list => list.map(c => (c.id === id ? { ...c, saved, group } : c)))
      return conversation
    },
    file: async (id: string, filing: FilingRequest) => !!(await run('rangement', true, () => actions.file(id, filing))),
    changeGroup: async (group: string, name: string | null) => !!(await run('modification du groupe', true, () => actions.changeGroup(group, name))),
    remove: async (id: string) => !!(await run('suppression', true, () => actions.remove(id))),
    async search(text: string) {
      const mine = ++searching.current
      const result = await run('recherche', false, () => actions.search(text))
      if (result && mine === searching.current) setFound({ text: text.trim(), hits: result.hits })
    },
    clearSearch() { searching.current++; setFound(null); setError(null) },
    clearError: () => setError(null),
  }
}

export type Discussions = ReturnType<typeof useDiscussions>
