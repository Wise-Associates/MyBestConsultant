import { originOf } from './zones'

// Règles pures de l'image d'aperçu des liens (LinkedIn, X, Slack…) : quel logo le serveur a le droit de télécharger
// et dans quel format il peut le dessiner. Utilisées par packages/ui/src/og-image.tsx ; testées dans og-logo.test.ts.

/**
 * Origine du site public (www), sans barre finale : base des URL absolues des balises og:image (metadataBase du layout
 * racine des deux applications : une offre ouverte sur app pointe aussi vers www), du plan du site et des adresses
 * canoniques. NEXT_PUBLIC_WEB_URL est exigée par next.config.ts ; la valeur de repli ne sert qu'aux tests et scripts.
 */
export const SITE_URL = originOf(process.env.NEXT_PUBLIC_WEB_URL || 'https://www.mybestconsultant.fr')

/** Logo plus lourd : ignoré (l'image d'aperçu doit rester rapide à produire). */
export const MAX_LOGO_BYTES = 5 * 1024 * 1024

export type LogoFormat = 'png' | 'jpeg' | 'gif' | 'svg'

const MIME: Record<LogoFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
}

/**
 * Le serveur ne télécharge un logo que sur l'Appwrite du site, en HTTPS : l'adresse du logo d'une marque employeur
 * est saisie par un recruteur, et un téléchargement libre ferait du serveur un relais vers n'importe quelle adresse
 * (réseau interne compris). Toute autre adresse : pas de logo, le nom du site est écrit à la place.
 */
export function isAllowedLogoUrl(url: string, appwriteEndpoint: string | undefined): boolean {
  if (!url || !appwriteEndpoint) return false
  let logo: URL
  let endpoint: URL
  try {
    logo = new URL(url)
    endpoint = new URL(appwriteEndpoint)
  } catch {
    return false
  }
  return logo.protocol === 'https:' && logo.origin === endpoint.origin && !logo.username && !logo.password
}

/**
 * Format d'après les premiers octets, pas d'après l'en-tête ni l'extension : le moteur de rendu (Satori) ne sait
 * dessiner que PNG, JPEG, GIF et SVG ; un WebP ou un fichier inconnu donne `null` (nom du site écrit à la place).
 */
export function sniffLogoFormat(bytes: Uint8Array): LogoFormat | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png'
  if (starts(0xff, 0xd8, 0xff)) return 'jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'gif'
  // SVG : texte dont la première balise, après BOM, prologue XML, commentaires et doctype, est <svg.
  let head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096)).replace(/^﻿/, '')
  let previous: string
  do {
    previous = head
    head = head.trimStart().replace(/^<\?[\s\S]*?\?>|^<!--[\s\S]*?-->|^<!DOCTYPE[^>]*>/i, '')
  } while (head !== previous)
  return /^<svg[\s>]/i.test(head) ? 'svg' : null
}

export function logoDataUri(bytes: Uint8Array, format: LogoFormat): string {
  return `data:${MIME[format]};base64,${Buffer.from(bytes).toString('base64')}`
}
