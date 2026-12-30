import { COUNTRY_NAMES, GENERIC_ROLES, AMBIGUOUS_CITIES, AMBIGUOUS_TERMS, ROLE_SEED, SKILL_SEED } from '@/lib/cv-classification-rules-data'
import { SECTORS, sectorsIn } from '@/lib/cv-sectors'
import { byPosition, cleanText, findTerms, fold, keyOf, lazy, matcherOf, titleCase, type Found, type Matcher } from '@/lib/text-terms'
import { FRANCE_REGIONS, INTERNATIONAL_LOCATIONS } from '@mbc/core/regions'
import { CRITERIA_LIMITS, criteriaProblem, type MbcCriteria } from './rules'

// Accueil de MBC Search (ADR 0093) : les cinq critères se remplissent pendant que le recruteur écrit. Lecture par des
// listes de mots, dans le navigateur : ni appel à l'IA ni place du quota à chaque frappe. Elle sert à montrer ce qui est
// dit et ce qui manque ; à l'envoi, l'IA relit tout le besoin (analyseMbcBrief) et reste seule à en tirer les critères
// envoyés à Apollo. Un métier ou une ville hors des listes n'est donc pas perdu, seulement pas affiché ici. Pur, testé
// dans brief-reading.test.ts.

/** Les cinq critères de l'accueil, dans l'ordre d'affichage. */
export const HOME_CRITERIA = [
  { key: 'title', label: 'Intitulé' }, { key: 'place', label: 'Lieu' }, { key: 'level', label: 'Séniorité' },
  { key: 'skills', label: 'Compétences' }, { key: 'sector', label: 'Secteur' },
] as const
export type CriterionKey = (typeof HOME_CRITERIA)[number]['key']
/** Valeur de chaque critère, telle qu'affichée ; '' : rien. */
export type CriterionValues = Record<CriterionKey, string>
export type CriterionEdits = Partial<CriterionValues>

/** Longueur à partir de laquelle un texte est lu par l'IA sans critère reconnu (briefSchema, actions.ts). */
export const BRIEF_MIN = 20

// ---------- Lecture du texte ----------

const AMBIGUOUS = new Set<string>(AMBIGUOUS_TERMS)
// « Recrutement » est une compétence d'un CV ; dans un besoin, c'est le plus souvent celui du recruteur.
const NOT_A_NEED = new Set(['recrutement'])
/** Entrées « Nom|variante » des listes du classement des CV, sans les mots courants (« go », « chef »). */
const seeds = (lists: Partial<Record<string, readonly string[]>>) => Object.values(lists).flatMap(entries => (entries ?? []).map(entry => {
  const variants = entry.split('|').filter(v => !AMBIGUOUS.has(keyOf(v)))
  return { item: entry.split('|')[0].replace(/^=/, ''), variants }
})).filter(s => s.variants.length > 0 && !NOT_A_NEED.has(keyOf(s.item)))
const shortAcronym = (written: string) => written.length <= 2 && written === written.toUpperCase()

const roles = lazy(() => matcherOf(seeds(ROLE_SEED), shortAcronym))
const skills = lazy(() => matcherOf(seeds(SKILL_SEED), shortAcronym))

type Place = { name: string; rank: 0 | 1 | 2 }
const REGION_ALIASES: Record<string, string[]> = { 'île-de-france': ['IDF', 'région parisienne'], 'provence-alpes-côte d\'azur': ['PACA'] }
// Villes qui sont aussi des mots courants (« tours », « gap analysis ») : reconnues seulement avec leur majuscule.
const needsCapital = (city: string) => city.length <= 3 || (AMBIGUOUS_CITIES as readonly string[]).includes(city)
/** Villes, puis régions, puis pays : « Lyon, France » se lit « Lyon ». */
const places = lazy(() => matcherOf<Place>([
  ...[...Object.values(FRANCE_REGIONS), ...Object.values(INTERNATIONAL_LOCATIONS)].flat()
    .map(city => ({ item: { name: titleCase(city), rank: 0 as const }, variants: [needsCapital(city) ? `=${titleCase(city)}` : city] })),
  ...Object.keys(FRANCE_REGIONS).map(region => ({
    item: { name: titleCase(region).replace('D\'a', 'd\'A'), rank: 1 as const }, variants: [region, ...(REGION_ALIASES[region] ?? [])],
  })),
  ...COUNTRY_NAMES.map(entry => ({ item: { name: entry.split('|')[0], rank: 2 as const }, variants: entry.split('|') })),
], () => false))

const levels = lazy(() => matcherOf([
  { item: 'Stage', variants: ['stage', 'stagiaire', 'internship'] },
  { item: 'Alternance', variants: ['alternance', 'alternant', 'alternante', 'apprentissage'] },
  { item: 'Junior', variants: ['junior', 'débutant', 'débutante', 'jeune diplômé', 'jeune diplômée'] },
  { item: 'Confirmé', variants: ['confirmé', 'confirmée', 'confirmés', 'confirmées', 'expérimenté', 'expérimentée'] },
  { item: 'Senior', variants: ['senior', 'seniors'] },
  { item: 'Expert', variants: ['expert', 'experte'] },
  { item: 'Lead', variants: ['lead'] },
], () => false))
const YEARS = /\b(\d{1,2})(?: ?(?:a|-|–) ?(\d{1,2}))? ?\+? ?(?:ans|annees)\b/i

// Intitulé hors du dictionnaire (« Monetary Manager », « Consultant monétique ») : le début du besoin jusqu'au premier
// mot qui n'en fait plus partie, s'il contient un nom de métier.
const ROLE_WORDS = /\b(?:manager|engineer|developer|analyst|architect|officer|designer|specialist|ingenieure?|developpeu(?:r|se)|consultante?|cheff?e?|responsable|direct(?:eur|rice)|technicien(?:ne)?|administrat(?:eur|rice)|analyste|architecte|gestionnaire|chargee?|assistante?|controleu(?:r|se)|audit(?:eur|rice)|specialiste|coordinat(?:eur|rice)|comptable|juriste|commerciale?|conseill(?:er|ere)|tresori(?:er|ere)|redact(?:eur|rice)|format(?:eur|rice))\b/i
// « Pour notre client, nous recherchons un… » : l'intitulé vient après.
const OPENING = /^(?:.{0,80}?\b(?:recherchons|recherche|cherchons|cherche|besoin|profil|poste)\b)?[\s:]*(?:(?:une?|des|de|d'une?|le|la|les) +)?/i
const TITLE_END = /[,;:.!?()|\n•]|\s[-–—]\s|\s(?:a|au|aux|en|avec|pour|chez|sur|dans|base|basee|qui|ayant|et|ou|h\/f|f\/h|cdi|cdd|freelance)(?=\s|$)/i
const TITLE_WORDS_MAX = 6

/** Passages reconnus remplacés par des virgules : ils terminent l'intitulé (« Monetary Manager Paris »). */
function masked(text: string, found: Found<unknown>[]): string {
  let out = text
  for (const f of found) out = `${out.slice(0, f.index)}${','.repeat(f.end - f.index)}${out.slice(f.end)}`
  return out
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const GENERIC = new Set(GENERIC_ROLES.map(keyOf))

/** Intitulé écrit au début du texte sans être au dictionnaire ; '' sinon. `text` et `folded` : mêmes positions. */
function openingTitle(text: string, folded: string): string {
  // Après la formule d'ouverture, sinon dès le premier mot (« Chargé de recherche »).
  for (const from of [OPENING.exec(folded)?.[0].length ?? 0, 0]) {
    const rest = folded.slice(from)
    const title = text.slice(from, from + (TITLE_END.exec(rest)?.index ?? rest.length)).trim()
    if (title.length <= CRITERIA_LIMITS.item && title.split(/\s+/).length <= TITLE_WORDS_MAX && ROLE_WORDS.test(fold(title))) return capital(title)
  }
  return ''
}

const LABELLED: readonly [CriterionKey, RegExp][] = ([
  ['title', 'intitule(?: du poste)?|poste|titre'], ['place', 'lieu(?: de travail| de mission)?|localisation|ville'],
  ['level', 'seniorite|experience|niveau'], ['skills', 'competences(?: cles)?|technologies'], ['sector', 'secteur(?: d\'activite)?'],
] as const).map(([key, words]) => [key, new RegExp(String.raw`^[ \-•*]*(?:${words}) ?: ?(\S.*)$`, 'im')])

const names = <T>(matcher: Matcher<T>, folded: string) => findTerms(folded, matcher).sort(byPosition)
const list = (values: string[]) => [...new Set(values)].slice(0, CRITERIA_LIMITS.items).join(', ')

/** Critères lus dans le texte. Une ligne « Lieu : … » (fiche de poste collée) l'emporte sur les mots reconnus. */
export function readBrief(raw: string): CriterionValues {
  const text = cleanText(raw)
  const folded = fold(text)
  const placesFound = names(places(), folded)
  const rank = Math.min(...placesFound.map(p => p.item.rank))
  const skillsFound = names(skills(), folded)
  const rolesFound = names(roles(), folded)
  const role = rolesFound.find(r => !GENERIC.has(keyOf(r.item))) ?? null
  // Séniorité cherchée hors de l'intitulé : « Tech Lead » est un métier, pas un niveau.
  const levelsFound = names(levels(), role ? masked(folded, [role]) : folded)
  const years = YEARS.exec(folded)
  const values: CriterionValues = {
    title: role ? capital(text.slice(role.index, role.end))
      : openingTitle(text, masked(folded, [...placesFound, ...levelsFound, ...skillsFound.filter(s => s.index > 0)])) || (rolesFound[0]?.item ?? ''),
    place: list(placesFound.filter(p => p.item.rank === rank).map(p => p.item.name)),
    level: levelsFound[0]?.item ?? (years ? `${years[2] ? `${years[1]} à ${years[2]}` : years[1]} ans d'expérience` : ''),
    skills: list(skillsFound.map(s => s.item)),
    sector: sectorsIn(folded).slice(0, 1).map(s => SECTORS[s]).join(''),
  }
  for (const [key, line] of LABELLED) {
    const m = line.exec(folded)
    const at = m ? m.index + m[0].length - m[1].length : 0
    const value = m ? text.slice(at, at + m[1].length).trim() : ''
    if (value && value.length <= CRITERIA_LIMITS.item) values[key] = capital(value)
  }
  return values
}

// ---------- Critères ajoutés ou retirés par le recruteur ----------

/**
 * Valeurs affichées : celle que le recruteur a écrite l'emporte sur celle du texte ; une valeur du texte qu'il a retirée
 * (`removed`) reste masquée tant que le texte n'en donne pas une autre.
 */
export function criterionValues(read: CriterionValues, typed: CriterionEdits, removed: CriterionEdits): CriterionValues {
  return Object.fromEntries(HOME_CRITERIA.map(({ key }) => [key, typed[key] || (removed[key] === read[key] ? '' : read[key])])) as CriterionValues
}

// Une donnée, pas une consigne : les prompts disent à l'IA d'ignorer toute instruction contenue dans le besoin.
const NO_MATTER = 'peu importe'

/**
 * Besoin envoyé à l'IA et gardé dans la conversation : le texte du recruteur, puis les critères qu'il a écrits ou retirés
 * lui-même. Texte trop court pour être lu seul (« Data engineer ») : les critères reconnus y sont tous écrits.
 */
export function briefWithCriteria(text: string, read: CriterionValues, typed: CriterionEdits, removed: CriterionEdits): string {
  const values = criterionValues(read, typed, removed)
  const own = text.trim()
  const lines = HOME_CRITERIA.flatMap(({ key, label }) => {
    if (typed[key] || (values[key] && own.length < BRIEF_MIN)) return [`${label} : ${values[key]}`]
    return read[key] && !values[key] ? [`${label} : ${NO_MATTER}`] : []
  })
  return [own, lines.length > 0 ? `Critères du recruteur :\n${lines.join('\n')}` : ''].filter(Boolean).join('\n\n')
}

/**
 * Pourquoi la recherche ne peut pas partir ; '' : rien n'est encore écrit (bouton grisé, sans message) ; null : elle peut.
 * Un lieu ou un secteur seul ne suffit pas : Apollo renverrait n'importe qui (criteriaProblem).
 */
export function launchProblem(text: string, values: CriterionValues, brief: string): string | null {
  const over = brief.length - CRITERIA_LIMITS.brief
  if (over > 0) return `Texte trop long avec vos critères : retirez ${over} caractère${over > 1 ? 's' : ''}.`
  if (text.trim().length >= BRIEF_MIN || values.title || values.skills) return null
  if (!text.trim() && !values.place && !values.level && !values.sector) return ''
  return `Ajoutez un intitulé ou une compétence, ou décrivez le profil en ${BRIEF_MIN} caractères au moins.`
}

const EMPTIED: Record<CriterionKey, Partial<MbcCriteria>> = {
  title: { titles: [] }, place: { locations: [] }, level: { seniorities: [] }, skills: { skills: [], requiredSkills: [] }, sector: { sectors: [] },
}

/**
 * Critères tirés par l'IA, sans ceux que le recruteur a retirés sur l'accueil (« Lieu : peu importe ») : le texte les cite
 * toujours, et l'IA peut les reprendre. null s'il ne reste ni intitulé ni compétence.
 */
export function withoutRemovedCriteria(criteria: MbcCriteria, brief: string): MbcCriteria | null {
  const lines = new Set(brief.split('\n').map(l => l.trim()))
  const kept = HOME_CRITERIA.filter(c => lines.has(`${c.label} : ${NO_MATTER}`)).reduce((c, { key }) => ({ ...c, ...EMPTIED[key] }), criteria)
  return criteriaProblem(kept) ? null : kept
}
