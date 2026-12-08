import { NextRequest, NextResponse } from 'next/server'
import { ID, Permission, Role } from 'node-appwrite'
import { InputFile } from 'node-appwrite/file'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { BUCKETS } from '@mbc/core/appwrite/config'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { takeDailySlot } from '@/lib/ao/state'
import { assertCvBounded } from '@/lib/cv-file-guard'
import {
  UPLOAD_DAILY_LIMITS, UPLOAD_MAX_BODY_BYTES, UPLOAD_MAX_BYTES, detectedExtension, storedFileName, uploadKindFor, type UploadKind,
} from '@/lib/upload-rules'

// Envoi d'un fichier du navigateur (ADR 0074) : photo et CV du candidat, images des pages du site (admin), CV importés
// dans un vivier (recruteur). Jusqu'au 2026-12-09 la route n'exigeait aucune session, et les CV du vivier allaient
// directement au bucket, ouvert à tous. Désormais : session, demande venue d'une page du site, rôle autorisé pour le
// bucket, taille annoncée puis réelle, type lu dans les octets, décompression bornée (PDF, Word), quota du jour ; un CV
// porte la marque de celui qui l'a envoyé (vérifiée par saveCvFileId et registerVivierCv).

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

const BUCKET_OF: Record<UploadKind, () => string> = { cv: () => BUCKETS.CVS, vivier: () => BUCKETS.VIVIER_CVS, image: () => BUCKETS.LOGOS }

/** Envois en cours par compte (un processus par conteneur) et leur nombre maximal. */
const inFlight = new Map<string, number>()
const UPLOADS_PER_ACCOUNT = 4

export async function POST(request: NextRequest) {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return fail('Accès refusé', 403)
  const user = await getCurrentUser()
  if (!user) return fail('Session expirée : reconnectez-vous.', 401)
  // Taille annoncée exigée (un navigateur l'envoie toujours pour un formulaire) et bornée : formData() lit tout en mémoire.
  const declared = request.headers.get('content-length')
  if (declared === null || !/^\d{1,12}$/.test(declared)) return fail('Envoi illisible : réessayez.', 411)
  if (Number(declared) > UPLOAD_MAX_BODY_BYTES) return fail('Fichier trop grand (10 Mo au plus).', 413)

  // Envois en même temps par compte (l'import du vivier en fait 4) : chacun garde son corps en mémoire.
  const running = inFlight.get(user.userId) ?? 0
  // 409 et non 429 : l'import du vivier s'arrête sur un 429 (quota du jour), pas sur un envoi de trop en même temps.
  if (running >= UPLOADS_PER_ACCOUNT) return fail('Trop d’envois en même temps : patientez.', 409)
  inFlight.set(user.userId, running + 1)
  try {
    return await receive(request, user)
  } finally {
    const left = (inFlight.get(user.userId) ?? 1) - 1
    if (left > 0) inFlight.set(user.userId, left)
    else inFlight.delete(user.userId)
  }
}

async function receive(request: NextRequest, user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>) {
  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return fail('Envoi illisible : réessayez.', 400)
  }
  const file = formData.get('file')
  if (!(file instanceof File)) return fail('Aucun fichier reçu.', 400)
  const kind = uploadKindFor(user.role, formData.get('bucket'))
  if (!kind) return fail('Envoi non autorisé pour ce compte.', 403)
  // Import du vivier : mêmes conditions que l'enregistrement du CV (organisation, adresse vérifiée, ADR 0067).
  if (kind === 'vivier' && (!user.tenantId || !user.emailVerification)) return fail('Confirmez votre adresse e-mail pour importer des CV.', 403)
  if (file.size > UPLOAD_MAX_BYTES[kind]) return fail(`Fichier trop grand (${UPLOAD_MAX_BYTES[kind] / 1024 / 1024} Mo au plus).`, 413)

  // Quota pris avant les vérifications coûteuses (lecture et décompression) : un compte ne les fait pas faire sans limite.
  try {
    const now = new Date()
    const allowed = kind === 'vivier'
      ? await takeDailySlot('vivierUploadUser', user.userId, now, UPLOAD_DAILY_LIMITS.vivierUser)
        && (user.role === 'admin' || await takeDailySlot('vivierUploadAll', 'platform', now, UPLOAD_DAILY_LIMITS.vivierAll))
      : user.role === 'admin'
        ? await takeDailySlot('uploadUser', user.userId, now, UPLOAD_DAILY_LIMITS.admin)
        : await takeDailySlot('uploadUser', user.userId, now, UPLOAD_DAILY_LIMITS.user) && await takeDailySlot('uploadAll', 'platform', now, UPLOAD_DAILY_LIMITS.all)
    if (!allowed) return fail('Trop d’envois aujourd’hui : réessayez demain.', 429)
  } catch (err) {
    console.error('[upload] quota illisible', kind, err instanceof Error ? err.message : String(err))
    return fail('Envoi impossible pour le moment : réessayez.', 500)
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const ext = detectedExtension(bytes, kind)
  if (!ext) return fail(kind === 'image' ? 'Format d’image non reconnu (JPEG, PNG, WebP).' : 'Format de CV non reconnu (PDF, Word).', 415)
  if (kind !== 'image') {
    try {
      await assertCvBounded(bytes)
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'CV illisible.', 415)
    }
  }

  try {
    const bucketId = BUCKET_OF[kind]()
    const { storage } = createAdminClient()
    const result = await storage.createFile(bucketId, ID.unique(), InputFile.fromBuffer(bytes, storedFileName(file.name, ext)),
      kind === 'image' ? undefined : [Permission.read(Role.user(user.userId))])
    const endpoint = process.env.APPWRITE_ENDPOINT!
    const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!
    const url = `${endpoint}/storage/buckets/${bucketId}/files/${result.$id}/view?project=${projectId}`
    return NextResponse.json({ url, fileId: result.$id, name: result.name })
  } catch (err) {
    console.error('[upload] envoi en échec', kind, err instanceof Error ? err.message : String(err))
    return fail('Envoi impossible pour le moment : réessayez.', 500)
  }
}
