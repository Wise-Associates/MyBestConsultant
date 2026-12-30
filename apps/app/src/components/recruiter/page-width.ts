/**
 * Largeur et marges du contenu de toutes les pages de l'espace recruteur (demande du 2026-12-30) : toute la place à côté
 * du menu, à chaque taille d'écran. Bandeau, contenu, barre du bas et formes de chargement (page-skeletons.tsx) prennent
 * cette même valeur, pour rester alignés. Les marges sont celles des en-têtes d'une ligne (`px-4 sm:px-6`).
 *
 * `max-w-none` ne limite rien mais doit rester : les marges des bandeaux (globals.css, « second header ») s'appliquent
 * à un contenu dont les classes contiennent « max-w- ».
 */
export const PAGE_WIDTH = 'w-full max-w-none px-4 sm:px-6'
