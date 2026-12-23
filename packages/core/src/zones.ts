// Deux applications se partagent les adresses du site (ADR 0068) : « web » (www, site public) et « app » (app.,
// espaces connectés). Ces listes décident laquelle sert une adresse : liens de la barre et du pied du site, redirections
// de chaque application vers l'autre (next.config.ts). Une nouvelle page de premier niveau dans apps/app doit être
// ajoutée à APP_PATHS (ou SHARED_PATHS), une nouvelle page de apps/web à WEB_PATHS : les tests des deux applications
// (zones-routes.test.ts) le vérifient sur leurs dossiers de routes.

export type Zone = 'web' | 'app'

/** Espaces connectés, connexion, API, et pages ouvertes par les liens envoyés par e-mail : servis par app. */
export const APP_PATHS = [
  '/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/rejoindre',
  '/candidate', '/recruiter', '/hunter', '/admin', '/api',
  '/interview', '/recommandation', '/repondre', '/desabonnement', '/cv',
] as const

/** Site public : servi par web. Les pages construites dans l'admin (`/<slug>`) aussi (voir zoneOfPath). */
export const WEB_PATHS = ['/', '/blog', '/entreprises', '/mbc-agency', '/contact', '/legal', '/abonnement'] as const

/** Offres : servies par les deux (www pour les moteurs de recherche, app pour postuler sans changer de site). */
export const SHARED_PATHS = ['/jobs'] as const

export interface ZoneUrls {
  /** Origine du site public, ex. https://www.mybestconsultant.fr */
  web: string
  /** Origine des espaces connectés, ex. https://app.mybestconsultant.fr */
  app: string
}

function underPrefix(pathname: string, prefix: string): boolean {
  if (prefix === '/') return pathname === '/'
  return pathname === prefix || pathname.startsWith(prefix + '/')
}

/** Application qui sert ce chemin (sans origine ni paramètres) ; toute autre page de premier niveau est au site public. */
export function zoneOfPath(pathname: string): Zone | 'both' {
  if (SHARED_PATHS.some(prefix => underPrefix(pathname, prefix))) return 'both'
  if (APP_PATHS.some(prefix => underPrefix(pathname, prefix))) return 'app'
  return 'web'
}

/**
 * Segment de chemin prêt à écrire dans une adresse, qu'il arrive encodé (`caf%C3%A9`, paramètre de route de Next) ou non
 * (`café`) : jamais encodé deux fois. Un « % » isolé (décodage impossible) est encodé tel quel.
 */
export function encodePathSegment(segment: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(segment))
  } catch {
    return encodeURIComponent(segment)
  }
}

/** Origine (schéma, hôte, port) d'une URL de configuration, sans chemin ni barre finale. */
export function originOf(url: string): string {
  return new URL(url).origin
}

/**
 * Lien vers `path` dans l'application `target`, depuis l'application `current` : chemin relatif dans la même
 * application (navigation sans rechargement), adresse complète sinon.
 */
export function hrefIn(target: Zone, path: string, current: Zone, urls: ZoneUrls): string {
  return target === current ? path : urls[target] + path
}

/**
 * Lien d'une page vers `href`, rendu dans l'application `current` : inchangé s'il est externe, une ancre ou servi par
 * l'application courante (ou les deux) ; adresse complète de l'autre application sinon. Évite le détour par la
 * redirection de next.config.ts (et le préchargement d'une page qui n'existe pas ici).
 */
export function zoneHref(href: string, current: Zone, urls: ZoneUrls): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  const pathname = href.split(/[?#]/, 1)[0]
  const zone = zoneOfPath(pathname)
  if (zone === 'both' || zone === current) return href
  return urls[zone] + href
}

/**
 * Adresses des deux applications lues dans l'environnement (next.config.ts) ; refuse de démarrer si l'une manque, n'est
 * pas une URL http(s) ou si les deux sont identiques (chaque application renverrait vers elle-même).
 */
export function zoneUrlsFromEnv(env: Record<string, string | undefined>): ZoneUrls {
  const read = (name: string): string => {
    const value = env[name]
    if (!value) throw new Error(`${name} manquante : adresse de ${name.includes('WEB') ? 'www (site public)' : "app (espaces connectés)"}, voir .env.example.`)
    let url: URL
    try { url = new URL(value) } catch { throw new Error(`${name} n'est pas une URL : ${value}`) }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`${name} doit commencer par https:// ou http:// : ${value}`)
    return url.origin
  }
  const urls = { web: read('NEXT_PUBLIC_WEB_URL'), app: read('NEXT_PUBLIC_APP_URL') }
  if (urls.web === urls.app) throw new Error(`NEXT_PUBLIC_WEB_URL et NEXT_PUBLIC_APP_URL doivent différer (${urls.web}).`)
  return urls
}

export interface ZoneRedirect { source: string; destination: string; permanent: boolean }

/**
 * Redirections de l'application `from` (next.config.ts) : chaque adresse servie par l'autre y est renvoyée, paramètres
 * gardés (Next les ajoute). Liens anciens, favoris, e-mails déjà envoyés, et liens écrits en chemin relatif.
 * `permanent` : 308 en production, 307 en développement (un navigateur garde une redirection permanente sans limite).
 */
export function crossZoneRedirects(from: Zone, urls: ZoneUrls, permanent: boolean): ZoneRedirect[] {
  const target: Zone = from === 'web' ? 'app' : 'web'
  const paths: readonly string[] = target === 'app' ? APP_PATHS : WEB_PATHS
  return paths.flatMap(path => path === '/'
    ? [{ source: '/', destination: `${urls[target]}/`, permanent }]
    : [
        { source: path, destination: `${urls[target]}${path}`, permanent },
        { source: `${path}/:path*`, destination: `${urls[target]}${path}/:path*`, permanent },
      ])
}
