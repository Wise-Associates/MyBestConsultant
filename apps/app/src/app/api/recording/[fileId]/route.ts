import { NextResponse } from 'next/server'
import { Query } from 'node-appwrite'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { BUCKETS, COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { isDocumentId } from '@mbc/core/appwrite/document-id'

// Enregistrement d'un entretien IA, lu par le recruteur (revue de sécurité du 2026-12-09, ADR 0074). Avant : l'identifiant
// venu de l'adresse était collé tel quel dans une requête à Appwrite faite avec la clé du serveur (« ..%2F » faisait lire
// n'importe quelle partie de l'API), tout recruteur lisait l'enregistrement de toute organisation, et le type du fichier
// était repris tel quel (un faux enregistrement HTML s'exécutait sur le site). Désormais : identifiant Appwrite seul,
// enregistrement d'un entretien de l'organisation du recruteur (l'admin : tous), type audio ou vidéo seulement.

const MEDIA_TYPES = new Set(['audio/webm', 'video/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'video/mp4'])

const notFound = () => new NextResponse('Not found', { status: 404 })

export async function GET(
  req: Request,
  { params }: { params: Promise<{ fileId: string }> },
) {
  const user = await getCurrentUser()
  if (!user || (user.role !== 'admin' && user.role !== 'recruiter')) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  const { fileId } = await params
  if (!isDocumentId(fileId)) return notFound()
  if (user.role !== 'admin') {
    if (!user.tenantId) return notFound()
    // Enregistrement cité par un entretien de l'organisation (liste `recordings` de l'entretien).
    const owned = await createAdminClient().databases.listDocuments(DB_ID, COLLECTIONS.INTERVIEWS, [
      Query.equal('tenantId', user.tenantId), Query.contains('recordings', fileId), Query.select(['$id']), Query.limit(1),
    ])
    if (owned.total === 0) return notFound()
  }
  const endpoint = process.env.APPWRITE_ENDPOINT!
  const projectId = process.env.APPWRITE_PROJECT_ID!
  const apiKey = process.env.APPWRITE_API_KEY!

  try {
    // Stream straight through instead of buffering the whole file in memory — a full
    // interview's merged recording (audio, or video with recordings) can run well past a
    // serverless function's response-size/memory budget, where the old buffer-then-send
    // approach would silently fail with no error the player could ever surface. Forwarding
    // the client's Range header (and relaying 206 + Content-Range back) is also what lets
    // <audio>/<video> seek and start playback without fetching the entire file first.
    const range = req.headers.get('range')
    const upstream = await fetch(
      `${endpoint}/storage/buckets/${BUCKETS.RECORDINGS}/files/${encodeURIComponent(fileId)}/download`,
      {
        headers: {
          'X-Appwrite-Project': projectId,
          'X-Appwrite-Key': apiKey,
          ...(range ? { Range: range } : {}),
        },
      },
    )
    if (!upstream.ok && upstream.status !== 206) return notFound()

    const type = (upstream.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
    const media = MEDIA_TYPES.has(type)
    const headers = new Headers()
    headers.set('Content-Type', media ? type : 'application/octet-stream')
    // Autre chose qu'un média : téléchargé, jamais affiché ; rien n'est exécuté sur le site.
    if (!media) headers.set('Content-Disposition', 'attachment')
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
    headers.set('Accept-Ranges', 'bytes')
    headers.set('Cache-Control', 'private, max-age=3600')
    const contentLength = upstream.headers.get('Content-Length')
    if (contentLength) headers.set('Content-Length', contentLength)
    const contentRange = upstream.headers.get('Content-Range')
    if (contentRange) headers.set('Content-Range', contentRange)

    return new NextResponse(upstream.body, { status: upstream.status, headers })
  } catch (err) {
    console.error('[recording] lecture impossible', err instanceof Error ? err.message : String(err))
    return new NextResponse('Error', { status: 500 })
  }
}
