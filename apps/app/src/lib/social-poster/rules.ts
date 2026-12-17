import { PLATFORM_TENANT_ID } from '../ao/tenancy'
import type { PostImage } from '../social-content'
import type { OrganisationSettings } from '@mbc/core/organisation-settings'

// Affiche des publications sur les réseaux (ADR 0015) : règles pures, testées dans rules.test.ts. La plateforme dessine
// l'affiche elle-même (poster.tsx) ; seule la scène photo est demandée à un modèle d'image d'OpenAI (scene.ts).

/** Format unique publié partout : 4:5, le plus haut accepté par le fil Instagram, bien reçu par LinkedIn, Facebook et X. */
export const POSTER_WIDTH = 1080
export const POSTER_HEIGHT = 1350

/**
 * Photos des organisations clientes, payées par la clé OpenAI de Config IA (la même sert à la lecture des scans des appels
 * d'offres) : bornées par jour (UTC), par organisation et pour toutes ensemble, l'inscription étant libre. Au-delà,
 * l'affiche part sans photo. Ni la plateforme ni Wise Associates ne sont limitées ou comptées (sceneUnlimited).
 */
export const SCENE_DAILY_LIMITS = { perTenant: 10, allTenants: 100 } as const

/**
 * Photos sans limite par jour (décision du 2026-12-17) : la plateforme (offres de ses boîtes d'AO ; publication sans
 * organisation) et l'organisation à qui l'admin a ouvert les services à nos frais (`aoClientLookup`, Wise Associates).
 */
export function sceneUnlimited(tenantId: string, settings: Pick<OrganisationSettings, 'aoClientLookup'>): boolean {
  return !tenantId || tenantId === PLATFORM_TENANT_ID || settings.aoClientLookup
}

/**
 * Une publication « queued » (photo puis envoi à Make, en arrière-plan) se termine en 300 s au plus (maxDuration) :
 * au-delà, la fonction a été interrompue et la publication est tenue pour échouée (elle peut être relancée).
 */
export const QUEUED_MAX_MS = 6 * 60_000

export function isQueuedOverdue(createdAt: string, now: number): boolean {
  return now - Date.parse(createdAt) > QUEUED_MAX_MS
}

// Temps gardé pour l'envoi à Make (15 s) et les écritures en base après la photo.
const AFTER_SCENE_MS = 25_000
const MAX_SCENE_MS = 150_000
const MIN_SCENE_MS = 30_000

/**
 * Délai accordé à OpenAI pour la photo, d'après l'échéance de la fonction (début de la requête + maxDuration, moins une
 * marge) : null s'il ne reste pas assez de temps, l'affiche part alors sans photo.
 */
export function sceneTimeoutMs(deadline: number, now: number): number | null {
  const left = deadline - now - AFTER_SCENE_MS
  return left < MIN_SCENE_MS ? null : Math.min(MAX_SCENE_MS, left)
}

/** Attente avant un nouvel essai quand OpenAI ne dit pas combien de temps patienter : sa limite est par minute. */
const RATE_LIMIT_WAIT_MS = 20_000
/** Temps à laisser à OpenAI pour qu'un nouvel essai vaille l'attente : une photo prend 30 à 90 s. */
const RETRY_SCENE_MS = 60_000

/**
 * Attente avant de redemander la photo quand OpenAI refuse trop de demandes à la fois (429) : plusieurs offres publiées
 * d'affilée dépassent sa limite par minute. `retryAfter` : en-tête « retry-after » (secondes), avec une seconde de marge.
 * null : pas un refus passager (crédits épuisés compris, aussi en 429), ou plus assez de temps pour une photo ensuite.
 */
export function sceneRetryWaitMs(status: number, reason: string, retryAfter: string | null, deadline: number, now: number): number | null {
  if (status !== 429 || reason === NO_CREDIT) return null
  const seconds = retryAfter?.trim() ? Number(retryAfter) : NaN
  const wait = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 + 1_000 : RATE_LIMIT_WAIT_MS
  return (sceneTimeoutMs(deadline, now + wait) ?? 0) < RETRY_SCENE_MS ? null : wait
}

/**
 * Cache de l'affiche publique. Longue durée seulement pour une publication envoyée qui a sa photo : son image ne
 * changera plus. Sans photo, une relance peut en ajouter une à la même adresse : cache court. En cours ou en échec :
 * aucun cache.
 */
export function posterCacheControl(status: string, hasScene: boolean): string {
  if (status === 'queued' || status === 'failed') return 'no-store'
  return hasScene ? 'public, max-age=3600, s-maxage=86400' : 'public, max-age=60, s-maxage=60'
}

/** Identifiant réservé à l'affiche d'exemple (test de connexion à Make, pilote Zernio, aperçu dans /admin/social). */
export const SAMPLE_POSTER_ID = 'exemple'

const DOCUMENT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/

// L'extension .png est dans l'adresse : certains services de publication jugent le type d'un média à son URL.
export const posterUrl = (baseUrl: string, publicationId: string) => `${baseUrl.replace(/\/$/, '')}/api/social/poster/${publicationId}.png`

/** Segment « <id>.png » de la route publique → l'affiche d'exemple ou celle d'une publication ; null sinon. */
export function posterTarget(file: string): { kind: 'sample' } | { kind: 'post'; id: string } | null {
  const id = file.endsWith('.png') ? file.slice(0, -4) : ''
  if (id === SAMPLE_POSTER_ID) return { kind: 'sample' }
  return DOCUMENT_ID.test(id) ? { kind: 'post', id } : null
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const texts = (v: unknown, maxItems: number, max: number) =>
  (Array.isArray(v) ? v : []).map(x => text(x, max)).filter(Boolean).slice(0, maxItems)

/**
 * Champs de l'affiche relus dans la publication enregistrée (donnée de la base, éventuellement d'avant ce format : les
 * anciennes clés kie.ai sont ignorées). null si l'intitulé manque : rien à dessiner.
 */
export function parsePosterImage(raw: unknown): PostImage | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const title = text(r.title, 120)
  if (!title) return null
  return {
    title, company: text(r.company, 120), location: text(r.location, 120),
    facts: texts(r.facts, 4, 40), skills: texts(r.skills, 4, 40), tagline: text(r.tagline, 120),
  }
}

/** Affiche sans photo : taille du titre selon sa longueur, pour tenir sur trois lignes au plus dans la largeur de l'affiche. */
export function titleFontSize(title: string): number {
  if (title.length <= 22) return 104
  if (title.length <= 36) return 88
  if (title.length <= 52) return 72
  return 60
}

/** Affiche avec photo : largeur des textes dans le panneau de droite (poster.tsx). */
export const PANEL_TEXT_WIDTH = 420
// Largeur d'une capitale d'Inter ExtraBold, en em, prise large (« M », « W ») : le titre du panneau est en capitales,
// comme sur l'affiche de référence ; mesurée sur des intitulés réels rendus par poster.tsx.
export const UPPERCASE_CHAR_EM = 0.74
const PANEL_TITLE_MIN = 30

/**
 * Affiche avec photo : taille du titre (en capitales) dans le panneau, selon sa longueur (six lignes au plus) et son mot
 * le plus long, qui doit tenir sur une ligne (le rendu ne coupe pas un mot : il déborderait du panneau).
 */
export function panelTitleFontSize(title: string): number {
  const byLength = title.length <= 14 ? 80 : title.length <= 26 ? 66 : title.length <= 42 ? 54 : 44
  const longestWord = Math.max(1, ...title.split(/\s+/).map(w => w.length))
  const byWord = Math.floor(PANEL_TEXT_WIDTH / (longestWord * UPPERCASE_CHAR_EM))
  return Math.max(PANEL_TITLE_MIN, Math.min(byLength, byWord))
}

export type PosterFactIcon = 'location' | 'contract' | 'remote' | 'pay'
export interface PosterFact { icon: PosterFactIcon; label: string }

// Libellés du télétravail écrits par conditionLines (REMOTE, social-content.ts) ; un test vérifie qu'ils concordent.
const REMOTE_FACTS = new Set(['Présentiel', 'Hybride', 'Full remote'])

/**
 * Conditions de l'offre en ligne d'icônes (affiche avec photo, comme « IA | Recrutement | Innovation » de la référence) :
 * le lieu, puis les conditions enregistrées (contrat, télétravail, rémunération — conditionLines). La rémunération perd
 * son libellé (« TJM : 650 €/jour » → « 650 €/jour ») : l'icône le dit, et la colonne est étroite.
 */
export function posterFacts(image: PostImage): PosterFact[] {
  const facts: PosterFact[] = image.location ? [{ icon: 'location', label: image.location }] : []
  for (const fact of image.facts) {
    if (fact.includes('€')) facts.push({ icon: 'pay', label: fact.replace(/^[^:]*:\s*/, '') })
    else facts.push({ icon: REMOTE_FACTS.has(fact) ? 'remote' : 'contract', label: fact })
  }
  return facts.slice(0, 4)
}

/** Répartition des conditions en lignes : trois au plus sur une ligne, quatre en deux lignes de deux. */
export function factRows<T>(facts: T[]): T[][] {
  return facts.length <= 3 ? (facts.length ? [facts] : []) : [facts.slice(0, 2), facts.slice(2, 4)]
}

/**
 * Consigne de la scène photo. Elle ne contient aucun texte à écrire : la plateforme écrit tous les textes par-dessus,
 * parce que les modèles d'image écorchent les accents et les mots français.
 */
export function scenePrompt(image: PostImage): string {
  // Intitulé et compétences viennent du recruteur : sans guillemets ni caractères de contrôle, ils ne peuvent pas
  // fermer la citation pour ajouter leurs propres consignes.
  const clean = (s: string, max: number) => s.replace(/["“”«»\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  const title = clean(image.title, 120)
  const skills = image.skills.length ? `, key skills: ${image.skills.map(k => clean(k, 40)).join(', ')}` : ''
  // Lumière, sourires, énergie : demande de l'utilisateur du 2026-12-02, d'après des affiches de référence (photo de bureau
  // en plein jour, collègues qui rient ensemble). Portrait : la photo occupe la gauche de l'affiche, le panneau des textes
  // couvre la droite (poster.tsx).
  // Second essai du même jour : la première photo générée était pâle (murs blancs, tons froids, personnes coupées par le
  // panneau) ; la référence a des couleurs chaudes et saturées et un groupe serré, visages en grand.
  // Troisième essai (2026-12-03) : les visages remplissaient la photo, sans rien autour ; la référence montre le groupe
  // de plus loin, à mi-corps, avec le bureau autour (fenêtres, plantes, table, ordinateur, tasse, carnet).
  return [
    `Photorealistic, vibrant and joyful lifestyle photograph for a recruitment campaign, matching this exact role: "${title}"${skills}.`,
    'Show the real environment, tools and activity of this job (examples: data engineers around a laptop; cybersecurity consultants in a security operations room; a project manager leading a lively workshop at a whiteboard; cloud architects sketching an architecture together; developers pair programming).',
    'Three diverse professionals in smart casual attire gathered around a wooden desk (one or two seated, one standing and leaning in), genuinely laughing and smiling with big bright smiles, high energy, a candid moment of teamwork, looking at each other or at their work rather than at the camera.',
    'Medium-wide shot from a few meters away: people seen from the waist up, filling only the middle of the frame height with space above their heads; the surrounding office clearly visible behind them, the desk in the foreground with a laptop, a coffee mug, an orange notebook and a pen.',
    'Warm golden sunlight streaming through large windows of a modern office, lush green plants, warm wood, one person wearing a bright orange or rust shirt, orange chairs and a few orange details in the background.',
    'Rich, saturated, warm colors with strong contrast, premium advertising photography, moderate depth of field (background softly blurred but recognizable); not pastel, not washed out, not cold, not bluish, no plain white walls.',
    'Vertical portrait composition: the whole group of people stays inside the left half of the frame, nobody in the right half; the right half of the frame is a soft out-of-focus warm office background.',
    'Absolutely no text, letters, numbers, logos, watermarks, signs or readable screens anywhere in the image (any laptop screen is turned away or blurred).',
  ].join(' ')
}

const NO_CREDIT = 'crédits OpenAI épuisés'

/** Échec de l'API d'images d'OpenAI traduit pour l'admin (« Affiche sans photo : … »), sans jamais recopier la clé. */
export function sceneFailureReason(status: number, body: string, apiKey: string): string {
  let code = ''
  let message = ''
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; message?: unknown } }
    code = typeof parsed.error?.code === 'string' ? parsed.error.code : ''
    message = typeof parsed.error?.message === 'string' ? parsed.error.message : ''
  } catch {
    // Corps non JSON (passerelle, page d'erreur) : seul le statut HTTP est exploitable.
  }
  if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached') return NO_CREDIT
  if (status === 401) return 'clé OpenAI refusée (Config IA)'
  if (code === 'moderation_blocked' || code === 'content_policy_violation') return 'image refusée par la modération d’OpenAI'
  if (code === 'model_not_found' || status === 404) return 'modèle d’image introuvable ou non autorisé (OPENAI_IMAGE_MODEL)'
  if (status === 429) return 'limite par minute d’OpenAI encore atteinte après plusieurs essais : relancez la publication'
  if (status >= 500 || !message) return `OpenAI indisponible (${status})`
  return `OpenAI : ${(apiKey ? message.replaceAll(apiKey, '[clé]') : message).slice(0, 200)}`
}
