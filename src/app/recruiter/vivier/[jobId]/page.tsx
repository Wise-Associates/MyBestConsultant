import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { BackLink } from '@/components/recruiter/back-link'
import { getCurrentUser } from '@/lib/appwrite/auth'
import { getJobById } from '@/lib/appwrite/jobs'
import { viewerCanOpenJob } from '@/lib/job-ownership'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { getVivierForJob } from '../actions'
import { FolderOpen, Brain } from 'lucide-react'
import { VivierClient } from '../vivier-client'
import { BUCKETS } from '@/lib/appwrite/config'
import { recruiterCvExportAccess } from '@/lib/cv-export/recruiter'
import { loadOwnerNames, loadVivierViewer } from '@/lib/vivier-owners'
import { after } from 'next/server'
import { resumeVivierProfileQueue } from '@/lib/vivier-profile-queue-store'

// File des profils lancée après la réponse (import, ouverture de la page) : 300 s comme la page des viviers (ADR 0067).
export const maxDuration = 300

export default async function VivierPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const user = await getCurrentUser()
  if (!user || (user.role !== 'recruiter' && user.role !== 'admin') || !user.tenantId) redirect('/login')

  const job = await getJobById(jobId)
  // Offre de l'organisation ; un recruteur membre, les siennes seulement (ADR 0043).
  if (!job || job.tenantId !== user.tenantId || (user.role === 'recruiter' && !viewerCanOpenJob(job, await loadOfferViewer(user)))) notFound()

  const [{ cvs, total, error }, cvExport, viewer] = await Promise.all([getVivierForJob(jobId), recruiterCvExportAccess(user), loadVivierViewer(user)])
  const ownerNames = await loadOwnerNames(cvs.map(cv => cv.recruiterId))
  await resumeVivierProfileQueue(user.tenantId, after)

  return (
    <div className="relative" style={{
      minHeight: '100vh',
      background: 'var(--page-bg)',
    }}>
            <div className="sticky top-0 z-20" style={{ background: 'var(--hero-bg)', borderBottom: '1px solid var(--hero-line)', boxShadow: '0 12px 30px rgba(0,0,0,0.15)' }}>
        <div className="max-w-6xl mx-auto px-6 py-8">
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

      <div className="max-w-6xl mx-auto px-6 py-10">
        <VivierClient jobId={jobId} bucketId={BUCKETS.VIVIER_CVS} initialCvs={cvs} loadError={error} viewer={viewer} ownerNames={ownerNames}
          cvExport={cvExport.access} cvExportError={cvExport.error} />
        {total > cvs.length && (
          <p className="text-xs mt-4" style={{ color: 'var(--color-text-muted)' }}>Les {cvs.length} CV les plus récents sont affichés, sur {total}.</p>
        )}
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
