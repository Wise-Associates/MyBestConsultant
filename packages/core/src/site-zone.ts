import { hrefIn, originOf, zoneHref, type Zone, type ZoneUrls } from './zones'

// Application en cours et adresses des deux applications, pour les liens rendus côté serveur et dans le navigateur.
// MBC_ZONE vient de next.config.ts de chaque application (`env`), les deux URL de l'environnement ; next.config.ts
// refuse de démarrer sans elles. Écrites en entier (process.env.NOM) : Next les remplace par leur valeur au build.

/** Application en cours d'exécution. */
export function currentZone(): Zone {
  const zone = process.env.MBC_ZONE
  if (zone !== 'web' && zone !== 'app') throw new Error('MBC_ZONE absente : elle est fixée par next.config.ts de chaque application.')
  return zone
}

/** Origines des deux applications, pour une adresse complète lue hors du site (réponse d'API). */
export function siteUrls(): ZoneUrls {
  const web = process.env.NEXT_PUBLIC_WEB_URL
  const app = process.env.NEXT_PUBLIC_APP_URL
  if (!web || !app) throw new Error('NEXT_PUBLIC_WEB_URL et NEXT_PUBLIC_APP_URL sont obligatoires (.env.example).')
  return { web: originOf(web), app: originOf(app) }
}

/** Lien d'une page du site, vers l'application qui sert son adresse (zones.ts). */
export function siteHref(href: string): string {
  return zoneHref(href, currentZone(), siteUrls())
}

/** Adresse d'une page de www, même depuis une adresse d'app qui n'a pas de route (page construite dans l'admin). */
export function webHref(path: string): string {
  return hrefIn('web', path, currentZone(), siteUrls())
}

/** Lien vers une page d'app, même pour une adresse servie par les deux (une offre où postuler). */
export function appHref(path: string): string {
  return hrefIn('app', path, currentZone(), siteUrls())
}
