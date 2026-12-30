// Recherche de termes connus (métiers, compétences, villes, secteurs…) dans un texte libre, sans IA. Partagé par le
// classement d'un CV sans IA (cv-classification-rules.ts, ADR 0044) et la lecture du besoin pendant la saisie dans MBC
// Search (mbc-search/brief-reading.ts, ADR 0093). Pur et sans import serveur : lu aussi dans le navigateur.

/** Sans accents, casse gardée. Un texte en NFC garde sa longueur (positions comparables). */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '')
/** Forme de comparaison : sans « = » de tête, sans accents, en minuscules, espaces réduits. */
export const keyOf = (s: string) => fold(s.replace(/^=+/, '')).toLowerCase().replace(/\s+/g, ' ').trim()
/** Texte du CV : fins de ligne, espaces insécables, tabulations et apostrophes typographiques unifiés. */
export const cleanText = (raw: string) =>
  raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[  \t]/g, ' ').replace(/[’‘`´]/g, "'")

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
// Bornes d'un terme : ni lettre, chiffre, « + », « # » ou « . » collés devant (« ASP.NET » n'est pas « .NET » seul) ;
// derrière, ni lettre ni chiffre, ni un point suivi d'une lettre (« Node.js » pour « Node »). Un tiret est une borne :
// listes écrites « Java-Spring Boot-Docker » (« go-live » ne donne rien : « Go » seul n'est jamais cherché).
const BEFORE = String.raw`(?<![\p{L}\p{N}_+#.])`
const AFTER = String.raw`(?![\p{L}\p{N}_+#]|\.[\p{L}\p{N}])`
/**
 * Motif d'une écriture : ses mots séparés par des espaces ou des tirets (« Power BI », « Power-BI », « e-commerce »),
 * sans accents. Découpé aussi sur les tirets : un séparateur `[\s-]+` n'est jamais à côté d'un tiret du motif — sinon
 * un terme fait de tirets (« - - - a ») donnait des répétitions qui se recouvrent, et un CV plein de tirets figeait le
 * serveur des dizaines de secondes (revue de sécurité du 2026-11-18).
 */
const patternOf = (written: string) =>
  fold(written).trim().split(/[\s-]+/).filter(Boolean).map(escapeRe).join(String.raw`[\s-]+`)
/** Forme sous laquelle une écriture et le texte reconnu se retrouvent l'un l'autre. */
const matchKey = (s: string) => keyOf(s).replace(/[\s-]+/g, ' ')

/**
 * Toutes les écritures d'une liste en deux expressions compilées une fois (une par expression : environ 1 500 motifs
 * compilés un à un prenaient 2 s au premier CV) : sans casse, puis à la casse exacte (sigles courts, « =SAFe »). Les
 * plus longues d'abord : à une même position, « Power BI » l'emporte sur « Power ».
 */
export interface Matcher<T> { insensitive: RegExp | null; exact: RegExp | null; byKey: Map<string, T> }

export function matcherOf<T>(items: readonly { item: T; variants: readonly string[] }[], caseSensitive: (written: string) => boolean): Matcher<T> {
  const lists = { i: new Set<string>(), s: new Set<string>() }
  const byKey = new Map<string, T>()
  for (const { item, variants } of items) {
    for (const variant of variants) {
      const written = variant.replace(/^=+/, '')
      const mode = variant.startsWith('=') || caseSensitive(written) ? 's' : 'i'
      const key = `${mode}:${matchKey(written)}`
      if (!byKey.has(key)) byKey.set(key, item)
      lists[mode].add(written)
    }
  }
  const compile = (list: Set<string>, flags: string) => (list.size
    ? new RegExp(`${BEFORE}(?:${[...list].sort((a, b) => b.length - a.length).map(patternOf).join('|')})${AFTER}`, flags)
    : null)
  return { insensitive: compile(lists.i, 'giu'), exact: compile(lists.s, 'gu'), byKey }
}

export interface Found<T> { item: T; index: number; end: number; count: number }

/**
 * Termes présents dans le texte : première position, fin de cette première occurrence, nombre d'occurrences. Chaque
 * passage reconnu est effacé avant la seconde expression : « BI » n'est pas compté dans « Power BI ».
 */
export function findTerms<T>(text: string, matcher: Matcher<T>): Found<T>[] {
  const found = new Map<T, Found<T>>()
  let work = text
  for (const [mode, re] of [['i', matcher.insensitive], ['s', matcher.exact]] as const) {
    if (!re) continue
    re.lastIndex = 0
    work = work.replace(re, (match: string, ...rest: unknown[]) => {
      const offset = rest[rest.length - 2] as number
      const item = matcher.byKey.get(`${mode}:${matchKey(match)}`)
      if (item !== undefined) {
        const hit = found.get(item)
        if (!hit) found.set(item, { item, index: offset, end: offset + match.length, count: 1 })
        else {
          hit.count++
          if (offset < hit.index) Object.assign(hit, { index: offset, end: offset + match.length })
        }
      }
      return ' '.repeat(match.length)
    })
  }
  return [...found.values()]
}

/** Expression construite au premier usage (listes fixes : villes, pays, secteurs, langues). */
export function lazy<T>(build: () => T): () => T {
  let value: T | undefined
  return () => (value ??= build())
}

export const byPosition = <T>(a: Found<T>, b: Found<T>) => a.index - b.index
export const byFrequency = <T>(a: Found<T>, b: Found<T>) => b.count - a.count || a.index - b.index

const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'sur', 'sous', 'en', "l'", "d'"])
/** « issy-les-moulineaux » → « Issy-les-Moulineaux » (listes de regions.ts en minuscules). */
export const titleCase = (s: string) => s.split(/([ -])/).map((part, i) =>
  (i > 0 && SMALL_WORDS.has(part) ? part : part.charAt(0).toUpperCase() + part.slice(1))).join('')
