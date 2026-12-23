import { createCipheriv, createDecipheriv, createHash, createHmac } from 'node:crypto'
import { replaceNames, words } from '@/lib/ao/name-match'
import { CLASSIFICATION_VERSION, EDUCATION_LEVELS, JOB_FAMILIES, LANGUAGE_LEVELS, SECTORS, type CvClassification } from '@/lib/cv-classification'
import { cvTextForScoring } from '@/lib/match-scoring'
import type { ZoneUrls } from '@mbc/core/zones'
import type { RagFields } from './rag-filter'
import { cvLinkUrl } from './rag-links'

// CV exposés à un système de matching par recherche sémantique (RAG), ADR 0069 : règles pures, testées dans
// cv-rag.test.ts. Un document par CV = la classification (ADR 0044) jointe aux expériences du profil extrait du CV
// (`cvProfileJson`), découpé en textes prêts à être vectorisés (un profil, une expérience par texte). Décisions de
// l'utilisateur du 2026-12-09 : aucune identité (ni nom, ni e-mail, ni téléphone, ni lien), employeurs et clients gardés ; les vecteurs sont calculés par le système qui lit l'API. Périmètre élargi le 2026-12-11
// (avant : base candidats et vivier de la plateforme) : base candidats et **tous les viviers**, chaque CV du vivier avec
// son organisation (`organisationId`), pour que le lecteur ne montre à une organisation que les siens. Depuis le
// 2026-12-23, `id` est l'identifiant du CV dans MBC, et `url` ouvre son fichier à qui en a le droit (rag-links.ts).

/**
 * Version du format renvoyé : à changer quand un champ change de sens ou disparaît (le lecteur réindexe tout). 2 depuis
 * le 2026-12-11 : un CV `vivier` n'est plus forcément celui de la plateforme, il est réservé à son `organisationId`. 3
 * depuis le 2026-12-23 : `id` est l'identifiant du CV dans MBC (avant : « cv » et 32 caractères dérivés d'une clé).
 */
export const RAG_FORMAT_VERSION = 3

export type RagKind = 'candidate' | 'vivier'

export interface RagSource {
  /** Identifiant de la classification (« cl… ») : interne, jamais renvoyé. */
  id: string
  /** Identifiant du CV dans MBC : profil du candidat (`users`) ou CV du vivier (`vivier_cvs`). Renvoyé (`id`). */
  sourceId: string
  kind: RagKind
  model: string
  /** Version du CV pour laquelle la classification a été faite. */
  storedSourceKey: string
  /** null : données de la classification illisibles. */
  classification: CvClassification | null
  /** La plus récente des dates de modification de la classification et de sa source. */
  updatedAt: string
  /** null : la source (compte candidat, CV du vivier) n'existe plus. */
  source: {
    /** Rôle du compte (candidat) ; absent pour un CV du vivier. */
    role?: string
    /**
     * Candidat inscrit lui-même : son compte de connexion existe, est bien celui du profil et a un mot de passe. Un
     * profil créé par « Ajouter dans le funnel » depuis le vivier d'une organisation (matching-actions.ts) a un compte
     * sans mot de passe et une copie du CV de cette organisation : ce n'est pas un candidat de la base. Sans objet pour
     * un CV du vivier.
     */
    registered: boolean
    /** Organisation du CV du vivier (« admin » : la plateforme) ; vide pour un candidat. */
    tenantId: string
    /** Fichier du CV enregistré ; faux pour un profil sans fichier (pas de lien à donner). */
    hasFile: boolean
    optedOut: boolean
    /** Candidat : null = non renseigné (en recherche, comme la CV Thèque). Sans objet pour un CV du vivier. */
    openToWork: boolean | null
    /** Version actuelle du CV (sourceKeyOf) ; null s'il n'a plus rien à classer. */
    currentSourceKey: string | null
    profileJson: string
    /** Noms connus de la personne, retirés des textes même s'ils figurent dans une mission ou un employeur. */
    names: string[]
  } | null
}

export type RagExclusion =
  | 'unreadable' | 'source_missing' | 'no_organisation' | 'not_candidate' | 'not_registered' | 'no_name' | 'opted_out'
  | 'classified_by_rules' | 'stale' | 'empty'

/** Raisons qui signalent une donnée en défaut (et non un choix) : journalisées avec l'identifiant de la classification. */
export const RAG_ANOMALIES: ReadonlySet<RagExclusion> = new Set(['unreadable', 'source_missing', 'empty'])

/**
 * Raison pour laquelle un CV n'est pas exposé ; null s'il l'est. Exposés : les CV de tous les viviers (plateforme et
 * organisations clientes), sauf un CV sans organisation, que personne ne voit dans MBC. Écartés aussi : les comptes qui
 * ne sont pas candidats (profils de chasseurs), les profils candidats que la personne n'a pas créés elle-même (copies
 * d'un CV de vivier, exposé lui-même), les CV dont aucun nom n'est connu (rien ne serait retiré de leurs textes : CV
 * du vivier dont le profil n'a pas encore été extrait), les candidats qui refusent d'être contactés, les
 * classifications par les règles (sans IA, à refaire) ou faites pour un CV remplacé depuis.
 */
export function ragExclusion(s: RagSource): RagExclusion | null {
  if (!s.classification) return 'unreadable'
  if (!s.source) return 'source_missing'
  if (s.kind === 'vivier') {
    if (!s.source.tenantId) return 'no_organisation'
  } else {
    if (s.source.role !== 'candidate') return 'not_candidate'
    if (!s.source.registered) return 'not_registered'
  }
  // Sans nom connu, buildCvRagDocument ne retire aucun nom (ni celui de la société d'un indépendant) : jamais servi.
  if (!s.source.names.some(name => words(name).length > 0)) return 'no_name'
  if (s.source.optedOut) return 'opted_out'
  if (s.model.startsWith('rules-')) return 'classified_by_rules'
  if (!s.source.currentSourceKey || s.source.currentSourceKey !== s.storedSourceKey) return 'stale'
  const c = s.classification
  if (c.roles.length === 0 && c.skills.length === 0 && !c.summary.trim()) return 'empty'
  return null
}

// ─── Curseur ───────────────────────────────────────────────────────────────────────────────────────────────────────

// Le curseur désigne une classification (« cl… »), identifiant interne que l'API ne montre pas : chiffré avec une clé
// propre à MBC (`RAG_ID_KEY`). L'identifiant d'un CV, lui, est depuis le 2026-12-23 celui de son document dans MBC, comme
// pour les AO et les offres (décision de l'utilisateur, addendum de l'ADR 0069 ; avant : dérivé de cette clé).

const subKey = (secret: string, purpose: string) => createHmac('sha256', secret).update(`mbc-rag:${purpose}`).digest()

const CLASSIFICATION_ID = /^cl[0-9a-f]{34}$/

/** Curseur opaque : la classification chiffrée (AES-256-GCM, vecteur tiré de la classification : même entrée, même curseur). */
export function encodeRagCursor(classificationId: string, secret: string): string {
  const key = subKey(secret, 'cursor')
  const iv = createHmac('sha256', key).update(classificationId).digest().subarray(0, 12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(classificationId, 'utf8'), cipher.final()])
  return Buffer.concat([iv, data, cipher.getAuthTag()]).toString('base64url')
}

/** Classification d'un curseur ; null s'il a été modifié, vient d'une autre clé ou n'en est pas un. */
export function decodeRagCursor(token: string, secret: string): string | null {
  if (!/^[A-Za-z0-9_-]{40,200}$/.test(token)) return null
  const raw = Buffer.from(token, 'base64url')
  if (raw.length <= 28) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', subKey(secret, 'cursor'), raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(raw.length - 16))
    const id = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8')
    return CLASSIFICATION_ID.test(id) ? id : null
  } catch {
    return null // étiquette d'authentification fausse : curseur modifié ou chiffré avec une autre clé
  }
}

// ─── Périodes ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ParsedPeriod {
  /** « 2019-03 », ou « 2019 » quand le mois n'est pas écrit. */
  start: string | null
  /** Idem ; null pour un poste en cours. */
  end: string | null
  ongoing: boolean
  /** Mois du début à la fin (aujourd'hui pour un poste en cours), bornes comprises ; null quand la période ne le dit pas. */
  months: number | null
  /** Vrai quand un mois manquait : l'année compte alors depuis son milieu (juillet). */
  approximate: boolean
}

/** Texte sans casse ni accents. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Testés dans l'ordre : « mar » avant « ma[iy] », « juin » avant « juil ».
const MONTHS: [RegExp, number][] = [
  [/^jan/, 1], [/^fe[vb]/, 2], [/^mar/, 3], [/^a[vp]r/, 4], [/^ma[iy]/, 5], [/^jui?n/, 6],
  [/^jui?l/, 7], [/^a(?:ou|ug)/, 8], [/^sep/, 9], [/^oct/, 10], [/^nov/, 11], [/^dec/, 12],
]
const MONTH_WORDS = [
  'janvier|january|janv|jan', 'fevrier|february|fevr|fev|feb', 'mars|march|mar', 'avril|april|avr|apr', 'mai|may',
  'juin|june|jun', 'juillet|july|juil|jul', 'aout|august|aug', 'septembre|september|sept|sep', 'octobre|october|oct',
  'novembre|november|nov', 'decembre|december|dec',
].join('|')
// Une date à la fois, de gauche à droite : « 2021-04 » / « 2021/04 », « 03/2019 », « mars 2019 », puis une année seule.
// Pas de quantificateur imbriqué : temps linéaire sur un texte venu d'un CV.
const DATE = new RegExp(
  `\\b((?:19|20)\\d{2})[-/.](0[1-9]|1[0-2])\\b|\\b(0?[1-9]|1[0-2])(?:\\s?[/.]\\s?|-)((?:19|20)\\d{2})\\b|\\b(${MONTH_WORDS})\\.?\\s+((?:19|20)\\d{2})\\b|\\b((?:19|20)\\d{2})\\b`,
  'g',
)
const ONGOING = /\b(?:depuis|aujourd|present|actuel|en cours|en poste|a ce jour|maintenant|current|today|ongoing|to date|since|now\b)/

interface DatePoint { year: number; month: number | null }

const monthOf = (word: string) => MONTHS.find(([re]) => re.test(word))?.[1] ?? null
const label = (d: DatePoint) => (d.month ? `${d.year}-${String(d.month).padStart(2, '0')}` : String(d.year))
/** Rang du mois ; un mois inconnu compte au milieu de l'année. */
const rank = (d: DatePoint) => d.year * 12 + (d.month ?? 7)

/** Période d'une expérience, texte libre du CV (« 03/2019 - 06/2022 », « Depuis 2023 », « Since January 2020 »). */
export function parsePeriod(text: string, now: Date): ParsedPeriod {
  const folded = fold(text.slice(0, 120))
  const dates: DatePoint[] = []
  for (const m of folded.matchAll(DATE)) {
    if (m[1]) dates.push({ year: Number(m[1]), month: Number(m[2]) })
    else if (m[4]) dates.push({ year: Number(m[4]), month: Number(m[3]) })
    else if (m[6]) dates.push({ year: Number(m[6]), month: monthOf(m[5]) })
    else if (m[7]) dates.push({ year: Number(m[7]), month: null })
  }
  if (dates.length === 0) return { start: null, end: null, ongoing: false, months: null, approximate: false }
  const ongoing = ONGOING.test(folded) && dates.length === 1
  if (ongoing) {
    const first = dates[0]
    const today = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1
    // Début dans l'année en cours sans mois (compté en juillet) : jamais après aujourd'hui, jamais permuté.
    return { start: label(first), end: null, ongoing, months: today - Math.min(rank(first), today) + 1, approximate: first.month === null }
  }
  let first = dates[0]
  let last = dates[dates.length - 1]
  if (rank(last) < rank(first)) [first, last] = [last, first]
  // Une seule date, poste terminé (« 2018 », « 03/2018 ») : la durée n'est pas écrite.
  return {
    start: label(first),
    end: label(last),
    ongoing,
    months: dates.length === 1 ? null : rank(last) - rank(first) + 1,
    approximate: first.month === null || last.month === null,
  }
}

// ─── Compétences ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Mots d'un libellé, « + », « # » et « & » gardés (« C++ », « C# », « R&D ») ; points, barres, tirets et espaces séparent. */
const skillWords = (text: string) => fold(text).match(/[\p{L}\p{N}+#&]+/gu) ?? []

/** Clé d'une compétence, la même pour ses écritures courantes : « Power BI » / « PowerBI », « Node.js » / « NodeJS ». */
export const skillKey = (labelText: string) => skillWords(labelText).join('')

/** Libellés sans doublon de clé, le premier gardé (« Power BI » et « PowerBI » dans la même classification). */
function uniqueSkills(labels: string[]): string[] {
  const seen = new Set<string>()
  return labels.filter(l => {
    const key = skillKey(l)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Compétences (libellés, dans leur ordre) citées en mots entiers dans un texte : « Java » n'est pas dans « JavaScript ». */
export function skillsInText(skills: string[], text: string): string[] {
  const longest = Math.min(10, Math.max(1, ...skills.map(s => skillWords(s).length)))
  const ws = skillWords(text)
  const present = new Set<string>()
  for (let i = 0; i < ws.length; i++) {
    let key = ''
    for (let n = 0; n < longest && i + n < ws.length; n++) present.add(key += ws[i + n])
  }
  return skills.filter(s => {
    const key = skillKey(s)
    return key !== '' && present.has(key)
  })
}

// ─── Classification enregistrée ────────────────────────────────────────────────────────────────────────────────────

const strings = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : [])

/**
 * Classification enregistrée (`cv_classifications.data`). null — le CV est alors écarté comme illisible et journalisé —
 * si ce n'est pas un objet JSON, si elle vient d'une version des consignes plus récente que ce code, ou si un champ
 * principal (métiers, compétences, résumé) a changé de forme : le vider ferait disparaître le CV, ou ses compétences,
 * sans un mot (revue du 2026-12-09). Les autres champs absents ou d'un autre type deviennent vides.
 */
export function readClassification(data: unknown): CvClassification | null {
  let raw: unknown
  try { raw = JSON.parse(String(data ?? '')) } catch { return null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  if ((num(r.version) ?? 0) > CLASSIFICATION_VERSION) return null
  if (('roles' in r && !Array.isArray(r.roles)) || ('skills' in r && !Array.isArray(r.skills)) || ('summary' in r && typeof r.summary !== 'string')) return null
  const family = text(r.jobFamily)
  const oneOf = <T extends string>(values: readonly T[], v: unknown, fallback: T): T => (values.includes(v as T) ? v as T : fallback)
  return {
    version: num(r.version) ?? 0,
    roles: strings(r.roles, 10),
    jobFamily: (family in JOB_FAMILIES ? family : 'autre') as CvClassification['jobFamily'],
    yearsOfExperience: num(r.yearsOfExperience),
    seniority: (['junior', 'confirme', 'senior', 'expert'] as const).find(level => level === r.seniority) ?? null,
    skills: strings(r.skills, 60),
    sectors: strings(r.sectors, 10).filter((k): k is CvClassification['sectors'][number] => k in SECTORS),
    clients: strings(r.clients, 20),
    languages: (Array.isArray(r.languages) ? r.languages : []).flatMap((l: unknown) => {
      const o = l && typeof l === 'object' ? l as Record<string, unknown> : {}
      return typeof o.name === 'string' && o.name ? [{ name: o.name, level: oneOf(LANGUAGE_LEVELS, o.level, 'non_precise') }] : []
    }).slice(0, 10),
    city: text(r.city),
    country: text(r.country),
    dailyRate: num(r.dailyRate),
    availability: text(r.availability),
    educationLevel: oneOf(EDUCATION_LEVELS, r.educationLevel, 'non_precise'),
    certifications: strings(r.certifications, 20),
    summary: text(r.summary),
  }
}

// ─── Document ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface StoredExperience { title?: unknown; company?: unknown; period?: unknown; missions?: unknown }

export interface RagSkill {
  label: string
  key: string
  /** Mois des expériences terminées qui la citent, chevauchements comptés une fois ; null si aucune ne la cite. */
  months: number | null
  /** Fin la plus récente de ces expériences ; null si elle sert dans un poste en cours ou n'est citée nulle part. */
  lastUsed: string | null
  ongoing: boolean
  /** Début du plus ancien poste en cours qui la cite : la durée en cours se compte depuis là, par le lecteur. */
  ongoingSince: string | null
}

export interface CvRagChunk {
  /** `<document>:profil` ou `<document>:experience:<rang>` (1 = la plus récente). */
  id: string
  type: 'profile' | 'experience'
  text: string
  /** Empreinte du texte et de ses métadonnées : à revectoriser quand elle change. */
  hash: string
  metadata: Record<string, unknown>
}

export interface CvRagDocument {
  /** Identifiant du CV dans MBC (selon `kind` : profil du candidat ou CV du vivier) ; le même quand le CV est remplacé. */
  id: string
  kind: RagKind
  updatedAt: string
  /** Lien protégé vers le fichier du CV (session MBC et droits vérifiés à l'ouverture) ; null sans fichier. */
  url: string | null
  /** Empreinte du document entier (métadonnées comprises) : quand elle change, relire ses métadonnées et ses textes. */
  hash: string
  metadata: {
    roles: string[]
    jobFamily: string
    jobFamilyLabel: string
    seniority: string | null
    yearsOfExperience: number | null
    sectors: { key: string; label: string }[]
    skills: RagSkill[]
    /** Entreprises clientes et employeurs cités par le CV (champ `clients` de la classification). */
    clients: string[]
    certifications: string[]
    languages: { name: string; level: string }[]
    educationLevel: string
    city: string
    country: string
    dailyRate: number | null
    availability: string
    /** Candidat : faux s'il a dit ne pas chercher ; null pour un CV du vivier (inconnu). */
    openToWork: boolean | null
    /**
     * Organisation dont le vivier contient le CV (« admin » : la plateforme), à qui seule le lecteur le montre ; null pour
     * un candidat de la base (inscrit lui-même, proposé à toutes).
     */
    organisationId: string | null
    experienceCount: number
  }
  chunks: CvRagChunk[]
}

/**
 * Filtres de GET /api/rag/cvs : chaque champ de CvRagDocument, par son chemin (rag-filter.ts, docs/api-rag.md). Un champ
 * ajouté au document s'ajoute ici : rag-filter.test.ts échoue sinon.
 */
export const CV_RAG_FIELDS: RagFields = {
  id: 'id', kind: 'text', updatedAt: 'date', url: 'id', hash: 'id',
  'metadata.roles': 'text', 'metadata.jobFamily': 'text', 'metadata.jobFamilyLabel': 'text', 'metadata.seniority': 'text',
  'metadata.yearsOfExperience': 'number', 'metadata.sectors.key': 'text', 'metadata.sectors.label': 'text',
  'metadata.skills.label': 'skill', 'metadata.skills.key': 'skill', 'metadata.skills.months': 'number',
  'metadata.skills.lastUsed': 'date', 'metadata.skills.ongoing': 'boolean', 'metadata.skills.ongoingSince': 'date',
  'metadata.clients': 'text', 'metadata.certifications': 'text', 'metadata.languages.name': 'text', 'metadata.languages.level': 'text',
  'metadata.educationLevel': 'text', 'metadata.city': 'text', 'metadata.country': 'text', 'metadata.dailyRate': 'number',
  'metadata.availability': 'text', 'metadata.openToWork': 'boolean', 'metadata.organisationId': 'id', 'metadata.experienceCount': 'number',
  'chunks.id': 'id', 'chunks.type': 'text', 'chunks.text': 'text', 'chunks.hash': 'id',
  // Texte « profile ».
  'chunks.metadata.jobFamily': 'text', 'chunks.metadata.seniority': 'text', 'chunks.metadata.sectors': 'text',
  // Les deux : clés de compétences du profil, libellés de l'expérience.
  'chunks.metadata.skills': 'skill',
  // Textes « experience ».
  'chunks.metadata.title': 'text', 'chunks.metadata.company': 'text', 'chunks.metadata.start': 'date', 'chunks.metadata.end': 'date',
  'chunks.metadata.ongoing': 'boolean', 'chunks.metadata.months': 'number', 'chunks.metadata.approximate': 'boolean',
}

const MAX_EXPERIENCES = 25
const MAX_MISSIONS = 6
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)

function storedExperiences(profileJson: string): { title: string; company: string; period: string; missions: string[] }[] {
  let parsed: unknown
  try { parsed = JSON.parse(profileJson || '{}') } catch { return [] } // profil abîmé : journalisé par cv-rag-store.ts
  const list = parsed && typeof parsed === 'object' ? (parsed as { experiences?: unknown }).experiences : null
  if (!Array.isArray(list)) return []
  return list.slice(0, MAX_EXPERIENCES).flatMap((raw: StoredExperience) => {
    if (!raw || typeof raw !== 'object') return []
    const title = str(raw.title, 120)
    const missions = Array.isArray(raw.missions) ? raw.missions.slice(0, MAX_MISSIONS).map(m => str(m, 500)).filter(Boolean) : []
    return title || missions.length ? [{ title, company: str(raw.company, 120), period: str(raw.period, 80), missions }] : []
  })
}

/**
 * Noms à retirer : le nom complet dans les deux ordres, et chaque mot d'au moins `minLetters` lettres. Dans les phrases
 * (missions, résumé), 4 : « Le », « Li » retireraient des mots ordinaires. Dans les champs courts (poste, employeur,
 * clients), 2 : une entreprise au nom de la personne (« Roy Conseil ») ne doit pas la désigner.
 */
function namesToRemove(names: string[], minLetters: number): string[][] {
  const out: string[][] = []
  for (const name of names) {
    const ws = words(name)
    if (ws.length === 0) continue
    out.push(ws, [...ws].reverse())
    for (const w of ws) if (w.length >= minLetters) out.push([w])
  }
  return out.sort((a, b) => b.length - a.length)
}

// Liens sans « http » ni « www » qui désignent une personne (« malt.fr/profile/x », « prenom.github.io ») : un domaine
// suivi d'un chemin, parmi des extensions courantes (pas « js », « net » : « Node.js/React », « ASP.NET/C# »), ou un
// hébergeur de pages personnelles. En plus des liens de cvTextForScoring, pour l'API seulement.
// Ancrée au début d'un nom de domaine (temps linéaire ; revue de sécurité du 2026-12-09). Aussi pour les AO et les offres.
export const PERSONAL_LINK = /(?<![a-z0-9.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|fr|io|dev|me|eu|org|app|co|xyz|info|be|ch|ca|uk|de|page|site|tech|pro)\/\S*|(?<![a-z0-9.-])[a-z0-9-]+\.(?:github\.io|gitlab\.io|netlify\.app|vercel\.app|notion\.site)\b\S*/gi

/** Mois couverts par des intervalles (rangs de mois, bornes comprises) : deux missions qui se chevauchent comptent une fois. */
function mergedMonths(intervals: [number, number][]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0])
  let total = 0
  let current: [number, number] | null = null
  for (const [from, to] of sorted) {
    if (current && from <= current[1] + 1) current[1] = Math.max(current[1], to)
    else {
      if (current) total += current[1] - current[0] + 1
      current = [from, to]
    }
  }
  return current ? total + current[1] - current[0] + 1 : total
}

/** Rang du mois d'une date « 2019-03 » ou « 2019 » (milieu de l'année), comme dans parsePeriod. */
function rankOf(dateLabel: string): number {
  const [y, m] = dateLabel.split('-').map(Number)
  return y * 12 + (m || 7)
}

/**
 * Document d'un CV exposé (ragExclusion nul) : profil et expériences en textes à vectoriser, sans identité. Le résultat
 * ne dépend que des données : la durée d'un poste en cours n'y figure pas (elle changerait chaque mois, et avec elle les
 * empreintes) ; le lecteur la calcule depuis le début (`start`, `ongoingSince`).
 */
export function buildCvRagDocument(s: RagSource, { now, urls }: { now: Date; urls: ZoneUrls }): CvRagDocument {
  if (!s.classification || !s.source) throw new Error('buildCvRagDocument : CV non exposable (voir ragExclusion)')
  const c = s.classification
  const id = s.sourceId
  const url = s.source.hasFile ? cvLinkUrl(s.kind, id, urls) : null
  const longNames = namesToRemove(s.source.names, 4)
  const shortNames = namesToRemove(s.source.names, 2)
  // E-mails, téléphones et liens masqués, puis les noms connus : rien qui désigne la personne.
  const masked = (text: string) => cvTextForScoring(text).replace(PERSONAL_LINK, '‹lien masqué›')
  const clean = (text: string) => replaceNames(masked(text), longNames, '[nom]')
  const cleanShort = (text: string) => replaceNames(masked(text), shortNames, '[nom]')

  const skillLabels = uniqueSkills(c.skills.map(clean))
  const experiences = storedExperiences(s.source.profileJson).map(e => {
    const title = cleanShort(e.title)
    const missions = e.missions.map(clean)
    return {
      title, company: cleanShort(e.company), periodText: clean(e.period), period: parsePeriod(e.period, now), missions,
      skills: skillsInText(skillLabels, [title, ...missions].join(' \n ')),
    }
  })

  const skills: RagSkill[] = skillLabels.map(labelText => {
    const citing = experiences.filter(e => e.skills.includes(labelText))
    const done = citing.filter(e => !e.period.ongoing)
    const current = citing.filter(e => e.period.ongoing && e.period.start)
    const intervals = done.flatMap(({ period: p }) =>
      p.start && p.months !== null ? [[rankOf(p.start), rankOf(p.start) + p.months - 1] as [number, number]] : [])
    const ends = done.flatMap(e => (e.period.end ? [e.period.end] : []))
    const starts = current.map(e => e.period.start as string)
    return {
      label: labelText,
      key: skillKey(labelText),
      months: intervals.length ? mergedMonths(intervals) : null,
      lastUsed: current.length || ends.length === 0 ? null : ends.reduce((a, b) => (rankOf(b) > rankOf(a) ? b : a)),
      ongoing: citing.some(e => e.period.ongoing),
      ongoingSince: starts.length ? starts.reduce((a, b) => (rankOf(b) < rankOf(a) ? b : a)) : null,
    }
  })

  const sectors = c.sectors.map(key => ({ key, label: SECTORS[key] ?? key }))
  const familyLabel = JOB_FAMILIES[c.jobFamily] ?? c.jobFamily
  const languages = c.languages.map(l => ({ name: clean(l.name), level: l.level }))
  const metadata: CvRagDocument['metadata'] = {
    roles: c.roles.map(cleanShort),
    jobFamily: c.jobFamily,
    jobFamilyLabel: familyLabel,
    seniority: c.seniority,
    yearsOfExperience: c.yearsOfExperience,
    sectors,
    skills,
    clients: c.clients.map(cleanShort),
    certifications: c.certifications.map(clean),
    languages,
    educationLevel: c.educationLevel,
    city: clean(c.city),
    country: clean(c.country),
    dailyRate: c.dailyRate,
    availability: clean(c.availability),
    openToWork: s.kind === 'vivier' ? null : s.source.openToWork !== false,
    organisationId: s.kind === 'vivier' ? s.source.tenantId : null,
    experienceCount: experiences.length,
  }

  const parts = (entries: [string, string][]) => entries.filter(([, v]) => v).map(([k, v]) => `${k} : ${v}.`).join(' ')
  const profileText = parts([
    ['Profil', metadata.roles.join(' / ')],
    ['Famille de métiers', familyLabel],
    ['Séniorité', c.seniority ? `${c.seniority}${c.yearsOfExperience !== null ? ` (${c.yearsOfExperience} ans d'expérience)` : ''}` : ''],
    ['Secteurs', sectors.map(x => x.label).join(', ')],
    ['Compétences', skillLabels.join(', ')],
    ['Certifications', metadata.certifications.join(', ')],
    ['Langues', languages.map(l => (l.level === 'non_precise' ? l.name : `${l.name} (${l.level})`)).join(', ')],
    ['Niveau d\'études', c.educationLevel === 'non_precise' ? '' : c.educationLevel],
    ['Localisation', [metadata.city, metadata.country].filter(Boolean).join(', ')],
    ['Résumé', clean(c.summary).replace(/\.$/, '')],
  ])
  const profileMeta = { jobFamily: c.jobFamily, seniority: c.seniority, sectors: c.sectors, skills: skills.map(x => x.key) }
  const chunks: CvRagChunk[] = [{
    id: `${id}:profil`, type: 'profile', text: profileText, hash: hashOf({ profileText, profileMeta }), metadata: profileMeta,
  }]
  experiences.forEach((e, i) => {
    const months = e.period.ongoing ? null : e.period.months
    const heading = `Expérience : ${e.title || 'Poste'}${e.company ? ` chez ${e.company}` : ''}`
    const when = [e.periodText, e.period.ongoing ? 'en cours' : months !== null ? `${months} mois` : ''].filter(Boolean).join(', ')
    const text = [
      `${heading}${when ? ` (${when})` : ''}.`,
      e.missions.length ? `Missions : ${e.missions.join(' ; ')}.` : '',
      e.skills.length ? `Compétences : ${e.skills.join(', ')}.` : '',
    ].filter(Boolean).join(' ')
    const meta = {
      title: e.title, company: e.company, start: e.period.start, end: e.period.end, ongoing: e.period.ongoing,
      months, approximate: e.period.approximate, skills: e.skills,
    }
    chunks.push({ id: `${id}:experience:${i + 1}`, type: 'experience', text, hash: hashOf({ text, meta }), metadata: meta })
  })

  return {
    id,
    kind: s.kind,
    updatedAt: s.updatedAt,
    url,
    hash: hashOf({ v: RAG_FORMAT_VERSION, url, metadata, chunks: chunks.map(x => [x.id, x.hash]) }),
    metadata,
    chunks,
  }
}

// ─── Pages de l'API ────────────────────────────────────────────────────────────────────────────────────────────────

export const RAG_PAGE_DEFAULT = 50
export const RAG_PAGE_MAX = 100

/**
 * Paramètres d'une page : `curseur` (le `nextCursor` de la page précédente, opaque) et `limite` (1 à 100, 50 par
 * défaut). Le curseur rendu est la classification qu'il désigne.
 */
export function parseRagPageParams(params: URLSearchParams, secret: string): { cursor: string | null; limit: number } | { error: string } {
  const token = params.get('curseur')
  const cursor = token === null ? null : decodeRagCursor(token, secret)
  if (token !== null && cursor === null) return { error: 'curseur invalide : reprenez le « nextCursor » de la page précédente.' }
  const rawLimit = params.get('limite')
  const limit = rawLimit === null ? RAG_PAGE_DEFAULT : Number(rawLimit)
  if (!Number.isInteger(limit) || limit < 1 || limit > RAG_PAGE_MAX) return { error: `limite : un entier de 1 à ${RAG_PAGE_MAX}.` }
  return { cursor, limit }
}
