import { parseModelJson } from '@/lib/ai/model-json'
import { createHash, createHmac, timingSafeEqual } from 'crypto'
import { AppwriteException, ID, Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@/lib/appwrite/client'
import { DB_ID, COLLECTIONS } from '@/lib/appwrite/config'
import { getJobById } from '@/lib/appwrite/jobs'
import { getBrandByTenantId } from '@/lib/appwrite/brand'
import { listAllDocuments } from '@/lib/appwrite/list-all'
import { callLLM } from '@/lib/ai/llm-router'
import { CALENDLY_URL } from '@/lib/site-links'
import {
  DEFAULT_SOCIAL_CONFIG, NETWORKS, NETWORK_LABEL, SAMPLE_JOB, WISE_POLES, brandPresentation, buildContent, fallbackCopy, jobLiteOf, normalizeCopy, sanitizeSocialConfig, unreviewedCopy,
  type CopyDraft, type JobLite, type Network, type PostImage, type SocialConfig, type SocialContent, type SocialEdits,
} from '@/lib/social-content'
import { SAMPLE_POSTER_ID, SCENE_DAILY_LIMITS, isQueuedOverdue, parsePosterImage, posterUrl, sceneTimeoutMs } from '@/lib/social-poster/rules'
import { isPublicationStopped } from '@/lib/ao/state'
import { CHANNEL_ENV, checkBufferChannel, createBufferPost, imageUrlProblem } from '@/lib/buffer'
import { ACCOUNT_ENV, FACEBOOK_PAGE_ENV, LINKEDIN_ORGANIZATION_ENV, checkZernioAccount, idempotencyKey, isOrganizationUrn, publishOnZernio } from '@/lib/zernio'
import { planDelivery } from '@/lib/social-targets'
import type { SocialPreview } from '@/lib/ao/publication-social'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'
import { STOPPED_DIFFUSION_ERROR, diffusionStopOutcome, isStoppedDiffusion, stopsDelivery } from '@/lib/publication-stop'
import type { Job } from '@/types'

// Publication multi-réseaux (Modules 9 et 15) — orchestration côté plateforme.
// Flux (ADR 0015) : offre créée → contenu préparé (lib/social-content, textes par l'IA de Config IA) et publication
// « queued » (prepareSocialPost) → en arrière-plan, photo de la scène par OpenAI puis envoi (deliverSocialPost) de
// l'affiche dessinée par la plateforme (/api/social/poster/<id>.png) :
// - Zernio configuré (ADR 0064) : la plateforme publie elle-même sur chaque réseau relié par l'API de Zernio et
//   enregistre les résultats, avec l'adresse des posts (deliverDirect) ;
// - sinon Buffer configuré (ADR 0056) : même chose par l'API de Buffer, sans adresse des posts ;
// - sinon, webhook Make → Make publie via Buffer sur LinkedIn / Instagram / Facebook / X → Make rappelle
//   /api/social/callback avec les résultats.

export type SocialStatus = 'queued' | 'sent' | 'images_ready' | 'published' | 'partial' | 'failed'

export interface NetworkResult { network: Network; status: 'published' | 'scheduled' | 'failed' | 'skipped'; url?: string; error?: string }

export interface SocialPost {
  /** Envoyée à Make mais aucune confirmation reçue depuis plus de 10 minutes (Make n'a pas rappelé la plateforme). */
  stale: boolean
  /** Raison pour laquelle l'affiche est partie sans photo (vide : photo présente, ou publication pas encore envoyée). */
  posterNote: string
  id: string
  jobId: string
  jobTitle: string
  tenantId: string
  status: SocialStatus
  trigger: 'auto' | 'manual'
  requestedBy: string
  caption: string
  images: string[]
  results: NetworkResult[]
  error: string
  attempts: number
  createdAt: string
  sentAt: string | null
  completedAt: string | null
}

const CONFIG_ID = 'config'
const origin = () => process.env.NEXT_PUBLIC_APP_URL ?? 'https://mybestconsultant.fr'
const secret = () => process.env.SOCIAL_WEBHOOK_SECRET ?? ''
const webhookUrl = () => process.env.MAKE_SOCIAL_WEBHOOK_URL ?? ''

// https obligatoire en production ; en développement, un Make local (http://localhost) est accepté pour les tests.
export const isMakeConfigured = () =>
  (/^https:\/\//.test(webhookUrl()) || (process.env.NODE_ENV !== 'production' && /^http:\/\/localhost[:/]/.test(webhookUrl()))) && secret().length >= 16
/** Identifiant de chaque réseau lu dans les variables `envNames` (vide : réseau non relié à l'outil). */
const targetsFrom = (envNames: Record<Network, string>): Partial<Record<Network, string>> =>
  Object.fromEntries(NETWORKS.map(n => [n, (process.env[envNames[n]] ?? '').trim()]).filter(([, id]) => id))

const zernioApiKey = () => (process.env.ZERNIO_API_KEY ?? '').trim()
const zernioAccounts = () => targetsFrom(ACCOUNT_ENV)
const zernioOrganizationUrn = () => (process.env[LINKEDIN_ORGANIZATION_ENV] ?? '').trim()
/**
 * Publication par l'API de Zernio (ADR 0064) : prioritaire sur Buffer et Make quand elle est configurée. Comme pour
 * Buffer, LinkedIn est obligatoire (compte et page entreprise) : sans eux, la voie précédente garde la main ; Facebook,
 * Instagram et X s'ajoutent chacun avec son compte.
 */
export const isZernioConfigured = () => zernioApiKey().length > 0 && !!zernioAccounts().linkedin && isOrganizationUrn(zernioOrganizationUrn())

const bufferApiKey = () => process.env.BUFFER_API_KEY ?? ''
/** Canal Buffer de chaque réseau (vide : réseau non relié à Buffer). */
const bufferChannels = () => targetsFrom(CHANNEL_ENV)
/**
 * Publication directe par l'API de Buffer (ADR 0056) : prioritaire sur Make quand elle est configurée (et Zernio ne
 * l'est pas). Le canal LinkedIn reste obligatoire : sans lui, l'ancien circuit (Make, puis LinkedIn direct en secours)
 * garde la main ; Facebook, Instagram et X s'ajoutent chacun avec son canal.
 */
export const isBufferConfigured = () => bufferApiKey().length > 0 && !!bufferChannels().linkedin
/** Outil de diffusion direct en service et ses réseaux reliés (affichés dans /admin/social) ; null : Make ou rien. */
export const directDelivery = (): { tool: 'Zernio' | 'Buffer'; networks: Network[] } | null => {
  if (isZernioConfigured()) { const a = zernioAccounts(); return { tool: 'Zernio', networks: NETWORKS.filter(n => !!a[n]) } }
  if (isBufferConfigured()) { const c = bufferChannels(); return { tool: 'Buffer', networks: NETWORKS.filter(n => !!c[n]) } }
  return null
}
/** Une voie de diffusion existe : Zernio, sinon Buffer en direct, sinon Make. */
export const isDiffusionConfigured = () => isZernioConfigured() || isBufferConfigured() || isMakeConfigured()
/** Outils de configuration visibles uniquement pour les développeurs (local, ou production avec SOCIAL_DEV_TOOLS=1). */
export const isDevToolsEnabled = () => process.env.NODE_ENV !== 'production' || process.env.SOCIAL_DEV_TOOLS === '1'
export const callbackUrl = () => `${origin()}/api/social/callback`

/**
 * Adresse du site SANS redirection. Si NEXT_PUBLIC_APP_URL pointe sur « mybestconsultant.fr » alors que le site répond
 * sur « www.mybestconsultant.fr », l'appel de retour de Make recevait une redirection 308 : les clients HTTP retirent
 * l'en-tête Authorization en changeant de domaine, le rappel était refusé (401) et la publication restait « en cours »
 * à vie. On suit donc la redirection une fois (mémorisée) et on donne à Make l'adresse finale.
 */
let canonical: { at: number; value: string } | null = null
export async function canonicalOrigin(): Promise<string> {
  const base = origin().replace(/\/$/, '')
  if (canonical && Date.now() - canonical.at < 6 * 3600_000) return canonical.value
  let value = base
  try {
    const r = await fetch(base, { method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(4000) })
    const loc = r.headers.get('location')
    if (r.status >= 300 && r.status < 400 && loc) {
      const u = new URL(loc, base)
      if (u.protocol === 'https:' || u.hostname === 'localhost') value = u.origin
    }
  } catch { /* on garde l'adresse configurée */ }
  canonical = { at: Date.now(), value }
  return value
}
export const canonicalCallbackUrl = async () => `${await canonicalOrigin()}/api/social/callback`

// ── Configuration (document « config » de la collection) ─────────────────────────────────────

export async function getSocialConfig(): Promise<SocialConfig> {
  try {
    const { databases } = createAdminClient()
    const doc = await databases.getDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, CONFIG_ID)
    return sanitizeSocialConfig(JSON.parse((doc.payloadJson as string) || '{}'))
  } catch {
    return DEFAULT_SOCIAL_CONFIG
  }
}

export async function saveSocialConfig(input: unknown): Promise<SocialConfig> {
  const cfg = sanitizeSocialConfig(input)
  const { databases } = createAdminClient()
  const data = { jobId: CONFIG_ID, status: 'config', payloadJson: JSON.stringify(cfg) }
  try { await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, CONFIG_ID, data) }
  catch { await databases.createDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, CONFIG_ID, data) }
  return cfg
}

// ── Documents ────────────────────────────────────────────────────────────────────────────────

const parse = <T,>(raw: unknown, fallback: T): T => { try { return typeof raw === 'string' && raw ? JSON.parse(raw) as T : fallback } catch { return fallback } }

const STALE_MS = 10 * 60_000   // sans aucun rappel de Make au-delà : on n'affiche plus « en cours »
const IDLE_MS = 3 * 60_000     // résultats reçus mais plus rien de nouveau : les réseaux restants ne sont pas configurés côté Make

function docToPost(d: Models.Document): SocialPost {
  const r = d as unknown as Record<string, unknown>
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '')
  const results = parse<NetworkResult[]>(r.resultsJson, [])
  let status = (s('status') || 'queued') as SocialStatus
  let error = s('error')
  const now = Date.now()
  // Photo puis envoi à Make durent 300 s au plus : au-delà, la fonction a été interrompue, rien n'est parti.
  if (status === 'queued' && isQueuedOverdue(d.$createdAt, now)) {
    status = 'failed'
    error ||= 'Préparation interrompue (délai dépassé) : relancez la publication.'
  }
  // Des résultats sont arrivés (ex. LinkedIn) mais pas ceux des autres réseaux activés — et plus rien depuis 3 min : on conclut sur ce qui a été reçu.
  if (status === 'images_ready' && results.length > 0 && now - Date.parse(d.$updatedAt) > IDLE_MS) {
    const counted = results.filter(x => x.status !== 'skipped')
    const ok = counted.filter(x => x.status === 'published' || x.status === 'scheduled').length
    status = ok === 0 ? 'failed' : ok === counted.length ? 'published' : 'partial'
  }
  const inFlight = status === 'queued' || status === 'sent' || status === 'images_ready'
  const lastActivity = Date.parse((r.sentAt as string | null) || d.$createdAt)
  return {
    stale: inFlight && now - Math.max(lastActivity, Date.parse(d.$updatedAt)) > STALE_MS,
    posterNote: (() => { const note = parse<{ posterNote?: unknown } | null>(r.payloadJson, null)?.posterNote; return typeof note === 'string' ? note : '' })(),
    id: d.$id, jobId: s('jobId'), jobTitle: s('jobTitle'), tenantId: s('tenantId'), status,
    trigger: r.trigger === 'manual' ? 'manual' : 'auto', requestedBy: s('requestedBy'), caption: s('caption'),
    images: parse<string[]>(r.imagesJson, []), results, error,
    attempts: typeof r.attempts === 'number' ? r.attempts : 0, createdAt: d.$createdAt,
    sentAt: (r.sentAt as string | null) || null, completedAt: (r.completedAt as string | null) || null,
  }
}

export async function listRecentPosts(limit = 50): Promise<SocialPost[]> {
  const { databases } = createAdminClient()
  const res = await databases.listDocuments(DB_ID, COLLECTIONS.SOCIAL_POSTS, [Query.notEqual('status', 'config'), Query.orderDesc('$createdAt'), Query.limit(limit)])
  return res.documents.map(docToPost)
}

/**
 * Dernière publication de chaque offre d'un tenant (colonne « Diffusion » du tableau de bord recruteur). Toutes ses
 * publications sont lues (200 au plus avant : les offres plus anciennes paraissaient jamais diffusées), sans le corps
 * envoyé à Make : seuls l'état, les résultats et les dates sont remplis. Les erreurs remontent à l'appelant.
 */
export async function latestPostsByJob(tenantId: string): Promise<Record<string, SocialPost>> {
  const { databases } = createAdminClient()
  const docs = await listAllDocuments(databases, DB_ID, COLLECTIONS.SOCIAL_POSTS, [
    Query.equal('tenantId', tenantId),
    // Avec Query.select, Appwrite ne renvoie que les champs nommés, $id et dates comprises (docToPost en a besoin).
    Query.select(['$id', '$createdAt', '$updatedAt', 'jobId', 'status', 'resultsJson', 'sentAt', 'error']),
    Query.orderDesc('$createdAt'),
  ])
  const out: Record<string, SocialPost> = {}
  for (const d of docs) { const p = docToPost(d); if (!out[p.jobId]) out[p.jobId] = p }
  return out
}

/**
 * État de la dernière diffusion de chaque offre `jobIds` (suivi du tableau AO), 25 offres au plus par appel (taille
 * d'une requête Appwrite). Seuls les champs de l'état sont lus : pas le corps envoyé à Make (jusqu'à 20 000 caractères
 * par publication). Les erreurs remontent à l'appelant.
 */
export async function latestSocialStateByJob(jobIds: string[]): Promise<Map<string, Pick<SocialPost, 'status' | 'stale' | 'results'> & { stopped: boolean }>> {
  const out = new Map<string, Pick<SocialPost, 'status' | 'stale' | 'results'> & { stopped: boolean }>()
  if (!jobIds.length) return out
  const { databases } = createAdminClient()
  const PAGE = 100
  let cursor: string | undefined
  for (;;) {
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.SOCIAL_POSTS, [
      Query.equal('jobId', jobIds),
      // Avec Query.select, Appwrite ne renvoie que les champs nommés, $id et dates comprises (docToPost en a besoin).
      Query.select(['$id', '$createdAt', '$updatedAt', 'jobId', 'status', 'resultsJson', 'sentAt', 'error']),
      Query.orderDesc('$createdAt'), Query.limit(PAGE), ...(cursor ? [Query.cursorAfter(cursor)] : []),
    ])
    for (const d of res.documents) {
      const p = docToPost(d)
      const stopped = isStoppedDiffusion(p.status, p.error)
      if (!out.has(p.jobId)) out.set(p.jobId, { status: p.status, stale: p.stale, results: p.results, stopped })
    }
    if (res.documents.length < PAGE) return out
    cursor = res.documents[res.documents.length - 1].$id
  }
}

export async function getPost(id: string): Promise<SocialPost | null> {
  try { const { databases } = createAdminClient(); return docToPost(await databases.getDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id)) } catch { return null }
}

// ── Rédaction ────────────────────────────────────────────────────────────────────────────────

/** AO des boîtes de la plateforme (« admin ») et offres partagées de l'admin (sans organisation) : publiées au nom de Wise Associates. */
export const isPlatformTenant = (tenantId: string | undefined) => !tenantId || tenantId === PLATFORM_TENANT_ID

/**
 * Organisation de l'offre pour les textes des réseaux : son nom (vide : l'entreprise affichée de l'offre le remplace) et
 * sa présentation tirée de sa marque employeur (ADR 0058). Facultatifs : sans document d'organisation (la plateforme
 * « admin » n'en a pas forcément) ou illisible, rien (getBrandByTenantId).
 */
export async function tenantForSocial(tenantId: string | undefined): Promise<{ name: string; about: string }> {
  const brand = tenantId ? await getBrandByTenantId(tenantId) : null
  return brand ? { name: brand.name, about: brandPresentation(brand.profile.about, brand.profile.tagline) } : { name: '', about: '' }
}

export function jobToLite(job: Job, company: string, about = ''): JobLite {
  return jobLiteOf({ ...job, id: job.$id }, company || job.companyName || '', isPlatformTenant(job.tenantId), about)
}

/** L'IA reformule l'offre en accroche + puces ; en cas d'échec, repli automatique (la publication ne dépend jamais de l'IA). */
export async function generateCopy(job: JobLite): Promise<CopyDraft> {
  if (process.env.SOCIAL_COPY_AI === 'off') return fallbackCopy(job) // coupe-circuit (tests / recette)
  try {
    const { content } = await callLLM([{
      role: 'user',
      content: `Offre : ${job.title}\nEntreprise : ${job.company}\nLieu : ${job.location}\nCompétences : ${job.skills.join(', ')}\nDescription : ${job.description}`,
    }], `Tu es community manager d'une plateforme de recrutement IT. À partir d'une offre d'emploi, rédige en français un contenu pour les réseaux sociaux : percutant, sobre, sans emoji, sans promesse inventée, uniquement des informations présentes dans l'offre.
Réponds UNIQUEMENT avec un JSON valide, sans markdown :
{"hook":"accroche de 70 caractères maximum","tagline":"une phrase d'accroche inspirante de 85 caractères maximum, propre à ce poste, sans point d'exclamation","pitch":"2 à 3 phrases de présentation","missionBullets":["3 puces de 80 caractères maximum sur la mission"],"profileBullets":["3 à 5 compétences ou qualités clés, 35 caractères maximum chacune"],"context":"1 à 2 phrases, 300 caractères maximum, qui présentent le projet ou la mission : l'organisation telle que l'offre la désigne, ce qu'elle entreprend et dans quel cadre ; sans t'adresser au candidat","pole":"le pôle d'expertise de Wise Associates dont relève ce poste, exactement l'un de : ${WISE_POLES.join(', ')} ; chaîne vide si aucun ne convient","hashtags":["3 à 6 hashtags des principales expertises techniques ou métier demandées par l'offre (compétences, technologies, domaines), dans l'ordre d'importance, chacun en un seul mot sans accent ni espace ni #, écrit avec les mots de l'offre (ex. RisqueDeLiquidite, Java, AWS) ; aucun hashtag générique (recrutement, emploi, job) ni absent de l'offre"]}`, { timeoutMs: 30_000 })
    const m = content.match(/\{[\s\S]*\}/)
    return normalizeCopy(m ? parseModelJson(m[0]) : null, job)
  } catch (e) {
    // Repli prévu : la publication ne dépend jamais de l'IA, mais l'admin doit pouvoir savoir pourquoi.
    console.warn('[social] textes par repli, IA indisponible :', e instanceof Error ? e.message.slice(0, 200) : e)
    return fallbackCopy(job)
  }
}

/** Toujours le Calendly de My Best Consultant (réglage admin, sinon lien par défaut du site) — jamais celui d'un recruteur. */
export const resolveCalendly = (cfg: SocialConfig): string => cfg.calendlyUrl || CALENDLY_URL

/**
 * Post LinkedIn à montrer avant la publication d'une offre de l'organisation `jobTenantId` (AO, ADR 0058) : réglages
 * que la diffusion lira, ou la raison pour laquelle aucun post ne partira (mêmes conditions que tryAutoPublishJob).
 */
export async function linkedInPreviewOf(jobTenantId: string, jobId: string): Promise<SocialPreview> {
  const cfg = await getSocialConfig()
  if (!cfg.autoPublish || !isDiffusionConfigured()) {
    return { settings: null, notice: '', off: 'La diffusion automatique sur les réseaux est désactivée (réglages de la plateforme) : la publication ne préparera pas ce post. Seul l’ancien envoi direct sur LinkedIn, s’il est configuré, publierait un texte court tiré de l’offre.' }
  }
  if (!cfg.networks.linkedin) return { settings: null, notice: '', off: 'LinkedIn n’est pas coché dans les réglages de diffusion de la plateforme : aucun post LinkedIn ne partira.' }
  const tenant = await tenantForSocial(jobTenantId)
  return {
    settings: {
      config: cfg, baseUrl: await canonicalOrigin(), calendlyUrl: resolveCalendly(cfg), jobId,
      tenantName: tenant.name, publisherAbout: tenant.about, fromPlatform: isPlatformTenant(jobTenantId),
    },
    off: '',
    notice: '',
  }
}

// ── Envoi vers Make ──────────────────────────────────────────────────────────────────────────

export function signBody(body: string): string {
  return createHmac('sha256', secret()).update(body).digest('hex')
}

/**
 * Make insère les valeurs telles quelles dans un corps JSON : un texte contenant guillemets ou retours à la ligne
 * casserait la requête. On joint donc, à l'envoi seulement (rien n'est stocké), la version déjà protégée de chaque texte.
 */
function withEscaped(payload: Record<string, unknown>): Record<string, unknown> {
  const c = payload.content as SocialContent | undefined
  if (!c?.captions) return payload
  const esc = (t: string) => JSON.stringify(t).slice(1, -1)
  return { ...payload, content: { ...c, escaped: { linkedin: esc(c.captions.linkedin), instagram: esc(c.captions.instagram), facebook: esc(c.captions.facebook), x: esc(c.captions.x) } } }
}

export async function postToMake(payload: Record<string, unknown>): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!isMakeConfigured()) return { ok: false, status: 0, error: 'La diffusion n’est pas encore configurée.' }
  const body = JSON.stringify(withEscaped(payload))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const res = await fetch(webhookUrl(), {
      method: 'POST', signal: controller.signal, cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-MBC-Secret': secret(), 'X-MBC-Signature': `sha256=${signBody(body)}` },
      body,
    })
    if (!res.ok) { console.error(`[social] Make a répondu HTTP ${res.status}`); return { ok: false, status: res.status, error: `Le service de diffusion a répondu par une erreur (${res.status}).` } }
    return { ok: true, status: res.status }
  } catch (e) {
    const timeout = e instanceof Error && e.name === 'AbortError'
    console.error(`[social] ${timeout ? 'Make ne répond pas (délai dépassé)' : 'Make injoignable'}`)
    return { ok: false, status: 0, error: timeout ? 'Le service de diffusion ne répond pas (délai dépassé).' : 'Le service de diffusion est injoignable.' }
  } finally {
    clearTimeout(timer)
  }
}

/** Corps envoyé à Make. `content.image.url` : l'affiche à publier, dessinée par la plateforme à cette adresse. */
function buildPayload(publicationId: string, job: JobLite, content: SocialContent, cfg: SocialConfig, site: string, posterId = publicationId) {
  return {
    event: 'job.published',
    publicationId,
    callbackUrl: `${site}/api/social/callback`,
    job: { id: job.id, title: job.title, company: job.company, location: job.location, contract: job.contractType ?? null, remote: job.remote ?? null, salary: job.salary ?? null, skills: job.skills, url: content.jobUrl },
    networks: cfg.networks,
    content: { ...content, image: { ...content.image, url: posterUrl(site, posterId) } },
    brand: { name: 'My Best Consultant', website: 'https://mybestconsultant.fr', colors: { dark: '#2C2C2E', accent: '#E8A33D' } },
  }
}

/**
 * Test de connexion : envoie un exemple COMPLET (offre fictive) pour que Make apprenne toute la structure des données.
 * L'évènement vaut « test » (et non « job.published ») : le filtre du scénario l'arrête, rien n'est publié.
 * L'affiche jointe est l'affiche d'exemple (sans photo) : aucun appel à OpenAI.
 */
async function sendTestToMake(): Promise<{ ok: boolean; status: number; error?: string }> {
  const cfg = await getSocialConfig()
  const site = await canonicalOrigin()
  const content = buildContent(SAMPLE_JOB, fallbackCopy(SAMPLE_JOB), cfg, { baseUrl: site, calendlyUrl: resolveCalendly(cfg) })
  return postToMake({ ...buildPayload('test', SAMPLE_JOB, content, cfg, site, SAMPLE_POSTER_ID), event: 'test', sentAt: new Date().toISOString() })
}

/**
 * « Envoyer un test » : avec Zernio ou Buffer, vérifie la clé et le compte (ou canal) de chaque réseau configuré sans
 * rien publier, et nomme les réseaux non reliés ; sinon, test envoyé à Make.
 */
export async function testDiffusion(): Promise<{ ok: boolean; message: string }> {
  if (isZernioConfigured()) {
    const accounts = zernioAccounts()
    const checks = await Promise.all(NETWORKS.map(async n => {
      const id = accounts[n]
      if (!id) return { ok: true, line: `${NETWORK_LABEL[n]} : non relié (${ACCOUNT_ENV[n]} vide)` }
      const r = await checkZernioAccount(zernioApiKey(), n, id)
      const page = n === 'linkedin' ? `, page ${zernioOrganizationUrn()}` : ''
      return r.ok ? { ok: true, line: `${NETWORK_LABEL[n]} : compte « ${r.value} »${page}` } : { ok: false, line: `${NETWORK_LABEL[n]} : ${r.error}` }
    }))
    const ok = checks.every(c => c.ok)
    return { ok, message: `${ok ? 'Zernio est prêt' : 'Zernio : compte à corriger'} — ${checks.map(c => c.line).join(' · ')}. Rien n’a été publié.` }
  }
  if (isBufferConfigured()) {
    const channels = bufferChannels()
    const checks = await Promise.all(NETWORKS.map(async n => {
      const id = channels[n]
      if (!id) return { ok: true, line: `${NETWORK_LABEL[n]} : non relié (${CHANNEL_ENV[n]} vide)` }
      const r = await checkBufferChannel(bufferApiKey(), id, n)
      return r.ok ? { ok: true, line: `${NETWORK_LABEL[n]} : canal « ${r.value} »` } : { ok: false, line: `${NETWORK_LABEL[n]} : ${r.error}` }
    }))
    const ok = checks.every(c => c.ok)
    return { ok, message: `${ok ? 'Buffer est prêt' : 'Buffer : canal à corriger'} — ${checks.map(c => c.line).join(' · ')}. Rien n’a été publié.` }
  }
  const r = await sendTestToMake()
  return { ok: r.ok, message: r.ok ? 'Le service de diffusion a bien reçu le test.' : r.error ?? 'Échec' }
}

// ── Publication d'une offre ──────────────────────────────────────────────────────────────────

/** En cours (photo, envoi, ou Make n'a pas encore tout confirmé) et pas abandonnée : jamais de seconde publication. */
const inProgress = (p: SocialPost) => (p.status === 'queued' || p.status === 'sent' || p.status === 'images_ready') && !p.stale
/** Déjà publiée : une nouvelle publication n'est faite que sur demande explicite (« Republier »). */
const alreadyPublished = (p: SocialPost) => p.status === 'published' || p.status === 'partial'

// Verrou par offre pendant la préparation (contrôle puis création du document) : la publication automatique et un clic
// sur « Publier », ou deux onglets, ne créent pas deux publications. Document de ao_sync_state (36 caractères au plus).
const prepareLockId = (jobId: string) => `social_${createHash('sha1').update(jobId).digest('hex').slice(0, 16)}`

/** Échéance de l'envoi en arrière-plan : début de la requête + maxDuration (300 s) moins une marge. */
export const deliveryDeadline = (requestStart: number) => requestStart + 270_000

/**
 * `edits` : « Le projet », pôle et hashtags relus et validés par la personne qui publie (post LinkedIn montré par
 * « Préparer la publication » d'un AO, ADR 0058), qui remplacent ceux de l'IA ; le reste (affiche, autres réseaux) est
 * rédigé à la diffusion, comme sans eux.
 */
interface PrepareOptions { trigger: 'auto' | 'manual'; requestedBy: string; force?: boolean; edits?: SocialEdits }

/**
 * Prépare la publication d'une offre : contrôles, textes (IA de Config IA, quelques secondes) et document « queued »
 * qui contient déjà tout ce qui partira chez Make. L'envoi suit avec deliverSocialPost, en arrière-plan (after()) :
 * la photo de l'affiche prend jusqu'à 2 min et ne doit pas faire attendre le recruteur.
 */
export async function prepareSocialPost(jobId: string, opts: PrepareOptions): Promise<{ id?: string; status?: SocialStatus; skipped?: boolean; error?: string }> {
  const cfg = await getSocialConfig()
  if (!isDiffusionConfigured()) return { error: 'La publication sur les réseaux n’est pas encore configurée.' }
  if (!NETWORKS.some(n => cfg.networks[n])) return { error: 'Aucun réseau n’est activé.' }
  const job = await getJobById(jobId)
  if (!job || !job.isActive) return { error: 'Offre introuvable ou inactive.' }

  const { acquireSyncLock, releaseSyncLock } = await import('@/lib/ao/state')
  const lock = await acquireSyncLock(prepareLockId(jobId), `social:${opts.trigger}`, new Date())
  if (!lock) return { error: 'La diffusion de cette offre est déjà en cours de préparation.' }
  try {
    return await prepareLocked(job, opts, cfg)
  } finally {
    await releaseSyncLock(lock)
  }
}

async function prepareLocked(job: Job, opts: PrepareOptions, cfg: SocialConfig): Promise<{ id?: string; status?: SocialStatus; skipped?: boolean; error?: string }> {
  const jobId = job.$id
  const { databases } = createAdminClient()
  const prev = (await databases.listDocuments(DB_ID, COLLECTIONS.SOCIAL_POSTS, [Query.equal('jobId', jobId), Query.orderDesc('$createdAt'), Query.limit(5)])).documents.map(docToPost)
  const active = prev.find(p => inProgress(p) || (!opts.force && alreadyPublished(p)))
  if (active) return { id: active.id, status: active.status, skipped: true }

  const tenant = await tenantForSocial(job.tenantId)
  const lite = jobToLite(job, tenant.name, tenant.about)
  // Textes relus avant la publication (aperçu du post d'un AO, ADR 0058) : ils remplacent ceux de l'IA, bornés de
  // nouveau ; le post LinkedIn est alors celui de l'aperçu.
  const generated = await generateCopy(lite)
  const copy = opts.edits ? normalizeCopy({ ...generated, ...opts.edits }, lite) : unreviewedCopy(generated, lite)
  const site = await canonicalOrigin()
  const content = buildContent(lite, copy, cfg, { baseUrl: site, calendlyUrl: resolveCalendly(cfg) })

  // Identifiant choisi avant l'écriture : l'adresse de l'affiche en dépend et part dans le même document.
  const id = ID.unique()
  // Corps d'environ 10 Ko (légendes bornées par buildContent, champs par jobToLite) ; vérifié contre l'attribut (20 000).
  const payloadJson = JSON.stringify(buildPayload(id, lite, content, cfg, site))
  if (payloadJson.length > 19_500) return { error: 'Contenu de la publication trop long : raccourcissez l’intitulé ou les compétences de l’offre.' }
  await databases.createDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, {
    jobId, tenantId: job.tenantId ?? '', jobTitle: job.title.slice(0, 200), status: 'queued', trigger: opts.trigger,
    requestedBy: opts.requestedBy.slice(0, 100), caption: content.captions.linkedin.slice(0, 3000), attempts: 0,
    payloadJson,
  })
  return { id, status: 'queued' }
}

/** Photo de la scène si possible ; renvoie la raison d'une affiche sans photo (vide si la photo est là). */
async function ensureScene(id: string, tenantId: string, image: PostImage, deadline: number): Promise<string> {
  const { isSceneStorageConfigured, hasScene, storeScene } = await import('@/lib/social-poster/store')
  if (!isSceneStorageConfigured()) return 'stockage des photos non configuré (APPWRITE_STORAGE_SOCIAL_SCENES)'
  try {
    if (await hasScene(id)) return ''
    const timeoutMs = sceneTimeoutMs(deadline, Date.now())
    if (timeoutMs === null) return 'plus assez de temps pour la photo (la préparation a été longue)'
    // Quota de l'organisation d'abord : celle qui a épuisé le sien ne prend plus de place sur celui de la plateforme.
    const { takeDailySlot } = await import('@/lib/ao/state')
    const { PLATFORM_TENANT_ID } = await import('@/lib/ao/tenancy')
    const now = new Date()
    if (!(await takeDailySlot('socialScenes', tenantId || PLATFORM_TENANT_ID, now, SCENE_DAILY_LIMITS.perTenant))) {
      return `quota du jour atteint (${SCENE_DAILY_LIMITS.perTenant} photos par organisation)`
    }
    if (!(await takeDailySlot('socialScenesAll', PLATFORM_TENANT_ID, now, SCENE_DAILY_LIMITS.platform))) {
      console.warn('[social] quota de photos de la plateforme atteint', SCENE_DAILY_LIMITS.platform)
      return `quota du jour de la plateforme atteint (${SCENE_DAILY_LIMITS.platform} photos)`
    }
    const { generateScene } = await import('@/lib/social-poster/scene')
    const scene = await generateScene(image, timeoutMs)
    if (!scene.ok) {
      console.warn('[social] affiche sans photo', id, scene.reason)
      return scene.reason
    }
    await storeScene(id, scene)
    return ''
  } catch (e) {
    // Compteur de quota ou bucket injoignable : l'affiche part sans photo plutôt que de bloquer la publication.
    const detail = e instanceof AppwriteException ? `${e.type} ${e.code}` : e instanceof Error ? e.name : String(e)
    console.error('[social] photo de l’affiche impossible', id, detail)
    return `photo impossible (base ou stockage indisponible : ${detail})`
  }
}

/**
 * Envoie une publication préparée (à Zernio ou Buffer en direct, sinon à Make) : photo de la scène d'abord (sans elle, l'affiche
 * part quand même), puis le contenu enregistré. « sent » est écrit avant l'envoi : un rappel de Make arrivé dans la
 * foulée n'est jamais écrasé, et une erreur après l'envoi ne fait pas croire à un échec (qui pousserait à republier).
 * Conclut toujours le document, sauf si la fonction est interrompue (docToPost la tient alors pour échouée après
 * QUEUED_MAX_MS).
 */
export async function deliverSocialPost(id: string, deadline = deliveryDeadline(Date.now())): Promise<{ status: SocialStatus; error?: string }> {
  let attempts = 0
  let handedOff = false
  try {
    const { databases } = createAdminClient()
    const doc = await databases.getDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id)
    attempts = typeof doc.attempts === 'number' ? doc.attempts : 0
    // Arrêt demandé depuis le panneau de l'offre AO (publication-stop.ts) : vérifié avant la photo et juste avant l'envoi.
    const post = { trigger: doc.trigger === 'manual' ? 'manual' as const : 'auto' as const, attempts }
    const stopped = async () => stopsDelivery(post, await stopRequested(typeof doc.jobId === 'string' ? doc.jobId : ''))
    const markStopped = async () => {
      await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, { status: 'failed', attempts: attempts + 1, error: STOPPED_DIFFUSION_ERROR })
      return { status: 'failed' as const, error: STOPPED_DIFFUSION_ERROR }
    }
    // await : un échec de cette écriture doit passer par le catch ci-dessous (document jamais laissé « en file »).
    if (await stopped()) return await markStopped()
    const stored = parse<Record<string, unknown> | null>(doc.payloadJson, null)
    const rawImage = (stored?.content as { image?: { url?: unknown } } | undefined)?.image
    if (!stored || typeof rawImage?.url !== 'string') throw new Error('contenu de la publication illisible')
    const image = parsePosterImage(rawImage)
    if (!image) throw new Error('intitulé de l’offre vide : l’affiche ne peut pas être dessinée')
    const payload = { ...stored }
    delete payload.posterNote // note pour l'admin, pas envoyée à Make
    const posterNote = await ensureScene(id, typeof doc.tenantId === 'string' ? doc.tenantId : '', image, deadline)
    // La photo prend 30 à 90 s : un arrêt demandé entre-temps (publication marquée par stopQueuedDiffusion, ou marqueur
    // posé avant sa création) l'emporte. Reste une fenêtre de quelques millisecondes entre cette lecture et l'écriture.
    const current = await databases.getDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id)
    if (current.status !== 'queued') return { status: current.status as SocialStatus, error: typeof current.error === 'string' ? current.error : undefined }
    if (await stopped()) return await markStopped()
    // Réseaux déjà publiés par un essai précédent (gardés par retryPost) : conservés, et pas republiés par Zernio ou Buffer.
    const kept = docToPost(current).results.filter(r => r.status === 'published' || r.status === 'scheduled')
    await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, {
      status: 'sent', attempts: attempts + 1, sentAt: new Date().toISOString(), completedAt: null, error: null,
      resultsJson: JSON.stringify(kept), imagesJson: JSON.stringify([rawImage.url]), payloadJson: JSON.stringify({ ...payload, posterNote }),
    })
    handedOff = true
    if (isZernioConfigured() || isBufferConfigured()) return await deliverDirect(directTool(id, attempts + 1, deadline), id, payload, kept.map(r => r.network))
    const sent = await postToMake(payload)
    if (sent.ok) return { status: 'sent' }
    const error = (sent.error ?? 'Échec').slice(0, 500)
    await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, { status: 'failed', error })
    return { status: 'failed', error }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'erreur inattendue'
    console.error('[social] envoi impossible', id, handedOff ? '(après l’envoi à Zernio, Buffer ou Make)' : '', message)
    // Zernio, Buffer ou Make a peut-être reçu la publication : on ne la déclare pas en échec (une relance la publierait deux fois).
    if (handedOff) return { status: 'sent', error: `Envoyée, mais état non enregistré : ${message}` }
    const failure = { status: 'failed' as const, attempts: attempts + 1, error: `Envoi impossible : ${message}`.slice(0, 500) }
    const { databases } = createAdminClient()
    // Un second essai d'écriture : sinon la publication resterait « en file » jusqu'à QUEUED_MAX_MS.
    await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, failure)
      .catch(() => databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, failure))
      .catch(err => console.error('[social] publication restée « en file »', id, err instanceof Error ? err.message : err))
    return { status: 'failed', error: failure.error }
  }
}

type DirectSend = (network: Network, target: string, text: string, imageUrl: string) => Promise<{ ok: true; url?: string } | { ok: false; error: string }>
interface DirectTool { name: 'Zernio' | 'Buffer'; targetLabel: string; envNames: Record<Network, string>; targets: Partial<Record<Network, string>>; send: DirectSend }

/** Outil de diffusion direct en service : Zernio (adresse des posts, clé anti-doublon), sinon Buffer. */
function directTool(publicationId: string, attempt: number, deadline: number): DirectTool {
  if (isZernioConfigured()) {
    // Tout appel à Zernio fini 15 s avant l'échéance (de quoi enregistrer le résultat) ; état final relu 90 s au plus.
    const finishBy = deadline - 15_000
    const timing = { finishBy, pollUntil: Math.min(Date.now() + 90_000, finishBy) }
    return {
      name: 'Zernio', targetLabel: 'compte Zernio', envNames: ACCOUNT_ENV, targets: zernioAccounts(),
      send: async (network, accountId, text, imageUrl) => {
        const target = { network, accountId, linkedinOrganizationUrn: zernioOrganizationUrn(), facebookPageId: (process.env[FACEBOOK_PAGE_ENV] ?? '').trim() || undefined }
        const r = await publishOnZernio(zernioApiKey(), target, text, imageUrl, idempotencyKey(publicationId, network, attempt), timing)
        return r.ok ? { ok: true, url: r.value } : r
      },
    }
  }
  return {
    name: 'Buffer', targetLabel: 'canal Buffer', envNames: CHANNEL_ENV, targets: bufferChannels(),
    send: async (network, channelId, text, imageUrl) => {
      const r = await createBufferPost(bufferApiKey(), channelId, text, imageUrl, network)
      return r.ok ? { ok: true } : r
    },
  }
}

/**
 * Le scénario Make, fait par la plateforme (ADR 0056, 0064) : publication par Zernio, sinon Buffer, sur chaque réseau
 * activé qui a son compte (LinkedIn, Facebook, Instagram, X ; le texte propre au réseau et l'affiche), en parallèle,
 * puis résultats enregistrés comme un rappel de Make (handleCallback). Un réseau activé sans compte est noté « sauté »
 * avec la raison, pour que la publication conclue tout de suite au lieu d'attendre un rappel. `alreadyPublished` :
 * réseaux publiés par un essai précédent, non republiés (leur résultat est déjà enregistré).
 */
async function deliverDirect(tool: DirectTool, id: string, payload: Record<string, unknown>, alreadyPublished: Network[]): Promise<{ status: SocialStatus; error?: string }> {
  const content = payload.content as { captions?: Partial<Record<Network, unknown>>; image?: { url?: unknown } } | undefined
  const networks = (payload.networks ?? {}) as Partial<Record<Network, boolean>>
  const imageUrl = content?.image?.url
  const steps = planDelivery(networks, tool.targets, alreadyPublished, tool.targetLabel, tool.envNames)
  const results = await Promise.all(steps.map(async (step): Promise<NetworkResult> => {
    const { network } = step
    if ('skipped' in step) return { network, status: 'skipped', error: step.skipped }
    const text = content?.captions?.[network]
    let error: string | undefined
    let url: string | undefined
    if (typeof text !== 'string' || !text || typeof imageUrl !== 'string') error = `Texte ${NETWORK_LABEL[network]} ou affiche absents de la publication.`
    else {
      error = imageUrlProblem(imageUrl, tool.name) ?? undefined
      if (!error) {
        const r = await tool.send(network, step.target, text, imageUrl)
        if (r.ok) url = r.url
        else error = r.error
      }
    }
    if (error) console.error(`[social] publication ${NETWORK_LABEL[network]} refusée par ${tool.name}`, id, error)
    return error ? { network, status: 'failed', error } : { network, status: 'published', ...(url ? { url } : {}) }
  }))
  const recorded = await handleCallback({ publicationId: id, results })
  if (!recorded.ok || !recorded.status) throw new Error(`résultat de ${tool.name} non enregistré (${recorded.error ?? 'raison inconnue'})`)
  const failed = results.find(r => r.status === 'failed')
  return { status: recorded.status, error: failed ? `${NETWORK_LABEL[failed.network]} : ${failed.error}` : undefined }
}

/** Arrêt demandé pour l'offre `jobId` ; illisible : journalisé, la diffusion continue comme sans arrêt. */
async function stopRequested(jobId: string): Promise<boolean> {
  if (!jobId) return false
  try {
    return await isPublicationStopped(jobId, new Date())
  } catch (err) {
    console.error('[social] arrêt de la diffusion illisible', jobId, err instanceof Error ? err.message : err)
    return false
  }
}

/**
 * « Tout arrêter » du panneau d'une offre AO : sa dernière diffusion, si elle est automatique et pas encore remise à
 * Make, passe « arrêtée » tout de suite (deliverSocialPost revérifie juste avant l'envoi). Autres cas : voir
 * diffusionStopOutcome (publication-stop.ts) ; une diffusion qui démarre est arrêtée par le marqueur posé par l'appelant.
 */
export async function stopQueuedDiffusion(jobId: string): Promise<ReturnType<typeof diffusionStopOutcome>> {
  const { databases } = createAdminClient()
  const res = await databases.listDocuments(DB_ID, COLLECTIONS.SOCIAL_POSTS, [
    Query.equal('jobId', jobId),
    Query.select(['$id', '$createdAt', '$updatedAt', 'jobId', 'status', 'resultsJson', 'sentAt', 'trigger', 'attempts', 'error']),
    Query.orderDesc('$createdAt'), Query.limit(1),
  ])
  const doc = res.documents[0]
  const post = doc ? docToPost(doc) : null
  const outcome = diffusionStopOutcome(post)
  if (doc && post && outcome === 'stopped') {
    await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, doc.$id, { status: 'failed', attempts: post.attempts + 1, error: STOPPED_DIFFUSION_ERROR })
  }
  return outcome
}

/** Prépare puis envoie (création automatique d'une offre, déjà lancée en arrière-plan par l'appelant). */
export async function publishJobSocially(jobId: string, opts: PrepareOptions, deadline?: number): Promise<{ id?: string; status?: SocialStatus; skipped?: boolean; error?: string }> {
  const prepared = await prepareSocialPost(jobId, opts)
  if (!prepared.id || prepared.skipped || prepared.error) return prepared
  return { id: prepared.id, ...(await deliverSocialPost(prepared.id, deadline)) }
}

/**
 * « Relancer la publication » : remet en file le contenu déjà préparé (même texte, même affiche, photo gardée) ; l'envoi
 * suit avec deliverSocialPost, en arrière-plan. Refusé tant que la publication est en cours. Une publication d'avant
 * l'affiche dessinée par la plateforme (sans adresse d'affiche) est remplacée par une nouvelle.
 */
export async function retryPost(id: string): Promise<{ id?: string; status?: SocialStatus; error?: string }> {
  const { databases } = createAdminClient()
  const doc = await databases.getDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id).catch(() => null)
  if (!doc || doc.status === 'config') return { error: 'Publication introuvable.' }
  const post = docToPost(doc)
  if (inProgress(post)) return { error: 'Publication en cours : attendez son résultat avant de la relancer.' }
  const payload = parse<Record<string, unknown> | null>(doc.payloadJson, null)
  const content = payload?.content as { captions?: unknown; image?: { url?: unknown } } | undefined
  if (!payload || !content?.captions || typeof content.image?.url !== 'string') {
    const r = await prepareSocialPost(post.jobId, { trigger: 'manual', requestedBy: 'Relance', force: true })
    if (r.error || !r.id) return { error: r.error ?? 'Publication déjà en cours pour cette offre.' }
    await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, { status: 'failed', error: 'Remplacée par une nouvelle publication.' })
    return { id: r.id, status: r.status }
  }
  // Avec Zernio ou Buffer, les réseaux déjà publiés sont gardés et seuls les autres sont relancés (deliverDirect). Make reçoit
  // toujours toute la publication : ses résultats repartent de zéro, comme avant.
  const published = isZernioConfigured() || isBufferConfigured() ? post.results.filter(r => r.status === 'published' || r.status === 'scheduled') : []
  await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, {
    status: 'queued', error: null, completedAt: null, resultsJson: JSON.stringify(published),
    payloadJson: JSON.stringify({ ...payload, publicationId: id, callbackUrl: await canonicalCallbackUrl() }),
  })
  return { id, status: 'queued' }
}

// ── Retour de Make ───────────────────────────────────────────────────────────────────────────

export function verifyCallbackAuth(authorization: string | null, headerSecret: string | null): boolean {
  const expected = secret()
  if (expected.length < 16) return false
  const given = (authorization?.replace(/^Bearer\s+/i, '') || headerSecret || '').trim()
  const a = Buffer.from(given), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const httpsUrl = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.toString().slice(0, 500) : undefined } catch { return undefined } }

export async function handleCallback(body: unknown): Promise<{ ok: boolean; error?: string; status?: SocialStatus }> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const id = typeof b.publicationId === 'string' ? b.publicationId : ''
  if (!id) return { ok: false, error: 'publicationId manquant' }
  const { databases } = createAdminClient()
  const doc = await databases.getDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id).catch(() => null)
  if (!doc || doc.status === 'config') return { ok: false, error: 'publication inconnue' }

  const images = Array.isArray(b.images) ? b.images.map(httpsUrl).filter((u): u is string => !!u).slice(0, 10) : []
  const results: NetworkResult[] = Array.isArray(b.results) ? b.results.slice(0, 10).map((r): NetworkResult | null => {
    const x = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    if (!(NETWORKS as readonly string[]).includes(String(x.network))) return null
    const st = ['published', 'scheduled', 'failed', 'skipped'].includes(String(x.status)) ? String(x.status) as NetworkResult['status'] : 'failed'
    return { network: x.network as Network, status: st, url: httpsUrl(x.url), error: typeof x.error === 'string' ? x.error.slice(0, 200) : undefined }
  }).filter((r): r is NetworkResult => !!r) : []

  // Make peut rappeler une fois par réseau : on fusionne les résultats (le dernier reçu pour un réseau l'emporte).
  const prev = docToPost(doc)
  const merged = [...prev.results.filter(r => !results.some(n => n.network === r.network)), ...results]
  const payload = parse<{ networks?: Partial<Record<Network, boolean>> } | null>(doc.payloadJson, null)
  const expected = NETWORKS.filter(n => payload?.networks ? payload.networks[n] === true : merged.some(r => r.network === n))

  const declared = String(b.status ?? '')
  let status: SocialStatus
  if (merged.length === 0) status = declared === 'failed' ? 'failed' : declared === 'images_ready' ? 'images_ready' : 'sent'
  else if (expected.some(n => !merged.some(r => r.network === n))) status = 'images_ready' // il reste des réseaux à confirmer
  else {
    const counted = merged.filter(r => r.status !== 'skipped')
    const ok = counted.filter(r => r.status === 'published' || r.status === 'scheduled').length
    status = ok === 0 ? 'failed' : ok === counted.length ? 'published' : 'partial'
  }

  const final = status === 'published' || status === 'partial' || status === 'failed'
  await databases.updateDocument(DB_ID, COLLECTIONS.SOCIAL_POSTS, id, {
    status,
    imagesJson: JSON.stringify(images.length ? images : prev.images).slice(0, 3000),
    resultsJson: JSON.stringify(merged).slice(0, 4000),
    error: status === 'failed' ? (typeof b.error === 'string' && b.error ? b.error.slice(0, 500) : (merged.find(r => r.status === 'failed' && r.error) ?? merged.find(r => r.error))?.error ?? 'Échec de la publication') : null,
    completedAt: final ? new Date().toISOString() : null,
  })
  return { ok: true, status }
}

// ── Point d'entrée à la création d'une offre de recruteur ────────────────────────────────────

/**
 * Publie la nouvelle offre sur les réseaux (si l'admin a activé la publication automatique et que Buffer ou Make est
 * configuré). Quand LinkedIn est pris en charge par ce circuit, l'ancienne publication LinkedIn directe est sautée (pas
 * de doublon) ; si aucune publication n'a pu être créée, elle sert de secours.
 */
export async function tryAutoPublishJob(job: Job & { $id: string }, deadline?: number, edits?: SocialEdits): Promise<void> {
  let linkedInHandled = false
  try {
    const cfg = await getSocialConfig()
    if (cfg.autoPublish && isDiffusionConfigured()) {
      const r = await publishJobSocially(job.$id, { trigger: 'auto', requestedBy: 'Automatique', edits }, deadline)
      // Une publication existe (même en échec : elle se relance depuis /admin/social) : pas de publication LinkedIn
      // directe en plus, Buffer ou Make a pu la recevoir et cela ferait un doublon sur la page.
      linkedInHandled = cfg.networks.linkedin && !!r.id
    }
  } catch (e) {
    console.error('[social] publication automatique échouée :', e instanceof Error ? e.message : e)
  }
  // Arrêt demandé depuis le panneau de l'offre (publication-stop.ts) : pas de publication LinkedIn directe non plus.
  if (!linkedInHandled && await stopRequested(job.$id)) {
    console.info('[social] publication LinkedIn directe non faite : arrêt demandé depuis le panneau de l\'offre', job.$id)
    return
  }
  if (!linkedInHandled) {
    try {
      const { tryAutoPostJobToLinkedIn } = await import('@/lib/linkedin-publish')
      await tryAutoPostJobToLinkedIn(job)
    } catch (e) {
      // La création d'offre ne dépend jamais des réseaux : journalisé seulement.
      console.error('[social] publication LinkedIn directe échouée :', e instanceof Error ? e.message : e)
    }
  }
}
