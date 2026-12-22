import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { featureDenial } from '@mbc/core/plans'
import { loadTenantAccess } from '@/lib/tenant-access'
import { getInterviewPrefillData, type InterviewPrefill } from '../actions'
import { NewInterviewClient } from './new-interview-client'

const EMPTY_FORM: InterviewPrefill = {
  candidateName: '', candidateEmail: '', jobTitle: '', jobDescription: '', jobSkills: '', cvSummary: '',
}

/**
 * Refus des entretiens IA par la formule de l'organisation du recruteur ; null s'ils sont compris. Formule illisible :
 * null (journalisé), le formulaire s'affiche et chaque action du serveur revérifie la formule (aiInterviewRecruiter).
 */
async function interviewDenial(): Promise<string | null> {
  const user = await getCurrentUser()
  if (!user?.tenantId) return null
  try {
    return featureDenial((await loadTenantAccess(user.tenantId)).entitlements, 'aiInterviews')
  } catch (err) {
    console.error('[entretiens] formule de l\'organisation illisible', err instanceof Error ? err.message : err)
    return null
  }
}

export default async function NewInterviewPage({
  searchParams,
}: {
  searchParams: Promise<{ appId?: string; jobId?: string }>
}) {
  const { appId, jobId } = await searchParams
  const notIncluded = await interviewDenial()
  if (notIncluded) return <NewInterviewClient initialForm={EMPTY_FORM} prefilled={false} appId="" jobId="" notIncluded={notIncluded} />

  if (!appId) {
    return <NewInterviewClient initialForm={EMPTY_FORM} prefilled={false} appId="" jobId="" />
  }

  const result = await getInterviewPrefillData(appId)
  const initialForm = 'error' in result ? EMPTY_FORM : result

  return <NewInterviewClient initialForm={initialForm} prefilled={!('error' in result)} appId={appId} jobId={jobId ?? ''} />
}
