import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/appwrite/auth'
import { getJobsByTenant, getOpenJobsOfTenant } from '@/lib/appwrite/jobs'
import { createAdminClient } from '@/lib/appwrite/client'
import { DB_ID, COLLECTIONS, BUCKETS } from '@/lib/appwrite/config'
import { Query } from 'node-appwrite'
import { after } from 'next/server'
import { resumeVivierProfileQueue } from '@/lib/vivier-profile-queue-store'
import { listAllDocuments } from '@/lib/appwrite/list-all'
import { FolderOpen, MapPin, Users } from 'lucide-react'
import { CvTemplateManager } from '@/components/cv-export/cv-template-manager'
import { recruiterCvExportAccess } from '@/lib/cv-export/recruiter'
import { deleteRecruiterCvTemplate, saveRecruiterCvTemplate } from '../cvtheque/actions'
import { getGeneralVivier } from './actions'
import { VivierClient } from './vivier-client'
import { VivierTabs } from './vivier-tabs'
import { loadOwnerNames, loadVivierViewer } from '@/lib/vivier-owners'

// Import d'un CV dans le vivier général (Server Action de cette page) : profil créé par l'IA, puis comparaison aux
// offres ouvertes par lots en parallèle, avec repli sur un autre modèle en cas d'échec ; « Synchroniser » de même.
// Dépôt du modèle CV (bouton « Modèle CV », comme dans la CV Thèque) : cartographie par l'IA, deux réponses de 120 s.
export const maxDuration = 300

// « Viviers », en deux onglets : la liste des offres (par défaut), chacune avec son propre vivier (CV importés pour
// cette offre précise), et le vivier général (CV importés sans choisir d'offre, comparés automatiquement aux offres ouvertes).
// Viviers partagés par les recruteurs de l'organisation (ADR 0066, 2026-12-08) : chaque CV dit de quel vivier il vient.
export default async function VivierIndexPage({ searchParams }: { searchParams: Promise<{ vue?: string | string[] }> }) {
  const { vue } = await searchParams
  const user = await getCurrentUser()
  if (!user || (user.role !== 'recruiter' && user.role !== 'admin') || !user.tenantId) redirect('/login')

  const [jobs, openJobs, general, cvExport, viewer] = await Promise.all([
    getJobsByTenant(user.tenantId), getOpenJobsOfTenant(user.tenantId), getGeneralVivier(), recruiterCvExportAccess(user), loadVivierViewer(user),
  ])
  const ownerNames = await loadOwnerNames(general.cvs.map(cv => cv.recruiterId))
  // CV dont le profil attend (passage interrompu, preview sans cron) : la file repart après la réponse (ADR 0067).
  await resumeVivierProfileQueue(user.tenantId, after)

  // Nombre de profils du vivier par offre, tous recruteurs de l'organisation confondus.
  const counts = new Map<string, number>()
  try {
    const { databases } = createAdminClient()
    // Viviers d'offres seulement, offre de chaque CV seule, lus en entier : viviers de toute l'organisation (ADR 0066),
    // une limite fixe aurait faussé les nombres sans le dire.
    const docs = await listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [Query.equal('tenantId', user.tenantId), Query.isNotNull('jobId'), Query.select(['jobId'])])
    for (const d of docs) counts.set(d.jobId as string, (counts.get(d.jobId as string) ?? 0) + 1)
  } catch (err) {
    // Les compteurs sont un plus : la liste s'affiche sans.
    console.error('[vivier] nombre de CV par offre illisible', err instanceof Error ? err.message : String(err))
  }

  const generalView = (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
        {openJobs.length > 0
          ? `Chaque CV est comparé par l’IA à vos ${openJobs.length} offre${openJobs.length > 1 ? 's' : ''} ouverte${openJobs.length > 1 ? 's' : ''} ; partagé avec les recruteurs de votre organisation.`
          : 'Aucune offre ouverte pour l’instant : les CV seront comparés à vos offres depuis « Sans offre correspondante » une fois publiées.'}
      </p>
      <VivierClient jobId={null} bucketId={BUCKETS.VIVIER_CVS} initialCvs={general.cvs} loadError={general.error}
        viewer={viewer} ownerNames={ownerNames} openOffers={openJobs.map(j => ({ $id: j.$id, title: j.title }))}
        cvExport={cvExport.access} cvExportError={cvExport.error} />
      {general.total > general.cvs.length && (
        <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Les {general.cvs.length} CV les plus récents sont affichés, sur {general.total}.</p>
      )}
    </div>
  )

  const offersView = (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>Choisissez une offre pour importer des CV dans son propre vivier.</p>
      {jobs.length === 0 ? (
        <p className="text-sm text-center py-16" style={{ color: 'var(--color-text-muted)' }}>Aucune offre pour l&apos;instant.</p>
      ) : (
        <div className="rounded-2xl overflow-hidden divide-y" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderColor: 'var(--color-border)' }}>
          {jobs.map(job => (
            <Link key={job.$id} href={`/recruiter/vivier/${job.$id}`}
              className="flex items-center justify-between gap-3 px-5 py-4 no-underline transition-colors hover:bg-[rgba(11,29,81,0.025)]">
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate" style={{ color: 'var(--color-text)' }}>{job.title}</p>
                <p className="text-xs flex items-center gap-1 mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
                  <MapPin className="h-3 w-3" /> {job.location}
                </p>
              </div>
              <span className="flex items-center gap-1.5 shrink-0 text-xs font-semibold" style={{ color: counts.get(job.$id) ? '#b8862f' : 'var(--color-text-muted)' }}>
                <Users className="h-3.5 w-3.5" />{counts.get(job.$id) ?? 0} profil{(counts.get(job.$id) ?? 0) > 1 ? 's' : ''}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className="sticky top-0 z-20" style={{ background: 'var(--hero-bg)', borderBottom: '1px solid var(--hero-line)' }}>
        <div className="max-w-6xl mx-auto px-6 py-8">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0" style={{ background: 'rgba(232,163,61,0.15)' }}>
                <FolderOpen className="h-6 w-6" style={{ color: 'var(--color-primary)' }} />
              </div>
              <div>
                <h1 style={{ color: 'var(--hero-fg)', fontWeight: 300, fontSize: '1.75rem' }}>Viviers</h1>
                <p className="text-sm mt-0.5" style={{ color: 'var(--hero-fg-muted)' }}>Les CV importés par les recruteurs de votre organisation, sans offre ou dans le vivier d&apos;une offre : chaque CV devient automatiquement un profil</p>
              </div>
            </div>
            {/* Le même bouton que la CV Thèque : un seul modèle par organisation, pour les deux pages. */}
            {cvExport.access && (
              <CvTemplateManager kind="organisation" template={cvExport.access.template} storage uploadDenied={cvExport.access.uploadDenied}
                save={saveRecruiterCvTemplate} remove={deleteRecruiterCvTemplate} />
            )}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-4">
        <VivierTabs initialView={vue === 'general' ? 'general' : 'offres'} counts={{ general: general.total, offres: jobs.length }}
          general={generalView} offers={offersView} />
      </div>
    </div>
  )
}
