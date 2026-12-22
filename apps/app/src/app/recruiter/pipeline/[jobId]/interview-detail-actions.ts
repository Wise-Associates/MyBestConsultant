'use server'

import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { applicationOfOrganisation } from '@/lib/screening-core'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { aiInterviewRecruiter, takeInterviewAiSlot } from '@/lib/interview-access'
import type { InterviewDetail, AdminInterviewRow } from '@/app/admin/interviews/actions'

// Recruiter-scoped mirrors of the admin interview-detail actions — same data shape (so the
// admin's InterviewDetailModal can be reused as-is via its getDetail/onAnalyze props), but
// gated on role === 'recruiter' + tenant ownership instead of role === 'admin'.

async function requireOwnedInterview(id: string) {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) throw new Error('Non autorisé')
  const { databases } = createAdminClient()
  const doc = await databases.getDocument(DB_ID, COLLECTIONS.INTERVIEWS, id)
  if (doc.tenantId !== user.tenantId) throw new Error('Non autorisé')
  // Entretien lié à une candidature : d'une offre que le recruteur ouvre (un membre, les siennes, ADR 0043).
  if (doc.applicationId && !(await applicationOfOrganisation(doc.applicationId, await loadOfferViewer(user)))) throw new Error('Non autorisé')
  return { databases, doc }
}

export async function getInterviewDetailForRecruiter(id: string): Promise<{ detail: InterviewDetail | null; error?: string }> {
  try {
    const { doc } = await requireOwnedInterview(id)

    let questions: InterviewDetail['questions'] = []
    let transcript: InterviewDetail['transcript'] = []
    let analysis: InterviewDetail['analysis'] | undefined
    let rawRecordings: { questionIdx: number; fileId: string; role?: 'interviewer' | 'candidate'; mediaType?: 'audio' | 'video' }[] = []
    try { questions = JSON.parse(doc.questions as string ?? '[]') } catch { /* */ }
    try { transcript = JSON.parse(doc.transcript as string ?? '[]') } catch { /* */ }
    try { if (doc.analysis) analysis = JSON.parse(doc.analysis as string) } catch { /* */ }
    try { rawRecordings = JSON.parse((doc.recordings as string) ?? '[]') } catch { /* */ }

    const recordings = rawRecordings.map(r => ({ ...r, url: `/api/recording/${r.fileId}` }))

    return {
      detail: {
        id: doc.$id,
        candidateName: doc.candidateName as string,
        candidateEmail: doc.candidateEmail as string,
        jobTitle: doc.jobTitle as string,
        status: doc.status as AdminInterviewRow['status'],
        createdAt: doc.createdAt as string || doc.$createdAt,
        completedAt: doc.completedAt as string | undefined,
        questions,
        transcript,
        recordings,
        analysis,
      },
    }
  } catch (e) {
    return { detail: null, error: e instanceof Error ? e.message : 'Erreur' }
  }
}

/**
 * Nouvelle analyse d'un entretien par l'IA, à la demande du recruteur : mêmes conditions que retryInterviewAnalysis
 * (formule avec les entretiens IA, adresse vérifiée, quota du jour `interviewAi`). Revue de sécurité du 2026-12-22 :
 * sans elles, l'analyse se relançait sans limite, et une formule sans entretiens IA (Essentiel) l'utilisait quand même.
 * L'analyse automatique à la fin d'un entretien n'est pas concernée (un candidat déjà invité finit son entretien).
 */
export async function analyzeInterviewForRecruiter(id: string): Promise<{ analysis?: InterviewDetail['analysis']; error?: string }> {
  try {
    const me = await aiInterviewRecruiter()
    if ('error' in me) return { error: me.error }
    await requireOwnedInterview(id)
    const refused = await takeInterviewAiSlot(me)
    if (refused) return { error: refused }
    const { performInterviewAnalysis } = await import('@/lib/interview-analysis')
    return await performInterviewAnalysis(id)
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur' }
  }
}
