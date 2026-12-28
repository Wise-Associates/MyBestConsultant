// Mise en forme d'une réponse : le peu de Markdown qu'écrit un modèle (paragraphes, titres, listes, gras), découpé en
// blocs que la fenêtre affiche avec ses propres éléments. Rien n'est jamais lu comme du HTML, et les seuls liens sont ceux
// de links.ts : ils sont repérés dans le texte brut, avant de retirer la moindre marque, pour qu'aucun ne se forme en
// chemin (« [Voir]**(https://…) »). Le reste (tableaux, code) s'affiche tel quel. Règles pures, testées.

import { splitLinks, type AnswerPart } from './links'

export interface AnswerItem {
  parts: AnswerPart[]
  /** Liste imbriquée ; un seul niveau : la fenêtre est étroite. */
  sub?: AnswerList
}

export interface AnswerList {
  ordered: boolean
  /** Numéro du premier élément d'une liste numérotée : une explication peut couper « 1. » de « 2. ». */
  start: number
  items: AnswerItem[]
}

export type AnswerBlock =
  | { kind: 'paragraph' | 'heading'; parts: AnswerPart[] }
  | ({ kind: 'list' } & AnswerList)

const HEADING = /^ {0,3}#{1,6} +(\S.*)$/
const RULE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,}) *$/
const ITEM = /^([ \t]*)(?:([-*•])|(\d{1,3})[.)])[ \t]+(\S.*)$/

/** Morceaux d'un texte, gras compris. Une marque sans sa fermeture (réponse coupée) n'a pas d'effet et ne se voit pas. */
function inline(text: string, origins: readonly string[]): AnswerPart[] {
  const parts = splitLinks(text, origins)
  const marks = parts.reduce((n, part) => n + (part.href ? 0 : part.text.split('**').length - 1), 0)
  let paired = marks - (marks % 2)
  let bold = false
  const styled = (part: AnswerPart): AnswerPart => (bold ? { ...part, bold } : part)
  return parts.flatMap(part => {
    if (part.href) return [styled(part)]
    return part.text.split('**').flatMap((piece, i) => {
      if (i > 0 && paired > 0) {
        bold = !bold
        paired--
      }
      return piece ? [styled({ text: piece })] : []
    })
  })
}

/** Réponse découpée pour l'affichage ; seules les adresses des `origins` du site deviennent des liens. */
export function parseAnswer(text: string, origins: readonly string[]): AnswerBlock[] {
  const blocks: AnswerBlock[] = []
  /** Lignes du paragraphe en cours : ses retours à la ligne sont gardés. */
  let paragraph: string[] = []
  /** Dernière liste, tant que rien d'autre qu'une ligne vide ne l'a suivie. */
  let list: AnswerList | null = null
  /** Retrait de son premier élément : une liste peut être en retrait tout entière. */
  let listIndent = 0
  let afterBlank = false

  const closeParagraph = () => {
    if (paragraph.length > 0) blocks.push({ kind: 'paragraph', parts: inline(paragraph.join('\n'), origins) })
    paragraph = []
  }

  for (const line of text.split('\n')) {
    const blank = !line.trim()
    const item = ITEM.exec(line)
    const heading = HEADING.exec(line)
    if (blank || RULE.test(line)) {
      closeParagraph()
      if (!blank) list = null
    } else if (heading) {
      closeParagraph()
      list = null
      blocks.push({ kind: 'heading', parts: inline(heading[1], origins) })
    } else if (item) {
      closeParagraph()
      const [, before, , number, content] = item
      const indent = before.replaceAll('\t', '    ').length
      const ordered = number !== undefined
      const entry: AnswerItem = { parts: inline(content, origins) }
      const parent: AnswerItem | undefined = indent >= listIndent + 2 ? list?.items.at(-1) : undefined
      if (parent) {
        parent.sub ??= { ordered, start: Number(number ?? 1), items: [] }
        parent.sub.items.push(entry)
      } else if (list && list.ordered === ordered && !(afterBlank && number === '1')) {
        list.items.push(entry)
      } else {
        const block: AnswerBlock = { kind: 'list', ordered, start: Number(number ?? 1), items: [entry] }
        blocks.push(block)
        list = block
        listIndent = indent
      }
    } else if (list && !afterBlank && /^[ \t]{2}/.test(line)) {
      // Suite, en retrait, du dernier élément.
      const last: AnswerItem | undefined = list.items.at(-1)
      const target = last?.sub?.items.at(-1) ?? last
      target?.parts.push({ text: '\n' }, ...inline(line.trim(), origins))
    } else {
      list = null
      paragraph.push(line)
    }
    afterBlank = blank
  }
  closeParagraph()
  return blocks
}

/** Réponse sans ses marques de gras et de titre, pour un endroit qui affiche du texte brut. */
export const withoutMarks = (text: string) => text.replaceAll('**', '').replace(/^ {0,3}#{1,6} +/gm, '')
