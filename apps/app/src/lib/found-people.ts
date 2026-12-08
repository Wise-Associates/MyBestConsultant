import type { JobMatchResult } from './matching-core'
import { SOURCING_MIN_SCORE } from './sourcing-rules'

// Personnes trouvées pour une offre. getJobMatches donne une ligne par notation : une personne ajoutée au funnel en a deux
// (sa source et sa candidature), une personne dont deux recruteurs ont importé le CV aussi. `groupByPerson` les réunit, pour
// que « Trouver un candidat » (demande du 2026-12-15), « Analyser » et le rapport donnent les mêmes nombres (2026-12-16 :
// « Analyser » comptait les lignes). Règles pures, testées dans found-people.test.ts.

/** « Plus de 90 % de matching » : à appeler en premier. */
export const TOP_MATCH_SCORE = 90
export const BEST_PEOPLE = 4

export type PersonSource = 'vivier' | 'mbcSearch' | 'pool' | 'application'
/** Nom d'une source, sur « Trouver un candidat » et dans le rapport du recrutement. */
export const PERSON_SOURCE_LABEL: Record<PersonSource, string> = {
  vivier: 'Mon vivier', mbcSearch: 'MBC Search', pool: 'Base candidats', application: 'Candidatures reçues',
}
type Row = Pick<JobMatchResult, 'source' | 'id' | 'candidateId' | 'applicationId' | 'name' | 'email' | 'score' | 'cvFileId' | 'alreadyInFunnel'>

/** Une personne et toutes ses notations pour l'offre. */
export interface MatchPerson<T extends Row = Row> {
  /** Notation qui représente la personne : son score et sa source sont ceux affichés et comptés. */
  main: T
  /** Toutes ses notations, la principale d'abord. */
  rows: T[]
  source: PersonSource
  inFunnel: boolean
}

export interface FoundPerson {
  id: string; name: string; source: PersonSource
  /** null : pas encore notée. */
  score: number | null
  inFunnel: boolean
  href: string | null
}

export interface FoundPeople {
  total: number
  bySource: Record<PersonSource, number>
  /** Plus de 90 de score, 65 ou plus. */
  top: number; good: number
  /** Personnes notées, et le meilleur de leurs scores (null : aucune). */
  scored: number; bestScore: number | null
  best: FoundPerson[]
}

/** Fiche d'une ligne du matching : candidature, candidat de la base ou CV d'un vivier. */
export function matchProfileHref(m: Pick<Row, 'source' | 'id' | 'candidateId' | 'applicationId'>): string | null {
  if (m.source === 'application') return m.applicationId ? `/recruiter/candidates/${m.applicationId}` : null
  if (m.source === 'pool') return m.candidateId ? `/recruiter/candidate-preview/pool/${m.candidateId}` : null
  return `/recruiter/candidate-preview/vivier/${m.id}`
}

/** Un CV du vivier sans fichier est un profil ajouté depuis MBC Search (addMbcProfileToVivier). */
const sourceOf = (m: Row): PersonSource => (m.source === 'vivier' && !m.cvFileId ? 'mbcSearch' : m.source)
/** Source retenue pour une personne trouvée plusieurs fois : son vivier d'abord, sa candidature en dernier. */
const SOURCE_RANK: Record<PersonSource, number> = { vivier: 0, mbcSearch: 1, pool: 2, application: 3 }

/** Une entrée par personne, meilleur score d'abord. */
export function groupByPerson<T extends Row>(matches: T[]): MatchPerson<T>[] {
  // Même personne : même candidat, ou même adresse (CV d'un vivier, qui n'a pas de compte).
  const candidateByEmail = new Map(matches.flatMap(m => (m.candidateId && m.email ? [[m.email.toLowerCase(), m.candidateId] as const] : [])))
  const keyOf = (m: T) => {
    const email = m.email.toLowerCase()
    return m.candidateId ?? candidateByEmail.get(email) ?? (email || m.id)
  }
  const groups = new Map<string, T[]>()
  for (const m of matches) groups.set(keyOf(m), [...(groups.get(keyOf(m)) ?? []), m])

  const points = (m: T) => m.score ?? -1
  return [...groups.values()].map((group): MatchPerson<T> => {
    // Score du matching (CV comparé à l'annonce) ; celui de la candidature seulement s'il n'y en a pas d'autre. Une
    // candidature pas encore notée ne représente jamais une personne qui a un score.
    const rows = [...group].sort((a, b) =>
      Number(a.score === null) - Number(b.score === null) || SOURCE_RANK[sourceOf(a)] - SOURCE_RANK[sourceOf(b)] || points(b) - points(a))
    return { main: rows[0], rows, source: sourceOf(rows[0]), inFunnel: rows.some(r => r.source === 'application' || r.alreadyInFunnel) }
  }).sort((a, b) => points(b.main) - points(a.main))
}

/**
 * Notation par laquelle une personne s'ajoute au funnel : celle affichée (`shown`), sinon une autre qui a un CV. Un profil
 * gardé depuis MBC Search n'en a pas, et l'ajout le refuse (resolveCandidateFromVivier).
 */
export function rowToAdd<T extends Row>(p: MatchPerson<T>, shown: T = p.main): T {
  return shown.cvFileId ? shown : p.rows.find(r => r.cvFileId) ?? shown
}

export function foundPeople(matches: Row[]): FoundPeople {
  const people = groupByPerson(matches).map(({ main, source, inFunnel }): FoundPerson => ({
    id: main.id, name: main.name, source, score: main.score, inFunnel, href: matchProfileHref(main),
  }))

  const bySource: Record<PersonSource, number> = { vivier: 0, mbcSearch: 0, pool: 0, application: 0 }
  for (const p of people) bySource[p.source]++
  const good = people.filter(p => p.score !== null && p.score >= SOURCING_MIN_SCORE)
  return {
    total: people.length, bySource, good: good.length,
    top: good.filter(p => (p.score ?? 0) > TOP_MATCH_SCORE).length,
    scored: people.filter(p => p.score !== null).length, bestScore: people[0]?.score ?? null,
    best: good.slice(0, BEST_PEOPLE),
  }
}
