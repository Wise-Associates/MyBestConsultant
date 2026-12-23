import { NextRequest, NextResponse } from 'next/server'
import { EVIDENCE_BASIS, type ScoreEvidence } from '@/lib/cv-evidence'
import { candidateCv, matchingCandidateRequest } from '@/lib/matching-access'
import { loadScoreEvidence } from '@/lib/score-evidence-store'

/** Réponse : passages du CV derrière un score (null : aucun enregistré), et si le candidat a remplacé son CV depuis. */
export interface PassagesResponse { evidence: ScoreEvidence | null; cvReplaced: boolean }

const headers = { 'Cache-Control': 'no-store' }

// Passages du CV qui expliquent un score du Matching IA (ADR 0085) : ?candidat=<clé du candidat>&base=<notation>
// (evidenceBasis). Recruteur qui ouvre l'offre, candidat que la page lui montre (matchingCandidateRequest). Route GET et
// non Server Action : le navigateur exécute les Server Actions une par une, et « Rafraîchir » les retient des minutes.
export async function GET(req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const query = req.nextUrl.searchParams
  try {
    const request = await matchingCandidateRequest((await params).jobId, query.get('candidat'))
    if ('refused' in request) return request.refused
    const { jobId, candidate } = request
    const basis = query.get('base') ?? ''
    if (!EVIDENCE_BASIS.test(basis)) return NextResponse.json({ error: 'Demande invalide.' }, { status: 400, headers })
    const stored = await loadScoreEvidence(jobId, candidate, basis)
    if (!stored) return NextResponse.json({ evidence: null, cvReplaced: false } satisfies PassagesResponse, { headers })
    const cv = await candidateCv(candidate)
    return NextResponse.json({ evidence: stored.evidence, cvReplaced: !!cv && cv.cvFileId !== stored.cvFileId } satisfies PassagesResponse, { headers })
  } catch (err) {
    console.error('[passages] passages d’un score non lus', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Les passages du CV n’ont pas pu être lus pour le moment.' }, { status: 500, headers })
  }
}
