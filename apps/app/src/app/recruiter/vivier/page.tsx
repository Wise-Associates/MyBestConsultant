import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { getJobsByTenant, getOpenJobsOfTenant } from '@mbc/core/appwrite/jobs'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { Query } from 'node-appwrite'
import { after } from 'next/server'
import { resumeVivierProfileQueue } from '@/lib/vivier-profile-queue-store'
import { listAllDocuments } from '@mbc/core/appwrite/list-all'
import { MapPin, Users } from 'lucide-react'
import { recruiterCvExportAccess } from '@/lib/cv-export/recruiter'
import { VivierClient } from './vivier-client'
import { VivierTabs } from './vivier-tabs'
import { loadVivierViewer } from '@/lib/vivier-owners'
import { paramsOf, vivierFiltersFrom } from '@/lib/vivier-page'
import { loadVivierPage, type VivierPageData } from '@/lib/vivier-page-store'

// Import d'un CV dans le vivier général (Server Action de cette page) : profil créé par l'IA, puis comparaison aux
// offres ouvertes par lots en parallèle, avec repli sur un autre modèle en cas d'échec ; « Synchroniser » de même.
// Dépôt du modèle CV (« Modèle CV » du menu de l'organisation, sur toute page : durée aussi fixée par le layout).
export const maxDuration = 300

// « Viviers », en deux onglets : le vivier général (par défaut depuis le 2026-12-10 : CV importés sans choisir d'offre,
// comparés automatiquement aux offres ouvertes, import en tête de page) et la liste des offres, chacune avec son propre
// vivier (CV importés pour cette offre précise).
// Viviers partagés par les recruteurs de l'organisation (ADR 0066, 2026-12-08) : chaque CV dit de quel vivier il vient.
// Vivier général paginé par le serveur (ADR 0084) : filtres et page dans l'adresse, CV complets de la page seulement.
export default async function VivierIndexPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser()
  if (!user || (user.role !== 'recruiter' && user.role !== 'admin') || !user.tenantId) redirect('/login')
  const tenantId = user.tenantId
  const filters = vivierFiltersFrom(paramsOf(await searchParams), true)

  const [jobs, openJobs, cvExport, viewer] = await Promise.all([
    getJobsByTenant(tenantId), getOpenJobsOfTenant(tenantId), recruiterCvExportAccess(user), loadVivierViewer(user),
  ])
  // Vivier général et nombre de CV par vivier d'offre, lus en même temps.
  const loadGeneral = async (): Promise<VivierPageData | null> => {
    try {
      return await loadVivierPage({ tenantId, jobId: null, filters, openOfferIds: openJobs.map(j => j.$id), viewerProfileId: viewer.profileId })
    } catch (err) {
      console.error('[vivier] vivier général illisible', err instanceof Error ? err.message : String(err))
      return null
    }
  }
  // Nombre de profils du vivier par offre, tous recruteurs de l'organisation confondus.
  const loadCounts = async (): Promise<Map<string, number>> => {
    const counts = new Map<string, number>()
    try {
      const { databases } = createAdminClient()
      // Viviers d'offres seulement, offre de chaque CV seule, lus en entier : viviers de toute l'organisation (ADR 0066),
      // une limite fixe aurait faussé les nombres sans le dire.
      const docs = await listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [Query.equal('tenantId', tenantId), Query.isNotNull('jobId'), Query.select(['$id', 'jobId'])])
      for (const d of docs) counts.set(d.jobId as string, (counts.get(d.jobId as string) ?? 0) + 1)
    } catch (err) {
      // Les compteurs sont un plus : la liste s'affiche sans.
      console.error('[vivier] nombre de CV par offre illisible', err instanceof Error ? err.message : String(err))
    }
    return counts
  }
  const [general, counts] = await Promise.all([loadGeneral(), loadCounts()])
  // CV dont le profil attend (passage interrompu, preview sans cron) : la file repart après la réponse (ADR 0067).
  await resumeVivierProfileQueue(tenantId, after)

  const generalView = (
    <VivierClient jobId={null} data={general} viewer={viewer} openOffers={openJobs.map(j => ({ $id: j.$id, title: j.title }))}
      cvExport={cvExport.access} cvExportError={cvExport.error} />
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

  // En-tête sans bandeau (maquette du 2026-12-10) : titre à gauche, onglets à droite.
  const heading = (
    <div className="flex-1 basis-80 min-w-0">
      <h1 style={{ color: 'var(--color-text)', fontWeight: 300, fontSize: '1.75rem' }}>Viviers</h1>
      <p className="text-sm mt-1 max-w-3xl" style={{ color: 'var(--color-text-muted)' }}>
        Les CV importés par les recruteurs de votre organisation, sans offre ou dans le vivier d&apos;une offre : chaque CV devient automatiquement un profil
      </p>
    </div>
  )

  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      {/* Toute la largeur à côté du menu (demande du 2026-12-10), jusqu'à 1920 px comme le tableau de bord. */}
      <div className="max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Vue lue dans l'adresse par les onglets (?vue=offres : liste des offres ; sinon le vivier général). */}
        <VivierTabs heading={heading} counts={{ general: general?.all ?? 0, offres: jobs.length }}
          general={generalView} offers={offersView} />
      </div>
    </div>
  )
}
