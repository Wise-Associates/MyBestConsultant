import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft, FolderSearch } from 'lucide-react'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { loadCvStats } from '@/lib/search/cv-stats-store'
import type { StatsScope } from '@/lib/search/cv-stats'
import { STATS_PERIMETER_LABEL, statProfilesHref, statsHref, statsPerimeterOf, type StatsPerimeter } from '@/lib/search/cv-stats-selection'
import { CvStatsBody, ScopeTabs } from '@/components/stats/cv-stats-sections'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

// « CV Thèque · Statistiques » (ADR 0044, phase 3) : ce que contiennent les CV classés — familles de métiers, métiers,
// compétences, séniorité, secteurs, langues, villes, niveau d'études, fraîcheur et tendances (dates de dépôt des CV) —
// pour la base candidats (la même pour tous), les CV importés par le recruteur (?perimetre=vivier) ou les viviers de tous
// les recruteurs de son organisation (?perimetre=organisation, viviers partagés, ADR 0066). Comptes de l'index
// de recherche, sans appel d'IA ; aucun nom. Affichage partagé avec l'admin : src/components/stats/cv-stats-sections.tsx.
// Chaque nombre ouvre la liste des profils qu'il compte, dans le même périmètre (./profils, demande du 2026-11-19).

export default async function CvStatisticsPage({ searchParams }: { searchParams: Promise<{ perimetre?: string | string[] }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (user.role !== 'recruiter' && user.role !== 'admin') redirect('/login')
  const { perimetre } = await searchParams
  // Viviers : organisation et profil de la session, jamais ceux d'une autre organisation.
  const current = statsPerimeterOf(perimetre, !!user.tenantId)
  const tenantId = user.tenantId ?? ''
  const scope: StatsScope = current === 'vivier' ? { kind: 'vivier', tenantId, ownerId: user.$id }
    : current === 'organisation' ? { kind: 'tenant', tenantId } : { kind: 'pool' }
  const result = await loadCvStats(scope)
  const scopeName = current === 'vivier' ? 'votre vivier' : current === 'organisation' ? 'les viviers de votre organisation' : 'la base candidats'
  const tabs: StatsPerimeter[] = user.tenantId ? ['pool', 'vivier', 'organisation'] : ['pool']

  return (
    <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-background)' }}>
      <header className="flex items-center gap-3 flex-wrap min-h-16 px-4 sm:px-6 py-3" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <Link href="/recruiter/cvtheque" className="inline-flex items-center justify-center h-9 w-9 -ml-1.5 rounded-lg no-underline hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] focus-visible:outline-2 focus-visible:outline-(--color-text)"
          style={{ color: 'var(--color-text-muted)' }} aria-label="Retour à la CV Thèque" title="Retour à la CV Thèque">
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <FolderSearch className="h-5 w-5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} aria-hidden />
        {/* Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes. */}
        <h1 style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4 }}>CV Thèque · Statistiques</h1>
        <span className="flex-1" />
        <ScopeTabs items={tabs.map(key => ({ key, label: STATS_PERIMETER_LABEL[key], href: statsHref(key), current: key === current }))} />
      </header>

      <main className={`${PAGE_WIDTH} py-6 flex flex-col gap-5`}>
        <CvStatsBody result={result} scopeName={scopeName}
          emptyHint={current === 'vivier' ? 'Importez des CV dans votre vivier pour les voir ici.' : current === 'organisation' ? 'Les CV importés par les recruteurs de votre organisation apparaîtront ici.' : undefined}
          listHref={selection => statProfilesHref(current, selection)} />
      </main>
    </div>
  )
}
