import type { CvProfile } from './cv-profile-extract'

// Profils de CV extraits après coup (npm run cv:profiles, ADR 0069) : les expériences (poste, entreprise, période,
// missions) servent à l'API RAG ; 13 % des CV classés de DEV n'avaient aucun profil extrait (échec silencieux au dépôt,
// CV déposés avant l'extraction) et d'autres un profil saisi à la main, sans expériences. Règles pures, testées.

const parse = (json: unknown): Record<string, unknown> | null => {
  try {
    const p: unknown = JSON.parse(typeof json === 'string' && json ? json : '{}')
    return p && typeof p === 'object' && !Array.isArray(p) ? p as Record<string, unknown> : null
  } catch {
    return null // profil illisible : à extraire de nouveau
  }
}

/**
 * Le profil n'a jamais été extrait par l'extraction actuelle : vide, illisible, sans date d'extraction (profil saisi par
 * le candidat) ou sans liste d'expériences (extraction d'avant les expériences). Un profil extrait dont la liste est vide
 * n'est pas refait : le CV n'en mentionne pas, et chaque nouvel essai serait payé.
 */
export function needsProfileExtraction(profileJson: unknown): boolean {
  const p = parse(profileJson)
  return !p || typeof p.extractedAt !== 'string' || !Array.isArray(p.experiences)
}

/** Champs du profil que le candidat modifie lui-même (updateCandidateProfile) : jamais remplacés par l'extraction. */
const CANDIDATE_FIELDS = ['skills', 'experienceSummary'] as const

/**
 * Profil extrait, avec les champs saisis par le candidat tels qu'il les a laissés, même vides (il a pu les effacer) ; tout
 * le reste — expériences, formation, langues, date d'extraction — vient de l'extraction.
 */
export function mergeBackfilledProfile(storedJson: unknown, extracted: CvProfile): string {
  const stored = parse(storedJson) ?? {}
  const merged: Record<string, unknown> = { ...extracted }
  for (const key of CANDIDATE_FIELDS) if (key in stored) merged[key] = stored[key]
  return JSON.stringify(merged)
}

/** Profil enregistré présent mais illisible : son contenu sera remplacé (à signaler avec l'identifiant du document). */
export const storedProfileUnreadable = (profileJson: unknown) =>
  typeof profileJson === 'string' && profileJson.trim() !== '' && parse(profileJson) === null
