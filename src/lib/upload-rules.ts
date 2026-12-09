// Envois de fichiers par /api/upload (revue de sécurité du 2026-12-09 : la route n'exigeait aucune session, n'importe qui
// déposait 10 Mo dans le bucket public des logos ou dans celui des CV). Règles pures, testées dans upload-rules.test.ts.

export type UploadKind = 'cv' | 'image' | 'vivier'

/** Tailles maximales : celles des buckets (cvs 10 Mo, logos 2 Mo, appwrite.config.json). */
export const UPLOAD_MAX_BYTES: Record<UploadKind, number> = { cv: 10 * 1024 * 1024, vivier: 10 * 1024 * 1024, image: 2 * 1024 * 1024 }

/** Corps de requête au-delà duquel rien n'est lu (le plus gros fichier et la place du formulaire). */
export const UPLOAD_MAX_BODY_BYTES = UPLOAD_MAX_BYTES.cv + 64 * 1024

/**
 * Envois par jour (UTC) : par compte (admin : pages du site), pour toute la plateforme (l'admin n'y est pas compté :
 * des comptes jetables ne doivent pas l'empêcher d'envoyer). CV des viviers à part : un import en compte des centaines
 * (le quota métier de l'organisation est pris ensuite par registerVivierCv, ADR 0067).
 */
export const UPLOAD_DAILY_LIMITS = { user: 30, admin: 300, all: 3000, vivierUser: 600, vivierAll: 6000 } as const

/** Enregistrements d'un CV de profil par jour et par candidat (chacun fait extraire le profil par l'IA). */
export const CV_PROFILE_DAILY_LIMIT = 10

/** Délai pendant lequel un fichier envoyé peut être rattaché (CV du profil). */
export const UPLOAD_FRESH_MS = 15 * 60_000

/**
 * Ce que `role` peut envoyer dans `bucket` (champ du formulaire) ; null : refusé. Images (bucket des logos) : photo du
 * candidat, images des pages du site (admin). CV (bucket des CV, par défaut) : le candidat, pour son profil. CV d'un
 * vivier : le recruteur (et l'admin, qui a un vivier).
 */
export function uploadKindFor(role: string, bucket: unknown): UploadKind | null {
  if (bucket === 'logos') return role === 'candidate' || role === 'admin' ? 'image' : null
  // CV importé dans un vivier (ADR 0074 : il passait directement du navigateur au bucket, ouvert à tous).
  if (bucket === 'vivier') return role === 'recruiter' || role === 'admin' ? 'vivier' : null
  if (bucket === null || bucket === undefined || bucket === '' || bucket === 'cvs') return role === 'candidate' ? 'cv' : null
  return null
}

const startsWith = (bytes: Uint8Array, signature: number[], at = 0) => signature.every((b, i) => bytes[at + i] === b)

/** Extension lue dans les premiers octets, acceptée pour `kind` ; null : refusé (le nom ou le type annoncés ne comptent pas). */
export function detectedExtension(bytes: Uint8Array, kind: UploadKind): string | null {
  if (kind === 'image') {
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg'
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
    if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp'
    return null
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'docx'
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'doc'
  return null
}

/**
 * Nom enregistré : celui du fichier sans chemin ni caractère de contrôle, 120 caractères au plus, avec l'extension lue
 * dans ses octets (le bucket vérifie l'extension ; le nom sert de nom de téléchargement du CV).
 */
export function storedFileName(original: string, ext: string): string {
  const base = original.split(/[\\/]/).pop() ?? ''
  const clean = base.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\.[^.]*$/, '').trim().slice(0, 120)
  return `${clean || 'fichier'}.${ext}`
}

/** Permission posée sur un CV envoyé (profil, vivier) : elle désigne celui qui l'a envoyé (le bucket ne s'en sert pas pour l'accès). */
export const ownerPermission = (authId: string) => `read("user:${authId}")`

/** Le fichier a été envoyé par ce compte (permission posée à l'envoi). */
export function sentBy(permissions: string[], authId: string): boolean {
  return authId !== '' && permissions.includes(ownerPermission(authId))
}

/** Taille maximale d'une page de profil LinkedIn lue pour sa photo (balise og:image en tête de page). */
export const LINKEDIN_PAGE_MAX_BYTES = 2 * 1024 * 1024

/**
 * Adresse https d'un hôte permis, sans identifiant ni port : `linkedin.com` et ses sous-domaines pour la page du profil,
 * `licdn.com` (son CDN d'images) pour la photo. Avant le 2026-12-09, « contient linkedin.com » laissait passer
 * `linkedin.com.exemple.test` et la photo pouvait être n'importe quelle adresse (même interne) : le serveur la lisait et
 * la publiait dans le bucket public des logos.
 */
export function isAllowedLinkedinUrl(raw: string, kind: 'page' | 'image'): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  const domain = kind === 'page' ? 'linkedin.com' : 'licdn.com'
  const host = u.hostname.toLowerCase()
  return u.protocol === 'https:' && !u.username && !u.password && u.port === '' && (host === domain || host.endsWith(`.${domain}`))
}
