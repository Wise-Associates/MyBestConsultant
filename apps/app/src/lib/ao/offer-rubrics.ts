import { PUBLISH_MIN_ABOUT } from '@mbc/core/brand'
import { parseDescription, stripInline, type DescriptionBlock } from '@/lib/description-sections'

/**
 * Rubriques de la version à publier d'un AO (ADR 0083, tranche 2 ; demande de David du 2026-11-25). La rubrique 1,
 * présentation de la société, n'est pas dans la description : elle vient de la marque employeur de l'organisation
 * (ou de la présentation de Wise Associates pour la plateforme). Les rubriques 2 à 5 sont écrites dans la description
 * publiée sous des titres fixes, lus par la page publique et par le post LinkedIn (description-sections.ts : « contexte »,
 * « tâche », « profil », « modalité »). Contrat, montant, lieu et télétravail restent des champs de l'offre.
 *
 * Les rubriques sont lues une fois, à la préparation de la version (readRubrics), puis gardées telles que saisies et
 * réécrites dans la description à chaque modification (writeRubrics) : relire le texte à chaque frappe le redécouperait.
 */

export const RUBRIC_TITLES = {
  context: 'Contexte de la mission',
  tasks: 'Tâches et livrables attendus',
  profile: 'Profil attendu',
  terms: 'Objet et modalités',
} as const

/** Lignes de « Objet et modalités » tirées de l'AO (modalityLines, publication-copy.ts), dans l'ordre de la maquette. */
export const TERM_LABELS = { start: 'Démarrage', duration: 'Durée', engagement: 'Type de mission', experience: 'Expérience' } as const
export type TermKey = keyof typeof TERM_LABELS

export interface OfferRubrics {
  /** Rubrique 2 : paragraphes (lignes « - » permises). */
  context: string
  /** Rubrique 3 : une tâche ou un livrable par ligne. */
  tasks: string[]
  /** Rubrique 4 : une exigence par ligne. */
  profile: string[]
  /** Rubrique 5 : lignes connues de l'AO, puis les autres lignes de modalités telles qu'écrites. */
  terms: Record<TermKey, string> & { other: string[] }
}

export const EMPTY_RUBRICS: OfferRubrics = {
  context: '', tasks: [], profile: [], terms: { start: '', duration: '', engagement: '', experience: '', other: [] },
}

const one = (text: string) => text.replace(/\s+/g, ' ').trim()
// Libellés reconnus d'une ligne de modalités (« Démarrage : ASAP », « Début de mission : … »).
const TERM_PATTERNS: [TermKey, RegExp][] = [
  ['start', /^(?:démarrage|début(?: de (?:la )?mission)?|date de démarrage)$/i],
  ['duration', /^durée(?: de (?:la )?mission)?$/i],
  ['engagement', /^(?:type de mission|type d['’]engagement|engagement|assistance \/ forfait)$/i],
  ['experience', /^(?:expérience|expérience requise|séniorité)$/i],
]

/** Ligne « Libellé : valeur » de modalités rangée dans son champ, ou null si le libellé n'est pas connu. */
function termOf(line: string): [TermKey, string] | null {
  const m = /^([^:]{2,40}?)\s*:\s*(.+)$/.exec(line)
  if (!m) return null
  const key = TERM_PATTERNS.find(([, re]) => re.test(one(m[1])))?.[0]
  return key ? [key, one(m[2])] : null
}

const blockLines = (blocks: DescriptionBlock[]) => blocks.flatMap(b => (b.type === 'list' ? b.items : [b.text])).map(l => one(stripInline(l))).filter(Boolean)
const blockText = (blocks: DescriptionBlock[]) => blocks
  .map(b => (b.type === 'list' ? b.items.map(i => `- ${one(stripInline(i))}`).join('\n') : one(stripInline(b.text))))
  .filter(Boolean)
  .join('\n\n')

/** Description déjà écrite par writeRubrics : relue telle quelle, titre par titre (aucun redécoupage). */
function readCanonical(description: string): OfferRubrics | null {
  const titles = Object.values(RUBRIC_TITLES) as string[]
  const lines = description.replace(/\r\n?/g, '\n').split('\n')
  const headings = lines.map((l, i) => [i, /^###\s+(.+?)\s*$/.exec(l)?.[1]] as const).filter(([, t]) => t !== undefined)
  if (headings.length === 0 || headings.some(([, t]) => !titles.includes(t!)) || lines.slice(0, headings[0][0]).some(l => l.trim())) return null
  const rubrics: OfferRubrics = structuredClone(EMPTY_RUBRICS)
  headings.forEach(([start, title], n) => {
    const body = lines.slice(start + 1, n + 1 < headings.length ? headings[n + 1][0] : undefined)
    const items = body.map(l => l.trim()).filter(Boolean).map(l => one(l.replace(/^-\s+/, '')))
    if (title === RUBRIC_TITLES.context) rubrics.context = body.join('\n').trim()
    else if (title === RUBRIC_TITLES.tasks) rubrics.tasks = items
    else if (title === RUBRIC_TITLES.profile) rubrics.profile = items
    else for (const item of items) {
      const term = termOf(item)
      if (term && !rubrics.terms[term[0]]) rubrics.terms[term[0]] = term[1]
      else rubrics.terms.other.push(item)
    }
  })
  return rubrics
}

/**
 * Rubriques d'une description : celle écrite par writeRubrics est relue telle quelle ; une autre (offre telle que reçue,
 * version préparée sans IA, ancien brouillon) est découpée par parseDescription. Rien n'est perdu : le texte sans titre
 * et les sections non reconnues vont dans le contexte, avec leur titre.
 */
export function readRubrics(description: string): OfferRubrics {
  const canonical = readCanonical(description)
  if (canonical) return canonical
  const rubrics: OfferRubrics = structuredClone(EMPTY_RUBRICS)
  const context: string[] = []
  for (const section of parseDescription(description)) {
    // « Au programme » : titre des missions des versions écrites avant la tranche 2 (même exception que linkedinSections).
    const kind = /^au programme$/i.test(one(section.title)) ? 'tasks' : section.kind
    if (kind === 'tasks') rubrics.tasks.push(...blockLines(section.blocks))
    else if (kind === 'profile') rubrics.profile.push(...blockLines(section.blocks))
    else if (kind === 'terms') {
      for (const line of blockLines(section.blocks)) {
        const term = termOf(line)
        if (term && !rubrics.terms[term[0]]) rubrics.terms[term[0]] = term[1]
        else rubrics.terms.other.push(line)
      }
    } else {
      // Contexte, et ce qui n'entre dans aucune rubrique : gardé dans le contexte, sous son titre s'il en a un.
      const text = blockText(section.blocks)
      const title = kind === 'other' && section.title && !section.inferred ? one(stripInline(section.title)) : ''
      if (text || title) context.push([title && `${title} :`, text].filter(Boolean).join('\n'))
    }
  }
  rubrics.context = context.join('\n\n')
  return rubrics
}

/**
 * Description publiée à partir des rubriques 2 à 5 : titres fixes, une ligne « - » par élément, lignes vides et
 * rubriques vides omises. Une ligne du contexte qui commencerait par « # » perd ce signe (elle ouvrirait un titre).
 */
export function writeRubrics(r: OfferRubrics): string {
  const list = (items: string[]) => items.map(one).filter(Boolean).map(i => `- ${i}`)
  const context = r.context.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/^\s*#+\s*/, '').trimEnd()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim()
  const terms = [
    ...(Object.keys(TERM_LABELS) as TermKey[]).filter(k => one(r.terms[k])).map(k => `${TERM_LABELS[k]} : ${one(r.terms[k])}`),
    ...r.terms.other,
  ]
  const section = (title: string, body: string[]) => (body.length ? [`### ${title}`, ...body].join('\n') : '')
  return [
    section(RUBRIC_TITLES.context, context ? [context] : []),
    section(RUBRIC_TITLES.tasks, list(r.tasks)),
    section(RUBRIC_TITLES.profile, list(r.profile)),
    section(RUBRIC_TITLES.terms, list(terms)),
  ].filter(Boolean).join('\n\n')
}

/**
 * Champs vides de « Objet et modalités » complétés par ceux de l'AO (démarrage, durée, type de mission, expérience) :
 * la version telle que reçue ou préparée sans IA n'a pas toujours ces lignes. Une valeur déjà écrite est gardée.
 */
export function withAoTerms(r: OfferRubrics, ao: Partial<Record<TermKey, string>>): OfferRubrics {
  const terms = { ...r.terms }
  for (const key of Object.keys(TERM_LABELS) as TermKey[]) if (!one(terms[key]) && one(ao[key] ?? '')) terms[key] = one(ao[key] ?? '')
  return { ...r, terms }
}

/**
 * Rubrique 1, présentation de la société qui recrute : celle de l'organisation (marque employeur, « À propos ») ou, pour
 * la plateforme, celle de Wise Associates (réglage « Réseaux sociaux »). Jamais écrite dans la description publiée.
 */
export interface OfferPresentation {
  name: string
  about: string
  logoUrl: string
  /** Page où la compléter. */
  editHref: string
  platform: boolean
}

/** Longueur minimale d'une présentation, la même que pour publier la page de la marque employeur (brand.ts). */
export const PRESENTATION_MIN_CHARS = PUBLISH_MIN_ABOUT

/**
 * Avertissement si la présentation manque, ou null. Elle ne bloque pas la publication (décision du 2026-12-18, qui
 * remplace celle du 2026-11-26) : elle n'est pas encore affichée sur l'offre publique. Le logo est facultatif.
 */
export function presentationProblem(p: Pick<OfferPresentation, 'about' | 'platform'>): string | null {
  if (one(p.about).length >= PRESENTATION_MIN_CHARS) return null
  return p.platform
    ? 'La présentation de Wise Associates (Réseaux sociaux) est à compléter. Vous pouvez publier sans elle.'
    : `La présentation de votre organisation est à compléter (marque employeur, « À propos », ${PRESENTATION_MIN_CHARS} caractères au moins). Vous pouvez publier sans elle.`
}
