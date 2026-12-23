import { NextRequest, NextResponse } from 'next/server'
import { inFlightLimit } from '@/lib/in-flight'
import { candidateCv, matchingCandidateRequest } from '@/lib/matching-access'

/** Réponse : texte du CV tel que l'IA le lit pour le noter ('' : CV sans texte, PDF scanné). */
export interface CvTextResponse { text: string }

const headers = { 'Cache-Control': 'no-store' }

// Chaque lecture tient le fichier en mémoire et le décompresse : une page en demande une à la fois.
const readOneOf = inFlightLimit(3)

// Texte du CV d'un candidat du Matching IA (ADR 0085), où la page surligne les passages qui expliquent son score :
// ?candidat=<clé du candidat>. Même accès que les passages ; e-mails, téléphones et liens masqués, comme pour l'IA.
export async function GET(req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  try {
    const request = await matchingCandidateRequest((await params).jobId, req.nextUrl.searchParams.get('candidat'))
    if ('refused' in request) return request.refused
    const cv = await candidateCv(request.candidate)
    if (!cv) return NextResponse.json({ error: 'Candidat introuvable pour cette offre : rechargez la page.' }, { status: 404, headers })
    const read = await readOneOf(request.access.userId, cv.text)
    if (read.busy) return NextResponse.json({ error: 'Plusieurs CV sont déjà en cours de lecture : réessayez dans quelques secondes.' }, { status: 429, headers })
    return NextResponse.json({ text: read.value } satisfies CvTextResponse, { headers })
  } catch (err) {
    console.error('[passages] texte d’un CV non lu', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Le texte du CV n’a pas pu être lu (fichier abîmé ou stockage injoignable).' }, { status: 500, headers })
  }
}
