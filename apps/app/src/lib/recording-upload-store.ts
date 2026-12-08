import 'server-only'
import { AppwriteException } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { BUCKETS } from '@mbc/core/appwrite/config'
import type { ChunkRange } from './recording-upload'

// Dépôt d'un morceau d'enregistrement dans le bucket `recordings` (ADR 0074), par l'API d'Appwrite : node-appwrite ne
// sait envoyer un fichier découpé que s'il l'a en entier. Même protocole que son SDK : `Content-Range`, puis
// `x-appwrite-id` pour les morceaux suivants ; un fichier d'un seul morceau part sans en-tête de morceau.

const APPEND_TIMEOUT_MS = 60_000

export interface StoredChunk {
  fileId: string
  /** Tous les morceaux reçus : le fichier est complet. */
  complete: boolean
}

export async function appendRecordingChunk(fileId: string, name: string, range: ChunkRange, bytes: Uint8Array): Promise<StoredChunk> {
  const form = new FormData()
  form.append('fileId', fileId)
  form.append('file', new Blob([Buffer.from(bytes)]), name)
  const single = range.start === 0 && range.end === range.total - 1
  const headers: Record<string, string> = {
    'X-Appwrite-Project': process.env.APPWRITE_PROJECT_ID ?? '',
    'X-Appwrite-Key': process.env.APPWRITE_API_KEY ?? '',
    ...(single ? {} : { 'Content-Range': `bytes ${range.start}-${range.end}/${range.total}` }),
    ...(range.start > 0 ? { 'x-appwrite-id': fileId } : {}),
  }
  const res = await fetch(`${process.env.APPWRITE_ENDPOINT}/storage/buckets/${BUCKETS.RECORDINGS}/files`, {
    method: 'POST', headers, body: form, signal: AbortSignal.timeout(APPEND_TIMEOUT_MS),
  })
  const data = await res.json().catch(() => ({})) as { $id?: string; chunksTotal?: number; chunksUploaded?: number; message?: string; type?: string }
  if (!res.ok) throw new Error(`Appwrite ${res.status} ${data.type ?? ''} ${data.message ?? ''}`.trim())
  return { fileId: data.$id ?? fileId, complete: (data.chunksUploaded ?? 0) >= (data.chunksTotal ?? 1) }
}

/** Fichier du bucket `recordings` (nom, état de l'envoi) ; null s'il n'existe pas. */
export async function recordingFile(fileId: string): Promise<{ name: string; complete: boolean } | null> {
  try {
    const f = await createAdminClient().storage.getFile(BUCKETS.RECORDINGS, fileId)
    return { name: f.name, complete: f.chunksUploaded >= f.chunksTotal }
  } catch (err) {
    if (err instanceof AppwriteException && err.type === 'storage_file_not_found') return null
    throw err
  }
}

/** Supprime le fichier d'enregistrement s'il existe (nouvel envoi qui le remplace). */
export async function deleteRecordingFile(fileId: string): Promise<void> {
  try {
    await createAdminClient().storage.deleteFile(BUCKETS.RECORDINGS, fileId)
  } catch (err) {
    if (!(err instanceof AppwriteException && err.type === 'storage_file_not_found')) throw err
  }
}
