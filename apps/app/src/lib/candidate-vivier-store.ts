import 'server-only'
import { createHash } from 'node:crypto'
import { AppwriteException, Query } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS, BUCKETS } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { deleteVivierOfferMatchesOf } from '@/lib/appwrite/vivier-offer-matches'
import { deleteClassification } from '@/lib/appwrite/cv-classifications'
import { deleteJudgementsOfCandidate } from '@/lib/criteria-judgements-store'
import { deleteEvidenceOfCandidates } from '@/lib/score-evidence-store'
import { deleteCvExportsForCandidate, isCvExportStorageConfigured } from '@/lib/cv-export/store'
import { vivierExportKey } from '@/lib/cv-export/stored'
import { detectedExtension } from '@/lib/upload-rules'
import { takeVivierImportSlot } from '@/lib/vivier-matching-quota'
import { vivierImportRefusalText, type ProfileStatus } from '@/lib/vivier-profile-queue'
import type { UserProfile } from '@mbc/core/types'

// Candidat du funnel mis au vivier général de l'organisation après un échec (ADR 0077) : son CV est copié dans le bucket
// des viviers et enregistré comme un CV importé (profil créé ensuite par la file, ADR 0067). L'identifiant du CV et de son
// fichier est tiré de l'organisation et du candidat : un candidat n'y est jamais deux fois. Le nom du fichier porte
// l'identifiant du candidat : la suppression de son compte retrouve ces copies dans toutes les organisations.

const isNotFound = (err: unknown) => err instanceof AppwriteException && err.code === 404
const isConflict = (err: unknown) => err instanceof AppwriteException && err.code === 409
const ignoreMissing = (err: unknown) => { if (!isNotFound(err)) throw err }

const EXTENSIONS = ['pdf', 'docx', 'doc']
const storageName = (candidateId: string, ext: string) => `candidat-${candidateId}.${ext}`

/** 29 caractères : au-delà, la clé des versions « CV format cabinet » d'un CV du vivier ne tient plus (vivierExportKey). */
const copyId = (tenantId: string, candidateId: string) =>
  `ca${createHash('sha256').update(`${tenantId}:${candidateId}`).digest('hex').slice(0, 27)}`

/**
 * Candidats déjà au vivier général de l'organisation : copiés par addCandidateToVivier, ou importés par un recruteur
 * avec la même adresse e-mail (`email` vide : non comparée).
 */
export async function candidatesInVivier(tenantId: string, candidates: { candidateId: string; email: string }[]): Promise<Set<string>> {
  const { databases } = createAdminClient()
  const scope = [Query.equal('tenantId', tenantId), Query.isNull('jobId'), Query.select(['$id', 'candidateEmail'])]
  const emails = [...new Set(candidates.map(c => c.email.trim()).filter(Boolean))]
  const [copies, sameEmail] = await Promise.all([
    listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', candidates.map(c => copyId(tenantId, c.candidateId)), scope),
    listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, 'candidateEmail', emails, scope),
  ])
  const ids = new Set(copies.map(d => d.$id))
  const found = new Set(sameEmail.map(d => String(d.candidateEmail ?? '').trim().toLowerCase()))
  return new Set(candidates
    .filter(c => ids.has(copyId(tenantId, c.candidateId)) || (c.email.trim() !== '' && found.has(c.email.trim().toLowerCase())))
    .map(c => c.candidateId))
}

/**
 * Copie le CV d'une candidature au vivier général de l'organisation, au nom du recruteur. L'appelant a vérifié que la
 * candidature est de son organisation. Mêmes conditions qu'un import : adresse e-mail vérifiée et une place du quota
 * (takeVivierImportSlot). `error` : raison à montrer ; `added` false : il y était déjà.
 */
export async function addCandidateToVivier(
  user: UserProfile, tenantId: string, application: Record<string, unknown>,
): Promise<{ added: boolean } | { error: string }> {
  const { databases, storage } = createAdminClient()
  const candidateId = String(application.candidateId ?? '')
  const candidate = await databases.getDocument(DB_ID, COLLECTIONS.USERS, candidateId).catch(err => { if (isNotFound(err)) return null; throw err })
  // Profil d'un chasseur (« hunter_profile ») : il reste dans le vivier de son chasseur, qui en est le contact.
  if (!candidate || candidate.role !== 'candidate') return { error: 'Seul un candidat qui a son propre compte peut être ajouté à vos viviers.' }
  const email = typeof candidate.email === 'string' ? candidate.email : ''
  if ((await candidatesInVivier(tenantId, [{ candidateId, email }])).size > 0) return { added: false }

  const sourceId = typeof application.cvFileId === 'string' ? application.cvFileId : ''
  if (!sourceId) return { error: 'Cette candidature n’a pas de CV à ajouter à vos viviers.' }
  const bytes = await storage.getFileDownload(BUCKETS.CVS, sourceId).catch(err => { if (isNotFound(err)) return null; throw err })
  if (!bytes) return { error: 'Le CV de cette candidature n’existe plus.' }
  const ext = detectedExtension(new Uint8Array(bytes), 'vivier')
  if (!ext) return { error: 'Le CV de cette candidature n’est ni un PDF ni un document Word.' }

  const refusal = await takeVivierImportSlot(tenantId, user.emailVerification)
  if (refusal) return { error: vivierImportRefusalText(refusal) }

  const id = copyId(tenantId, candidateId)
  const { InputFile } = await import('node-appwrite/file')
  // Fichier déjà là : reste d'une copie interrompue avant l'enregistrement du CV, c'est le même candidat.
  await storage.createFile(BUCKETS.VIVIER_CVS, id, InputFile.fromBuffer(Buffer.from(bytes), storageName(candidateId, ext)))
    .catch(err => { if (!isConflict(err)) throw err })
  const name = `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim()
  try {
    await databases.createDocument(DB_ID, COLLECTIONS.VIVIER_CVS, id, {
      tenantId, recruiterId: user.$id, jobId: null, cvFileId: id,
      // Nom affiché tant que le profil n'est pas créé.
      fileName: `${name || 'Candidat'}.${ext}`.slice(0, 255),
      candidateEmail: email,
      profileStatus: 'pending' satisfies ProfileStatus, profileAttempts: 0,
    })
  } catch (err) {
    if (isConflict(err)) return { added: false }
    // Le fichier ne part que si le CV est absent : une réponse perdue après l'enregistrement (délai) laisserait un CV
    // sans fichier, que la suppression du compte ne retrouverait plus.
    await databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, id)
      .catch(read => { if (isNotFound(read)) return storage.deleteFile(BUCKETS.VIVIER_CVS, id); throw read })
      .catch(cleanup => console.error('[vivier] copie du CV d\'un candidat non enregistrée, fichier à vérifier à la main', id, cleanup instanceof Error ? cleanup.message : String(cleanup)))
    throw err
  }
  // Compte supprimé pendant la copie : ses deux passages ont pu avoir lieu avant l'enregistrement du CV.
  const stillThere = await databases.getDocument(DB_ID, COLLECTIONS.USERS, candidateId).then(() => true, err => { if (isNotFound(err)) return false; throw err })
  if (!stillThere) {
    await deleteVivierCopiesOfCandidate(candidateId)
    return { error: 'Le compte de ce candidat vient d’être supprimé.' }
  }
  return { added: true }
}

/**
 * Copies du CV d'un candidat dans les viviers de toutes les organisations, avec ce qui en dépend (RGPD : suppression de
 * son compte). Tous les CV rattachés au fichier sont supprimés : une copie téléchargée puis réimportée par un recruteur
 * garde son nom, mais son CV a un autre identifiant. Le fichier part en dernier : il permet de les retrouver si la
 * suppression est reprise. Lève en cas d'échec.
 */
export async function deleteVivierCopiesOfCandidate(candidateId: string): Promise<void> {
  const { databases, storage } = createAdminClient()
  const names = EXTENSIONS.map(ext => storageName(candidateId, ext))
  for (;;) {
    const { files } = await storage.listFiles(BUCKETS.VIVIER_CVS, [Query.equal('name', names), Query.limit(100)])
    for (const { $id: fileId } of files) {
      const { documents } = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [Query.equal('cvFileId', fileId), Query.select(['$id']), Query.limit(100)])
      for (const cvId of new Set([fileId, ...documents.map(d => d.$id)])) {
        const exportKey = vivierExportKey(cvId)
        if (exportKey && isCvExportStorageConfigured()) await deleteCvExportsForCandidate(exportKey)
        await deleteEvidenceOfCandidates([`v:${cvId}`]) // extraits du CV derrière ses scores (ADR 0085)
        await databases.deleteDocument(DB_ID, COLLECTIONS.VIVIER_CVS, cvId).catch(ignoreMissing)
        if (COLLECTIONS.VIVIER_OFFER_MATCHES) await deleteVivierOfferMatchesOf(cvId)
        await deleteClassification('vivier', cvId) // ne lève jamais
        await deleteJudgementsOfCandidate(`v:${cvId}`) // ne lève jamais
      }
      await storage.deleteFile(BUCKETS.VIVIER_CVS, fileId).catch(ignoreMissing)
    }
    if (files.length < 100) return
  }
}
