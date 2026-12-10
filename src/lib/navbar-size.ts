// Hauteur du logo et de la barre du site (site-navbar-client.tsx), d'après « Hauteur du logo » de /admin/header
// (demande du 2026-12-08 : jusqu'à 200 px). Règles pures, testées (navbar-size.test.ts).
//
// Seuls la barre et l'espace réservé dessous (dans site-navbar-client.tsx) suivent ce réglage : le reste du site garde
// ses décalages de 68 px (choix de l'utilisateur, même jour), sauf le menu latéral du recruteur depuis le 2026-12-10
// (variable CSS --site-navbar-h, posée par la barre : le bas du menu sortait de l'écran). Avec un logo de plus de 44 px, les bandeaux et colonnes
// collés à 68 px du haut passent donc en partie sous la barre pendant le défilement. Sur téléphone, la barre garde
// 68 px et le logo 44 px au plus : une barre de 224 px y prendrait le tiers de l'écran.

/** Hauteur de la barre avec le logo d'avant ce réglage (44 px, 2026-11-13) ; elle ne descend jamais en dessous. */
export const NAVBAR_BASE_HEIGHT = 68

/** Bornes du réglage « Hauteur du logo » (éditeur de /admin/header, et valeur enregistrée relue). */
export const LOGO_HEIGHT_RANGE = { min: 20, max: 200 } as const

/** Logo d'une configuration sans valeur lisible : celui du site avant ce réglage. */
export const DEFAULT_LOGO_HEIGHT = 44

/** Logo le plus haut sur téléphone (moins de 768 px) : la barre y reste à 68 px. */
export const MOBILE_LOGO_MAX = 44

/** Espace au-dessus et au-dessous du logo dans la barre (68 = 44 + 2 × 12). */
const LOGO_MARGIN = 12

export interface NavbarSize {
  /** Logo à partir de 768 px de large. */
  logo: number
  /** Barre à partir de 768 px de large. */
  bar: number
  /** Logo sur téléphone (la barre y fait NAVBAR_BASE_HEIGHT). */
  mobileLogo: number
}

/**
 * Tailles de la barre pour la hauteur de logo enregistrée. La configuration est du JSON écrit par l'éditeur sans
 * validation serveur : une valeur absente, non numérique ou hors bornes ne doit jamais casser la barre.
 */
export function navbarSize(logoHeight: unknown): NavbarSize {
  const logo = typeof logoHeight === 'number' && Number.isFinite(logoHeight)
    ? Math.round(Math.min(LOGO_HEIGHT_RANGE.max, Math.max(LOGO_HEIGHT_RANGE.min, logoHeight)))
    : DEFAULT_LOGO_HEIGHT
  return {
    logo,
    bar: Math.max(NAVBAR_BASE_HEIGHT, logo + 2 * LOGO_MARGIN),
    mobileLogo: Math.min(logo, MOBILE_LOGO_MAX),
  }
}
