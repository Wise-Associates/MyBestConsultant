import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { BackLink } from '@/components/recruiter/back-link'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { getJobById } from '@mbc/core/appwrite/jobs'
import { viewerCanOpenJob } from '@mbc/core/job-ownership'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { FolderOpen, Brain } from 'lucide-react'
import { VivierClient } from '../vivier-client'
import { recruiterCvExportAccess } from '@/lib/cv-export/recruiter'
import { loadVivierViewer } from '@/lib/vivier-owners'
import { paramsOf, vivierFiltersFrom } from '@/lib/vivier-page'
import { loadVivierPage, type VivierPageData } from '@/lib/vivier-page-store'
import { after } from 'next/server'
import { resumeVivierProfileQueue } from '@/lib/vivier-profile-queue-store'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

// File des profils lancée après la réponse (import, ouverture de la page) : 300 s comme la page des viviers (ADR 0067).
export const maxDuration = 300

// Paginé par le serveur comme le vivier général (ADR 0084) : filtres et page dans l'adresse.
export default async function VivierPage({ params, searchParams }: {
  params: Promise<{ jobId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { jobId } = await params
  const user = await getCurrentUser()
  if (!user || (user.role !== 'recruiter' && user.role !== 'admin') || !user.tenantId) redirect('/login')
  const tenantId = user.tenantId
  const filters = vivierFiltersFrom(paramsOf(await searchParams), false)

  const job = await getJobById(jobId)
  // Offre de l'organisation ; un recruteur membre, les siennes seulement (ADR 0043).
  if (!job || job.tenantId !== tenantId || (user.role === 'recruiter' && !viewerCanOpenJob(job, await loadOfferViewer(user)))) notFound()

  const [cvExport, viewer] = await Promise.all([recruiterCvExportAccess(user), loadVivierViewer(user)])
  let data: VivierPageData | null = null
  try {
    data = await loadVivierPage({ tenantId, jobId, filters, openOfferIds: [], viewerProfileId: viewer.profileId })
  } catch (err) {
    console.error('[vivier] vivier de l’offre illisible', jobId, err instanceof Error ? err.message : String(err))
  }
  await resumeVivierProfileQueue(tenantId, after)

  return (
    <div className="relative" style={{
      minHeight: '100vh',
      background: 'var(--page-bg)',
    }}>
            <div className="sticky top-0 z-20" style={{ background: 'var(--hero-bg)', borderBottom: '1px solid var(--hero-line)', boxShadow: '0 12px 30px rgba(0,0,0,0.15)' }}>
        <div className={`${PAGE_WIDTH} py-8`}>
          <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
            <BackLink fallbackHref="/recruiter/vivier" className="inline-flex items-center gap-1.5 text-xs font-semibold no-underline transition-opacity hover:opacity-80" style={{ color: 'var(--hero-fg-muted)' }} />
            <Link href={`/recruiter/pipeline/${jobId}/matching`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold no-underline transition-opacity hover:opacity-80"
              style={{ background: 'var(--hero-control)', color: 'var(--hero-fg)', border: '1px solid var(--hero-line)' }}>
              <Brain className="h-3.5 w-3.5" /> Voir le Matching IA
            </Link>
          </div>
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0" style={{ background: 'rgba(232,163,61,0.15)' }}>
              <FolderOpen className="h-6 w-6" style={{ color: 'var(--color-primary)' }} />
            </div>
            <div>
              <h1 style={{ color: 'var(--hero-fg)', fontWeight: 300, fontSize: '1.75rem' }}>Vivier de l’offre</h1>
              <p className="text-sm mt-0.5" style={{ color: 'var(--hero-fg-muted)' }}>{job.title} · CV partagés avec les recruteurs de votre organisation</p>
            </div>
          </div>
        </div>
      </div>

      <div className={`${PAGE_WIDTH} py-10`}>
        <VivierClient jobId={jobId} data={data} viewer={viewer} cvExport={cvExport.access} cvExportError={cvExport.error} />
      </div>

      <style>{`
        @keyframes mbc-float { 0%, 100% { transform: translate(0, 0) scale(1); } 50% { transform: translate(30px, -20px) scale(1.08); } }
        @keyframes mbc-float-slow { 0%, 100% { transform: translate(0, 0) scale(1); } 50% { transform: translate(-24px, 24px) scale(1.05); } }
        .mbc-orb { animation: mbc-float 14s ease-in-out infinite; }
        .mbc-orb-slow { animation: mbc-float-slow 18s ease-in-out infinite; }
      `}</style>
    </div>
  )
}
