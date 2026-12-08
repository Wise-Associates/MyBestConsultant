'use server'

import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createApplication, hasApplied } from '@mbc/core/appwrite/jobs'
import { screenReceivedApplication } from '@/lib/screening-core'

export async function applyToJob(jobId: string, tenantId: string): Promise<void> {
  const user = await getCurrentUser()
  if (!user) redirect(`/login?redirect=/jobs/${jobId}`)
  if (user.role !== 'candidate') redirect(`/jobs/${jobId}`)
  if (!user.cvFileId) redirect(`/candidate/dashboard`)

  const already = await hasApplied(jobId, user.$id)
  if (!already) {
    const application = await createApplication({
      jobId,
      tenantId,
      candidateId: user.$id,
      cvFileId: user.cvFileId,
    })
    // This route bypasses /api/apply entirely, so it was the one path where a
    // candidature never got auto-scored — fire-and-forget, same as /api/apply
    // (analysis, then e-mail to the offer's recruiter whatever the score, ADR 0051).
    after(() => screenReceivedApplication({ applicationId: application.$id, jobId, candidateId: user.$id }))
  }

  redirect(`/candidate/dashboard?applied=${jobId}`)
}
