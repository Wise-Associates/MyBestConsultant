// Position du bouton de l'assistant, déplaçable par glisser (demande du 2026-12-10 : il cachait le bouton d'envoi des
// champs collés en bas de page). Décalages depuis le coin bas droit de la fenêtre, où il reste ancré quand elle change
// de taille ; bornés pour qu'il reste entier à l'écran et sous la barre fixe du haut du site (`topInset`, lu dans la
// variable --assistant-top-inset du site hôte). Règles pures, testées (launcher-position.test.ts).

export interface LauncherOffset {
  right: number
  bottom: number
}

/** Bouton rond (assistant-chat.module.css : 56 px). */
export const LAUNCHER_SIZE = 56

/** Marge gardée entre le bouton et les bords de la fenêtre. */
const EDGE = 8

/** Déplacement du pointeur au-delà duquel un appui devient un glisser ; en deçà, c'est un clic, qui ouvre la fenêtre. */
const DRAG_THRESHOLD = 5

/** Décalages bornés : bouton entier à l'écran, à EDGE px des bords, sous `topInset` px de barre fixe en haut. */
export function clampOffset(offset: LauncherOffset, viewport: { width: number; height: number }, topInset = 0): LauncherOffset {
  const maxRight = Math.max(EDGE, viewport.width - LAUNCHER_SIZE - EDGE)
  const maxBottom = Math.max(EDGE, viewport.height - LAUNCHER_SIZE - EDGE - topInset)
  const within = (value: number, max: number) => Math.min(max, Math.max(EDGE, Math.round(value)))
  return { right: within(offset.right, maxRight), bottom: within(offset.bottom, maxBottom) }
}

/** Un appui suivi de ce déplacement est un glisser (le bouton ne s'ouvre pas en le relâchant). */
export function isDrag(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > DRAG_THRESHOLD
}

/** Position enregistrée dans le navigateur ; null si elle est absente ou illisible (le bouton reprend sa place). */
export function parseOffset(raw: string | null): LauncherOffset | null {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    // Valeur abîmée ou écrite par autre chose : la place par défaut, et elle sera réécrite au prochain déplacement.
    return null
  }
  if (!value || typeof value !== 'object') return null
  const { right, bottom } = value as Record<string, unknown>
  return typeof right === 'number' && Number.isFinite(right) && typeof bottom === 'number' && Number.isFinite(bottom)
    ? { right, bottom }
    : null
}
