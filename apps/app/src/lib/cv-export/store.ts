import 'server-only'
import { AppwriteException, ID, Query, type Models } from 'node-appwrite'
import { InputFile } from 'node-appwrite/file'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { listAllByValues, listAllDocuments } from '@mbc/core/appwrite/list-all'
import { BUCKETS, COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { CvExportError, type CvExportDocx } from './export'
import { cvPair, isCvReady, parseStoredExport, serializeNotes, versionView, type CvExportVersion, type StoredCvExport } from './stored'
import type { AnonymizationMode, CvLang } from './types'

// Versions enregistrées des exports au format ESN (ADR 0009, 0010, 0016) : collection `cv_exports` (un document par
// organisation, candidat — ou CV du vivier, clé vivierExportKey —, anonymisation et langue, index unique) et bucket privé
// `cv_exports` (les .docx), créés par `npm run cv-export:setup`. Aucune permission client : seule la clé API serveur y
// accède, depuis les routes /api/admin/cv-export, /api/recruiter/cv-export et /api/recruiter/vivier/cv-export et les
// actions des deux CV Thèques et du vivier. Chaque lecture et écriture porte sur l'organisation de l'appelant ; seule la
// suppression avec le compte du candidat (ou avec le CV du vivier) les couvre toutes.
// Facultatif : sans les deux variables, rien n'est enregistré.

export const isCvExportStorageConfigured = () => !!COLLECTIONS.CV_EXPORTS && !!BUCKETS.CV_EXPORTS

const MODES: AnonymizationMode[] = ['standard', 'renforcee']
const LANGS: CvLang[] = ['fr', 'en']

// Nom du fichier dans le bucket (le nom téléchargé est celui du document) : sans donnée personnelle, et retrouvable
// par candidat pour la suppression avec le compte, même quand plus aucun document ne le référence (voir saveCvExports).
// Sans l'organisation : la suppression avec le compte retrouve ainsi les fichiers de toutes les organisations.
const storageName = (candidateId: string, mode: AnonymizationMode, lang: CvLang) => `${candidateId}_${mode}_${lang}.docx`

// Par type et non par code : un bucket ou une collection introuvable (configuration) répond aussi 404.
const isAppwrite = (err: unknown, type: string) => err instanceof AppwriteException && err.type === type
const isConflict = (err: unknown) => err instanceof AppwriteException && err.code === 409

/** Nature d'une erreur pour les journaux (type et code Appwrite), sans son message. */
export const cvExportErrorName = (err: unknown) =>
  err instanceof AppwriteException ? `${err.type} ${err.code}` : err instanceof Error ? err.name : 'inconnue'

/** Collection ou bucket des exports introuvable : variables définies sans `npm run cv-export:setup` sur ce projet. */
export const isCvExportStorageMissing = (err: unknown) =>
  isAppwrite(err, 'collection_not_found') || isAppwrite(err, 'storage_bucket_not_found')

async function listDocs(tenantId: string, candidateId: string): Promise<Models.Document[]> {
  const { databases } = createAdminClient()
  // 4 versions au plus par organisation (2 anonymisations × 2 langues) : la marge couvre des doublons écrits à la main.
  const res = await databases.listDocuments(DB_ID, COLLECTIONS.CV_EXPORTS, [
    Query.equal('tenantId', tenantId), Query.equal('candidateId', candidateId), Query.limit(25),
  ])
  return res.documents
}

/** Toutes les versions d'un candidat, toutes organisations confondues : pour sa suppression avec le compte seulement. */
async function listAllDocs(candidateId: string): Promise<Models.Document[]> {
  const { databases } = createAdminClient()
  const docs: Models.Document[] = []
  for (let offset = 0; ; offset += 100) {
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.CV_EXPORTS, [Query.equal('candidateId', candidateId), Query.limit(100), Query.offset(offset)])
    docs.push(...res.documents)
    if (res.documents.length < 100) return docs
  }
}

export async function listCvExports(tenantId: string, candidateId: string): Promise<StoredCvExport[]> {
  return (await listDocs(tenantId, candidateId)).flatMap(doc => {
    const stored = parseStoredExport(doc)
    if (!stored) console.warn('[cv-export] version enregistrée incomplète, ignorée', doc.$id)
    return stored ? [stored] : []
  })
}

/**
 * Candidats dont le CV format cabinet est prêt pour l'organisation, en français et en anglais (isCvReady) : indicateurs du
 * tableau de bord et dernière étape d'un recrutement ; null si l'enregistrement n'est pas configuré. `candidateIds` : ne
 * chercher que parmi eux. Un CV exporté depuis un vivier (clé vivierExportKey) n'est pas relié à une candidature : il ne
 * compte pas.
 */
export async function candidatesWithReadyCv(tenantId: string, candidateIds?: string[]): Promise<Set<string> | null> {
  if (!isCvExportStorageConfigured()) return null
  const { databases } = createAdminClient()
  // Champs lus par parseStoredExport : sans l'un d'eux, la version serait écartée.
  const queries = [Query.equal('tenantId', tenantId), Query.select(['$id', 'tenantId', 'candidateId', 'mode', 'lang', 'fileId', 'fileName', 'generatedAt'])]
  const docs = candidateIds
    ? await listAllByValues(databases, DB_ID, COLLECTIONS.CV_EXPORTS, 'candidateId', candidateIds, queries)
    : await listAllDocuments(databases, DB_ID, COLLECTIONS.CV_EXPORTS, queries)
  const byCandidate = new Map<string, StoredCvExport[]>()
  for (const doc of docs) {
    const stored = parseStoredExport(doc)
    if (stored) byCandidate.set(stored.candidateId, [...(byCandidate.get(stored.candidateId) ?? []), stored])
  }
  return new Set([...byCandidate].filter(([, versions]) => isCvReady(cvPair(versions))).map(([id]) => id))
}

export interface CvExportVersions {
  versions: CvExportVersion[]
  /** false : enregistrement non configuré, chaque export est régénéré. */
  storage: boolean
  error?: string
  /** Compte du candidat supprimé : réessayer ne servira à rien. */
  gone?: boolean
}

/**
 * Versions d'un candidat pour la fenêtre d'export d'une organisation (l'appelant a vérifié qui elle est) : anonymisation,
 * langue, date et CV remplacé depuis, sans fichier ni identifiant.
 */
export async function loadCvExportVersions(
  tenantId: string,
  candidateId: string,
  templateUploadedAt = '',
  /** CV actuel déjà lu par l'appelant (CV du vivier, clé vivierExportKey) ; sinon celui du compte du candidat. */
  currentCvFileId?: string,
): Promise<CvExportVersions> {
  if (!isCvExportStorageConfigured()) return { versions: [], storage: false }
  try {
    const { databases } = createAdminClient()
    const [cvFileId, stored] = await Promise.all([
      currentCvFileId !== undefined
        ? currentCvFileId
        : databases.getDocument(DB_ID, COLLECTIONS.USERS, candidateId).then(c => (typeof c.cvFileId === 'string' ? c.cvFileId : '')),
      listCvExports(tenantId, candidateId),
    ])
    return { versions: stored.map(s => versionView(s, cvFileId, templateUploadedAt)), storage: true }
  } catch (err) {
    console.error('[cv-export] lecture des versions enregistrées en échec', candidateId, cvExportErrorName(err))
    if (isAppwrite(err, 'document_not_found')) return { versions: [], storage: true, gone: true, error: 'Candidat introuvable : il a peut-être supprimé son compte.' }
    // Structure absente ou pas encore migrée (attribut tenantId, ADR 0010) : réessayer ne servira à rien.
    if (isCvExportStorageMissing(err) || isAppwrite(err, 'general_query_invalid') || isAppwrite(err, 'attribute_not_found')) {
      return { versions: [], storage: true, error: 'Enregistrement des versions pas encore prêt (configuration en cours) : réessayez plus tard ou contactez-nous.' }
    }
    return { versions: [], storage: true, error: 'Versions enregistrées illisibles pour le moment.' }
  }
}

async function deleteFileIfPresent(fileId: string): Promise<void> {
  const { storage } = createAdminClient()
  try {
    await storage.deleteFile(BUCKETS.CV_EXPORTS, fileId)
  } catch (err) {
    if (!isAppwrite(err, 'storage_file_not_found')) throw err
  }
}

/**
 * Enregistre les fichiers d'une génération, chacun à la place de la version précédente de même anonymisation et
 * langue. `candidate-gone` : candidat (ou CV du vivier) supprimé pendant la génération (1 à 3 min), rien n'est gardé.
 */
export async function saveCvExports(input: {
  tenantId: string
  /** Identifiant du candidat, ou clé d'un CV du vivier (vivierExportKey). */
  candidateId: string
  mode: AnonymizationMode
  sourceCvFileId: string
  notes: string[]
  files: CvExportDocx[]
  now: Date
  /** Le CV exporté existe encore ; par défaut, le compte du candidat `candidateId`. */
  exists?: () => Promise<boolean>
}): Promise<'saved' | 'candidate-gone'> {
  const { databases, storage } = createAdminClient()
  const candidateExists = input.exists ?? (async () => {
    try {
      await databases.getDocument(DB_ID, COLLECTIONS.USERS, input.candidateId)
      return true
    } catch (err) {
      if (isAppwrite(err, 'document_not_found')) return false
      throw err
    }
  })
  if (!(await candidateExists())) return 'candidate-gone'

  const notes = serializeNotes(input.notes)
  for (const file of input.files) {
    const uploaded = await storage.createFile(BUCKETS.CV_EXPORTS, ID.unique(),
      InputFile.fromBuffer(Buffer.from(file.bytes), storageName(input.candidateId, input.mode, file.lang)))
    const data = {
      tenantId: input.tenantId, candidateId: input.candidateId, mode: input.mode, lang: file.lang, fileId: uploaded.$id, fileName: file.fileName,
      sourceCvFileId: input.sourceCvFileId, notes, generatedAt: input.now.toISOString(),
    }
    // Documents bruts, pas seulement ceux que parseStoredExport accepte : un document incomplet (modifié à la main) est
    // remplacé ; ignoré, il bloquerait cette version pour toujours (index unique).
    const findCurrent = async () => (await listDocs(input.tenantId, input.candidateId)).find(d => d.mode === input.mode && d.lang === file.lang)
    const fileIdOf = (doc: Models.Document) => (typeof doc.fileId === 'string' && doc.fileId ? doc.fileId : undefined)

    let previousFileId: string | undefined
    try {
      const current = await findCurrent()
      if (current) {
        await databases.updateDocument(DB_ID, COLLECTIONS.CV_EXPORTS, current.$id, data)
        previousFileId = fileIdOf(current)
      } else {
        try {
          await databases.createDocument(DB_ID, COLLECTIONS.CV_EXPORTS, ID.unique(), data)
        } catch (err) {
          // Même version enregistrée entre-temps par une autre génération (index unique) : celle-ci la remplace.
          const raced = isConflict(err) ? await findCurrent() : undefined
          if (!raced) throw err
          await databases.updateDocument(DB_ID, COLLECTIONS.CV_EXPORTS, raced.$id, data)
          previousFileId = fileIdOf(raced)
        }
      }
    } catch (err) {
      await deleteFileIfPresent(uploaded.$id).catch(cleanupErr =>
        console.error('[cv-export] fichier non référencé laissé dans le bucket', uploaded.$id, cvExportErrorName(cleanupErr)))
      throw err
    }

    // La nouvelle version est enregistrée : un ancien fichier non supprimé ici (ou laissé par deux générations
    // simultanées) n'est plus référencé, et sera supprimé avec le compte du candidat (recherche par nom).
    if (previousFileId) {
      await deleteFileIfPresent(previousFileId).catch(err =>
        console.error('[cv-export] ancienne version non supprimée du bucket', previousFileId, cvExportErrorName(err)))
    }
  }

  // Candidat supprimé pendant l'écriture : sa suppression (deleteUserAccount) a pu passer entre la vérification du début
  // et ces documents. Vérifié après coup, la course est fermée : soit son second passage voit ces documents, soit
  // cette vérification voit la suppression.
  if (!(await candidateExists())) {
    await deleteCvExportsForCandidate(input.candidateId)
    return 'candidate-gone'
  }
  return 'saved'
}

/** Fichiers des versions demandées ; une version dont le fichier a disparu est à régénérer. */
export async function readCvExportFiles(versions: StoredCvExport[]): Promise<CvExportDocx[]> {
  const { storage } = createAdminClient()
  return Promise.all(versions.map(async v => {
    try {
      return { lang: v.lang, fileName: v.fileName, bytes: new Uint8Array(await storage.getFileDownload(BUCKETS.CV_EXPORTS, v.fileId)) }
    } catch (err) {
      if (isAppwrite(err, 'storage_file_not_found')) {
        throw new CvExportError('Fichier de la version enregistrée introuvable : générez une nouvelle version.', 404, { cause: err })
      }
      throw err
    }
  }))
}

/**
 * Suppression avec le compte du candidat, ou avec le CV du vivier (clé vivierExportKey) (RGPD) : fichiers d'abord, y
 * compris ceux qu'aucun document ne référence plus, puis documents. Un échec est levé : l'appelant ne supprime pas le
 * compte (ni le CV), et recommence.
 */
export async function deleteCvExportsForCandidate(candidateId: string): Promise<void> {
  const { databases, storage } = createAdminClient()
  const docs = await listAllDocs(candidateId)
  for (const doc of docs) {
    if (typeof doc.fileId === 'string' && doc.fileId) await deleteFileIfPresent(doc.fileId)
  }
  const names = MODES.flatMap(mode => LANGS.map(lang => storageName(candidateId, mode, lang)))
  // Toutes organisations : plus de 100 fichiers peuvent porter ces noms ; relu jusqu'à ce qu'il n'en reste plus.
  for (;;) {
    const leftovers = await storage.listFiles(BUCKETS.CV_EXPORTS, [Query.equal('name', names), Query.limit(100)])
    for (const file of leftovers.files) await deleteFileIfPresent(file.$id)
    if (leftovers.files.length < 100) break
  }
  for (const doc of docs) {
    try {
      await databases.deleteDocument(DB_ID, COLLECTIONS.CV_EXPORTS, doc.$id)
    } catch (err) {
      if (!isAppwrite(err, 'document_not_found')) throw err
    }
  }
}
