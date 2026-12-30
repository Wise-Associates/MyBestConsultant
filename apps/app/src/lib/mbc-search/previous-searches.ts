import type { MbcSearchEntry } from './history'
import { SENIORITIES } from './rules'

// « Recherches précédentes » de l'accueil de MBC Search (ADR 0093) : ce que chaque ligne dit de la recherche, et ce que
// propose son bouton. Pur, testé dans previous-searches.test.ts ; lu dans le navigateur (history.ts, lui, est serveur).

/**
 * Au-delà, la recherche ne trie plus rien : une recherche réunit 500 profils par requête au plus. Seuil choisi pour
 * l'écran (maquette du 2026-12-30 : 1 342 profils se relance, 162 514 est à préciser).
 */
export const TOO_BROAD_MIN = 10_000

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Critères de la recherche en quelques mots, sans répéter ce que son nom dit déjà : « Trésorerie, Bloomberg, senior ».
 * Le nom dit tout : « Intitulé et lieu seulement ».
 */
export function searchSummary({ name, criteria: c }: Pick<MbcSearchEntry, 'name' | 'criteria'>): string {
  const cities = c.locations.map(l => l.split(',')[0].trim())
  const named = norm(name)
  const details = [
    ...c.titles, ...cities, ...c.skills, ...c.seniorities.map(s => SENIORITIES[s].toLowerCase()), ...(c.sectors ?? []),
    ...(c.emailOnly ? ['e-mail disponible'] : []), ...(c.recentOnly ? ['profil récent'] : []),
  ].filter(d => !named.includes(norm(d)))
  if (details.length > 0) return details.join(', ')
  const kinds = [c.titles.length > 0 && 'intitulé', c.skills.length > 0 && 'compétence', cities.length > 0 && 'lieu', (c.sectors ?? []).length > 0 && 'secteur']
    .filter((k): k is string => Boolean(k))
  const text = `${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} et ${kinds.at(-1)}` : kinds[0] ?? 'nom'} seulement`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Bouton d'une ligne : « Reprendre » une recherche enregistrée (sa discussion), « Relancer » une recherche de
 * l'historique ; aucun profil ou beaucoup trop : la relancer telle quelle ne servirait à rien, ses critères s'ouvrent
 * (`edit`).
 */
export function searchAction({ pinned, total }: Pick<MbcSearchEntry, 'pinned' | 'total'>): { label: string; note: string | null; edit: boolean } {
  if (total === 0) return { label: 'Modifier', note: 'Aucun résultat', edit: true }
  if (total >= TOO_BROAD_MIN) return { label: 'Préciser', note: 'Trop large', edit: true }
  return { label: pinned ? 'Reprendre' : 'Relancer', note: null, edit: false }
}
