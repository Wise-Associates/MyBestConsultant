import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { formatLink, isSiteLink, stripLinks, withoutModelLinks } from '@/assistant/core/links'
import type { ChatMessage } from '@/assistant/core/types'

// API de l'assistant (dépôt mbc-assistant, docs/api.md ; ADR 0086) : elle cherche dans l'aide, les offres et, pour un
// recruteur, les CV, puis rédige la réponse. Appelée par le serveur seulement (host.ts) : son jeton permet de se déclarer
// n'importe quel utilisateur, donc il ne va jamais au navigateur, et le rôle comme l'organisation viennent de la session.

/** Une question passe par plusieurs appels au modèle et plusieurs recherches ; au-delà, l'utilisateur voit une erreur. */
export const ASSISTANT_API_TIMEOUT_MS = 120_000
/** Longueur minimale du jeton, la même que celle qu'exige l'API. */
const MIN_TOKEN_LENGTH = 32

type Env = Record<string, string | undefined>

export interface AssistantApiConfig {
  /** Adresse de la route qui répond aux questions. */
  endpoint: string
  token: string
}

/** L'API répond aux questions dès que ses deux variables sont remplies ; sinon, le modèle de Config IA (host.ts). */
export const usesAssistantApi = (env: Env) => !!env.ASSISTANT_API_URL && !!env.ASSISTANT_API_TOKEN

/** Réglages vérifiés ; lève une erreur qui nomme la variable en cause, sans sa valeur. */
export function assistantApiConfig(env: Env): AssistantApiConfig {
  let url: URL
  try {
    url = new URL(env.ASSISTANT_API_URL ?? '')
  } catch {
    throw new Error('ASSISTANT_API_URL : adresse illisible')
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  // Le jeton et les questions partent à cette adresse : jamais en clair, sauf vers la machine elle-même (essais).
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('ASSISTANT_API_URL : https attendu')
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('ASSISTANT_API_URL : adresse du serveur seule attendue, sans chemin')
  }
  const token = env.ASSISTANT_API_TOKEN ?? ''
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`ASSISTANT_API_TOKEN : ${MIN_TOKEN_LENGTH} caractères au moins`)
  return { endpoint: `${url.origin}/v1/reponses`, token }
}

/** Utilisateur de la session. */
export interface AssistantApiUser {
  id: string
  role: string
  tenantId?: string
}

const API_PROVIDER = 'assistant-api'

/** Nom enregistré avec une réponse de l'API (assistant_turns.provider), qui la distingue de celles de Config IA. */
export const apiProviderName = (model: string | null) => (model ? `${API_PROVIDER} ${model}` : API_PROVIDER)

const isApiAnswer = (message: ChatMessage | undefined) => message?.role === 'assistant' && !!message.provider?.startsWith(API_PROVIDER)

/**
 * Historique sans les échanges auxquels l'API a répondu, pour le modèle de Config IA (API coupée après avoir servi) : ces
 * réponses peuvent citer des CV, dont l'envoi n'a été décidé que pour le fournisseur de l'API.
 */
export const withoutApiExchanges = (history: ChatMessage[]) =>
  history.filter((message, i) => !isApiAnswer(message.role === 'user' ? history[i + 1] : message))

/** Corps de la demande. L'historique part sans les liens des réponses passées. */
export function apiRequestBody(user: AssistantApiUser, question: string, history: ChatMessage[]) {
  const exchanges: { question: string; reponse: string }[] = []
  history.forEach((message, i) => {
    const next = history[i + 1]
    if (message.role === 'user' && next?.role === 'assistant') {
      exchanges.push({ question: message.content, reponse: stripLinks(next.content) })
    }
  })
  return {
    question,
    utilisateur: {
      id: user.id,
      role: user.role,
      // Un candidat n'a pas d'organisation (ADR 0072) ; celle du recruteur ouvre ses CV et ses appels d'offres.
      ...(user.role === 'recruiter' && user.tenantId ? { organisation_id: user.tenantId } : {}),
      // Langue de l'aide consultée : l'interface n'existe qu'en français. La réponse suit la langue de la question.
      langue: 'fr',
    },
    historique: exchanges,
  }
}

const ApiAnswer = z.object({
  texte: z.string(),
  sources: z.array(z.object({ etiquette: z.string(), url: z.string().nullable() })),
  modele: z.string().nullable(),
  coupee: z.boolean(),
})
export type AssistantApiAnswer = z.infer<typeof ApiAnswer>

/** Échec d'un appel : `status` ou `timedOut` donnent sa nature au journal de consommation (outcomeOf). */
export class AssistantApiError extends Error {
  readonly status?: number
  readonly timedOut?: boolean
  constructor(message: string, facts: { status?: number; timedOut?: boolean } = {}) {
    super(message)
    this.name = 'AssistantApiError'
    this.status = facts.status
    this.timedOut = facts.timedOut
  }
}

function parsedJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    // Page d'erreur d'un proxy, réponse vide : l'appelant la traite comme une réponse hors format.
    return null
  }
}

/** Code stable de l'erreur (« modele_indisponible »…), jamais son message ni un texte libre. */
function errorCode(raw: string): string {
  const code = z.object({ erreur: z.string().regex(/^[a-z_]{1,40}$/) }).safeParse(parsedJson(raw))
  return code.success ? ` ${code.data.erreur}` : ''
}

/** Pose la question à l'API. Toute erreur porte l'identifiant de la requête, celui du journal de l'API ; jamais le texte. */
export async function askAssistantApi(
  config: AssistantApiConfig, body: ReturnType<typeof apiRequestBody>, timeoutMs = ASSISTANT_API_TIMEOUT_MS,
): Promise<AssistantApiAnswer> {
  const requestId = randomUUID()
  let res: Response
  let raw: string
  try {
    res = await fetch(config.endpoint, {
      method: 'POST',
      cache: 'no-store',
      // Une redirection emmènerait la question ailleurs.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json', 'X-Request-Id': requestId },
      body: JSON.stringify(body),
    })
    // Lue dans le même délai : une réponse interrompue en route est un échec de l'appel.
    raw = await res.text()
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    const cause = (err as { cause?: { code?: unknown } }).cause?.code
    const detail = timedOut ? 'pas de réponse dans le délai' : `injoignable${typeof cause === 'string' ? ` (${cause})` : ''}`
    throw new AssistantApiError(`API de l'assistant ${detail}, requête ${requestId}`, { timedOut })
  }
  if (!res.ok) throw new AssistantApiError(`API de l'assistant : HTTP ${res.status}${errorCode(raw)}, requête ${requestId}`, { status: res.status })
  const answer = ApiAnswer.safeParse(parsedJson(raw))
  if (!answer.success) throw new AssistantApiError(`API de l'assistant : réponse hors format, requête ${requestId}`)
  return answer.data
}

/** Libellé d'une référence de CV (« C1 ») ou d'offre (« O1 ») ; les autres lettres (aide, comptage) n'ouvrent rien. */
const LINK_NAMES: Partial<Record<string, string>> = { C: 'CV', O: 'Offre' }
const CITATION = / ?\[([CO])(\d{1,3})\]/g
/** Références d'aide et de comptage, avec la virgule et l'espace qui les séparent de ce qui précède. */
const OTHER_CITATIONS = /(?:[,;]? ?\[[A-BD-NP-Z]\d{1,3}\])+/g

/**
 * Texte à enregistrer et à afficher. Les références de CV et d'offres deviennent des liens vers le site (« CV 1 »), ou
 * restent un simple libellé quand il n'y a rien à ouvrir (CV sans fichier) ; celles de l'aide et des comptages sont
 * retirées. `droppedLinks` : adresses écartées parce qu'elles ne sont pas du site.
 */
export function answerText(answer: AssistantApiAnswer, origins: readonly string[]): { text: string; droppedLinks: number } {
  const urls = new Map(answer.sources.map(s => [s.etiquette, s.url]))
  // La fenêtre affiche du texte simple : les marques de gras et de titre d'un modèle s'y verraient. Retirées avant de
  // couper les liens du modèle : « [Voir]**(https://…) » en redeviendrait un.
  const plain = withoutModelLinks(answer.texte.replaceAll('**', '').replace(/^#{1,6} +/gm, '')).replace(OTHER_CITATIONS, '')
  let droppedLinks = 0
  const text = plain.replace(CITATION, (match, letter: string, number: string, at: number) => {
    const label = `${LINK_NAMES[letter]} ${number}`
    const url = urls.get(letter + number)
    const onSite = !!url && isSiteLink(url, origins)
    if (url && !onSite) droppedLinks++
    // L'API colle les références qui se suivent (« [C1][C2] ») et parfois la première au mot qui la précède.
    const before = plain[at - 1] ?? ''
    const space = match.startsWith(' ') ? ' ' : before === ']' ? ', ' : /[^\s(«]/.test(before) ? ' ' : ''
    return space + (onSite ? formatLink(label, url) : label)
  })
  return { text: answer.coupee ? `${text.trimEnd()}…` : text, droppedLinks }
}
