// Discussions gardées par l'utilisateur : liste, groupes, enregistrement et recherche. Règles pures (ni réseau ni base),
// testées dans conversations.test.ts. Points d'entrée : manage.ts.

import { stripLinks } from './links'
import { withoutMarks } from './rich-text'
import type { ConversationSummary, Filing, FilingRequest, TurnRecord } from './types'

export const MAX_SAVED_CONVERSATIONS = 100
export const MAX_GROUPS = 20
/** Taille du champ en base. */
export const MAX_GROUP_NAME_LENGTH = 60
export const MAX_SEARCH_LENGTH = 100
const MAX_SEARCH_TERMS = 8
/** Longueur lue avant traitement : un nom dont chaque lettre porte plusieurs accents séparés y tient. */
const MAX_RAW_GROUP_NAME = 500
const MAX_TITLE_LENGTH = 90
/** Caractères montrés avant et après le mot trouvé. */
const EXCERPT_BEFORE = 40
const EXCERPT_AFTER = 80

export const NOT_FILED: Filing = { saved: false, group: null }

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Coupe à `max` caractères au plus, « … » compris, sans séparer les deux moitiés d'un emoji. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

/**
 * Une ligne par discussion, la plus récente d'abord. Titre : la première question encore conservée. Rangement : celui du
 * dernier échange, que `ConversationStore.file` écrit après tous les autres ; un rangement interrompu montre donc
 * l'ancien état, et l'utilisateur recommence.
 */
export function summarizeTurns(turns: Iterable<TurnRecord>): ConversationSummary[] {
  const ends = new Map<string, { first: TurnRecord; last: TurnRecord }>()
  for (const turn of turns) {
    const known = ends.get(turn.conversationId)
    if (!known) { ends.set(turn.conversationId, { first: turn, last: turn }); continue }
    if (turn.createdAt < known.first.createdAt) known.first = turn
    if (turn.createdAt > known.last.createdAt) known.last = turn
  }
  return [...ends.values()]
    .map(({ first, last }) => ({
      id: last.conversationId, title: shorten(oneLine(first.question), MAX_TITLE_LENGTH), lastAt: last.createdAt,
      saved: last.saved, group: last.saved ? last.group : null,
    }))
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0))
}

/**
 * Sans accents ni majuscules, à longueur égale : une position trouvée ici est la même dans le texte de départ (NFC). « İ »
 * est la seule majuscule dont la minuscule est plus longue.
 */
function fold(text: string): string {
  return text.replaceAll('İ', 'I').toLowerCase().replace(/[^ -~\s]/g, ch => {
    if (ch === '’') return '\''
    const plain = ch.normalize('NFD').replace(/\p{M}/gu, '')
    return plain.length === 1 ? plain : ch
  })
}

/** « Java », « java » et « JAVA » sont le même groupe. */
export const groupKey = (name: string) => fold(oneLine(name).normalize('NFC'))

export function parseGroupName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Nom de groupe invalide.' }
  const tooLong = { ok: false as const, error: `Nom de groupe trop long : ${MAX_GROUP_NAME_LENGTH} caractères au plus.` }
  // Avant normalize : son temps augmente avec le carré du nombre d'accents à la suite, et il bloque tout le serveur.
  if (raw.length > MAX_RAW_GROUP_NAME) return tooLong
  // Caractères de contrôle et demi-caractères isolés : la base refuserait le nom.
  const name = oneLine(raw.normalize('NFC').replace(/[\p{Cc}\p{Cs}]/gu, ' '))
  if (!name) return { ok: false, error: 'Donnez un nom au groupe.' }
  return name.length > MAX_GROUP_NAME_LENGTH ? tooLong : { ok: true, name }
}

/** Groupes de l'utilisateur, par ordre alphabétique. Un groupe existe tant qu'il contient une discussion. */
export function groupsOf(conversations: readonly ConversationSummary[]): string[] {
  const byKey = new Map<string, string>()
  for (const { group } of conversations) if (group && !byKey.has(groupKey(group))) byKey.set(groupKey(group), group)
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, 'fr'))
}

export const inGroup = (conversation: ConversationSummary, group: string) =>
  conversation.group !== null && groupKey(conversation.group) === groupKey(group)

/**
 * Rangement demandé pour une discussion, après les limites. Dans un groupe, elle est toujours enregistrée : sinon elle en
 * disparaîtrait avec la purge. Un groupe déjà connu garde son écriture.
 */
export function planFiling(
  conversations: readonly ConversationSummary[], id: string, wanted: FilingRequest,
): { ok: true; filing: Filing } | { ok: false; error: string } {
  if (!wanted.saved && !wanted.group) return { ok: true, filing: NOT_FILED }
  const current = conversations.find(c => c.id === id)
  const group = wanted.group === undefined ? current?.group ?? null : wanted.group
  if (!current?.saved && conversations.filter(c => c.saved).length >= MAX_SAVED_CONVERSATIONS) {
    return { ok: false, error: `Vous avez déjà ${MAX_SAVED_CONVERSATIONS} discussions enregistrées. Retirez-en une avant d’en enregistrer une autre.` }
  }
  if (group === null) return { ok: true, filing: { saved: true, group: null } }
  const key = groupKey(group)
  const known = groupsOf(conversations).find(g => groupKey(g) === key)
  // Sans cette discussion : si elle était seule dans son groupe, ce groupe disparaît.
  if (!known && groupsOf(conversations.filter(c => c.id !== id)).length >= MAX_GROUPS) {
    return { ok: false, error: `Vous avez déjà ${MAX_GROUPS} groupes. Supprimez-en un avant d’en créer un autre.` }
  }
  return { ok: true, filing: { saved: true, group: known ?? group } }
}

/** Mots cherchés, sans doublon ; [] si la saisie n'en contient aucun. */
export function searchTerms(raw: string): string[] {
  return [...new Set(fold(raw.normalize('NFC')).split(/\s+/).filter(Boolean))].slice(0, MAX_SEARCH_TERMS)
}

export interface SearchHit { id: string; excerpt: string }

/** Réponse lue par la recherche : sans marques de mise en forme ni adresses des liens (« [CV 1](https://…) » → « CV 1 »). */
const readableAnswer = (answer: string) => withoutMarks(stripLinks(answer))

/**
 * Recherche dans les échanges, donnés un par un pour ne pas tous les garder en mémoire. Une discussion est trouvée quand
 * chaque mot y figure, dans une question ou une réponse ; l'extrait montre un des mots cherchés.
 */
export function createSearch(terms: readonly string[]): { visit(turn: TurnRecord): void; hits(): SearchHit[] } {
  const found = new Map<string, { terms: Set<string>; excerpt: string }>()
  return {
    visit(turn) {
      for (const raw of [turn.question, readableAnswer(turn.answer)]) {
        const text = oneLine(raw).normalize('NFC')
        const folded = fold(text)
        for (const term of terms) {
          const at = folded.indexOf(term)
          if (at < 0) continue
          const hit = found.get(turn.conversationId)
          if (hit) hit.terms.add(term)
          else found.set(turn.conversationId, { terms: new Set([term]), excerpt: excerptAt(text, at, term.length) })
        }
      }
    },
    hits: () => [...found].filter(([, hit]) => hit.terms.size === terms.length).map(([id, { excerpt }]) => ({ id, excerpt })),
  }
}

function excerptAt(text: string, at: number, length: number): string {
  const from = Math.max(0, at - EXCERPT_BEFORE)
  const to = Math.min(text.length, at + length + EXCERPT_AFTER)
  const body = text.slice(from, to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '').trim()
  return `${from > 0 ? '…' : ''}${body}${to < text.length ? '…' : ''}`
}
