/**
 * Teintes pastel de la page, tirées de la couleur principale du thème : elles suivent une personnalisation faite dans
 * l'admin. L'ambre est mêlé à un jaune très clair, et non à du blanc, pour donner un doré doux plutôt qu'un orangé.
 */
export const GOLD = 'color-mix(in srgb, var(--color-primary) 50%, #F6F3BB)'
export const SAND = `color-mix(in srgb, ${GOLD} 45%, var(--color-surface))`
export const CREAM = `color-mix(in srgb, ${GOLD} 18%, var(--color-surface))`
/** Haut de page : le dégradé doré du haut de l'accueil, en pastel, clair du côté du texte. */
export const HERO_GRADIENT = `linear-gradient(150deg, ${CREAM} 0%, ${SAND} 50%, ${GOLD} 100%)`
/** Mots mis en avant, en grand seulement : le doré soutenu de l'accueil (src/components/homepage), lisible sur ces fonds. */
export const GOLD_TEXT = '#B8862E'
/** Doré foncé de l'accueil, pour les petits textes, où le précédent se lit mal. */
export const GOLD_INK = '#8A6D1F'
/** Texte secondaire sur les fonds teintés, où le gris du thème manque de contraste. */
export const SOFT_INK = 'color-mix(in srgb, var(--color-text) 78%, transparent)'
