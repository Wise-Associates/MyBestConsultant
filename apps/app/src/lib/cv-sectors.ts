import { SECTOR_FALSE_FRIENDS, SECTOR_KEYWORDS } from './cv-classification-rules-data'
import { byFrequency, findTerms, lazy, matcherOf } from './text-terms'

// Secteurs de la classification des CV (ADR 0044) : liste fermée et mots qui les désignent, sans dépendance au serveur,
// lus aussi dans le navigateur par la lecture du besoin de MBC Search (mbc-search/brief-reading.ts). cv-classification.ts
// réexporte la liste.
export const SECTORS = {
  banque: 'Banque', assurance: 'Assurance', marches_financiers: 'Marchés financiers', energie: 'Énergie',
  industrie: 'Industrie', telecom: 'Télécoms', sante_pharma: 'Santé, pharmacie', secteur_public: 'Secteur public',
  distribution: 'Distribution, retail', transport_logistique: 'Transport, logistique', medias: 'Médias',
  conseil_services: 'Conseil, services', immobilier: 'Immobilier', autre: 'Autre',
} as const
export type Sector = keyof typeof SECTORS

// Sigle de 4 caractères au plus (« AXA », « BRED », « CIC ») : casse exacte ; les autres noms sans tenir compte de la
// casse (« BNP PARIBAS » écrit en capitales) ; « =Orange » : casse exacte (pas la couleur).
const sectorMatcher = lazy(() => matcherOf(
  (Object.entries(SECTOR_KEYWORDS) as [Exclude<Sector, 'autre'>, readonly string[]][]).map(([sector, words]) => ({ item: sector, variants: words })),
  written => written.length <= 4 && /\p{Lu}/u.test(written),
))
const falseFriends = lazy(() => matcherOf([{ item: true, variants: SECTOR_FALSE_FRIENDS }], () => false).insensitive)

/**
 * Secteurs cités (mots du secteur, grandes entreprises), les plus cités d'abord ; expressions trompeuses effacées.
 * `text` : sans accents (`fold`).
 */
export function sectorsIn(text: string): Sector[] {
  const blank = falseFriends()
  const cleaned = blank ? text.replace(blank, m => ' '.repeat(m.length)) : text
  return findTerms(cleaned, sectorMatcher()).sort(byFrequency).map(f => f.item)
}
