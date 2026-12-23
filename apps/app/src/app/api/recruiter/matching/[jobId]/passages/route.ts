import { NextRequest, NextResponse } from 'next/server'
import { EVIDENCE_BASIS, type ScoreEvidence } from '@/lib/cv-evidence'
import { candidateCv, matchingCandidateRequest } from '@/lib/matching-access'
import { inFlightLimit } from '@/lib/in-flight'
import { isScoreEvidenceConfigured, loadScoreEvidence } from '@/lib/score-evidence-store'
import { rereadVivierCv } from '@/lib/vivier-reread'

// Une notation par l'IA (POST) : 120 s au plus par modèle, puis le modèle de repli.
export const maxDuration = 300

/** Réponse : passages du CV derrière un score (null : aucun enregistré), et si le candidat a remplacé son CV depuis. */
export interface PassagesResponse { evidence: ScoreEvidence | null; cvReplaced: boolean }

/** Réponse d'une relecture qui a remplacé le score du CV ; `problem` : ce qui manque malgré tout. */
export interface RereadResponse { problem?: string }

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

// Chaque relecture tient le fichier du CV en mémoire, avant la place du quota.
const rereadOneOf = inFlightLimit(3)

// « Relever les passages du CV » : l'IA note de nouveau un CV de vivier (rereadVivierCv), mêmes paramètres et même accès que
// la lecture. Route et non Server Action, pour la même raison. Le cookie de session ne suffit pas pour un POST qui coûte
// un appel d'IA : la demande doit venir d'une page du site (un navigateur envoie toujours Sec-Fetch-Site).
export async function POST(req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return NextResponse.json({ error: 'Accès refusé' }, { status: 403, headers })
  const query = req.nextUrl.searchParams
  try {
    const request = await matchingCandidateRequest((await params).jobId, query.get('candidat'))
    if ('refused' in request) return request.refused
    const { jobId, candidate, access } = request
    const basis = query.get('base') ?? ''
    // Base candidats : « Rafraîchir » ; candidature : « Relancer le matching ».
    if (!candidate.startsWith('v:') || !EVIDENCE_BASIS.test(basis)) return NextResponse.json({ error: 'Demande invalide.' }, { status: 400, headers })
    if (!isScoreEvidenceConfigured()) return NextResponse.json({ error: 'Les passages du CV ne sont pas encore activés sur la plateforme.' }, { status: 409, headers })
    const reread = await rereadOneOf(access.userId, () => rereadVivierCv(access, jobId, candidate.slice(2), basis))
    if (reread.busy) return NextResponse.json({ error: 'Plusieurs CV sont déjà en cours de relecture : réessayez dans une minute.' }, { status: 429, headers })
    const { scored, problem } = reread.value
    if (!scored) return NextResponse.json({ error: problem }, { status: 409, headers })
    return NextResponse.json({ problem } satisfies RereadResponse, { headers })
  } catch (err) {
    console.error('[passages] CV du vivier non relu', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Le CV n’a pas pu être relu pour le moment : réessayez dans quelques minutes.' }, { status: 500, headers })
  }
}
