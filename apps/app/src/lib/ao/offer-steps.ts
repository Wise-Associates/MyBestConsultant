/**
 * Page d'un appel d'offres en 5 étapes (ADR 0083, maquette du 2026-11-25, demande de la direction) : lire l'AO,
 * décider, rédiger l'offre, la vérifier, la publier et la suivre. Une étape à la fois ; la barre d'étapes permet d'y
 * revenir. Règles pures : quelle étape s'ouvre, lesquelles sont accessibles, ce que chacune affiche une fois faite.
 */

import { parseDescription, stripInline } from '@/lib/description-sections'

export type AoStep = 1 | 2 | 3 | 4 | 5

export const AO_STEPS: readonly { step: AoStep; label: string; hint: string }[] = [
  { step: 1, label: 'Importer l’AO', hint: 'Ce que demande le client' },
  { step: 2, label: 'Qualifier l’AO', hint: 'Publier ou non, qui s’en occupe' },
  { step: 3, label: 'Préparer l’offre', hint: 'La version à publier' },
  { step: 4, label: 'Publier l’offre', hint: 'Relire, puis publier' },
  { step: 5, label: 'Suivre l’offre', hint: 'Offre, LinkedIn, candidats' },
]

/** Ce que la page sait de l'offre pour choisir ses étapes. */
export interface AoStepState {
  status: 'to_review' | 'published' | 'ignored'
  /** Offre publique créée (statut « publiée » ou publication tout juste terminée). */
  published: boolean
  /** Opération en cours sur le serveur (offer-publications.tsx). */
  running: 'preparing' | 'publishing' | null
  /** Version à publier préparée (anonymisée ou telle que reçue). */
  hasDraft: boolean
  reviewed: boolean
  /** Version anonymisée (true) ou telle que reçue (false) ; sans version : null. */
  anonymized: boolean | null
}

/**
 * Étape ouverte à l'arrivée sur l'offre : là où elle en est. Publiée : le suivi ; publication en cours ou version relue :
 * la vérification ; version en préparation ou à relire : la rédaction ; ignorée : la décision ; sinon la lecture.
 */
export function initialStep(s: AoStepState): AoStep {
  if (s.published) return 5
  if (s.running === 'publishing' || (s.hasDraft && s.reviewed)) return 4
  if (s.running === 'preparing' || s.hasDraft) return 3
  if (s.status === 'ignored') return 2
  return 1
}

/**
 * Étapes que l'on peut ouvrir. La lecture et la décision toujours. Rédiger et vérifier portent sur la version à publier :
 * plus après la publication ; vérifier seulement une fois la version préparée. Le suivi, une fois l'offre publiée.
 */
export function canOpenStep(step: AoStep, s: AoStepState): boolean {
  switch (step) {
    case 1:
    case 2:
      return true
    case 3:
      return !s.published
    case 4:
      return !s.published && (s.hasDraft || s.running === 'publishing')
    case 5:
      return s.published
  }
}

/**
 * Étape gardée dans l'adresse de la page (`?etape=3`), pour qu'un rechargement y revienne ; null sans étape ou si elle
 * n'existe pas.
 */
export const STEP_PARAM = 'etape'
export function stepFromParam(value: string | null): AoStep | null {
  return AO_STEPS.find(s => String(s.step) === value)?.step ?? null
}

/**
 * Étape faite, affichée avec sa coche et son résultat dans la barre d'étapes ; null si elle ne l'est pas. `current` :
 * étape affichée (la lecture est faite dès qu'on l'a quittée).
 */
export function stepResult(step: AoStep, s: AoStepState, current: AoStep): string | null {
  switch (step) {
    case 1:
      return current > 1 || s.published || s.hasDraft || s.running || s.status === 'ignored' ? 'Importé' : null
    case 2:
      if (s.published) return 'Publier'
      if (s.status === 'ignored') return 'Ignoré'
      return s.hasDraft || s.running ? 'Publier' : null
    case 3:
      if (s.published || !s.hasDraft) return null
      return s.anonymized === false ? 'Telle que reçue' : 'Anonymisée'
    case 4:
      return !s.published && s.hasDraft && s.reviewed ? 'Relue' : null
    case 5:
      return s.published ? 'Publiée' : null
  }
}

/** Longueur du résumé de l'étape 1 : quelques phrases, le texte complet est replié dessous. */
export const SUMMARY_MAX = 600

/**
 * « Ce que demande le client » (étape 1) en attendant un résumé par l'IA (ADR 0083, tranche 4) : les paragraphes de la
 * première section de contexte de la description, sinon son premier paragraphe ; phrases entières tenant en
 * SUMMARY_MAX caractères (la première est toujours gardée, coupée au dernier mot si elle est trop longue). Vide si la
 * description n'a aucun paragraphe.
 */
export function clientNeedSummary(description: string): string {
  const sections = parseDescription(description)
  const paragraphs = (s: (typeof sections)[number]) => s.blocks.flatMap(b => (b.type === 'paragraph' ? [b.text] : []))
  const context = sections.find(s => s.kind === 'context' && paragraphs(s).length > 0)
  const source = context ? paragraphs(context) : sections.flatMap(paragraphs).slice(0, 1)
  const text = stripInline(source.join(' ')).replace(/\s+/g, ' ').trim()
  if (text.length <= SUMMARY_MAX) return text
  const sentences = text.split(/(?<=[.!?…])\s+/)
  let kept = ''
  for (const sentence of sentences) {
    const next = kept ? `${kept} ${sentence}` : sentence
    if (next.length > SUMMARY_MAX) break
    kept = next
  }
  if (kept) return kept
  const cut = text.slice(0, SUMMARY_MAX)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1))}…`
}
