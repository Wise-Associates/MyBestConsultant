import type { JobMatchResult } from './matching-core'
import { SOURCING_MIN_SCORE } from './sourcing-rules'

// Étape « Trouver un candidat » d'un recrutement (demande du 2026-12-15) : combien de personnes l'IA a trouvées pour
// l'offre, d'où elles viennent et les meilleures. Mêmes lignes et mêmes scores que l'étape « Analyser » (getJobMatches),
// mais une personne y compte une fois : sur « Analyser », une personne ajoutée au funnel a deux lignes (sa source et sa
// candidature). Règles pures, testées dans found-people.test.ts.

/** « Plus de 90 % de matching » : à appeler en premier. */
export const TOP_MATCH_SCORE = 90
export const BEST_PEOPLE = 4

export type PersonSource = 'vivier' | 'mbcSearch' | 'pool' | 'application'
/** Nom d'une source, sur « Trouver un candidat » et dans le rapport du recrutement. */
export const PERSON_SOURCE_LABEL: Record<PersonSource, string> = {
  vivier: 'Mon vivier', mbcSearch: 'MBC Search', pool: 'Base candidats', application: 'Candidatures reçues',
}
type Row = Pick<JobMatchResult, 'source' | 'id' | 'candidateId' | 'applicationId' | 'name' | 'email' | 'score' | 'cvFileId' | 'alreadyInFunnel'>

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

export function foundPeople(matches: Row[]): FoundPeople {
  // Même personne : même candidat, ou même adresse (CV d'un vivier, qui n'a pas de compte).
  const candidateByEmail = new Map(matches.flatMap(m => (m.candidateId && m.email ? [[m.email.toLowerCase(), m.candidateId] as const] : [])))
  const keyOf = (m: Row) => {
    const email = m.email.toLowerCase()
    return m.candidateId ?? candidateByEmail.get(email) ?? (email || m.id)
  }
  const groups = new Map<string, Row[]>()
  for (const m of matches) groups.set(keyOf(m), [...(groups.get(keyOf(m)) ?? []), m])

  const people = [...groups.values()].map((rows): FoundPerson => {
    const [main, ...others] = [...rows].sort((a, b) => SOURCE_RANK[sourceOf(a)] - SOURCE_RANK[sourceOf(b)])
    return {
      id: main.id, name: main.name, source: sourceOf(main),
      // Score du matching (CV comparé à l'annonce) ; celui de la candidature seulement s'il n'y en a pas d'autre.
      score: main.score ?? others.find(o => o.score !== null)?.score ?? null,
      inFunnel: rows.some(r => r.source === 'application' || r.alreadyInFunnel),
      href: matchProfileHref(main),
    }
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))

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
