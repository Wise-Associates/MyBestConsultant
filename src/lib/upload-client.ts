import { chunkRanges } from './recording-upload'

// Envois du navigateur vers nos routes (ADR 0074 : plus aucun envoi direct au stockage d'Appwrite, dont les buckets
// étaient ouverts à tous pour le permettre). Code du navigateur seulement.

export interface FormPostResult { ok: boolean; status: number; data: Record<string, unknown> }

/** Formulaire envoyé avec sa progression (0–100) : fetch n'en donne pas pour l'envoi. */
export function postFormWithProgress(url: string, form: FormData, onProgress: (pct: number) => void): Promise<FormPostResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)) }
    xhr.onload = () => {
      let data: Record<string, unknown> = {}
      try { data = JSON.parse(xhr.responseText) } catch { data = { error: `Réponse illisible (${xhr.status})` } }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data })
    }
    xhr.onerror = () => reject(new Error('Connexion interrompue pendant l’envoi.'))
    xhr.send(form)
  })
}

const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Enregistrement d'un entretien envoyé par morceaux de 4 Mo (route /api/interview/<id>/recording), chacun réessayé deux
 * fois s'il échoue sur une erreur passagère ; rend l'identifiant du fichier. Lève si un morceau ne passe pas.
 */
export async function uploadRecording(sessionId: string, blob: Blob, onProgress: (pct: number) => void): Promise<string> {
  const ranges = chunkRanges(blob.size)
  let fileId = ''
  for (const [i, range] of ranges.entries()) {
    let lastError = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`/api/interview/${encodeURIComponent(sessionId)}/recording`, {
          method: 'POST',
          body: blob.slice(range.start, range.end + 1),
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Range': `bytes ${range.start}-${range.end}/${range.total}`,
          },
        })
        const data = await res.json().catch(() => ({})) as { fileId?: unknown; error?: unknown }
        if (res.ok && typeof data.fileId === 'string') {
          fileId = data.fileId
          lastError = ''
          break
        }
        lastError = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`
        // Refus (entretien fermé, morceau invalide) : réessayer ne changerait rien.
        if (res.status < 500 && res.status !== 429) break
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
      }
      await pause(1500 * (attempt + 1))
    }
    if (lastError) throw new Error(`morceau ${i + 1}/${ranges.length} : ${lastError}`)
    onProgress(Math.round(((i + 1) / ranges.length) * 100))
  }
  return fileId
}
