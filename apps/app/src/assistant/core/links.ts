// Liens d'une réponse : écrits par le serveur du site dans le texte enregistré, « [libellé](https://…) », et affichés par
// la fenêtre seulement s'ils mènent au site. Tout le reste du texte est affiché tel quel, jamais lu comme du HTML ou du
// Markdown. Règles pures, testées dans links.test.ts.

/** Morceau d'une réponse affichée : du texte, ou un lien vers une page du site. */
export interface AnswerPart {
  text: string
  href?: string
}

const LINK = / ?\[([^[\]\n]{1,60})\]\((https?:\/\/[^\s()]{1,500})\)/g

/** Adresse complète d'une des origines du site (« https://www.exemple.fr »), sans identifiant ni parenthèse ou espace. */
export function isSiteLink(url: string, origins: readonly string[]): boolean {
  if (/[\s()]/.test(url)) return false
  try {
    const { origin, username, password } = new URL(url)
    return origins.includes(origin) && !username && !password
  } catch {
    // Adresse illisible : pas un lien du site.
    return false
  }
}

export const formatLink = (label: string, url: string) => `[${label}](${url})`

/** Texte d'un modèle dont aucun lien ne s'affichera comme tel : un CV ou une question peut lui en souffler un. */
export const withoutModelLinks = (text: string) => text.replaceAll('](', '] (')

/** Réponse découpée pour l'affichage ; une adresse d'un autre site reste du texte. */
export function splitLinks(text: string, origins: readonly string[]): AnswerPart[] {
  const parts: AnswerPart[] = []
  let shown = 0
  for (const match of text.matchAll(LINK)) {
    const [whole, label, href] = match
    if (!isSiteLink(href, origins)) continue
    const before = text.slice(shown, match.index) + (whole.startsWith(' ') ? ' ' : '')
    if (before) parts.push({ text: before })
    parts.push({ text: label, href })
    shown = match.index + whole.length
  }
  if (shown < text.length) parts.push({ text: text.slice(shown) })
  return parts
}

/** Réponse sans ses liens, pour l'historique renvoyé au modèle : ils désignaient les résultats d'une autre question. */
export const stripLinks = (text: string) => text.replace(LINK, '')
