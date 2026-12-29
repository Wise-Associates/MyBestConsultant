'use server'

import { cvProfileJsonError, parseCandidateProfileInput, type ProfileField, type ProfileInput } from '@/lib/candidate-profile-input'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { classifySourceInBackground } from '@/lib/cv-classify'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS, BUCKETS } from '@mbc/core/appwrite/config'
import { AppwriteException } from 'node-appwrite'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { signalMatching } from '@mbc/core/matching-signal'
import { CV_PROFILE_DAILY_LIMIT, LINKEDIN_PAGE_MAX_BYTES, UPLOAD_DAILY_LIMITS, UPLOAD_FRESH_MS, UPLOAD_MAX_BYTES, detectedExtension, isAllowedLinkedinUrl, sentBy } from '@/lib/upload-rules'
import { assertCvBounded } from '@/lib/cv-file-guard'
import { takeDailySlot } from '@/lib/ao/state'
import type { CvProfile } from '@/lib/cv-profile-extract'

/**
 * CV du candidat, envoyé juste avant par /api/upload. Le fichier doit porter la marque de ce compte (posée à l'envoi) :
 * sinon n'importe quel compte rattachait à son profil le CV d'un autre, puis en lisait le contenu par l'extraction.
 */
export async function saveCvFileId(fileId: unknown): Promise<{ error?: string }> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'candidate') return { error: 'Session expirée : reconnectez-vous.' }
  if (!isDocumentId(fileId)) return { error: 'Fichier introuvable : renvoyez votre CV.' }
  // Le même fichier de nouveau : rien à refaire (chaque enregistrement fait extraire le profil par l'IA).
  if (fileId === user.cvFileId) return {}
  try {
    const file = await createAdminClient().storage.getFile(BUCKETS.CVS, fileId)
    // Envoyé par ce compte, il y a peu (un fichier gardé ne sert pas à relancer l'extraction à volonté).
    if (!sentBy(file.$permissions, user.userId) || Date.now() - new Date(file.$createdAt).getTime() > UPLOAD_FRESH_MS) {
      return { error: 'Fichier introuvable : renvoyez votre CV.' }
    }
    if (!(await takeDailySlot('cvProfileUser', user.userId, new Date(), CV_PROFILE_DAILY_LIMIT))) {
      return { error: 'Trop de CV enregistrés aujourd’hui : réessayez demain.' }
    }
  } catch (err) {
    if (err instanceof AppwriteException && err.type === 'storage_file_not_found') return { error: 'Fichier introuvable : renvoyez votre CV.' }
    console.error('[cv] fichier du CV illisible', err instanceof Error ? err.message : String(err))
    return { error: 'Enregistrement impossible pour le moment : réessayez.' }
  }

  const { databases } = createAdminClient()
  // Premier CV : le candidat entre dans la CV Thèque, il est « nouveau » pour les recherches enregistrées. Un CV remplacé
  // ne l'est pas : le recruteur le voyait déjà (ADR 0046).
  const firstCv = !user.cvFileId
  // Moteur de matching : signalé après la classification du nouveau CV (plus bas). Avant elle, l'API RAG n'expose plus ce
  // candidat : un signal ici le retirerait du matching pendant l'analyse.
  await databases.updateDocument(DB_ID, COLLECTIONS.USERS, user.$id, {
    cvFileId: fileId,
  })

  // Best-effort: pre-fill the candidate's profile (skills, experience) from their CV.
  // Must never break the upload flow if extraction fails.
  try {
    const { extractCvProfile } = await import('@/lib/cv-profile-extract')
    const profile = await extractCvProfile(fileId)
    if (profile) {
      await databases.updateDocument(DB_ID, COLLECTIONS.USERS, user.$id, {
        cvProfileJson: JSON.stringify(profile),
      })
    }
  } catch { /* profile stays as-is — candidate can still fill it in manually */ }
  // Recherches enregistrées des recruteurs (ADR 0046), après la réponse, en deux temps (ADR 0057) : tout de suite, sans
  // attendre l'IA ; puis une fois le nouveau CV classé (ADR 0044 ; jamais bloquante, un échec est journalisé), pour les
  // recherches filtrées par métier, qui lisent sa classification. Une alerte a un identifiant fixe : le second passage
  // ne recrée pas celles du premier. Comparaison interrompue : rattrapée par le cron recruiter-alerts.
  const alertRecruiters = async () => {
    const { alertSavedSearches } = await import('@/lib/saved-searches-store')
    await alertSavedSearches(user.$id, { newCv: firstCv })
  }
  after(alertRecruiters)
  after(async () => {
    await classifySourceInBackground('candidate', user.$id)
    // CV illisible ou analyse en échec : rien n'a été classé ni signalé, et le moteur proposerait encore l'ancien CV.
    signalMatching('cvs', user.$id, 'saved')
    await alertRecruiters()
  })

  // Correspondances IA (ADR 0047) : un nouveau candidat est comparé aux offres actives. Mis en file maintenant (la tâche
  // survit à une interruption, reprise par le cron recruiter-alerts), analysé après la réponse.
  if (firstCv) {
    const { queueAutoMatching, runAutoMatching } = await import('@/lib/ai-matches-store')
    if (await queueAutoMatching(user.$id)) after(() => runAutoMatching(user.$id).then(() => undefined))
  }
  revalidatePath('/candidate/dashboard')
  return {}
}

export async function updateCandidateProfile(input: ProfileInput): Promise<{ ok?: boolean; error?: string; field?: ProfileField }> {
  const user = await getCurrentUser()
  if (!user) return { error: 'Session expirée : reconnectez-vous puis réessayez.' }

  const parsed = parseCandidateProfileInput(input)
  if (!parsed.ok) return { error: parsed.error, field: parsed.field }
  const data = parsed.values

  try {
    const { databases } = createAdminClient()
    const doc = await databases.getDocument(DB_ID, COLLECTIONS.USERS, user.$id)
    const existing: Partial<CvProfile> = doc.cvProfileJson ? JSON.parse(doc.cvProfileJson as string) : {}
    const cvProfileJson = JSON.stringify({ ...existing, skills: data.skills, experienceSummary: data.experienceSummary })
    const tooLong = cvProfileJsonError(cvProfileJson)
    if (tooLong) return { error: tooLong, field: 'experienceSummary' }

    await databases.updateDocument(DB_ID, COLLECTIONS.USERS, user.$id, {
      phone: data.phone || null,
      whatsapp: data.whatsapp || null,
      city: data.city || null,
      mobilityRadiusKm: data.mobilityRadiusKm,
      cvProfileJson,
      openToWork: data.openToWork,
      desiredSector: data.desiredSector.length > 0 ? data.desiredSector.join(', ') : null,
      desiredRoles: data.desiredRoles.join(', '),
      photoUrl: data.photoUrl || null,
      linkedinUrl: data.linkedinUrl || null,
    })
    // Seuls ces champs sont exposés au moteur de matching, et seulement avec un CV : un signal lui fait relire toute la collection.
    const exposedChange = doc.cvProfileJson !== cvProfileJson || (doc.openToWork !== false) !== data.openToWork
    if (doc.cvFileId && exposedChange) signalMatching('cvs', user.$id, 'saved')
    // Profil complété (compétences, ville…) : peut maintenant répondre à une recherche enregistrée (ADR 0046).
    after(async () => {
      const { alertSavedSearches } = await import('@/lib/saved-searches-store')
      await alertSavedSearches(user.$id, { newCv: false })
    })
    revalidatePath('/candidate/dashboard')
    return { ok: true }
  } catch (e) {
    // Message d'Appwrite (anglais, technique) gardé pour le journal, pas montré au candidat.
    console.error('[candidate-profile] enregistrement refusé', { userDocId: user.$id, cause: e instanceof Error ? e.message : String(e) })
    return { error: 'L’enregistrement de votre profil a échoué. Réessayez dans un instant ; si le problème persiste, signalez-le au support.' }
  }
}

// Best-effort: LinkedIn serves an Open Graph preview image (og:image) on public profile
// pages for link-unfurling (Slack, WhatsApp, etc. all rely on this). We reuse that same
// public, unauthenticated signal — never scraping the logged-in profile — so it can fail
// silently (private profile, rate limit, layout change) without breaking the form.
export async function fetchLinkedinPhoto(linkedinUrl: unknown): Promise<{ photoUrl?: string; error?: string }> {
  // Server Action = point d'entrée public : candidat connecté seulement (avant le 2026-12-09, n'importe qui l'appelait).
  const user = await getCurrentUser()
  if (!user || user.role !== 'candidate') return { error: 'Session expirée : reconnectez-vous.' }
  if (typeof linkedinUrl !== 'string' || !isAllowedLinkedinUrl(linkedinUrl, 'page')) return { error: 'URL LinkedIn invalide' }
  try {
    const now = new Date()
    if (!(await takeDailySlot('uploadUser', user.userId, now, UPLOAD_DAILY_LIMITS.user)) || !(await takeDailySlot('uploadAll', 'platform', now, UPLOAD_DAILY_LIMITS.all))) {
      return { error: 'Trop d’essais aujourd’hui : réessayez demain.' }
    }
    // Pas de redirection suivie : elle pourrait mener hors des hôtes vérifiés.
    const res = await fetch(linkedinUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MyBestConsultantBot/1.0; +https://mybestconsultant.fr)' },
      signal: AbortSignal.timeout(8000), redirect: 'error',
    })
    if (!res.ok) return { error: 'Profil introuvable ou privé' }

    const html = new TextDecoder().decode(await readAtMost(res, LINKEDIN_PAGE_MAX_BYTES))
    const match = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i)
      ?? html.match(/<meta\s+content="([^"]+)"\s+property="og:image"/i)
    if (!match) return { error: 'Aucune photo publique trouvée sur ce profil' }
    const imageUrl = match[1].replaceAll('&amp;', '&')
    if (!isAllowedLinkedinUrl(imageUrl, 'image')) return { error: 'Photo introuvable sur ce profil' }

    // LinkedIn's CDN URL can expire or block hotlinking — copy it into our own storage.
    const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(8000), redirect: 'error' })
    if (!imgRes.ok) return { error: 'Photo trouvée mais impossible à télécharger' }
    const bytes = await readAtMost(imgRes, UPLOAD_MAX_BYTES.image)
    const ext = detectedExtension(bytes, 'image')
    if (!ext) return { error: 'Photo trouvée mais dans un format non reconnu' }

    const { storage } = createAdminClient()
    const { InputFile } = await import('node-appwrite/file')
    const { ID } = await import('node-appwrite')
    const file = await storage.createFile(BUCKETS.LOGOS, ID.unique(), InputFile.fromBuffer(Buffer.from(bytes), `linkedin-photo.${ext}`))

    const endpoint = process.env.APPWRITE_ENDPOINT!
    const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!
    const photoUrl = `${endpoint}/storage/buckets/${BUCKETS.LOGOS}/files/${file.$id}/view?project=${projectId}`

    return { photoUrl }
  } catch (err) {
    console.error('[photo] récupération depuis LinkedIn en échec', err instanceof Error ? err.message : String(err))
    return { error: 'Récupération impossible — ajoutez votre photo manuellement' }
  }
}

/** Corps d'une réponse, `max` octets au plus : au-delà, la lecture s'arrête et la réponse est refusée. */
async function readAtMost(res: Response, max: number): Promise<Uint8Array> {
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new Error('réponse trop grande')
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      throw new Error('réponse trop grande')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.byteLength }
  return out
}

// Best-effort: extract an embedded photo directly from the candidate's own CV
// file (PDF/DOCX). Picks the largest embedded image as a heuristic for "the
// headshot" — small icons/logos/dividers are typically far smaller. Never
// breaks the form if extraction fails or the CV has no embedded image.
export async function fetchPhotoFromCV(): Promise<{ photoUrl?: string; error?: string }> {
  // Candidat connecté, quota d'envoi, CV à décompression bornée, image vérifiée par ses octets (revue de sécurité du
  // 2026-12-09 : n'importe quel contenu d'un .docx finissait dans le bucket public des logos, sans limite).
  const user = await getCurrentUser()
  if (!user || user.role !== 'candidate') return { error: 'Session expirée : reconnectez-vous.' }

  try {
    const { databases, storage } = createAdminClient()
    const doc = await databases.getDocument(DB_ID, COLLECTIONS.USERS, user.$id)
    const cvFileId = doc.cvFileId as string | undefined
    if (!cvFileId) return { error: 'Aucun CV sur votre profil' }
    const now = new Date()
    if (!(await takeDailySlot('uploadUser', user.userId, now, UPLOAD_DAILY_LIMITS.user)) || !(await takeDailySlot('uploadAll', 'platform', now, UPLOAD_DAILY_LIMITS.all))) {
      return { error: 'Trop d’essais aujourd’hui : réessayez demain.' }
    }

    const buffer = Buffer.from(await storage.getFileDownload(BUCKETS.CVS, cvFileId))
    await assertCvBounded(buffer)

    const { parseOffice } = await import('officeparser')
    const ast = await parseOffice(buffer, { extractAttachments: true })
    const images = (ast.attachments ?? []).filter(a => a.type === 'image')
    if (images.length === 0) return { error: 'Aucune photo trouvée dans ce CV' }

    const largest = images.reduce((a, b) => (b.data.length > a.data.length ? b : a))
    const imgBuffer = Buffer.from(largest.data, 'base64')
    const ext = imgBuffer.length <= UPLOAD_MAX_BYTES.image ? detectedExtension(imgBuffer, 'image') : null
    if (!ext) return { error: 'Aucune photo exploitable dans ce CV' }

    const { InputFile } = await import('node-appwrite/file')
    const { ID } = await import('node-appwrite')
    const file = await storage.createFile(BUCKETS.LOGOS, ID.unique(), InputFile.fromBuffer(imgBuffer, `cv-photo.${ext}`))

    const endpoint = process.env.APPWRITE_ENDPOINT!
    const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!
    const photoUrl = `${endpoint}/storage/buckets/${BUCKETS.LOGOS}/files/${file.$id}/view?project=${projectId}`

    return { photoUrl }
  } catch (e) {
    console.error('[photo] extraction depuis le CV en échec', e instanceof Error ? e.message : String(e))
    return { error: 'Extraction impossible — ajoutez votre photo manuellement' }
  }
}
