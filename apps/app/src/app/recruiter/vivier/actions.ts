'use server'

import { deleteJudgementsOfCandidate } from '@/lib/criteria-judgements-store'
import { sentBy } from '@/lib/upload-rules'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS, BUCKETS } from '@mbc/core/appwrite/config'
import { ID, Query } from 'node-appwrite'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { viewerCanOpenJob } from '@mbc/core/job-ownership'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { deleteVivierOfferMatchesOf } from '@/lib/appwrite/vivier-offer-matches'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { classifySourceInBackground } from '@/lib/cv-classify'
import { deleteClassification } from '@/lib/appwrite/cv-classifications'
import { z } from 'zod'
import type { CvProfile, CvExperience, CvEducation, CvLanguage } from '@/lib/cv-profile-extract'
import { compareVivierCvWithNewOffers, createVivierCvProfile, matchVivierProfile } from '@/lib/vivier-profile'
import { startVivierProfileQueue } from '@/lib/vivier-profile-queue-store'
import { parseProfileStatus, vivierImportRefusalText, type ProfileStatus } from '@/lib/vivier-profile-queue'
import { takeVivierImportSlot } from '@/lib/vivier-matching-quota'
import { CvExportError, loadOrganisationVivierCv } from '@/lib/cv-export/export'
import {
  cvExportErrorName, deleteCvExportsForCandidate, isCvExportStorageConfigured, loadCvExportVersions, type CvExportVersions,
} from '@/lib/cv-export/store'
import { vivierExportKey } from '@/lib/cv-export/stored'
import { getEsnTemplateInfo } from '@/lib/cv-export/templates'
import { APOLLO_PERSON_ID as MBC_APOLLO_PERSON_ID, PLAIN_EMAIL as MBC_PLAIN_EMAIL } from '@/lib/mbc-search/rules'
import type { UserProfile } from '@mbc/core/types'
import { canChangeVivierCv } from '@/lib/vivier-access'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { loadOwnerNames, loadVivierViewer } from '@/lib/vivier-owners'
import { VIVIER_MATCHING_REFUSAL, parseOfferScores, type OfferScore } from '@/lib/vivier-matching'

export interface VivierCv {
  $id: string
  /** null : vivier général (CV importé sans choisir d'offre, comparé aux offres ouvertes de l'organisation). */
  jobId: string | null
  recruiterId: string
  cvFileId: string
  fileName: string
  candidateName: string
  candidateEmail: string
  candidatePhone: string
  /** Intitulé le plus récent trouvé sur le CV (dernière expérience). */
  title: string
  skills: string[]
  experienceSummary: string
  experiences: CvExperience[]
  education: CvEducation[]
  languages: CvLanguage[]
  yearsOfExperience: number | null
  /** Score du Matching IA par rapport à l'offre (null tant qu'il n'est pas calculé). */
  matchScore: number | null
  matchReason: string
  /** Vivier général : scores du CV pour les offres déjà comparées ([] pour le vivier d'une offre). */
  offerScores: OfferScore[]
  /** false = le profil n'a pas pu être créé à partir du CV (fichier illisible, IA indisponible) : bouton « Analyser à nouveau ». */
  profileReady: boolean
  /** File de création des profils (ADR 0067) : en file, en cours, échec ; null hors de la file. */
  profileStatus: ProfileStatus | null
  createdAt: string
}

// Nom d'affichage de secours : le nom du fichier sans extension (« CV_Jean_Dupont.pdf » → « CV Jean Dupont »).
const nameFromFile = (fileName: string) => fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()

function docToVivierCv(d: Record<string, unknown> & { $id: string; $createdAt: string }): VivierCv {
  let profile: Partial<CvProfile> = {}
  try { profile = d.cvProfileJson ? JSON.parse(d.cvProfileJson as string) : {} } catch { /* profil illisible : traité comme absent */ }
  const name = ((d.candidateName as string) || profile.candidateName || '').trim()
  const skills = profile.skills ?? []
  return {
    $id: d.$id,
    jobId: (d.jobId as string | null) ?? null,
    recruiterId: d.recruiterId as string,
    cvFileId: d.cvFileId as string,
    fileName: (d.fileName as string) ?? '',
    candidateName: name || nameFromFile((d.fileName as string) ?? ''),
    candidateEmail: ((d.candidateEmail as string) || profile.candidateEmail) ?? '',
    candidatePhone: ((d.candidatePhone as string) || profile.candidatePhone) ?? '',
    title: profile.experiences?.[0]?.title ?? '',
    skills,
    experienceSummary: profile.experienceSummary ?? '',
    experiences: profile.experiences ?? [],
    education: profile.education ?? [],
    languages: profile.languages ?? [],
    yearsOfExperience: profile.yearsOfExperience ?? null,
    matchScore: typeof d.matchScore === 'number' ? d.matchScore : null,
    matchReason: (d.matchReason as string) ?? '',
    offerScores: parseOfferScores(d.offerMatchesJson as string | null),
    profileReady: !!(name || skills.length || profile.experienceSummary),
    profileStatus: parseProfileStatus(d.profileStatus),
    createdAt: d.$createdAt,
  }
}

/** Refus dont le message, en français, est montré tel quel au recruteur (les autres erreurs sont journalisées). */
class Refusal extends Error {}

const isNotFound = (err: unknown) => (err as { code?: unknown } | null)?.code === 404

// Vivier d'une offre : sa page est relue. Vivier général : la page tient sa liste dans son état et la met à jour
// elle-même ; la relire (jusqu'à 500 CV) à chaque CV importé ou synchronisé serait du travail perdu.
function revalidateVivier(jobId: string | null) {
  if (jobId !== null) revalidatePath(`/recruiter/vivier/${jobId}`)
}

/** Recruteur (ou admin) d'une organisation ; pour le vivier d'une offre, offre de cette organisation (sinon « introuvable »). */
async function requireVivierAccess(jobId: string | null) {
  const user = await getCurrentUser()
  if (!user || (user.role !== 'recruiter' && user.role !== 'admin') || !user.tenantId) throw new Refusal('Non autorisé')
  // Le SDK colle l'identifiant dans l'adresse sans l'encoder : « ../ » ferait lire une autre collection (revue de sécurité
  // du 2026-12-08). Seul un identifiant Appwrite est accepté.
  if (jobId !== null && !isDocumentId(jobId)) throw new Refusal('Offre introuvable')
  if (jobId !== null) {
    const { databases } = createAdminClient()
    const job = await databases.getDocument(DB_ID, COLLECTIONS.JOBS, jobId).catch(err => { if (isNotFound(err)) return null; throw err })
    // Un recruteur membre : ses offres seulement (ADR 0043).
    if (!job || job.tenantId !== user.tenantId || (user.role === 'recruiter' && !viewerCanOpenJob({ tenantId: job.tenantId, recruiterId: job.recruiterId }, await loadOfferViewer(user)))) {
      throw new Refusal('Offre introuvable')
    }
  }
  return { user, tenantId: user.tenantId }
}

/**
 * CV de ce vivier (`jobId` null : vivier général) de l'organisation de l'appelant, quel que soit le recruteur qui l'a
 * importé (viviers partagés, ADR 0066 ; l'offre a été vérifiée par requireVivierAccess). Un CV d'une autre organisation
 * ou d'un autre vivier est « introuvable », comme un CV qui n'existe pas.
 */
async function organisationVivierDoc(tenantId: string, jobId: string | null, docId: string) {
  // Identifiant Appwrite seulement, et document bien lu dans vivier_cvs : « ../../users/documents/<id> » atteignait sinon
  // n'importe quel document de l'organisation, que « Supprimer » aurait effacé (revue de sécurité du 2026-12-08).
  if (!isDocumentId(docId)) throw new Refusal('CV introuvable')
  const { databases } = createAdminClient()
  const doc = await databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId).catch(err => { if (isNotFound(err)) return null; throw err })
  if (!doc || doc.$collectionId !== COLLECTIONS.VIVIER_CVS || doc.tenantId !== tenantId || ((doc.jobId as string | null) ?? null) !== jobId) {
    throw new Refusal('CV introuvable')
  }
  return doc
}

/** CV de l'organisation que l'appelant peut supprimer ou réanalyser : il l'a importé, ou il gère l'organisation (ADR 0066). */
async function changeableVivierDoc(user: UserProfile, tenantId: string, jobId: string | null, docId: string) {
  const doc = await organisationVivierDoc(tenantId, jobId, docId)
  if (!canChangeVivierCv(await loadVivierViewer(user), { recruiterId: doc.recruiterId })) {
    throw new Refusal('Seuls le recruteur qui a importé ce CV, le propriétaire et les administrateurs de l’organisation peuvent le supprimer ou relancer son analyse.')
  }
  return doc
}

const attachInput = z.object({
  jobId: z.string().min(1).max(36).nullable(),
  fileId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/),
  fileName: z.string().min(1).max(255),
})

// Le navigateur envoie le fichier au bucket sans session Appwrite : il n'a pas de propriétaire. Seul un fichier tout
// juste envoyé et rattaché à aucun CV est accepté ; sinon l'identifiant du CV d'un autre (lu ailleurs) suffirait à en
// obtenir le profil, puis à supprimer le fichier avec « Supprimer ».
const UPLOAD_MAX_AGE_MS = 15 * 60_000

async function assertFreshUpload(fileId: string, authId: string): Promise<void> {
  const { storage, databases } = createAdminClient()
  const file = await storage.getFile(BUCKETS.VIVIER_CVS, fileId).catch(err => { if (isNotFound(err)) return null; throw err })
  const attached = file ? (await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [Query.equal('cvFileId', fileId), Query.limit(1)])).total > 0 : false
  // Envoyé par ce compte (marque posée par /api/upload, ADR 0074), il y a peu, rattaché à aucun CV.
  if (!file || !sentBy(file.$permissions, authId) || attached || Date.now() - new Date(file.$createdAt).getTime() > UPLOAD_MAX_AGE_MS) {
    throw new Refusal('Fichier introuvable : envoyez le CV à nouveau.')
  }
}

// Vivier d'une offre : tous les CV importés pour elle par les recruteurs de l'organisation (viviers partagés, ADR 0066 ;
// avant le 2026-12-08, ceux de l'appelant seulement). L'offre elle-même n'est ouverte qu'à qui peut la voir (ADR 0043).
/** Les 200 plus récents (`total` : tous, la page le signale au-delà). */
export async function getVivierForJob(jobId: string): Promise<{ cvs: VivierCv[]; total: number; error?: string }> {
  try {
    const { tenantId } = await requireVivierAccess(jobId)
    const { databases } = createAdminClient()
    const queries = [Query.equal('tenantId', tenantId), Query.equal('jobId', jobId), Query.orderDesc('$createdAt'), Query.limit(200)]
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, queries)

    const cvs: VivierCv[] = res.documents.map(d => docToVivierCv(d as never))
    return { cvs, total: res.total }
  } catch (e) {
    return { cvs: [], total: 0, error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

/** Vivier général : CV importés sans offre par les recruteurs de l'organisation (ADR 0066) ; les 500 plus récents (`total` : tous). */
export async function getGeneralVivier(): Promise<{ cvs: VivierCv[]; total: number; error?: string }> {
  try {
    const { tenantId } = await requireVivierAccess(null)
    const { databases } = createAdminClient()
    const queries = [Query.equal('tenantId', tenantId), Query.isNull('jobId'), Query.orderDesc('$createdAt'), Query.limit(500)]
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, queries)
    return { cvs: res.documents.map(d => docToVivierCv(d as never)), total: res.total }
  } catch (e) {
    return { cvs: [], total: 0, error: e instanceof Error ? e.message : 'Erreur inconnue' }
  }
}

// Appelée juste après l'envoi du fichier par le navigateur au bucket VIVIER_CVS : enregistre le CV, sans appel d'IA, avec
// son profil en file (ADR 0067). Les profils sont créés ensuite par la file du serveur (startVivierProfiles), même si la
// page est quittée. `jobId` null : vivier général. Adresse vérifiée et une place du quota du jour par CV
// (takeVivierImportSlot) ; un refus supprime le fichier tout juste envoyé et dit à la page d'arrêter l'envoi (`stop`).
export async function registerVivierCv(jobIdInput: string | null, fileIdInput: string, fileNameInput: string): Promise<{ cv?: VivierCv; error?: string; stop?: true }> {
  try {
    const input = attachInput.safeParse({ jobId: jobIdInput, fileId: fileIdInput, fileName: fileNameInput })
    if (!input.success) throw new Refusal('Import impossible : fichier non reconnu.')
    const { jobId, fileId, fileName } = input.data
    const { user, tenantId } = await requireVivierAccess(jobId)
    await assertFreshUpload(fileId, user.userId)
    const { databases, storage } = createAdminClient()
    const refusal = await takeVivierImportSlot(tenantId, !!user.emailVerification)
    if (refusal) {
      // Fichier envoyé par le navigateur, rattaché à aucun CV (assertFreshUpload) : il ne doit pas rester dans le bucket.
      await storage.deleteFile(BUCKETS.VIVIER_CVS, fileId).catch(err =>
        console.error('[vivier] fichier d\'un import refusé non supprimé', fileId, err instanceof Error ? err.message : String(err)))
      return { error: vivierImportRefusalText(refusal), stop: true }
    }
    const doc = await databases.createDocument(DB_ID, COLLECTIONS.VIVIER_CVS, ID.unique(), {
      tenantId,
      recruiterId: user.$id,
      jobId,
      cvFileId: fileId,
      fileName,
      profileStatus: 'pending' satisfies ProfileStatus,
      profileAttempts: 0,
    })
    revalidateVivier(jobId)
    return { cv: docToVivierCv(doc as never) }
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    // « Unknown attribute » : structure de la base pas encore mise à jour (schema:push, ADR 0067).
    console.error('[vivier] CV non enregistré', e instanceof Error ? e.message : String(e))
    return { error: 'Import impossible pour le moment : réessayez dans quelques instants.' }
  }
}

/**
 * Lance la création des profils en file de l'organisation, après la réponse : elle continue si la page est quittée (le
 * cron reprend un passage interrompu). Appelée par la page une fois les fichiers envoyés.
 */
export async function startVivierProfiles(): Promise<{ error?: string }> {
  try {
    const { tenantId } = await requireVivierAccess(null)
    startVivierProfileQueue(tenantId, 'import', after)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Création des profils impossible pour le moment.' }
  }
}

const stateInput = z.array(z.string().refine(isDocumentId)).max(100)

/** État des CV `ids` de l'organisation (la page relit ceux dont le profil est en cours de création). */
export async function getVivierCvsState(idsInput: unknown): Promise<{ cvs?: VivierCv[]; error?: string }> {
  try {
    const ids = stateInput.safeParse(idsInput)
    if (!ids.success) throw new Refusal('Demande invalide : rechargez la page.')
    if (ids.data.length === 0) return { cvs: [] }
    const { tenantId } = await requireVivierAccess(null)
    const { databases } = createAdminClient()
    const res = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
      Query.equal('$id', ids.data), Query.equal('tenantId', tenantId), Query.limit(ids.data.length),
    ])
    return { cvs: res.documents.map(d => docToVivierCv(d as never)) }
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    console.error('[vivier] état des CV illisible', e instanceof Error ? e.message : String(e))
    return { error: 'État des profils illisible pour le moment.' }
  }
}

const mbcProfileInput = z.object({
  jobId: z.string().min(1).max(36).nullable(),
  profile: z.object({
    /** Personne chez Apollo : repère le profil dans les recherches suivantes (« Dans un vivier »). */
    apolloId: z.string().regex(MBC_APOLLO_PERSON_ID).optional(),
    name: z.string().trim().min(1).max(200),
    title: z.string().trim().max(200),
    headline: z.string().trim().max(300),
    company: z.string().trim().max(200),
    location: z.string().trim().max(200),
    linkedinUrl: z.string().trim().max(300).refine(u => u === '' || u.startsWith('https://'), 'Lien invalide'),
    email: z.string().trim().max(254).refine(e => e === '' || MBC_PLAIN_EMAIL.test(e), 'Adresse invalide'),
    experiences: z.array(z.object({
      title: z.string().max(200), company: z.string().max(200), start: z.string().max(10), end: z.string().max(10), current: z.boolean(),
    })).max(8),
  }),
})

/**
 * « Ajouter au vivier » de MBC Search : un profil révélé devient un CV du vivier (général, ou d'une offre avec
 * « Associer à une offre ») sans fichier, puis passe au Matching IA comme un CV importé. Le profil vient du navigateur
 * (il ne vaut que pour le vivier de celui qui l'ajoute, comme un CV qu'il importerait) ; son identifiant Apollo
 * permet de le signaler « Dans un vivier » de l'organisation dans les recherches suivantes.
 */
export async function addMbcProfileToVivier(input: unknown): Promise<{ id?: string; notice?: string; error?: string }> {
  try {
    const parsed = mbcProfileInput.safeParse(input)
    if (!parsed.success) throw new Refusal('Profil invalide : rechargez la page.')
    const { jobId, profile: p } = parsed.data
    const { user, tenantId } = await requireVivierAccess(jobId)
    const { databases } = createAdminClient()
    // Viviers partagés (ADR 0066) : déjà importé par un collègue, le profil n'est pas ajouté une seconde fois.
    const same = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [
      Query.equal('tenantId', tenantId),
      jobId === null ? Query.isNull('jobId') : Query.equal('jobId', jobId),
      p.email ? Query.equal('candidateEmail', p.email) : Query.equal('candidateName', p.name),
      Query.select(['$id', 'recruiterId']), Query.limit(1),
    ])
    const existing = same.documents[0]
    if (existing) {
      const owner = existing.recruiterId as string
      const where = owner === user.$id ? 'votre vivier' : `le vivier de ${(await loadOwnerNames([owner]))?.[owner] || 'un collègue'}`
      throw new Refusal(jobId === null ? `Ce profil est déjà dans ${where}.` : `Ce profil est déjà dans le vivier de cette offre (${where}).`)
    }

    const cvProfile: CvProfile = {
      skills: [],
      experienceSummary: [p.headline, p.location, p.linkedinUrl && `LinkedIn : ${p.linkedinUrl}`, 'Profil trouvé avec MBC Search (sans CV).']
        .filter(Boolean).join(' · ').slice(0, 1000),
      experiences: p.experiences.map(e => ({
        title: e.title, company: e.company, missions: [],
        period: [e.start, e.current ? 'aujourd’hui' : e.end].filter(Boolean).join(' – '),
      })),
      education: [],
      languages: [],
      yearsOfExperience: null,
      candidateName: p.name,
      candidateEmail: p.email || null,
      candidatePhone: null,
      extractedAt: new Date().toISOString(),
    }
    if (cvProfile.experiences.length === 0 && (p.title || p.company)) {
      cvProfile.experiences.push({ title: p.title, company: p.company, period: 'aujourd’hui', missions: [] })
    }
    const doc = await databases.createDocument(DB_ID, COLLECTIONS.VIVIER_CVS, ID.unique(), {
      tenantId,
      recruiterId: user.$id,
      jobId,
      cvFileId: '',
      fileName: 'Profil MBC Search (sans CV)',
      candidateName: p.name,
      candidateEmail: p.email,
      candidatePhone: '',
      cvProfileJson: JSON.stringify(cvProfile),
      ...(p.apolloId ? { apolloId: p.apolloId } : {}),
    })
    const notice = await matchVivierProfile(tenantId, !!user.emailVerification, jobId, doc.$id, cvProfile)
    after(() => classifySourceInBackground('vivier', doc.$id))
    revalidateVivier(jobId)
    return { id: doc.$id, notice: notice ?? undefined }
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    console.error('[vivier] ajout d\'un profil MBC Search impossible', e instanceof Error ? e.message : 'inconnu')
    return { error: 'Ajout au vivier impossible pour le moment : réessayez dans quelques instants.' }
  }
}

/**
 * « Synchroniser » (fenêtre des CV sans offre correspondante, vivier général) : compare un CV aux offres ouvertes
 * publiées depuis sa dernière comparaison. Appelée CV par CV par la fenêtre ; `error` : raison d'un refus ou d'un
 * échec, `cv` toujours renvoyé quand il a pu être relu (une partie des offres a pu être comparée).
 */
export async function syncVivierCvMatching(docId: string): Promise<{ cv?: VivierCv; error?: string }> {
  try {
    const { user, tenantId } = await requireVivierAccess(null)
    const before = docToVivierCv((await organisationVivierDoc(tenantId, null, docId)) as never)
    if (!before.profileReady) return { error: 'Le profil de ce CV n’a pas pu être créé : relancez son analyse depuis sa fiche.' }
    const refusal = await compareVivierCvWithNewOffers(tenantId, !!user.emailVerification, docId, before)
    const { databases } = createAdminClient()
    return { cv: docToVivierCv((await databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId)) as never), error: refusal ?? undefined }
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    console.error(`Vivier : synchronisation du CV ${docId} en échec :`, e instanceof Error ? e.message : e)
    return { error: VIVIER_MATCHING_REFUSAL.failed }
  }
}

// « Analyser à nouveau » : relance la création du profil pour un CV dont l'analyse a échoué (hors de la file, ou
// « Échec » après ses essais automatiques, ADR 0067).
export async function reanalyseVivierCv(jobId: string | null, docId: string): Promise<{ cv?: VivierCv; notice?: string; error?: string }> {
  try {
    const { user, tenantId } = await requireVivierAccess(jobId)
    const { databases } = createAdminClient()
    const doc = await changeableVivierDoc(user, tenantId, jobId, docId)
    const current = docToVivierCv(doc as never)
    if (current.profileStatus === 'pending' || current.profileStatus === 'processing') return { error: 'Le profil de ce CV est en cours de création.' }
    // Seulement pour un CV dont l'analyse a échoué (bouton affiché dans ce cas) : chaque analyse est un appel à l'IA.
    if (current.profileReady && current.profileStatus === null) return { error: 'Le profil de ce CV est déjà créé.' }
    // Un appel d'IA de plus : même place du quota qu'un import (ADR 0067).
    const refusal = await takeVivierImportSlot(tenantId, !!user.emailVerification)
    if (refusal) return { error: vivierImportRefusalText(refusal) }
    const created = await createVivierCvProfile(doc, !!user.emailVerification, 'after')
    if (!created.ok) return { error: 'Le CV n’a pas pu être analysé (fichier illisible ou service IA indisponible). Réessayez dans un instant.' }
    if (current.profileStatus === 'failed') await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId, { profileStatus: null })
    revalidateVivier(jobId)
    return { cv: docToVivierCv((await databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId)) as never), notice: created.notice ?? undefined }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de l\'analyse' }
  }
}

export async function deleteVivierCv(jobId: string | null, docId: string): Promise<{ error?: string }> {
  try {
    const { user, tenantId } = await requireVivierAccess(jobId)
    const { databases, storage } = createAdminClient()
    const doc = await changeableVivierDoc(user, tenantId, jobId, docId)

    // Ses versions « Format ESN » partent avant lui (données personnelles, ADR 0016) : si elles restent, le CV aussi.
    const exportKey = vivierExportKey(docId)
    if (exportKey && isCvExportStorageConfigured()) {
      try {
        await deleteCvExportsForCandidate(exportKey)
      } catch (err) {
        console.error('[vivier] versions « Format ESN » non supprimées, CV gardé', docId, cvExportErrorName(err))
        throw new Refusal('Suppression impossible pour le moment (versions « CV format cabinet » de ce CV) : réessayez dans quelques instants.')
      }
    }

    // Fichier rattaché à un autre CV (possible avant la vérification d'assertFreshUpload) : gardé pour celui-ci.
    // Profil ajouté depuis MBC Search : pas de fichier.
    if (doc.cvFileId) {
      const sharing = await databases.listDocuments(DB_ID, COLLECTIONS.VIVIER_CVS, [Query.equal('cvFileId', doc.cvFileId as string), Query.limit(2)])
      if (sharing.total <= 1) await storage.deleteFile(BUCKETS.VIVIER_CVS, doc.cvFileId as string).catch(() => {})
    }
    await databases.deleteDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId)
    await deleteClassification('vivier', docId) // ne lève jamais : un reste est purgé par npm run cv:classify
    await deleteJudgementsOfCandidate(`v:${docId}`) // jugements sur des critères propres (ADR 0061) ; ne lève jamais
    // Correspondances aux offres (vivier général, ADR 0026) après le CV : supprimées avant, un échec de sa suppression
    // l'aurait retiré du Matching IA sans que rien ne les recrée. Restées, elles sont écartées à la lecture (CV absent)
    // et purgées par npm run vivier:matches.
    if (!doc.jobId) {
      await deleteVivierOfferMatchesOf(docId).catch(err =>
        console.error('[vivier] correspondances aux offres du CV supprimé non supprimées, à purger par npm run vivier:matches', docId, err instanceof Error ? err.message : err))
    }
    // Second passage, comme pour un compte supprimé : une génération qui enregistrait pendant la suppression a pu
    // écrire après le premier (saveCvExports ne revérifie le CV qu'après son écriture). Le CV est déjà supprimé : un
    // échec ici est journalisé, la version restante est à supprimer à la main.
    if (exportKey && isCvExportStorageConfigured()) {
      await deleteCvExportsForCandidate(exportKey).catch(err =>
        console.error('[vivier] second passage « Format ESN » en échec, versions à supprimer à la main', exportKey, cvExportErrorName(err)))
    }
    revalidateVivier(jobId)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur lors de la suppression' }
  }
}

/**
 * Versions « Format ESN » d'un CV des viviers de l'organisation, pour la fenêtre d'export (ADR 0016) : tout recruteur
 * de l'organisation de la session, comme le CV lui-même (viviers partagés, ADR 0066).
 */
export async function getVivierCvExportVersions(cvId: string): Promise<CvExportVersions> {
  const storage = isCvExportStorageConfigured()
  const user = await getCurrentUser()
  // Message rendu plutôt que levé : une erreur levée par une action serveur est masquée en production.
  if (!user || user.role !== 'recruiter' || !user.tenantId) return { versions: [], storage, error: 'Session expirée : rechargez la page et reconnectez-vous.' }
  const key = vivierExportKey(cvId)
  if (!key) return { versions: [], storage, error: 'CV introuvable.' }
  let cvFileId: string
  try {
    cvFileId = (await loadOrganisationVivierCv(cvId, user.tenantId)).cvFileId
  } catch (err) {
    if (err instanceof CvExportError) return { versions: [], storage, error: err.message }
    console.error('[vivier] CV illisible pour les versions « Format ESN »', cvId, cvExportErrorName(err))
    return { versions: [], storage, error: 'Versions illisibles pour le moment : rechargez la page dans quelques instants.' }
  }
  let templateUploadedAt = ''
  try {
    templateUploadedAt = (await getEsnTemplateInfo(user.tenantId))?.uploadedAt ?? ''
  } catch (err) {
    // Sans la date du modèle, une version antérieure à son remplacement n'est simplement pas signalée.
    console.error('[cv-export] date du modèle illisible', user.tenantId, cvExportErrorName(err))
  }
  // Fichier du CV du vivier : une version tirée d'un autre fichier est signalée comme ancienne.
  return loadCvExportVersions(user.tenantId, key, templateUploadedAt, cvFileId)
}
