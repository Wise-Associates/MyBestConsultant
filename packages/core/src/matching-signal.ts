import { isDocumentId } from './appwrite/document-id'
import { serverApiOrigin } from './server-api-url'

// Signaux au moteur de matching (dépôt matching_cv_offres, docs/api_synchronisation.md ; ADR 0090) : « ce CV, cette offre ou
// cet appel d'offres a changé ». Le signal ne porte qu'un identifiant : le moteur relit alors le document par l'API RAG
// (ADR 0069, 0071), qui décide seule de ce qui est exposé. À envoyer APRÈS l'écriture dans Appwrite.
// Jamais attendu et ne lève jamais : l'enregistrement de l'utilisateur ne dépend pas du moteur. Moteur en panne : un
// enregistrement perdu est rattrapé par sa synchronisation complète ; une suppression est gardée et renvoyée, car cette
// synchronisation refuse les suppressions massives (plus de 10 % des CV) et des CV effacés ici resteraient chez lui.
// Serveur seulement ; pas de marqueur « server-only » : chargé aussi par des scripts (npm run cv:classify).

export type MatchingResource = 'cvs' | 'offres' | 'appels-d-offres'
/** `saved` : créé, modifié, ou retiré de ce que l'API RAG expose (offre désactivée, candidat désinscrit). */
export type MatchingChange = 'saved' | 'deleted'

const TIMEOUT_MS = 5_000
/** Envois simultanés au plus : la suppression d'une organisation ou un import signale des centaines de documents. */
const MAX_CONCURRENT = 4
/** Délai avant de renvoyer les suppressions qu'une panne du moteur a retenues. */
const RETRY_MS = 5 * 60_000
/** Clé du moteur, comme dans matching-api.ts : un caractère interdit ferait citer la clé entière dans l'erreur de fetch. */
const KEY_FORMAT = /^[\x21-\x7e]{32,}$/

interface Signal { resource: MatchingResource; id: string; change: MatchingChange }

/** Signaux pas encore partis, par document : seul le dernier compte, le moteur lit l'état du moment. */
const waiting = new Map<string, Signal>()
let senders = 0
let retryPlanned = false

/** Signale un document au moteur, sans attendre. Sans effet quand MATCHING_SYNC_API_URL et MATCHING_SYNC_API_TOKEN sont vides. */
export function signalMatching(resource: MatchingResource, id: string, change: MatchingChange): void {
  if (!process.env.MATCHING_SYNC_API_URL && !process.env.MATCHING_SYNC_API_TOKEN) return
  if (!isDocumentId(id)) {
    console.error('[moteur de matching] signal non envoyé : identifiant invalide', resource)
    return
  }
  waiting.set(`${resource}/${id}`, { resource, id, change })
  if (senders < MAX_CONCURRENT) void sendWaiting()
}

async function sendWaiting(): Promise<void> {
  senders++
  let sending: [string, Signal] | undefined
  try {
    for (const entry of waiting) {
      sending = entry
      waiting.delete(entry[0])
      await send(entry[1])
    }
  } catch (err) {
    // Le moteur est en cause, pas le document : insister ferait attendre 5 secondes chacun des suivants.
    // Le signal en échec reprend sa place, sauf si un plus récent du même document attend déjà.
    if (sending && !waiting.has(sending[0])) waiting.set(...sending)
    let dropped = 0
    for (const [key, { change }] of waiting) if (change === 'saved' && waiting.delete(key)) dropped++
    if (waiting.size) planRetry()
    const reason = err instanceof Error ? err.message : 'erreur inconnue'
    const cause = (err as { cause?: { code?: unknown } } | null)?.cause?.code
    console.error(`[moteur de matching] envoi en échec : ${dropped} signal(aux) abandonné(s), rattrapé(s) par sa synchronisation complète ;`,
      `${waiting.size} suppression(s) gardée(s), renvoyée(s) dans ${RETRY_MS / 60_000} minutes :`, reason, typeof cause === 'string' ? cause : '')
  } finally {
    senders--
  }
}

function planRetry(): void {
  if (retryPlanned) return
  retryPlanned = true
  // unref : une reprise prévue ne retient ni un script ni l'arrêt du serveur.
  setTimeout(() => {
    retryPlanned = false
    if (senders < MAX_CONCURRENT) void sendWaiting()
  }, RETRY_MS).unref()
}

async function send({ resource, id, change }: Signal): Promise<void> {
  const origin = serverApiOrigin('MATCHING_SYNC_API_URL', process.env.MATCHING_SYNC_API_URL)
  const key = process.env.MATCHING_SYNC_API_TOKEN ?? ''
  if (!KEY_FORMAT.test(key)) throw new Error('MATCHING_SYNC_API_TOKEN : 32 caractères au moins, sans espace ni retour à la ligne')
  const res = await fetch(`${origin}/v1/${resource}/${encodeURIComponent(id)}`, {
    method: change === 'deleted' ? 'DELETE' : 'PUT',
    headers: { Authorization: `Bearer ${key}` },
    cache: 'no-store',
    // Une redirection emmènerait la clé ailleurs.
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  await res.body?.cancel()
  if (!res.ok) throw new Error(`HTTP ${res.status} (${resource} ${id})`)
}
