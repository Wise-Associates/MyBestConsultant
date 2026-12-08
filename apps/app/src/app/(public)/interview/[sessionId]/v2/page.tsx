import { notFound } from 'next/navigation'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import type { InterviewQuestion } from '@/app/recruiter/interviews/actions'
import { CheckCircle2 } from 'lucide-react'
import { VoiceInterviewRoom } from './voice-interview-room'

/** Nom de l'organisation qui fait passer l'entretien, montré au candidat ; le nom du site s'il est illisible. */
async function organisationNameOf(tenantId: unknown): Promise<string> {
  if (typeof tenantId !== 'string' || !tenantId || tenantId === 'admin') return 'MyBestConsultant'
  try {
    const tenant = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    const name = typeof tenant.name === 'string' ? tenant.name.trim() : ''
    return name ? name.slice(0, 100) : 'MyBestConsultant'
  } catch (err) {
    // Le nom n'est qu'un repère pour le candidat : l'entretien s'ouvre quand même.
    console.error('[interview v2] organisation illisible', err instanceof Error ? err.message : String(err))
    return 'MyBestConsultant'
  }
}

// Entretien vocal sans clic (ADR 0035) : même entretien et même lien d'invitation que /interview/<session>, avec /v2.
// La salle actuelle (../page.tsx) reste inchangée. Avatar et fond de caméra : ADR 0075.
export default async function VoiceInterviewPage({
  params, searchParams,
}: {
  params: Promise<{ sessionId: string }>
  searchParams: Promise<{ mode?: string }>
}) {
  const { sessionId } = await params
  const { mode } = await searchParams
  // Webcam par défaut, comme la salle actuelle ; audio seul quand le lien le demande.
  const mediaMode = mode === 'audio' ? 'audio' : 'video'
  // Identifiant Appwrite invalide : Appwrite répondrait 400 (page d'erreur) au lieu d'un lien introuvable.
  if (!/^[\w-]{1,36}$/.test(sessionId)) notFound()
  const { databases } = createAdminClient()

  let session
  try {
    session = await databases.getDocument(DB_ID, COLLECTIONS.INTERVIEWS, sessionId)
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 404) notFound()
    throw err
  }

  if (session.status === 'completed' || session.status === 'analysed') {
    return (
      <div style={{ minHeight: '100vh', background: '#1F1F21', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem 1rem' }}>
        <div style={{ maxWidth: 480, textAlign: 'center' }}>
          <div style={{ width: 80, height: 80, borderRadius: '50%', background: 'rgba(52,211,153,0.12)', border: '2px solid rgba(52,211,153,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 2rem' }}>
            <CheckCircle2 style={{ width: 36, height: 36, color: '#34d399' }} aria-hidden="true" />
          </div>
          <h1 style={{ color: 'white', fontSize: '1.6rem', fontWeight: 300, marginBottom: '0.75rem' }}>
            Entretien terminé
          </h1>
          <p style={{ color: 'rgba(255,255,255,0.62)', fontSize: '0.9rem', lineHeight: 1.7 }}>
            Merci {session.candidateName as string}. Votre entretien a bien été enregistré.<br />
            Vous serez contacté prochainement par le recruteur.
          </p>
        </div>
      </div>
    )
  }

  let questions: InterviewQuestion[] = []
  try { questions = JSON.parse(String(session.questions ?? '[]')) } catch { questions = [] }
  if (!Array.isArray(questions) || questions.length === 0) notFound()

  return (
    <VoiceInterviewRoom
      sessionId={session.$id}
      candidateName={session.candidateName as string}
      jobTitle={session.jobTitle as string}
      organisationName={await organisationNameOf(session.tenantId)}
      avatarId={typeof session.avatarId === 'string' ? session.avatarId : ''}
      questions={questions}
      mediaMode={mediaMode}
    />
  )
}
