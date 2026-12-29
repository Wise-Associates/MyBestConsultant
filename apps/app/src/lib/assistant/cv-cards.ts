import type { ZoneUrls } from '@mbc/core/zones'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { splitLinks } from '@/assistant/core/links'
import type { AnswerCard } from '@/assistant/core/types'
import type { CvClassification } from '@/lib/cv-classification'
import { cvFileHref, cvLinkUrl, type CvLinkSource } from '@/lib/rag/rag-links'
import { SENIORITY_LABELS } from '@/lib/search/cv-stats'

// Fiches des CV cités par l'assistant (ADR 0091) : nom, métier et résumé sous la réponse. Les CV viennent des liens écrits
// par le serveur dans la réponse ; leurs données sont relues dans MBC, jamais demandées à l'API ni au modèle, qui ne
// connaissent pas ces noms. Règles pures, testées dans cv-cards.test.ts ; lecture : cv-cards-store.ts.

/** CV cité par une réponse, avec le libellé de son premier lien (« CV 1 »). */
export interface CvRef {
  kind: CvLinkSource['kind']
  id: string
  label: string
}

/** CV relu au moment de l'affichage. */
export interface CvCardSource {
  link: CvLinkSource
  /** Vide si MBC ne connaît pas le nom. */
  name: string
  /** Null : CV pas encore analysé, ou remplacé depuis son analyse. */
  classification: CvClassification | null
}

/** CV lus pour une discussion, des réponses les plus récentes aux plus anciennes : un seul lot de lecture (listAllByValues). */
export const MAX_CARD_CVS = 100

const CV_PATH = /^\/cv\/(candidate|vivier)\/([^/]+)$/

export const cvKey = ({ kind, id }: Pick<CvRef, 'kind' | 'id'>) => `${kind}:${id}`

function refsInAnswer(answer: string, urls: ZoneUrls): CvRef[] {
  const refs = new Map<string, CvRef>()
  for (const { text, href } of splitLinks(answer, [urls.app])) {
    const [, kind, id] = CV_PATH.exec(href ? new URL(href).pathname : '') ?? []
    if ((kind !== 'candidate' && kind !== 'vivier') || !isDocumentId(id)) continue
    const ref = { kind, id, label: text } as const
    if (!refs.has(cvKey(ref))) refs.set(cvKey(ref), ref)
  }
  return [...refs.values()]
}

/** CV cités par chaque réponse ; au-delà de MAX_CARD_CVS, les réponses les plus anciennes gardent leurs liens, sans fiche. */
export function citedCvs(answers: string[], urls: ZoneUrls): CvRef[][] {
  const seen = new Set<string>()
  const newestFirst = answers.toReversed().map(answer => refsInAnswer(answer, urls).filter(ref => {
    if (!seen.has(cvKey(ref)) && seen.size >= MAX_CARD_CVS) return false
    seen.add(cvKey(ref))
    return true
  }))
  return newestFirst.reverse()
}

function facts(c: CvClassification): string[] {
  const seniority = c.seniority && SENIORITY_LABELS[c.seniority]?.replace(/ \(.*\)$/, '')
  const years = c.yearsOfExperience
  return [
    c.roles.slice(0, 2).join(', '),
    seniority ?? '',
    years === null ? '' : `${years} an${years > 1 ? 's' : ''} d’expérience`,
    c.city,
  ].map(fact => fact.trim()).filter(Boolean)
}

/** Fiche d'un CV pour cette personne ; null si elle n'a pas (ou plus) le droit de l'ouvrir. */
export function cvCard(ref: CvRef, cv: CvCardSource, viewer: { role?: string; tenantId?: string }, urls: ZoneUrls): AnswerCard | null {
  if (!cvFileHref(viewer, cv.link)) return null
  const summary = cv.classification?.summary.trim()
  return {
    label: ref.label,
    title: cv.name || 'Nom non renseigné',
    facts: cv.classification ? facts(cv.classification) : [],
    details: { label: 'Résumé du profil', text: summary || 'Pas encore disponible pour ce CV.' },
    links: [
      { label: 'Voir la fiche', href: `${urls.app}/recruiter/candidate-preview/${ref.kind === 'vivier' ? 'vivier' : 'pool'}/${ref.id}` },
      { label: 'Ouvrir le CV', href: cvLinkUrl(ref.kind, ref.id, urls) },
    ],
  }
}
