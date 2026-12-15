// Fond de caméra du candidat dans l'entretien vocal (/interview/<id>/v2, ADR 0075) : flou ou image derrière la personne,
// calculé dans le navigateur (MediaPipe, src/lib/camera-background-engine.ts), et l'image traitée est celle que le
// recruteur voit dans l'enregistrement. Règles pures, testées dans camera-background.test.ts.

export type BackgroundId = 'none' | 'blur-light' | 'blur-strong' | 'office' | 'meeting' | 'color'

export type BackgroundEffect =
  | { kind: 'none' }
  /** Flou par réduction : l'image de la caméra est dessinée à `scale` de sa taille puis agrandie (Safari n'a pas ctx.filter). */
  | { kind: 'blur'; scale: number }
  | { kind: 'image'; src: string }
  | { kind: 'color'; color: string }

export interface BackgroundOption {
  id: BackgroundId
  label: string
  effect: BackgroundEffect
}

/** Couleur unie : l'anthracite de la marque, fixe (le fond enregistré ne doit pas dépendre du thème du site). */
export const BACKGROUND_COLOR = '#2C2C2E'

export const BACKGROUND_OPTIONS: readonly BackgroundOption[] = [
  { id: 'none', label: 'Aucun', effect: { kind: 'none' } },
  { id: 'blur-light', label: 'Flou léger', effect: { kind: 'blur', scale: 1 / 8 } },
  { id: 'blur-strong', label: 'Flou fort', effect: { kind: 'blur', scale: 1 / 24 } },
  { id: 'office', label: 'Bureau', effect: { kind: 'image', src: '/interview-backgrounds/bureau.svg' } },
  { id: 'meeting', label: 'Salle de réunion', effect: { kind: 'image', src: '/interview-backgrounds/salle-de-reunion.svg' } },
  { id: 'color', label: 'Couleur unie', effect: { kind: 'color', color: BACKGROUND_COLOR } },
]

/** Clé du choix gardé dans le navigateur du candidat (localStorage) : le même fond d'un entretien à l'autre. */
export const BACKGROUND_STORAGE_KEY = 'mbc-interview-background'

/** Choix lu dans le navigateur ; 'none' pour une valeur absente ou inconnue (stockage d'une autre version, modifié). */
export function parseBackgroundChoice(stored: unknown): BackgroundId {
  return BACKGROUND_OPTIONS.find(o => o.id === stored)?.id ?? 'none'
}

export function backgroundOption(id: BackgroundId): BackgroundOption {
  return BACKGROUND_OPTIONS.find(o => o.id === id) ?? BACKGROUND_OPTIONS[0]
}

/**
 * Cadence minimale du fond : en dessous de 15 images par seconde pendant 3 s d'affilée (après 2 s de mise en route), la
 * vidéo saccade pour le candidat et dans l'enregistrement ; le fond est alors retiré, la caméra brute reprend.
 */
export const FPS_RULES = { minFps: 15, sustainedMs: 3000, warmupMs: 2000, windowMs: 1000 } as const

export interface FpsWatch {
  startedAt: number
  windowStart: number
  frames: number
  /** Début de la série de fenêtres trop lentes en cours ; null si la dernière était assez rapide. */
  slowSince: number | null
}

export function startFpsWatch(now: number): FpsWatch {
  return { startedAt: now, windowStart: now, frames: 0, slowSince: null }
}

/**
 * Compte une image affichée à `now`. `tooSlow` : cadence sous le minimum depuis assez longtemps. Une fenêtre sans image
 * pendant plus de 2 s (onglet en arrière-plan, appareil en veille) n'est pas comptée : le navigateur ralentit la page.
 */
export function feedFrame(watch: FpsWatch, now: number): { watch: FpsWatch; tooSlow: boolean } {
  const w: FpsWatch = { ...watch, frames: watch.frames + 1 }
  const elapsed = now - w.windowStart
  if (elapsed < FPS_RULES.windowMs) return { watch: w, tooSlow: false }
  if (elapsed > 2 * FPS_RULES.windowMs || w.windowStart - w.startedAt < FPS_RULES.warmupMs) {
    return { watch: { ...w, windowStart: now, frames: 0, slowSince: null }, tooSlow: false }
  }
  const fps = (w.frames * 1000) / elapsed
  const slowSince = fps < FPS_RULES.minFps ? (w.slowSince ?? w.windowStart) : null
  const next = { ...w, windowStart: now, frames: 0, slowSince }
  return { watch: next, tooSlow: slowSince !== null && now - slowSince >= FPS_RULES.sustainedMs }
}

/** Rectangle source d'une image de fond `iw`×`ih` qui couvre un cadre `w`×`h` sans déformation (comme object-fit: cover). */
export function coverRect(iw: number, ih: number, w: number, h: number): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(w / iw, h / ih)
  const sw = w / scale
  const sh = h / scale
  return { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh }
}
