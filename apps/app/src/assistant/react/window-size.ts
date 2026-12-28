import { useSyncExternalStore } from 'react'

// Fenêtre agrandie : choix gardé dans le navigateur, et place suffisante pour la liste à côté de la discussion.

const WIDE_KEY = 'assistant-window-wide'
/** En dessous, la fenêtre agrandie montre la liste ou la discussion, pas les deux. */
const SPLIT_QUERY = '(min-width: 800px)'

export function readWide(): boolean {
  try {
    return window.localStorage.getItem(WIDE_KEY) === '1'
  } catch {
    // Stockage du navigateur refusé : la fenêtre garde sa taille par défaut.
    return false
  }
}

export function saveWide(wide: boolean) {
  try {
    window.localStorage.setItem(WIDE_KEY, wide ? '1' : '0')
  } catch (err) {
    // Stockage refusé (navigation privée, quota) : le choix vaut jusqu'au rechargement de la page.
    console.warn('[assistant] taille de la fenêtre non enregistrée', err instanceof Error ? err.message : String(err))
  }
}

function subscribe(onChange: () => void) {
  const query = window.matchMedia(SPLIT_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export const useSplitScreen = () => useSyncExternalStore(subscribe, () => window.matchMedia(SPLIT_QUERY).matches, () => false)
