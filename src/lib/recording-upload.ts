// Envoi de l'enregistrement d'un entretien IA par morceaux, à travers le serveur (ADR 0074) : le candidat n'a pas de
// session, le bucket `recordings` acceptait donc les envois de n'importe qui (`create("any")`, 500 Mo par fichier).
// Règles pures partagées par la salle (découpage) et la route (vérification), testées dans recording-upload.test.ts.

/** Taille d'un morceau : sous la limite du proxy (12 Mo) et sous celle des requêtes de Vercel (4,5 Mo, preview). */
export const RECORDING_CHUNK_BYTES = 4 * 1024 * 1024

/** Taille maximale d'un enregistrement : celle du bucket `recordings` (appwrite.config.json). */
export const RECORDING_MAX_BYTES = 500_000_000

/** Enregistrements commencés par jour : par organisation, pour toute la plateforme (revue de sécurité du 2026-12-09). */
export const RECORDING_DAILY_LIMITS = { organisation: 100, all: 1000 } as const

/** Nom du fichier de l'enregistrement complet du candidat : fixé par le serveur, vérifié au rattachement. */
export const candidateRecordingName = (interviewId: string) => `interview-${interviewId}-candidat-complet.webm`

/**
 * Identifiant du fichier de l'enregistrement d'un entretien : un seul par entretien, remplacé s'il est renvoyé (un lien
 * d'entretien ne peut donc occuper qu'un fichier). null si l'identifiant de l'entretien ne laisse pas la place du préfixe.
 */
export function recordingFileId(interviewId: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,34}$/.test(interviewId) ? `r${interviewId}` : null
}

/**
 * Début d'un vrai enregistrement : WebM (en-tête EBML 1A 45 DF A3, MediaRecorder de Chrome et Firefox) ou MP4 (« ftyp »
 * à l'octet 4, Safari). Un autre contenu (page HTML, SVG) servi ensuite comme média serait exécuté par le navigateur.
 */
export function isRecordingStart(bytes: Uint8Array): boolean {
  const webm = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
  const mp4 = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  return webm || mp4
}

export interface ChunkRange { start: number; end: number; total: number }

/** Morceaux d'un fichier de `total` octets (bornes incluses), dans l'ordre d'envoi. */
export function chunkRanges(total: number): ChunkRange[] {
  const out: ChunkRange[] = []
  for (let start = 0; start < total; start += RECORDING_CHUNK_BYTES) out.push({ start, end: Math.min(start + RECORDING_CHUNK_BYTES, total) - 1, total })
  return out
}

/**
 * Morceau reçu : en-tête `Content-Range: bytes <début>-<fin>/<total>` cohérent avec le corps (`bodyBytes`), aligné sur
 * RECORDING_CHUNK_BYTES, de taille pleine sauf le dernier, total dans la limite. null : refusé.
 */
export function parseChunkRange(header: string | null, bodyBytes: number): ChunkRange | null {
  const m = /^bytes (\d{1,10})-(\d{1,10})\/(\d{1,10})$/.exec(header ?? '')
  if (!m) return null
  const [start, end, total] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (total < 1 || total > RECORDING_MAX_BYTES || start > end || end >= total) return null
  if (start % RECORDING_CHUNK_BYTES !== 0 || end - start + 1 !== bodyBytes) return null
  const last = end === total - 1
  if (!last && bodyBytes !== RECORDING_CHUNK_BYTES) return null
  if (last && bodyBytes > RECORDING_CHUNK_BYTES) return null
  return { start, end, total }
}
