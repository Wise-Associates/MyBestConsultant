import type { ZoneUrls } from '@mbc/core/zones'
import { replaceNames, words } from '@/lib/ao/name-match'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'
import { maskContacts } from '@/lib/contact-mask'

// Adresses d'origine renvoyées par l'API RAG (demande du 2026-12-23) : le CV, la page de l'AO dans MBC et son annonce
// d'origine, la page publique de l'offre. Règles pures, testées dans rag-links.test.ts. L'API ne donne aucun accès de
// plus : chaque page de MBC vérifie elle-même la session et l'organisation de la personne qui clique.

/** Lien protégé d'un CV : /cv/<kind>/<id> ouvre le fichier d'origine à qui en a le droit (cvFileHref). */
export const cvLinkUrl = (kind: CvLinkSource['kind'], id: string, urls: ZoneUrls) => `${urls.app}/cv/${kind}/${id}`

/** Page d'un AO dans MBC : l'admin lit ceux de la plateforme, les recruteurs ceux de leur organisation. */
export const aoPageUrl = (offerId: string, organisationId: string, urls: ZoneUrls) =>
  `${urls.app}${organisationId === PLATFORM_TENANT_ID ? '/admin/candidats' : '/recruiter/parametres/boites-ao'}/${offerId}`

/** Page publique d'une offre, sur www (adresse canonique). */
export const jobPageUrl = (jobId: string, urls: ZoneUrls) => `${urls.web}/jobs/${jobId}`

// Pages d'une personne ou messageries directes : jamais une annonce.
const PERSON_HOST = /^(?:wa\.me|t\.me|(?:api\.|web\.)?whatsapp\.com|(?:www\.)?calendly\.com)$/i
const PERSON_PROFILE = /^(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|pub)\//i
// Accès nominatif d'un portail (« ?token=… ») : l'API sert les AO de toutes les organisations, il ne doit pas la suivre.
const SECRET_PARAM = /[?&;#](?:access_?token|id_?token|token|auth|sig|signature|api_?key|key|password|pwd|jsessionid|session_?id|sid)=/i
/** Nom collé (« jeannedurand ») cherché à partir de cette longueur : « li an » est aussi dans « brilliant ». */
const JOINED_NAME_MIN = 8

/**
 * Annonce d'origine d'un AO, citée par l'e-mail ; null sans adresse web, ou si l'adresse porte un accès ou désigne une
 * personne (e-mail, téléphone, profil, nom complet d'un expéditeur ou de l'interlocuteur) : l'API ne donne ni nom ni
 * coordonnée (ADR 0071). Dans le doute, null : la page de l'AO dans MBC garde le lien. `people` : noms à retirer de l'AO
 * (personNames) ; seuls ceux d'au moins deux mots comptent (« martin » est aussi dans « saint-martin »), et pas dans le nom
 * de domaine : un intermédiaire signe souvent du nom de son site. Adresse rendue normalisée (guillemets et « < » encodés).
 */
export function originalAdUrl(raw: string, people: string[][]): string | null {
  let url: URL
  try { url = new URL(raw) } catch { return null }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
  if (PERSON_HOST.test(url.hostname) || PERSON_PROFILE.test(url.hostname + url.pathname)) return null
  const path = decoded(url.pathname + url.search + url.hash)
  if (path.includes('@') || SECRET_PARAM.test(path) || maskContacts(path) !== path) return null
  const fullNames = people.filter(name => name.length > 1)
  const joined = words(path).join('')
  if (fullNames.some(name => name.join('').length >= JOINED_NAME_MIN && joined.includes(name.join('')))) return null
  return replaceNames(path, fullNames, '') === path ? url.href : null
}

/** Texte d'une adresse, décodé jusqu'à trois fois (« %2540 ») ; une suite mal encodée est gardée telle quelle. */
function decoded(text: string): string {
  let out = text
  for (let i = 0; i < 3; i++) {
    const next = out.replace(/(?:%[0-9a-f]{2})+/gi, run => {
      try { return decodeURIComponent(run) } catch { return run }
    })
    if (next === out) break
    out = next
  }
  return out.normalize('NFKC') // « ＠ » pleine chasse
}

// ─── Ouverture du CV ───────────────────────────────────────────────────────────────────────────────────────────────

/** CV désigné par un lien, relu au moment du clic ; `fileId` vide : pas (ou plus) de fichier. */
export type CvLinkSource =
  | { kind: 'candidate'; role: string; optedOut: boolean; fileId: string }
  | { kind: 'vivier'; tenantId: string; fileId: string }

/**
 * Fichier que le lien ouvre à cette personne, ou null. Mêmes droits que les routes des fichiers (/api/cv, /api/vivier-cv),
 * qui les vérifient de nouveau : CV d'un candidat pour tout recruteur et l'admin, CV d'un vivier pour son organisation
 * seulement. Comme l'API, le lien ne sert plus un candidat qui refuse d'être contacté.
 */
export function cvFileHref(viewer: { role?: string; tenantId?: string }, cv: CvLinkSource): string | null {
  if (viewer.role !== 'recruiter' && viewer.role !== 'admin') return null
  if (!cv.fileId) return null
  if (cv.kind === 'vivier') {
    return viewer.tenantId && viewer.tenantId === cv.tenantId ? `/api/vivier-cv/${encodeURIComponent(cv.fileId)}` : null
  }
  return cv.role === 'candidate' && !cv.optedOut ? `/api/cv/${encodeURIComponent(cv.fileId)}` : null
}
