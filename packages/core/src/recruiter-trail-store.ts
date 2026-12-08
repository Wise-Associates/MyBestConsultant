import { parseTrail, recordVisit } from './recruiter-trail'

// Pages de l'espace recruteur visitées dans l'onglet, pour les liens « Retour » (BackLink, RecruiterTrailRecorder :
// apps/app/src/components/recruiter/back-link.tsx). Gardées dans sessionStorage (propre à l'onglet, gardé au rechargement) et en
// mémoire. Séparé du lien parce que la barre du site, code partagé (ADR 0068), les oublie à la déconnexion
// (clearRecruiterTrail). Appelé seulement dans le navigateur. Règles pures : recruiter-trail.ts.

const STORAGE_KEY = 'mbc-recruiter-trail'

/** Pages visitées dans l'onglet ; null tant qu'elles n'ont pas été relues dans le stockage. */
let trail: string[] | null = null
const listeners = new Set<() => void>()

export function readTrail(): string[] {
  if (trail === null) {
    try {
      trail = parseTrail(sessionStorage.getItem(STORAGE_KEY))
    } catch {
      // Stockage bloqué (navigation privée, réglages) : historique gardé en mémoire, perdu au rechargement ; les
      // liens « Retour » mènent alors à la page parente.
      trail = []
    }
  }
  return trail
}

export function subscribeToTrail(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function recordTrailVisit(url: string) {
  const before = readTrail()
  const next = recordVisit(before, url)
  if (next === before) return
  trail = next
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Voir readTrail : l'historique reste en mémoire pour cet onglet.
  }
  listeners.forEach(listener => listener())
}

/**
 * Oublie les pages visitées dans l'onglet (déconnexion) : le compte suivant ne doit pas voir les adresses du précédent
 * (identifiants, texte recherché) dans ses liens « Retour ».
 */
export function clearRecruiterTrail() {
  trail = []
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Stockage bloqué : rien n'y a été écrit (voir readTrail).
  }
  listeners.forEach(listener => listener())
}
