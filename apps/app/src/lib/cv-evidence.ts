import { z } from 'zod'
import { FIT_KEYS, criteriaMarkFingerprint, criteriaSummary, judgedLabels, type CriteriaJudgements } from './criteria-scoring'
import {
  POINTS, judgementSummary, labelOf, parseJudgement, scaleKeys, wordsOf,
  type Fit, type Judgement, type MatchJudgements, type OfferCriteria,
} from './match-scoring'
import type { OfferCriteriaSet } from './offer-criteria'

// Passages du CV qui expliquent un score (ADR 0085, demande du 2026-12-22 : « voir où, dans le CV, un critère est
// rempli »). L'IA cite déjà le CV pour prouver ses jugements ; le code ne gardait que les jugements. Ce module tire de sa
// réponse, une fois les jugements vérifiés, la ligne du CV de chaque libellé, et la retrouve dans le texte du CV pour la
// surligner. Il ne change aucun jugement ni aucun score. Pur, utilisable dans le navigateur, testé (cv-evidence.test.ts).

/** Passage gardé au plus, en caractères : une ou deux lignes de CV. */
export const QUOTE_MAX = 300
/** Citation de l'IA lue au plus (donnée non fiable) avant d'être cherchée dans le CV. */
const ANSWER_QUOTE_MAX = 1000
/** Mots d'une citation comparés au CV au plus. */
const QUOTE_WORDS_MAX = 80

/**
 * Notation dont viennent les passages : empreinte des critères jugés (v3), ou barème (v2). Un candidat peut en avoir
 * plusieurs pour une offre (critères de l'offre, critères propres d'un recruteur).
 */
export const EVIDENCE_BASIS = /^(?:[0-9a-f]{8}|matching|final)$/

const FITS = ['oui', 'partiel', 'non', 'non requis', 'non précisé'] as const satisfies readonly Fit[]

const itemSchema = z.object({
  /** Libellé jugé ; '' pour un jugement d'ensemble du critère. */
  label: z.string().max(200),
  fit: z.enum(FITS),
  /**
   * Ligne du CV. Absente : l'IA n'en a cité aucune, ou elle ne figure pas dans le CV. `clip` compte des caractères ; zod,
   * des unités UTF-16 : deux pour un emoji.
   */
  quote: z.string().max(2 * QUOTE_MAX + 1).optional(),
  /** `mention` : ligne trouvée par le code, qui nomme la compétence sans montrer d'expérience ; absent : citée par l'IA. */
  from: z.literal('mention').optional(),
  /** Les mots de la citation sont dans le CV, mais pas d'un seul tenant : impossible à surligner. */
  scattered: z.literal(true).optional(),
  /** L'IA avait donné un meilleur jugement, abaissé par la vérification de sa preuve ou de l'intitulé du poste. */
  lowered: z.literal(true).optional(),
})

const criterionSchema = z.object({ id: z.string().max(40), name: z.string().max(100), items: z.array(itemSchema).max(20) })

export const ScoreEvidenceSchema = z.object({
  basis: z.string().regex(EVIDENCE_BASIS),
  /** Résumé des jugements en tête de la raison enregistrée avec le score : relie ces passages à ce score (explainsScore). */
  summary: z.string().max(4000),
  criteria: z.array(criterionSchema).max(20),
})

export type EvidenceItem = z.infer<typeof itemSchema>
export type CriterionEvidence = z.infer<typeof criterionSchema>
export type ScoreEvidence = z.infer<typeof ScoreEvidenceSchema>

// ── Retrouver un passage dans le CV ──────────────────────────────────────────────────────────────────────────────

/** Mot du CV (sans casse ni accents, comme wordsOf) et sa place dans le texte. */
export interface CvWord { word: string; start: number; end: number }
export interface CvRange { start: number; end: number }

/** Mots du CV avec leur place. Mots d'une lettre écartés, comme wordsOf : « l'expérience » et « expérience » se valent. */
export function cvWords(text: string): CvWord[] {
  return [...text.matchAll(/[\p{L}\p{N}\p{M}+#]+/gu)].flatMap(m =>
    wordsOf(m[0]).map(word => ({ word, start: m.index, end: m.index + m[0].length })))
}

/** Suites de mots du CV égales à `words`, dans l'ordre du texte. */
function findAll(cv: CvWord[], words: string[]): CvRange[] {
  if (words.length === 0) return []
  return cv.flatMap((first, i) =>
    i + words.length <= cv.length && words.every((w, k) => cv[i + k].word === w) ? [{ start: first.start, end: cv[i + words.length - 1].end }] : [])
}
const findExact = (cv: CvWord[], words: string[]): CvRange | null => findAll(cv, words)[0] ?? null

/** Plus longue suite de mots commune au CV et à `words`, avec sa longueur. */
function findLongest(cv: CvWord[], words: string[]): { range: CvRange; length: number } | null {
  let best = { end: -1, length: 0 }
  let previous = new Array<number>(words.length + 1).fill(0)
  for (let i = 0; i < cv.length; i++) {
    const current = new Array<number>(words.length + 1).fill(0)
    for (let k = 0; k < words.length; k++) {
      if (cv[i].word !== words[k]) continue
      current[k + 1] = previous[k] + 1
      if (current[k + 1] > best.length) best = { end: i, length: current[k + 1] }
    }
    previous = current
  }
  return best.length > 0 ? { range: { start: cv[best.end - best.length + 1].start, end: cv[best.end].end }, length: best.length } : null
}

/**
 * Place d'une citation dans le CV : tous ses mots d'un seul tenant, sinon sa plus longue partie si elle suffit à la
 * reconnaître (5 mots, ou 3 mots et 60 % de la citation : l'IA abrège, ou réunit deux lignes). null : introuvable.
 */
export function locateQuote(cv: CvWord[], quote: string): CvRange | null {
  const words = wordsOf(quote.slice(0, ANSWER_QUOTE_MAX)).slice(0, QUOTE_WORDS_MAX)
  const exact = findExact(cv, words)
  if (exact) return exact
  const longest = findLongest(cv, words)
  if (!longest) return null
  return longest.length >= 5 || (longest.length >= 3 && longest.length >= words.length * 0.6) ? longest.range : null
}

const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/

/**
 * Place de l'intitulé d'un poste. Souvent écrit plusieurs fois (en titre du CV, puis sur chaque poste) : celui dont la
 * ligne porte une date, sinon une ligne voisine, est celui d'une expérience ; à égalité, celui qui n'est pas le début
 * d'un autre intitulé (« Développeur Java » de « Développeur Java senior »), puis le premier.
 */
function locateTitle(text: string, cv: CvWord[], title: string): CvRange | null {
  const rank = ({ start, end }: CvRange) => {
    const before = text.slice(0, start).split('\n').slice(-2)
    const after = text.slice(end).split('\n', 2)
    const dated = YEAR.test(`${before.at(-1)} ${after[0]}`) ? 4 : YEAR.test(`${before.length > 1 ? before[0] : ''} ${after[1] ?? ''}`) ? 2 : 0
    return dated + (/^[ \t]*[\p{L}\p{N}]/u.test(after[0]) ? 0 : 1)
  }
  const places = findAll(cv, wordsOf(title).slice(0, QUOTE_WORDS_MAX)).map(range => ({ range, rank: rank(range) }))
  const best = Math.max(...places.map(p => p.rank))
  return places.find(p => p.rank === best)?.range ?? locateQuote(cv, title)
}

/** Place d'une citation, selon son critère ; la même à la notation et à l'affichage. */
const placeOf = (criterion: string, text: string, cv: CvWord[], quote: string) =>
  criterion === 'poste' ? locateTitle(text, cv, quote) : locateQuote(cv, quote)

/** Passage avec sa parenthèse fermante : un passage finit sur un mot, « (2019-2024 » perdrait la sienne. */
function withClosing(text: string, { start, end }: CvRange): CvRange {
  const passage = text.slice(start, end)
  return { start, end: text[end] === ')' && passage.lastIndexOf('(') > passage.lastIndexOf(')') ? end + 1 : end }
}

/** Texte d'un passage sur une ligne, sans caractère de contrôle, coupé à un mot entier au-delà de QUOTE_MAX. */
function clip(text: string): string {
  const line = text.replace(/[\s\p{C}]+/gu, ' ').trim()
  const chars = [...line]
  if (chars.length <= QUOTE_MAX) return line
  const cut = chars.slice(0, QUOTE_MAX).join('')
  const space = cut.lastIndexOf(' ')
  return `${space > QUOTE_MAX / 2 ? cut.slice(0, space) : cut}…`
}

/** Caractères montrés de chaque côté d'une compétence trouvée dans une longue ligne. */
const MENTION_AROUND = 80

/** Ligne du CV qui nomme une compétence, 80 caractères de part et d'autre au plus, à des mots entiers ; null si absente. */
function mentionOf(text: string, cv: CvWord[], skill: string): string | null {
  const at = findExact(cv, wordsOf(skill))
  if (!at) return null
  const lineStart = text.lastIndexOf('\n', at.start - 1) + 1
  const lineBreak = text.indexOf('\n', at.end)
  const lineEnd = lineBreak === -1 ? text.length : lineBreak
  let start = Math.max(lineStart, at.start - MENTION_AROUND)
  while (start > lineStart && start < at.start && /\S/.test(text[start - 1])) start++
  let end = Math.min(lineEnd, at.end + MENTION_AROUND)
  while (end < lineEnd && end > at.end && /\S/.test(text[end])) end--
  return clip(text.slice(start, end))
}

// ── Tirer les passages de la réponse de l'IA ─────────────────────────────────────────────────────────────────────

/** `valeur` : lieu, séniorité, secteur… (FIT_KEYS), cités sans que leur jugement en dépende ; `preuves` : exigences, critères ajoutés. */
type CriterionKind = 'poste' | 'competences' | 'valeur' | 'preuves'
const kindOf = (id: string): CriterionKind => (id === 'poste' || id === 'competences' ? id : FIT_KEYS.has(id) ? 'valeur' : 'preuves')

const RANK: Record<Judgement, number> = { non: 0, partiel: 1, oui: 2 }
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null)

/** Jugement et citation donnés par l'IA pour l'élément `index` d'un critère (une réponse unique vaut pour tous). */
function answered(value: unknown, index: number): { judgement: Judgement | null; quote: string } {
  const item: unknown = Array.isArray(value) ? value[index] : value
  const obj = record(item)
  const quote = obj?.citation ?? obj?.preuve ?? obj?.intitule
  return {
    judgement: parseJudgement(obj ? obj.jugement ?? obj.exerce : item),
    quote: typeof quote === 'string' ? quote.slice(0, ANSWER_QUOTE_MAX).trim() : '',
  }
}

/** Passage d'un élément jugé `fit` après vérification. */
function itemOf(kind: CriterionKind, label: string, fit: Fit, raw: { judgement: Judgement | null; quote: string }, text: string, cv: CvWord[]): EvidenceItem {
  const item: EvidenceItem = { label: label.slice(0, 200), fit }
  const rank = fit === 'oui' || fit === 'partiel' || fit === 'non' ? RANK[fit] : null
  if (rank !== null && raw.judgement && RANK[raw.judgement] > rank) item.lowered = true
  // « non » d'une liste : l'IA n'a rien trouvé, une citation ne montrerait rien. D'un métier : l'intitulé le plus proche ;
  // d'un lieu ou d'une séniorité : ce que dit le CV.
  const shown = rank !== null && (fit !== 'non' || kind === 'poste' || kind === 'valeur')
  if (!shown) return item
  const found = raw.quote ? placeOf(kind, text, cv, raw.quote) : null
  // Texte repris du CV, jamais celui de l'IA : ce qui est montré est écrit dans le CV.
  if (found) {
    const range = withClosing(text, found)
    return { ...item, quote: clip(text.slice(range.start, range.end)) }
  }
  if (kind === 'competences' && fit !== 'non') {
    const mention = mentionOf(text, cv, label)
    if (mention) return { ...item, quote: mention, from: 'mention' }
  }
  // Preuve d'un « oui » : la notation a vérifié que tous ses mots sont dans le CV (parseEvidenceList), sans exiger qu'ils
  // se suivent.
  if (fit === 'oui' && raw.quote && (kind === 'preuves' || kind === 'competences')) return { ...item, quote: clip(raw.quote), scattered: true }
  return item
}

/** Passages d'une notation sur les critères de l'offre (v3) : jugements vérifiés, réponse de l'IA et texte du CV qu'elle a lu. */
export function criteriaEvidence(j: CriteriaJudgements, set: OfferCriteriaSet, answer: unknown, cvText: string): ScoreEvidence {
  const raw = record(answer) ?? {}
  const cv = cvWords(cvText)
  const values = new Map(j.criteria.map(c => [c.id, c.values]))
  return {
    basis: j.fingerprint,
    summary: criteriaSummary(j),
    criteria: set.criteria.map(c => {
      const kind = kindOf(c.id)
      const labels = judgedLabels(c)
      // Métiers : jugement après la comparaison des intitulés (withTitleRelations), nommés par l'offre ou par son titre.
      const judged = kind === 'poste' ? j.roles.map(r => ({ label: r.title, fit: r.fit as Fit })) : (values.get(c.id) ?? []).map((fit, i) => ({ label: labels[i] ?? '', fit }))
      return { id: c.id, name: c.name, items: judged.map(({ label, fit }, i) => itemOf(kind, label, fit, answered(raw[c.id], i), cvText, cv)) }
    }),
  }
}

/** Passages d'une notation sur un barème (v2) ; `offer` : les listes numérotées envoyées à l'IA. */
export function scaleEvidence(j: MatchJudgements, offer: OfferCriteria, answer: unknown, cvText: string): ScoreEvidence {
  const raw = record(answer) ?? {}
  const cv = cvWords(cvText)
  const judgedOf = (key: ReturnType<typeof scaleKeys>[number]): { label: string; fit: Fit }[] => {
    if (key === 'poste') return j.roles.map(r => ({ label: r.title, fit: r.fit }))
    if (key === 'exigences') return j.requirements.map((fit, i) => ({ label: offer.requirements[i] ?? '', fit }))
    if (key === 'competences') return j.skills.map((fit, i) => ({ label: offer.skills[i] ?? '', fit }))
    const fit = j.fits[key]
    return fit ? [{ label: '', fit }] : []
  }
  return {
    basis: j.scale,
    summary: judgementSummary(j),
    criteria: scaleKeys(j.scale).map(key => {
      const kind = kindOf(key)
      return { id: key, name: labelOf(j.scale, key), items: judgedOf(key).map(({ label, fit }, i) => itemOf(kind, label, fit, answered(raw[key], i), cvText, cv)) }
    }),
  }
}

// ── Relier des passages à un score affiché ───────────────────────────────────────────────────────────────────────

/** Notation d'où vient un score affiché, lue dans sa raison : critères de l'offre ou du recruteur (v3), sinon barème. */
export const evidenceBasis = (reason: string, source: 'pool' | 'vivier' | 'application'): string =>
  criteriaMarkFingerprint(reason) ?? (source === 'application' ? 'final' : 'matching')

/** Raison coupée par son stockage (300 caractères au moins) : comparée sur ce qu'il en reste. */
const CUT_REASON_MIN = 290

/**
 * Ces passages expliquent-ils ce score ? Le résumé des jugements en tête de la raison doit être le leur : sinon le score
 * vient d'une autre notation (passages non enregistrés, liste pas encore relue) et ils ne sont pas montrés.
 */
export const explainsScore = (evidence: Pick<ScoreEvidence, 'summary'>, reason: string): boolean =>
  evidence.summary !== '' && (reason.startsWith(evidence.summary) || (reason.length >= CUT_REASON_MIN && evidence.summary.startsWith(reason)))

/**
 * Passages d'une notation que celle de `current` a remplacée pour le même candidat : à supprimer. Gardés : ceux d'un
 * candidat pas renoté (son ancien score est encore affiché) et ceux des critères propres d'un recruteur, dont le jugement
 * est toujours enregistré (`judged`).
 */
export function replacedEvidence<T extends { candidate: string; basis: string }>(
  stored: T[], current: string, judged: (basis: string, candidate: string) => boolean,
): T[] {
  const rescored = new Set(stored.filter(d => d.basis === current).map(d => d.candidate))
  return stored.filter(d => d.basis !== current && rescored.has(d.candidate) && !judged(d.basis, d.candidate))
}

/**
 * Ce qu'un passage ne dit pas seul. Seulement ce que le code sait : un métier compté « partiel » a pu l'être parce que la
 * comparaison des intitulés n'a pas répondu, ce n'est pas forcément un métier voisin.
 */
export function evidenceNote(criterion: string, item: EvidenceItem): string | null {
  if (item.from === 'mention') return 'Citée dans le CV ; l’IA n’a pas relevé d’expérience qui la montre.'
  if (criterion === 'poste') {
    if (item.fit === 'non' && item.quote) return 'Intitulé le plus proche, mais un autre métier.'
    if (item.fit === 'partiel' && item.lowered) return 'Compté partiel : aucun intitulé du CV n’a été confirmé comme le même métier.'
  } else if (item.lowered) {
    return item.fit === 'partiel' ? 'Compté partiel : pas de ligne d’expérience du CV en preuve.' : 'Compté non : la preuve donnée n’est pas dans le CV.'
  }
  return item.scattered ? 'Mots relevés à plusieurs endroits du CV.' : null
}

/** Élément jugé d'un critère, avec ses points sur le score (`max` : s'il était rempli). `index` : sa place (passageKey). */
export interface EvidenceRow { index: number; item: EvidenceItem; points: number; max: number }

/**
 * Éléments d'un critère de `weight` points à montrer, et libellés non remplis sans passage, réunis sur une ligne.
 * `shares` : part de chacun dans le critère (criteriaBreakdown) ; sans elles, parts égales (barème).
 */
export function evidenceRows(criterion: CriterionEvidence, weight: number, shares?: number[]): { rows: EvidenceRow[]; missing: string[] } {
  const rows: EvidenceRow[] = []
  const missing: string[] = []
  criterion.items.forEach((item, index) => {
    if (item.fit === 'non' && !item.quote && item.label) return void missing.push(item.label)
    const max = weight * (shares?.[index] ?? 1 / criterion.items.length)
    rows.push({ index, item, points: max * POINTS[item.fit], max })
  })
  return { rows, missing }
}

// ── Texte du CV surligné ─────────────────────────────────────────────────────────────────────────────────────────

/** Libellé auquel un passage répond ; `key` : sa place dans les passages (critère, élément). */
export interface PassageRef { key: string; criterion: string; label: string; fit: Fit }
/** Morceau du texte du CV ; `refs` : ce qu'il montre, dans l'ordre des critères (vide : texte ordinaire). */
export interface CvSegment { text: string; refs: PassageRef[] }

export const passageKey = (criterion: number, item: number) => `${criterion}.${item}`

/** Texte du CV découpé en passages surlignés et texte ordinaire ; des passages qui se chevauchent n'en font qu'un. */
export function highlightCv(text: string, criteria: CriterionEvidence[]): CvSegment[] {
  const cv = cvWords(text)
  const found = criteria.flatMap((c, ci) => c.items.flatMap((item, ii) => {
    const range = item.quote && !item.scattered ? placeOf(c.id, text, cv, item.quote) : null
    return range ? [{ ...withClosing(text, range), ref: { key: passageKey(ci, ii), criterion: c.name, label: item.label, fit: item.fit } }] : []
  }))
  const order = new Map(found.map((f, i) => [f.ref.key, i]))
  found.sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: (CvRange & { refs: PassageRef[] })[] = []
  for (const { start, end, ref } of found) {
    const last = merged[merged.length - 1]
    if (last && start < last.end) {
      last.end = Math.max(last.end, end)
      last.refs.push(ref)
    } else merged.push({ start, end, refs: [ref] })
  }
  for (const m of merged) m.refs.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
  const segments: CvSegment[] = []
  let at = 0
  for (const { start, end, refs } of merged) {
    if (start > at) segments.push({ text: text.slice(at, start), refs: [] })
    segments.push({ text: text.slice(start, end), refs })
    at = end
  }
  if (at < text.length) segments.push({ text: text.slice(at), refs: [] })
  return segments
}
