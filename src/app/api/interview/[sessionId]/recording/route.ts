import { NextRequest, NextResponse } from 'next/server'
import { takeDailySlot } from '@/lib/ao/state'
import { roomSession, takeRoomSlot } from '@/lib/interview-room-access'
import { RECORDING_CHUNK_BYTES, RECORDING_DAILY_LIMITS, candidateRecordingName, isRecordingStart, parseChunkRange, recordingFileId } from '@/lib/recording-upload'
import { appendRecordingChunk, deleteRecordingFile, recordingFile } from '@/lib/recording-upload-store'

// Enregistrement complet du candidat, envoyé par morceaux de 4 Mo depuis la salle d'entretien (ADR 0074). Le candidat n'a
// pas de session : comme les autres actions de la salle, le lien de l'entretien sert de clé (entretien commencé, ou
// terminé depuis moins de 2 h). Un seul fichier par entretien, d'identifiant et de nom fixés par le serveur, remplacé
// s'il est renvoyé : un lien n'occupe jamais plus d'un fichier. Le premier morceau doit commencer comme un vrai
// enregistrement (WebM, MP4) et prend une place sur le plafond de la session, de l'organisation et de la plateforme.
// Avant : envoi direct du navigateur au bucket, ouvert à tous (`create("any")`).

export const maxDuration = 120

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return fail('Accès refusé', 403)
  const { sessionId } = await params
  // Taille annoncée exigée (un navigateur l'envoie pour un Blob) et bornée : le corps est lu en entier en mémoire.
  const declared = req.headers.get('content-length')
  if (declared === null || !/^\d{1,9}$/.test(declared)) return fail('Morceau illisible.', 411)
  if (Number(declared) > RECORDING_CHUNK_BYTES) return fail('Morceau trop grand.', 413)
  const session = await roomSession(sessionId, 'after')
  if (!session) return fail('Entretien introuvable ou terminé depuis trop longtemps.', 404)
  // Lien d'un entretien pas encore commencé : rien à enregistrer (un lien jamais ouvert n'expire pas).
  if (session.status === 'pending') return fail('Entretien pas encore commencé.', 409)
  const fileId = recordingFileId(session.$id)
  if (!fileId) return fail('Entretien introuvable.', 404)

  const bytes = new Uint8Array(await req.arrayBuffer())
  const range = parseChunkRange(req.headers.get('content-range'), bytes.byteLength)
  if (!range) return fail('Morceau invalide.', 400)
  const name = candidateRecordingName(session.$id)

  try {
    if (range.start === 0) {
      if (!isRecordingStart(bytes)) return fail('Enregistrement non reconnu.', 415)
      const tenantId = typeof session.tenantId === 'string' ? session.tenantId : ''
      const now = new Date()
      const allowed = await takeRoomSlot(session, false)
        && (!tenantId || await takeDailySlot('recordingOrg', tenantId, now, RECORDING_DAILY_LIMITS.organisation))
        && await takeDailySlot('recordingAll', 'platform', now, RECORDING_DAILY_LIMITS.all)
      if (!allowed) return fail('Trop d’enregistrements envoyés aujourd’hui.', 429)
      // Nouvel envoi : il remplace le précédent (reprise, nouvel essai), complet ou non.
      await deleteRecordingFile(fileId)
    } else {
      const file = await recordingFile(fileId)
      if (!file || file.name !== name) return fail('Envoi introuvable : recommencez.', 404)
      // Dernier morceau déjà reçu (réponse perdue, nouvel essai) : l'envoi est complet, rien à refaire.
      if (file.complete) {
        return range.end === range.total - 1 ? NextResponse.json({ fileId, complete: true }) : fail('Envoi déjà terminé.', 409)
      }
    }
    const stored = await appendRecordingChunk(fileId, name, range, bytes)
    return NextResponse.json({ fileId: stored.fileId, complete: stored.complete })
  } catch (err) {
    console.error(`[interview ${session.$id}] morceau d'enregistrement non déposé`, range.start, err instanceof Error ? err.message : String(err))
    return fail('Envoi interrompu : réessayez.', 502)
  }
}
