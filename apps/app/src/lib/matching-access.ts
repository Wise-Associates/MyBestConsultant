import 'server-only'
import { NextResponse } from 'next/server'
import { Query, type Models } from 'node-appwrite'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { getJobById } from '@mbc/core/appwrite/jobs'
import { viewerCanOpenJob } from '@mbc/core/job-ownership'
import type { Job, UserProfile } from '@mbc/core/types'
import type { CvProfile } from '@/lib/cv-profile-extract'
import { applicationIsOfJob, vivierCvIsOfJob } from '@/lib/job-candidate'
import { vivierCvText } from '@/lib/matching-core'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { isCandidateWeightsKey } from '@/lib/scoring-weights'
import { readCvForScoring } from '@/lib/sourcing-core'

// Accès d'un recruteur à une offre du Matching IA et à ses candidats : les mêmes contrôles pour les Server Actions de la
// page (matching-actions.ts) et pour les routes qui lisent les passages et le texte d'un CV (ADR 0085).

export interface JobAccess {
  tenantId: string
  /** Fiche du recruteur (users.$id), auteur des avis sur les correspondances. */
  profileId: string
  /** Son compte, qui porte ses poids personnels (scoring-weights-store.ts). */
  userId: string
  /** Offre de l'organisation (et non partagée par la plateforme) : seule à avoir une revue des correspondances (ADR 0047). */
  ownOffer: boolean
  emailVerified: boolean
  job: Job
}

/**
 * Offre que ce recruteur ouvre, ou null : de son organisation ou partagée par la plateforme (tenantId ''), comme pour la
 * page ; un membre, les siennes seulement (ADR 0043).
 */
export async function jobAccessOf(user: UserProfile, jobId: string): Promise<JobAccess | null> {
  const { tenantId, $id, userId } = user
  const job = await getJobById(jobId)
  if (!job || !tenantId || !viewerCanOpenJob(job, await loadOfferViewer(user))) return null
  return { tenantId, profileId: $id, userId, ownOffer: job.tenantId === tenantId, emailVerified: !!user.emailVerification, job }
}

const documentOrNull = (collection: string, id: string): Promise<Models.Document | null> =>
  createAdminClient().databases.getDocument(DB_ID, collection, id).catch(err => {
    if ((err as { code?: unknown }).code === 404) return null
    throw err
  })

/**
 * Le candidat de la clé (candidateWeightsKey) est l'un de ceux que le Matching IA ou le pipeline de l'offre montrent au
 * recruteur : sa candidature à l'offre, sa ligne de la base candidats pour l'offre, ou un CV des viviers de l'organisation
 * (de l'offre ou général, ADR 0066), mêmes règles que la page (job-candidate.ts).
 */
export async function candidateOfJob(
  jobId: string, key: string, access: { tenantId: string }, { criteriaScoredOnly = false }: { criteriaScoredOnly?: boolean } = {},
): Promise<boolean> {
  const id = key.slice(2)
  if (!isDocumentId(id)) return false // le SDK n'encode pas l'identifiant dans l'adresse (« ../ »)
  if (key.startsWith('a:')) {
    const app = await documentOrNull(COLLECTIONS.APPLICATIONS, id)
    return !!app && applicationIsOfJob(app, jobId, access.tenantId)
  }
  if (key.startsWith('v:')) {
    const cv = await documentOrNull(COLLECTIONS.VIVIER_CVS, id)
    return !!cv && vivierCvIsOfJob(cv, jobId, access.tenantId, criteriaScoredOnly)
  }
  const rows = await createAdminClient().databases.listDocuments(DB_ID, COLLECTIONS.JOB_MATCHES, [
    Query.equal('jobId', jobId), Query.equal('candidateId', id), Query.select(['$id']), Query.limit(1),
  ])
  return rows.total > 0
}

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * Appelant d'une route sur un candidat d'une offre : recruteur connecté qui ouvre l'offre, candidat que la page lui montre.
 * Une offre ou un candidat qu'il ne peut pas voir est « introuvable », comme s'il n'existait pas.
 */
export async function matchingCandidateRequest(jobId: string, candidate: string | null): Promise<{ jobId: string; candidate: string; userId: string } | { refused: NextResponse }> {
  const user = await getCurrentUser()
  if (!user) return { refused: refuse('Session expirée : rechargez la page pour vous reconnecter.', 401) }
  if (user.role !== 'recruiter' || !user.tenantId) return { refused: refuse('Accès refusé', 403) }
  if (!isDocumentId(jobId) || !isCandidateWeightsKey(candidate)) return { refused: refuse('Demande invalide.', 400) }
  const access = await jobAccessOf(user, jobId)
  if (!access || !await candidateOfJob(jobId, candidate, access)) return { refused: refuse('Candidat introuvable pour cette offre : rechargez la page.', 404) }
  return { jobId, candidate, userId: user.userId }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function profileOf(doc: Models.Document): CvProfile | null {
  try {
    return doc.cvProfileJson ? JSON.parse(String(doc.cvProfileJson)) as CvProfile : null
  } catch {
    return null // profil illisible : le texte du fichier seul
  }
}

/**
 * CV actuel d'un candidat, vérifié avant par matchingCandidateRequest : son fichier et le texte que l'IA lit pour le noter
 * (coordonnées masquées, borné). null : candidat supprimé entre-temps, ou fiche d'un autre rôle (profil privé d'un
 * chasseur), comme « Ajouter dans le funnel » la refuse.
 */
export async function candidateCv(candidate: string): Promise<{ cvFileId: string; text: () => Promise<string> } | null> {
  const id = candidate.slice(2)
  if (candidate.startsWith('v:')) {
    const doc = await documentOrNull(COLLECTIONS.VIVIER_CVS, id)
    return doc && { cvFileId: str(doc.cvFileId), text: () => vivierCvText(str(doc.cvFileId), profileOf(doc)) }
  }
  const fromPool = candidate.startsWith('p:')
  const doc = await documentOrNull(fromPool ? COLLECTIONS.USERS : COLLECTIONS.APPLICATIONS, id)
  if (!doc || (fromPool && doc.role !== 'candidate')) return null
  const cvFileId = str(doc.cvFileId)
  return { cvFileId, text: () => (cvFileId ? readCvForScoring(cvFileId) : Promise.resolve('')) }
}
