import { fold, skillKey } from './cv-rag'

// Filtres des routes /api/rag/* (ADR 0082), communs aux CV, aux AO et aux offres : règles pures, testées dans
// rag-filter.test.ts. Un filtre porte le chemin d'un champ de la réponse (« metadata.skills.key »), suivi au besoin d'un
// opérateur (« __gte »). Les champs et leurs types sont déclarés à côté de chaque document (CV_RAG_FIELDS, AO_RAG_FIELDS,
// JOB_RAG_FIELDS) ; le mode d'emploi est dans docs/api-rag.md.
//
// Ils s'appliquent au document renvoyé, déjà nettoyé, jamais aux données d'origine : un filtre ne doit pas permettre de
// vérifier un nom ou une adresse que la réponse ne montre pas.

/**
 * - id : à l'identique (l'appelant sépare les organisations par `organisationId`) ;
 * - text : sans casse ni accents ;
 * - skill : par skillKey (« Power BI » = « PowerBI ») ;
 * - date : « 2019 », « 2019-03 », « 2019-03-15 » ou date et heure, comparées à la précision la moins fine des deux.
 */
export type RagFieldType = 'id' | 'text' | 'skill' | 'number' | 'date' | 'boolean'
/** Champs d'une route : chemin dans le document (listes traversées) → type. */
export type RagFields = Readonly<Record<string, RagFieldType>>

type Scalar = string | number | boolean
type Operator = 'eq' | 'ne' | 'contains' | 'all' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists'

export interface RagFilter {
  /** Nom du paramètre, sans sa valeur : peut être journalisé. */
  name: string
  path: string[]
  type: RagFieldType
  operator: Operator
  /** Valeurs normalisées comme celles du document (readValue). */
  values: Scalar[]
}

const TEXT_OPERATORS: readonly Operator[] = ['eq', 'ne', 'contains', 'all', 'exists']
const ORDER_OPERATORS: readonly Operator[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'exists']
const OPERATORS: Record<RagFieldType, readonly Operator[]> = {
  id: TEXT_OPERATORS, text: TEXT_OPERATORS, skill: TEXT_OPERATORS, number: ORDER_OPERATORS, date: ORDER_OPERATORS, boolean: ['eq', 'ne', 'exists'],
}
/** Opérateurs d'une seule valeur : répétés, ils seraient contradictoires ou redondants. */
const SINGLE_VALUE: ReadonlySet<Operator> = new Set(['gt', 'gte', 'lt', 'lte', 'exists'])
const PAGE_PARAMS: ReadonlySet<string> = new Set(['curseur', 'limite'])
const MAX_VALUES = 50
/** Chaque valeur d'un `__all` relit tout le document : moins nombreuses que les autres, sur toute la demande. */
const MAX_ALL_VALUES = 10
const MAX_VALUE_LENGTH = 200

// ─── Valeurs ───────────────────────────────────────────────────────────────────────────────────────────────────────

const PARTIAL_DATE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/
// Fuseau obligatoire : sans lui, la date dépendrait de celui du serveur.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** Date comparable caractère par caractère : partielle telle quelle, date et heure en UTC ; null si elle n'existe pas. */
function readDate(text: string): string | null {
  if (PARTIAL_DATE.test(text)) {
    const day = text + '-01-01'.slice(text.length - 4)
    const date = new Date(`${day}T00:00:00Z`)
    // « 2026-02-31 » : refusée par Date, ou décalée au mois suivant.
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) ? text : null
  }
  if (!DATE_TIME.test(text)) return null
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Valeur d'un document ou d'un filtre, prête à être comparée ; null : absente, vide ou d'un autre type. */
function readValue(type: RagFieldType, value: unknown): Scalar | null {
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value) ? value : null
  if (type === 'boolean') return typeof value === 'boolean' ? value : null
  if (typeof value !== 'string') return null
  if (type === 'date') return readDate(value)
  if (type === 'id') return value || null
  // Accents isolés retirés avant `fold` : NFD trie leurs suites en temps quadratique, et une offre est un texte non fiable
  // (revue de sécurité du 2026-12-17 : 100 offres piégées figeaient le serveur 11 s).
  const text = value.replace(/\p{M}+/gu, '')
  return (type === 'skill' ? skillKey(text) : fold(text).replace(/\s+/g, ' ').trim()) || null
}

/** Valeur écrite dans l'adresse ; null si elle n'est pas du type du champ. */
function readParam(type: RagFieldType, raw: string): Scalar | null {
  if (type === 'number') return /^-?\d{1,12}(?:\.\d{1,6})?$/.test(raw) ? Number(raw) : null
  if (type === 'boolean') return raw === 'true' ? true : raw === 'false' ? false : null
  return readValue(type, raw)
}

// ─── Lecture des paramètres ────────────────────────────────────────────────────────────────────────────────────────

const EXPECTED: Record<RagFieldType, string> = {
  id: 'un identifiant', text: 'un texte', skill: 'une compétence', number: 'un nombre (ex. 5 ou 5.5)', boolean: 'true ou false',
  date: 'une date : 2026, 2026-12, 2026-12-17 ou 2026-12-17T10:00:00Z',
}
const operatorList = (type: RagFieldType) => OPERATORS[type].map(op => (op === 'eq' ? '= (sans suffixe)' : `__${op}`)).join(', ')

/**
 * Filtres d'une demande : tout paramètre autre que `curseur` et `limite`. Refus au premier défaut : un filtre mal écrit et
 * ignoré rendrait des documents que l'appelant croit filtrés.
 */
export function parseRagFilters(params: URLSearchParams, fields: RagFields): { filters: RagFilter[] } | { error: string } {
  const given = [...params.keys()].filter(name => !PAGE_PARAMS.has(name))
  if (given.length > MAX_VALUES) return { error: `${MAX_VALUES} valeurs de filtre au plus par demande (${given.length} reçues).` }
  const allValues = given.filter(name => name.endsWith('__all')).length
  if (allValues > MAX_ALL_VALUES) return { error: `${MAX_ALL_VALUES} valeurs « __all » au plus par demande (${allValues} reçues).` }

  const filters: RagFilter[] = []
  for (const name of new Set(given)) {
    const shown = `« ${name.slice(0, 80)} »`
    const at = name.lastIndexOf('__')
    const field = at > 0 ? name.slice(0, at) : name
    const suffix = at > 0 ? name.slice(at + 2) : 'eq'
    if (!Object.hasOwn(fields, field)) {
      return { error: `filtre inconnu : ${shown}. Un filtre est le chemin d'un champ de la réponse : ${Object.keys(fields).join(', ')}.` }
    }
    const type = fields[field]
    const operator = OPERATORS[type].find(op => op === suffix)
    if (!operator) return { error: `opérateur inconnu pour ce champ : ${shown}. Acceptés : ${operatorList(type)}.` }
    const raw = params.getAll(name)
    if (raw.length > 1 && SINGLE_VALUE.has(operator)) return { error: `filtre ${shown} donné plusieurs fois : une seule valeur avec cet opérateur.` }

    const valueType = operator === 'exists' ? 'boolean' : type
    const values: Scalar[] = []
    for (const text of raw) {
      if (text.length > MAX_VALUE_LENGTH) return { error: `valeur trop longue pour ${shown} : ${MAX_VALUE_LENGTH} caractères au plus.` }
      // Dans une adresse, « + » veut dire espace : « C++ » non encodé chercherait « C ».
      if (text && text !== text.trim()) return { error: `espace au début ou à la fin de la valeur de ${shown} ; un « + » s'écrit %2B dans une adresse (C%2B%2B).` }
      const value = readParam(valueType, text)
      if (value === null) return { error: `valeur invalide pour ${shown} : ${EXPECTED[valueType]} attendu${text ? '' : ', reçu vide (champ non renseigné : __exists=false)'}.` }
      if (!values.includes(value)) values.push(value)
    }
    filters.push({ name, path: field.split('.'), type, operator, values })
  }
  return { filters }
}

/** Filtres d'une demande pour le journal : les noms seulement, une valeur peut être le nom d'une personne. */
export const filtersForLog = (filters: RagFilter[]) => (filters.length ? ` · filtres : ${filters.map(f => f.name).join(' ')}` : '')

// ─── Comparaison ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Négatif, nul ou positif, comme pour un tri. Deux dates : sur la longueur de la plus courte (2023 et 2023-03 : égales). */
function compare(type: RagFieldType, a: Scalar, b: Scalar): number {
  if (typeof a === 'string' && typeof b === 'string' && type === 'date') {
    const length = Math.min(a.length, b.length)
    return compare('text', a.slice(0, length), b.slice(0, length))
  }
  return a === b ? 0 : a < b ? -1 : 1
}

/** Une valeur du document remplit-elle la condition ? Une valeur absente n'en remplit aucune. */
function holdsValue(filter: RagFilter, raw: unknown): boolean {
  const value = readValue(filter.type, raw)
  if (value === null) return false
  const against = (test: (order: number) => boolean) => filter.values.some(v => test(compare(filter.type, value, v)))
  switch (filter.operator) {
    case 'contains': return filter.values.some(v => String(value).includes(String(v)))
    case 'gt': return against(order => order > 0)
    case 'gte': return against(order => order >= 0)
    case 'lt': return against(order => order < 0)
    case 'lte': return against(order => order <= 0)
    case 'exists': return true
    default: return against(order => order === 0)
  }
}

/** Les conditions sont-elles toutes remplies sous ce nœud ? Dans une liste : par un même élément. */
function holds(node: unknown, filters: RagFilter[], depth = 0): boolean {
  if (Array.isArray(node)) return node.some(item => holds(item, filters, depth))
  const keys = new Set(filters.map(f => f.path[depth]))
  return [...keys].every(key => {
    const under = filters.filter(f => f.path[depth] === key)
    // Bout du chemin : la valeur elle-même.
    if (key === undefined) return under.every(f => holdsValue(f, node))
    return node !== null && typeof node === 'object' && holds((node as Record<string, unknown>)[key], under, depth + 1)
  })
}

const isNegative = (f: RagFilter) => f.operator === 'ne' || (f.operator === 'exists' && f.values[0] === false)

/**
 * Le document remplit-il tous les filtres ?
 * - Conditions sur une même liste : remplies par le même élément (24 mois de Python, pas d'une autre compétence).
 * - `__all` : chaque valeur est trouvée, avec ces mêmes conditions.
 * - `__ne` et `__exists=false` : sur la liste entière, quelles que soient les autres conditions (« aucune compétence Java »).
 */
export function matchesRagFilters(document: object, filters: RagFilter[]): boolean {
  const refused = filters.filter(isNegative).some(f => holds(document, [{ ...f, operator: f.operator === 'ne' ? 'eq' : 'exists' }]))
  if (refused) return false
  const every = filters.filter(f => f.operator === 'all')
  const others = filters.filter(f => f.operator !== 'all' && !isNegative(f))
  if (every.length === 0) return holds(document, others)
  return every.every(f => f.values.every(value => holds(document, [...others, { ...f, operator: 'eq', values: [value] }])))
}

// ─── Page filtrée ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Lots lus au plus par demande filtrée. La plupart des champs (CV) sont dans un bloc JSON qu'Appwrite ne sait pas
 * filtrer : les documents sont lus puis filtrés. Sans relecture, un filtre rare rendrait une suite de pages vides ; sans
 * borne, une demande lirait toute la base.
 */
export const RAG_FILTER_BATCHES = 10

export interface RagBatch<T> {
  documents: T[]
  /** Dernier identifiant lu (interne) ; null : fin du parcours. */
  nextId: string | null
}

/**
 * Une page de `limit` documents au plus. Sans filtre : un seul lot. Avec des filtres : des lots successifs, jusqu'à une
 * page pleine, la fin du parcours ou RAG_FILTER_BATCHES. Un lot qui ferait dépasser `limit` est laissé à la page
 * suivante : aucun document n'est perdu ni rendu deux fois. La page peut rester incomplète, même vide, avant la fin.
 */
export async function readMatchingPage<T extends object, B extends RagBatch<T>>(
  read: (cursor: string | null) => Promise<B & RagBatch<T>>,
  { cursor, limit, filters }: { cursor: string | null; limit: number; filters: RagFilter[] },
): Promise<RagBatch<T> & { batches: B[] }> {
  const documents: T[] = []
  const batches: B[] = []
  let nextId = cursor
  for (let n = 0; n < (filters.length ? RAG_FILTER_BATCHES : 1); n++) {
    const batch = await read(nextId)
    const kept = batch.documents.filter(d => matchesRagFilters(d, filters))
    if (documents.length + kept.length > limit) break
    documents.push(...kept)
    batches.push(batch)
    nextId = batch.nextId
    if (nextId === null || documents.length === limit) break
  }
  return { documents, nextId, batches }
}
