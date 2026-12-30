import { Skeleton, SkeletonRegion } from '@mbc/ui/shared/skeleton'
import { ROW_GRID } from '@/app/recruiter/dashboard/dashboard-layout'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

// Formes de chargement des pages de l'espace recruteur (loading.tsx des routes) : la page en gris, à la place du voile
// plein écran d'avant. Même structure que les pages (bandeau, cartes, listes, tableaux) pour que rien ne saute à
// l'arrivée du contenu. Le menu de l'espace, dans le layout, reste affiché. `SectionPageSkeleton` sert aussi aux
// pages d'aide de l'espace candidat (src/app/candidate/loading.tsx), qui sont les mêmes que celles du recruteur.

const card = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
// Formes posées sur un bandeau de page : teinte de son texte (--hero-fg, globals.css), donc grises sur le bandeau clair de
// l'espace recruteur (2026-11-13) et blanches translucides sur le bandeau sombre des pages d'aide candidat.
const onHero = { background: 'color-mix(in srgb, var(--hero-fg) 11%, transparent)' }

/** Bandeau des rubriques (Reporting, vivier d'une offre, Annonces, Équipe, Entretiens…), clair dans l'espace recruteur. */
function HeroSkeleton({ width }: { width: string }) {
  return (
    <div style={{ background: 'var(--hero-bg)' }}>
      <div className={`${width} py-10`}>
        <Skeleton style={onHero} className="h-3 w-40 mb-5" />
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4">
            <Skeleton style={onHero} className="w-12 h-12 rounded-2xl shrink-0" />
            <div className="space-y-2">
              <Skeleton style={onHero} className="h-7 w-48 sm:w-64" />
              <Skeleton style={onHero} className="h-3.5 w-56 sm:w-80" />
            </div>
          </div>
          <Skeleton style={onHero} className="h-10 w-40 rounded-xl" />
        </div>
      </div>
    </div>
  )
}

/** Cartes de chiffres (indicateurs). */
function StatCards({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="p-4 rounded-2xl" style={card}>
          <div className="flex items-center justify-between mb-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-4 rounded" />
          </div>
          <Skeleton className="h-7 w-14" />
        </div>
      ))}
    </div>
  )
}

/** Liste dans une carte : un titre, puis des lignes (intitulé, détails, pastilles). */
function ListCard({ rows }: { rows: number }) {
  return (
    <div className="rounded-3xl overflow-hidden" style={card}>
      <div className="px-5 py-4 flex items-center justify-between" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-7 w-28 rounded-lg" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="px-5 py-4 space-y-2.5" style={{ borderTop: i ? '1px solid var(--color-border)' : undefined }}>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1 min-w-0">
              <Skeleton className="h-4 w-3/5 sm:w-2/5" />
              <Skeleton className="h-3 w-1/3 sm:w-1/5" />
            </div>
            <Skeleton className="h-8 w-16 rounded-lg shrink-0" />
          </div>
          <div className="flex gap-1.5">
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Barre de recherche et filtres, avec un bouton au bout. */
function FilterBar({ selects, action }: { selects: number; action?: boolean }) {
  return (
    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
      <Skeleton className="h-11 sm:h-10 flex-1 min-w-0 sm:min-w-60 rounded-xl" />
      <div className="grid grid-cols-2 gap-3 sm:flex">
        {Array.from({ length: selects }, (_, i) => <Skeleton key={i} className="h-11 sm:h-10 sm:w-40 rounded-xl" />)}
      </div>
      {action && <Skeleton className="h-11 sm:h-10 w-full sm:w-40 sm:ml-auto rounded-xl" />}
    </div>
  )
}

/**
 * Page d'une rubrique : bandeau, puis le contenu le plus proche de la page — liste (vivier, annonces, équipe,
 * entretiens…), chiffres et graphiques (reporting), ou grille de profils (CV Thèque). `width` : largeur et marges, celles de
 * l'espace recruteur par défaut (l'espace candidat donne les siennes).
 */
export function SectionPageSkeleton({ content = 'list', width = PAGE_WIDTH }: { content?: 'list' | 'stats' | 'grid'; width?: string }) {
  return (
    <SkeletonRegion label="Chargement de la page…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <HeroSkeleton width={width} />
      <div className={`${width} py-6 sm:py-8 space-y-6`}>
        {content === 'list' && <ListCard rows={5} />}
        {content === 'stats' && (
          <>
            <StatCards count={4} />
            <div className="p-5 sm:p-6 rounded-3xl space-y-4" style={card}>
              <Skeleton className="h-4 w-40" />
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="h-3 w-36 sm:w-44 shrink-0" />
                  <Skeleton className="h-6 flex-1 rounded-lg" />
                  <Skeleton className="h-3 w-14 shrink-0" />
                </div>
              ))}
            </div>
            <div className="grid lg:grid-cols-2 gap-4">
              {[0, 1].map(i => (
                <div key={i} className="p-5 rounded-3xl space-y-4" style={card}>
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-48 w-full rounded-xl" />
                </div>
              ))}
            </div>
          </>
        )}
        {content === 'grid' && (
          <>
            <FilterBar selects={2} />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="p-5 rounded-3xl space-y-3" style={card}>
                  <div className="flex items-center gap-3">
                    <Skeleton className="w-11 h-11 rounded-full shrink-0" />
                    <div className="space-y-2 flex-1">
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <Skeleton className="h-5 w-16 rounded-full" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                    <Skeleton className="h-5 w-14 rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </SkeletonRegion>
  )
}

/** Cartes des CV d'un vivier, dans la grille de la page. */
function VivierCards({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-3xl p-5 space-y-3" style={card}>
          <div className="flex items-start gap-3.5">
            {/* Avatar des cartes : cercle de 52 px dans une case de 80 px (CandidateAvatar). */}
            <div className="w-20 h-20 shrink-0 flex items-center justify-center">
              <Skeleton className="w-13 h-13" style={{ borderRadius: '9999px' }} />
            </div>
            <div className="flex-1 min-w-0 space-y-2 pt-2">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-3.5 w-4/5" />
              <Skeleton className="h-3 w-2/5" />
            </div>
          </div>
          <Skeleton className="h-5 w-24 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-11/12" />
          </div>
          <div className="flex gap-1.5">
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-5 w-14 rounded-full" />
          </div>
          <div className="flex items-center gap-2 pt-1">
            <Skeleton className="h-8 w-32 rounded-xl" />
            <Skeleton className="h-8 w-24 rounded-xl" />
            <span className="flex-1" />
            <Skeleton className="h-8 w-8 rounded-xl" />
          </div>
        </div>
      ))}
    </>
  )
}

/**
 * Viviers (`/recruiter/vivier`, 2026-12-10) : même structure que la page — titre et onglets sur une ligne, bloc d'import
 * (zone de dépôt, bouton, trois chiffres), barre d'outils, puis les cartes du vivier général (2 puis 3 colonnes selon la
 * largeur disponible). À changer avec page.tsx, vivier-tabs.tsx et vivier-client.tsx.
 */
export function VivierSkeleton() {
  return (
    <SkeletonRegion label="Chargement des viviers…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className={`${PAGE_WIDTH} py-8 space-y-6`}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex-1 basis-80 min-w-0 space-y-2">
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-3.5 w-full max-w-xl" />
          </div>
          <Skeleton className="h-13 w-full sm:w-80 rounded-xl" />
        </div>

        <div className="rounded-2xl p-2 flex flex-col xl:flex-row gap-2" style={card}>
          <div className="flex-1 min-w-0 rounded-xl px-5 py-6 sm:px-8 sm:py-7 flex flex-wrap items-center gap-5 sm:gap-7"
            style={{ border: '2px dashed var(--color-border)' }}>
            <Skeleton className="w-16 h-16 rounded-2xl shrink-0" />
            <div className="flex-1 basis-64 min-w-0 space-y-2.5">
              <Skeleton className="h-6 w-64 max-w-full" />
              <Skeleton className="h-3.5 w-full max-w-2xl" />
              <Skeleton className="h-3.5 w-4/5 max-w-xl" />
            </div>
            <Skeleton className="h-14 w-full sm:w-52 rounded-xl shrink-0" />
          </div>
          <div className="grid grid-cols-3 gap-2 xl:w-80 shrink-0">
            {[0, 1, 2].map(i => (
              <div key={i} className="rounded-xl p-4 space-y-2" style={{ background: 'var(--color-background)' }}>
                <Skeleton className="h-7 w-8" />
                <Skeleton className="h-3 w-full max-w-20" />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Skeleton className="h-4 w-40" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-10 w-52 rounded-xl" />
            <Skeleton className="h-10 w-44 rounded-xl" />
            <Skeleton className="h-10 w-56 rounded-xl" />
            <Skeleton className="h-10 w-36 rounded-xl" />
          </div>
        </div>

        <div className="@container">
          <div className="grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
            <VivierCards count={6} />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** Vivier d'une offre : bandeau, zone de dépôt, puis les CV sur deux colonnes. */
export function OfferVivierSkeleton() {
  return (
    <SkeletonRegion label="Chargement du vivier de l’offre…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <HeroSkeleton width={PAGE_WIDTH} />
      <div className={`${PAGE_WIDTH} py-8 space-y-6`}>
        <div className="rounded-3xl p-8 flex flex-col items-center gap-2" style={{ background: 'var(--color-surface)', border: '2px dashed var(--color-border)' }}>
          <Skeleton className="w-14 h-14 rounded-2xl mb-1" />
          <Skeleton className="h-5 w-80 max-w-full" />
          <Skeleton className="h-3 w-72 max-w-full" />
          <Skeleton className="h-3 w-96 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Skeleton className="h-4 w-40" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-10 w-56 rounded-xl" />
            <Skeleton className="h-10 w-36 rounded-xl" />
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <VivierCards count={4} />
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** Tableau de bord : chiffres, filtres et « Créer une offre », puis « Mes offres ». */
/** Tableau de bord : indicateurs séparés par un filet, tuiles « À traiter », puis « Mes offres ». */
export function DashboardSkeleton() {
  // Même mise en page que la page à chaque largeur (dashboard-stats.tsx, jobs-list-client.tsx, job-row.tsx,
  // dashboard-layout.ts) : quatre indicateurs, puis « Mes offres » — en-tête
  // avec recherche, « Filtres » et tri, en-têtes de colonnes dès 1024 px, lignes dont « Diffusion » et les actions
  // restent visibles sous 1024 px, pied « N offres affichées sur M » — et la ligne du support. Le panneau d'aperçu,
  // fermé par défaut depuis le 2026-11-17, n'a pas de forme.
  return (
    <SkeletonRegion label="Chargement du tableau de bord…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className={`${PAGE_WIDTH} py-6 sm:py-8 min-[90rem]:py-6 flex flex-col gap-6 sm:gap-7`}>
        <div className="min-w-0 flex flex-col gap-6 sm:gap-7 min-[90rem]:gap-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-px rounded-[20px] overflow-hidden" style={{ background: 'var(--color-border)', border: '1px solid var(--color-border)' }}>
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="px-4 py-4 sm:px-6 sm:py-5 min-[90rem]:px-5 min-[90rem]:py-3.5 space-y-2.5"
                style={{ background: 'var(--color-surface)' }}>
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-8 w-14" />
                <Skeleton className="h-3 w-32 max-w-full" />
              </div>
            ))}
          </div>
          <div className="rounded-[20px] overflow-hidden" style={card}>
            <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-4 min-[90rem]:px-5 min-[90rem]:py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-6 w-32" />
                <Skeleton className="h-5 w-9 rounded-full" />
              </div>
              {/* Recherche, « Filtres », tri. */}
              <div className="flex items-center gap-2.5 flex-wrap w-full lg:w-auto">
                <Skeleton className="h-11 sm:h-10 flex-1 min-w-0 sm:min-w-60 rounded-xl" />
                <Skeleton className="h-11 sm:h-10 w-28 rounded-xl" />
                <Skeleton className="h-11 sm:h-10 w-36 rounded-xl" />
              </div>
            </div>
            {/* En-têtes des colonnes (Offre, Candidatures, Diffusion, Actions), dès 1024 px. */}
            <div className={`hidden lg:grid ${ROW_GRID} px-6 py-2.5 min-[90rem]:px-5 min-[90rem]:py-2 items-center`}
              style={{ background: 'color-mix(in srgb, var(--color-text) 2.5%, transparent)', borderTop: '1px solid var(--color-border)', borderBottom: '1px solid var(--color-border)' }}>
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-12 justify-self-end" />
            </div>
            <div className="border-t border-(--color-border) lg:border-t-0">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className={`${ROW_GRID} gap-y-4 items-center px-4 sm:px-6 py-4 lg:py-4.5 min-[90rem]:px-5 min-[90rem]:py-2.5`}
                  style={i === 0 ? undefined : { borderTop: '1px solid var(--color-border)' }}>
                  {/* Intitulé, puis lieu · contrat · date et le recruteur affecté (une seule ligne dès 1440 px). */}
                  <div className="col-span-2 lg:col-span-1 min-w-0 flex flex-col gap-2 min-[90rem]:gap-1.5">
                    <Skeleton className="h-4 w-3/5" />
                    <div className="flex flex-col gap-1.5 min-[90rem]:flex-row min-[90rem]:items-center min-[90rem]:gap-3">
                      <Skeleton className="h-3 w-2/5 min-[90rem]:w-48" />
                      <Skeleton className="h-7 w-36 rounded-lg min-[90rem]:h-6" />
                    </div>
                  </div>
                  {/* Candidatures. */}
                  <div className="col-span-2 sm:col-span-1 flex flex-col gap-1.5">
                    <Skeleton className="h-6 min-[90rem]:h-5 w-24" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                  {/* Diffusion. */}
                  <div className="col-span-2 sm:col-span-1 flex items-center gap-2.5 min-w-0">
                    <Skeleton className="h-8 w-8 shrink-0 rounded-[9px]" />
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-3 w-20" />
                    </div>
                  </div>
                  {/* Aperçu (dès 1800 px), « Continuer » (icône seule de 1024 à 1439 px), Matching IA, Modifier, menu. */}
                  <div className="col-span-2 lg:col-span-1 flex justify-end gap-1">
                    <Skeleton className="hidden min-[112.5rem]:block h-10 w-10 rounded-[10px]" />
                    <Skeleton className="h-10 w-30 lg:w-10 min-[90rem]:w-30 rounded-[10px]" />
                    <Skeleton className="h-10 w-10 rounded-[10px]" />
                    <Skeleton className="h-10 w-10 rounded-[10px]" />
                    <Skeleton className="h-10 w-10 rounded-[10px]" />
                  </div>
                </div>
              ))}
            </div>
            {/* Pied : « N offres affichées sur M ». */}
            <div className="px-4 sm:px-6 py-4 flex justify-center sm:justify-start" style={{ borderTop: '1px solid var(--color-border)' }}>
              <Skeleton className="h-3.5 w-44" />
            </div>
          </div>
        </div>
        {/* « Une question, un souci ? Contactez le support ». */}
        <Skeleton className="h-3 w-64 max-w-full mx-auto" />
      </div>
    </SkeletonRegion>
  )
}

const adminCard = { background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' }

/** Liste des appels d'offres (page claire .admin-light) : en-tête, compteurs, filtres, tableau. */
export function AoListSkeleton() {
  return (
    <SkeletonRegion label="Chargement des appels d’offres…" className="admin-light min-h-full p-4 sm:p-8 space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="space-y-2">
          <Skeleton tone="admin" className="h-3 w-44" />
          <Skeleton tone="admin" className="h-8 w-56" />
          <Skeleton tone="admin" className="h-3.5 w-72 max-w-full" />
        </div>
        <div className="flex gap-3 flex-wrap">
          <Skeleton tone="admin" className="h-10 w-44 rounded-[10px]" />
          <Skeleton tone="admin" className="h-10 w-52 rounded-[10px]" />
          <Skeleton tone="admin" className="h-10 w-44 rounded-[10px]" />
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="rounded-2xl p-5 space-y-2" style={adminCard}>
            <Skeleton tone="admin" className="h-7 w-12" />
            <Skeleton tone="admin" className="h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <div className="flex gap-3 flex-wrap">
          <Skeleton tone="admin" className="h-9.5 flex-1 min-w-60 rounded-[10px]" />
          {[0, 1, 2].map(i => <Skeleton key={i} tone="admin" className="h-9.5 w-40 rounded-[10px]" />)}
        </div>
        <div className="flex gap-3 flex-wrap">
          {[0, 1, 2, 3].map(i => <Skeleton key={i} tone="admin" className="h-9.5 w-36 rounded-[10px]" />)}
        </div>
      </div>
      <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--admin-line)' }}>
        <div className="px-6 py-4 flex items-center justify-between" style={{ background: 'var(--admin-panel)', borderBottom: '1px solid var(--admin-line)' }}>
          <Skeleton tone="admin" className="h-4 w-32" />
          <Skeleton tone="admin" className="h-3 w-20" />
        </div>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="px-3 py-3 flex items-center gap-4" style={{ borderBottom: '1px solid var(--admin-line)' }}>
            <Skeleton tone="admin" className="hidden sm:block h-3 w-14" />
            <div className="flex-1 space-y-1.5 min-w-0">
              <Skeleton tone="admin" className="h-3.5 w-3/4 sm:w-1/2" />
              <Skeleton tone="admin" className="h-3 w-1/2 sm:w-1/3" />
            </div>
            <Skeleton tone="admin" className="hidden md:block h-3 w-16" />
            <Skeleton tone="admin" className="hidden sm:block h-5 w-20 rounded-md" />
            <Skeleton tone="admin" className="h-8 w-24 rounded-lg" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  )
}

/** Page d'un appel d'offres (ADR 0083) : barre du haut, titre, cinq étapes, puis la demande du client et « L'essentiel » à droite. */
export function AoOfferSkeleton() {
  return (
    <SkeletonRegion label="Chargement de l’appel d’offres…" className="admin-light min-h-full px-4 sm:px-8 pb-8">
      <div className="@container space-y-5">
        <div className="-mx-4 sm:-mx-8 px-4 sm:px-8 py-3 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--admin-line)' }}>
          <Skeleton tone="admin" className="h-6 w-20" />
          <div className="flex items-center gap-2">
            <Skeleton tone="admin" className="h-9 w-20 rounded-[10px]" />
            <Skeleton tone="admin" className="hidden sm:block h-3 w-16" />
            <Skeleton tone="admin" className="h-9 w-10 sm:w-28 rounded-[10px]" />
            <Skeleton tone="admin" className="h-9 w-10 sm:w-28 rounded-[10px]" />
          </div>
        </div>
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0 space-y-2">
            <Skeleton tone="admin" className="h-3 w-full sm:w-2/3" />
            <Skeleton tone="admin" className="h-7 w-4/5 sm:w-1/2" />
            <Skeleton tone="admin" className="h-3.5 w-40" />
          </div>
          <Skeleton tone="admin" className="h-6 w-20 rounded-full shrink-0" />
        </div>
        <div className="rounded-2xl p-2 flex gap-1" style={adminCard}>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className={`min-h-[52px] flex items-center gap-2 px-1.5 sm:px-2 sm:flex-1 lg:px-3 ${i === 0 ? 'flex-1' : ''}`}>
              <Skeleton tone="admin" className="w-7 h-7 rounded-full shrink-0" />
              <Skeleton tone="admin" className={`h-3.5 w-24 min-w-0 ${i === 0 ? '' : 'hidden sm:block'}`} />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-5 @min-[54rem]:flex-row @min-[54rem]:items-start">
          <div className="min-w-0 space-y-4 @min-[54rem]:flex-[999_1_35rem]">
            <div className="rounded-2xl p-5 space-y-3" style={adminCard}>
              <Skeleton tone="admin" className="h-5 w-52 max-w-full" />
              {[100, 92, 70].map(w => <Skeleton key={w} tone="admin" className="h-3.5" style={{ width: `${w}%` }} />)}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[80, 112, 64, 96, 80].map((w, i) => <Skeleton key={i} tone="admin" className="h-6 rounded-md" style={{ width: `${w}px` }} />)}
              </div>
            </div>
            <div className="grid md:grid-cols-2 gap-4 items-start">
              {[0, 1].map(i => (
                <div key={i} className="rounded-2xl p-5 space-y-3" style={adminCard}>
                  <Skeleton tone="admin" className="h-5 w-40" />
                  <Skeleton tone="admin" className="h-3 w-3/4" />
                  <Skeleton tone="admin" className="h-9 w-48 max-w-full rounded-[10px]" />
                </div>
              ))}
            </div>
          </div>
          <div className="min-w-0 order-first @min-[54rem]:order-none @min-[54rem]:flex-[1_1_17.5rem]">
            <div className="rounded-2xl p-5 space-y-3" style={adminCard}>
              <Skeleton tone="admin" className="h-3 w-24" />
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="flex gap-3">
                  <Skeleton tone="admin" className="h-3.5 w-24 shrink-0" />
                  <Skeleton tone="admin" className="h-3.5 w-28" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

/**
 * Bandeau d'une offre (recruitment-header.tsx) : retour, titre et ligne de l'offre, boutons de la page (`actions` : leurs
 * largeurs), puis la barre des 5 étapes, l'étape affichée (`step`) plus large sous 1024 px.
 */
function JobHeroSkeleton({ step, actions = [] }: { step: number; actions?: string[] }) {
  return (
    <div style={{ background: 'var(--hero-bg)' }}>
      <div className={`${PAGE_WIDTH} py-4`}>
        <Skeleton style={onHero} className="h-3 w-36 mb-3" />
        <div className="flex items-start justify-between gap-x-6 gap-y-3 flex-wrap">
          <div className="space-y-2 min-w-0">
            <Skeleton style={onHero} className="h-7 w-64 sm:w-md max-w-full" />
            <Skeleton style={onHero} className="h-3 w-56" />
          </div>
          {actions.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              {actions.map((w, i) => <Skeleton key={i} style={onHero} className={`h-9 ${w} rounded-[10px]`} />)}
            </div>
          )}
        </div>
        <div className="mt-4 p-1.5 rounded-[14px] flex gap-1" style={{ border: '1px solid var(--hero-line)' }}>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className={`min-h-13 px-2 lg:px-3 flex items-center gap-2.5 ${i === step ? 'flex-1' : 'lg:flex-1'}`}>
              <Skeleton style={onHero} className="h-7 w-7 shrink-0 rounded-full" />
              <div className={`space-y-1.5 ${i === step ? '' : 'hidden lg:block'}`}>
                <Skeleton style={onHero} className="h-3 w-24" />
                <Skeleton style={onHero} className="h-2.5 w-16" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Titre de l'étape et sa phrase à gauche, boutons à droite (« Analyser », « Funnel »). */
function StepTitleSkeleton({ buttons }: { buttons: string[] }) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
      <div className="space-y-2.5 flex-1 min-w-0">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-3.5 w-full max-w-lg" />
      </div>
      <div className="flex flex-wrap gap-2">{buttons.map((w, i) => <Skeleton key={i} className={`h-10 ${w} rounded-[10px]`} />)}</div>
    </div>
  )
}

/** Matching IA d'une offre (« Analyser ») : filtres, puis la liste des candidats (mêmes colonnes que matching-client.tsx). */
export function MatchingSkeleton() {
  return (
    <SkeletonRegion label="Chargement du matching…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <JobHeroSkeleton step={2} />
      <div className={`${PAGE_WIDTH} py-6`}>
        <StepTitleSkeleton buttons={['w-40', 'w-28']} />
        <div className="mt-5 mb-3 flex flex-col md:flex-row md:flex-wrap gap-2.5">
          <div className="flex flex-wrap gap-1.5">{['w-20', 'w-36', 'w-32', 'w-28'].map(w => <Skeleton key={w} className={`h-10 ${w} rounded-full`} />)}</div>
          <Skeleton className="h-10 md:flex-1 md:min-w-56 md:max-w-96 md:ml-auto rounded-xl" />
          <Skeleton className="h-10 md:w-48 rounded-xl" />
        </div>
        <div className="rounded-[20px] overflow-hidden" style={card}>
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="grid grid-cols-[20px_minmax(0,1fr)_auto] lg:grid-cols-[20px_230px_minmax(0,1fr)_132px_44px] items-center gap-x-4 gap-y-1.5 px-4 py-3.5" style={{ borderTop: i ? '1px solid var(--color-border)' : undefined }}>
              <Skeleton className="w-5 h-5 rounded-md" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-24" />
              </div>
              <div className="col-start-2 col-span-2 row-start-2 lg:col-span-1 lg:col-start-3 lg:row-start-1 space-y-2">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-3/5" />
              </div>
              <Skeleton className="col-start-3 row-start-1 lg:col-start-4 h-4 w-8 lg:w-24" />
              <Skeleton className="hidden lg:block h-3.5 w-8" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** Funnel (pipeline) d'une offre : colonnes côte à côte, les vides plus étroites, l'une sous l'autre sur téléphone. */
export function PipelineSkeleton() {
  const columns = [2, 0, 2, 1, 0, 0, 1]
  return (
    <SkeletonRegion label="Chargement du funnel…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <JobHeroSkeleton step={3} />
      <div className={`${PAGE_WIDTH} py-6`}>
        <StepTitleSkeleton buttons={['w-56', 'w-40', 'w-28']} />
        <div className="mt-5 flex flex-col sm:flex-row gap-2 overflow-hidden">
          {columns.map((cards, i) => (
            <div key={i} className={`rounded-2xl p-2 sm:min-h-64 ${cards > 0 ? 'sm:flex-[3_0_240px] lg:flex-[3_1_0%] lg:min-w-[164px]' : 'sm:flex-[2_0_136px] lg:flex-[2_1_0%] lg:min-w-[136px]'}`}
              style={{ background: 'color-mix(in srgb, var(--color-text) 3.5%, transparent)' }}>
              <div className="flex items-center gap-2 px-1.5 py-2">
                <Skeleton className="w-2 h-2 rounded-full" />
                <Skeleton className="h-3.5 flex-1 max-w-28" />
                <Skeleton className="h-3 w-3 ml-auto" />
              </div>
              {Array.from({ length: cards }, (_, j) => (
                <div key={j} className="rounded-xl p-3 mt-2 space-y-3" style={card}>
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-4 w-3/5" />
                    <Skeleton className="h-4 w-7" />
                  </div>
                  <div className="flex gap-1.5">
                    <Skeleton className="h-9 flex-1 rounded-lg" />
                    <Skeleton className="h-9 w-9 rounded-lg" />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** « Publier un job » (/recruiter/publier, 2026-11-17) : bandeau, puis la carte des onglets, de l'assistant IA et des champs. */
export function PublishJobSkeleton() {
  return (
    <SkeletonRegion label="Chargement de la page « Publier un job »…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div style={{ background: 'var(--hero-bg)' }}>
        <div className={`${PAGE_WIDTH} py-5 space-y-2`}>
          <Skeleton style={onHero} className="h-3 w-28" />
          <Skeleton style={onHero} className="h-7 w-48" />
          <Skeleton style={onHero} className="h-3.5 w-full max-w-md" />
        </div>
      </div>
      <div className={`${PAGE_WIDTH} py-6`}>
        <div className="rounded-2xl overflow-hidden" style={card}>
          <div className="flex gap-2 px-4 pt-3 pb-2" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <Skeleton className="h-9 w-40 rounded-xl" />
            <Skeleton className="h-9 w-40 rounded-xl" />
          </div>
          <div className="p-6 grid gap-4 lg:grid-cols-2 lg:gap-x-6">
            <Skeleton className="lg:col-span-2 h-36 w-full rounded-xl" />
            <div className="space-y-4">
              {[0, 1].map(i => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="h-3 w-32" />
                  <Skeleton className="h-9 w-full rounded-lg" />
                </div>
              ))}
              <div className="grid grid-cols-2 gap-3">
                {[0, 1].map(i => (
                  <div key={i} className="space-y-1.5">
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="h-9 rounded-lg" />
                  </div>
                ))}
              </div>
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-9 w-full rounded-lg" />
                <Skeleton className="h-3 w-3/5" />
              </div>
              <Skeleton className="h-10 w-full rounded-lg" />
            </div>
            <div className="flex flex-col gap-4">
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-9 w-full rounded-lg" />
              </div>
              <div className="flex flex-col grow gap-1.5">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="min-h-32 grow w-full rounded-lg" />
              </div>
            </div>
            <div className="lg:col-span-2 flex gap-3 pt-2">
              <Skeleton className="h-10 flex-1 rounded-xl" />
              <Skeleton className="h-10 flex-1 rounded-xl" />
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

/**
 * « Trouver un candidat » d'une offre (2026-12-15) : chiffres et origine des personnes, puis les meilleures à droite dès
 * 1024 px.
 */
export function FindCandidatesSkeleton() {
  return (
    <SkeletonRegion label="Chargement des profils trouvés…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <JobHeroSkeleton step={1} />
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px] min-[90rem]:grid-cols-[minmax(0,1fr)_520px] items-start`}>
        <div className="rounded-[20px] p-5 sm:p-6" style={card}>
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-3.5 w-72 max-w-full mt-2" />
          <div className="grid sm:grid-cols-3 gap-2.5 mt-4">
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-26 rounded-xl" />)}
          </div>
          <Skeleton className="h-3.5 w-48 mt-6 mb-2" />
          <Skeleton className="h-3 w-full rounded-full mb-1" />
          {['w-36', 'w-44', 'w-0'].map((w, i) => (
            <div key={i} className="min-h-13 py-2 flex items-center justify-between gap-3" style={i === 0 ? undefined : { borderTop: '1px solid var(--color-border)' }}>
              <Skeleton className="h-4 w-32" />
              <Skeleton className={`h-9 ${w} rounded-[10px]`} />
            </div>
          ))}
        </div>
        <div className="rounded-[20px] p-5 sm:p-6" style={card}>
          <Skeleton className="h-4 w-52 mb-3" />
          <div className="flex flex-col gap-1.5">
            {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-13 rounded-xl" />)}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

/**
 * « Mon annonce » (/recruiter/offres/<id>) : diffusion et description à gauche ; suivi, informations clés et origine à
 * droite dès 1024 px.
 */
export function JobDetailSkeleton() {
  return (
    <SkeletonRegion label="Chargement de l’offre…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <JobHeroSkeleton step={0} actions={['w-28']} />
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] min-[90rem]:grid-cols-[minmax(0,1fr)_400px] items-start`}>
        <div className="flex flex-col gap-5">
        <div className="rounded-[20px] p-5 sm:p-6" style={card}>
          <Skeleton className="h-5 w-64 max-w-full mb-3" />
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 py-3" style={{ borderTop: '1px solid var(--color-border)' }}>
              <Skeleton className="h-7 w-7 rounded-full" />
              <div className="flex-1 space-y-1.5"><Skeleton className="h-3.5 w-28" /><Skeleton className="h-3 w-56 max-w-full" /></div>
              <Skeleton className="h-3.5 w-24" />
            </div>
          ))}
        </div>
        <div className="rounded-[20px] p-5 sm:p-6 space-y-6" style={card}>
          {[3, 4, 3].map((lines, i) => (
            <div key={i} className="space-y-2.5">
              <Skeleton className="h-5 w-40" />
              {Array.from({ length: lines }, (_, j) => <Skeleton key={j} className={`h-3.5 ${j === lines - 1 ? 'w-3/5' : 'w-full'}`} />)}
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-5" style={{ borderTop: '1px solid var(--color-border)' }}>
            {['w-16', 'w-28', 'w-36', 'w-12', 'w-14', 'w-16'].map((width, i) => <Skeleton key={i} className={`h-7 ${width} rounded-lg`} />)}
          </div>
        </div>
        </div>
        <div className="flex flex-col gap-4">
          <div className="rounded-[20px] p-5 sm:p-6 space-y-3" style={card}>
            <Skeleton className="h-3 w-28" />
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
            </div>
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-3.5 flex-1" />
                <Skeleton className="h-1.5 w-24 rounded-full" />
                <Skeleton className="h-3.5 w-5" />
              </div>
            ))}
          </div>
          <div className="rounded-[20px] p-5 sm:p-6 space-y-2.5" style={card}>
            <Skeleton className="h-3 w-32" />
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex gap-6">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3.5 flex-1" />
              </div>
            ))}
          </div>
          <div className="rounded-[20px] p-5 sm:p-6 space-y-2.5" style={card}>
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

/**
 * Étape « CV format cabinet » d'une offre (2026-12-15) : bandeau, candidat retenu et ses deux CV, client, candidats envoyés au client (tableau) et, dès
 * 1024 px, la synthèse et la réponse du candidat choisi à droite.
 */
export function ClientResponseSkeleton() {
  return (
    <SkeletonRegion label="Chargement de la réponse client…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <JobHeroSkeleton step={4} actions={['w-60']} />
      <div className={`${PAGE_WIDTH} py-6 flex flex-col gap-4`}>
      <div className="rounded-[20px] p-5 sm:p-6 grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-start" style={card}>
        <div className="flex items-center gap-3.5">
          <Skeleton className="w-12 h-12 shrink-0 rounded-full" />
          <div className="space-y-2 flex-1"><Skeleton className="h-3 w-40" /><Skeleton className="h-5 w-48 max-w-full" /></div>
          <Skeleton className="h-6 w-16" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-4 w-72 max-w-full" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-10 w-52 rounded-[10px]" />
        </div>
      </div>
      {/* Client de l'offre (2026-11-17) : société, contact, e-mail, puis « Écrire au client » et « Modifier ». */}
      <div className="rounded-[20px] px-5 sm:px-6 py-4 flex items-center justify-between gap-3 flex-wrap" style={card}>
        <div className="space-y-2"><Skeleton className="h-3 w-32" /><Skeleton className="h-4 w-72 max-w-full" /></div>
        <div className="flex gap-2"><Skeleton className="h-10 w-36 rounded-[10px]" /><Skeleton className="h-10 w-28 rounded-[10px]" /></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] min-[90rem]:grid-cols-[minmax(0,1fr)_440px] items-start">
        <div className="rounded-[20px] overflow-hidden" style={card}>
          <div className="px-5 sm:px-6 py-4 flex items-center gap-2.5">
            <Skeleton className="h-5 w-56" />
            <Skeleton className="h-5 w-8 rounded-full" />
          </div>
          {/* Candidat, envoyé le (dès 640 px), réponse, commentaire (dès 768 px). */}
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="px-5 sm:px-6 py-3 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_120px_auto] md:grid-cols-[minmax(0,1fr)_120px_140px_minmax(0,1fr)] gap-4 items-center" style={{ borderTop: '1px solid var(--color-border)' }}>
              <div className="space-y-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-44 max-w-full" />
              </div>
              <Skeleton className="hidden sm:block h-3.5 w-20" />
              <Skeleton className="h-6 w-28 rounded-full" />
              <Skeleton className="hidden md:block h-3.5 w-4/5" />
            </div>
          ))}
        </div>
        <div className="rounded-[20px] p-5 space-y-4" style={card}>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-6 w-24 rounded-full" />
          </div>
          <Skeleton className="h-3 w-44" />
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="space-y-2 pl-3" style={{ borderLeft: '2px solid var(--color-border)' }}>
              <Skeleton className="h-3 w-40" />
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-4/5" />
            </div>
          ))}
          <Skeleton className="h-3 w-52" />
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-10 rounded-[10px]" />)}
          </div>
          <Skeleton className="h-10 w-full rounded-[10px]" />
        </div>
      </div>
      </div>
    </SkeletonRegion>
  )
}

/** Rapport du recrutement (2026-12-15) : titre, quatre chiffres, les cinq étapes. */
export function RecruitmentReportSkeleton() {
  return (
    <SkeletonRegion label="Chargement du rapport…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className={`${PAGE_WIDTH} pt-5 pb-14 flex flex-col gap-5`}>
        <Skeleton className="h-3 w-40" />
        <div className="flex items-start justify-between gap-x-6 gap-y-3 flex-wrap">
          <div className="space-y-2 flex-1 basis-80"><Skeleton className="h-3 w-44" /><Skeleton className="h-8 w-80 max-w-full" /><Skeleton className="h-3.5 w-64" /><Skeleton className="h-3.5 w-80 max-w-full" /></div>
          <Skeleton className="h-9 w-36 rounded-xl" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 rounded-[20px]" style={card}>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="px-4 sm:px-5 py-4 space-y-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-7 w-16" /><Skeleton className="h-3.5 w-28" /></div>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex gap-3.5 rounded-[20px] px-4 sm:px-5 py-4" style={card}>
              <Skeleton className="w-7.5 h-7.5 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2.5"><Skeleton className="h-4 w-44" /><Skeleton className="h-3.5 w-4/5" /><Skeleton className="h-3.5 w-3/5" /></div>
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** Fiches candidats pour le client (2026-11-17) : consigne d'impression, puis une fiche par candidat (en-tête, initiales et score, rubriques). */
export function ClientSynthesisSkeleton() {
  return (
    <SkeletonRegion label="Chargement des fiches…" style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className={`${PAGE_WIDTH} py-8`}>
        <div className="flex items-center justify-between gap-4 mb-6">
          <div className="space-y-2 min-w-0 flex-1">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
          <Skeleton className="h-10 w-36 rounded-xl" />
        </div>
        <div className="rounded-2xl p-6 sm:p-8" style={card}>
          <div className="flex items-start justify-between gap-4 pb-4">
            <div className="space-y-2 flex-1"><Skeleton className="h-3 w-36" /><Skeleton className="h-4 w-1/2" /></div>
            <Skeleton className="h-8 w-20" />
          </div>
          <div className="flex items-start justify-between gap-4 pt-5">
            <div className="space-y-2 flex-1"><Skeleton className="h-8 w-24" /><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3.5 w-1/3" /></div>
            <Skeleton className="h-16 w-24 rounded-xl" />
          </div>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="pt-4 mt-4 space-y-2" style={{ borderTop: '1px solid var(--color-border)' }}>
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-4/5" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** CV Thèque · Statistiques (2026-11-18) : bandeau, ligne de contexte, 4 chiffres clés, fraîcheur et tendances, cartes de barres. */
export function CvStatsSkeleton() {
  return (
    <SkeletonRegion label="Chargement des statistiques…" className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-background)' }}>
      <div className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <Skeleton className="h-5 w-5 rounded-md" />
        <Skeleton className="h-5 w-56" />
        <span className="flex-1" />
        <Skeleton className="h-11 w-60 rounded-xl" />
      </div>
      <div className={`${PAGE_WIDTH} py-6 flex flex-col gap-5`}>
        <Skeleton className="h-3.5 w-2/3" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="rounded-2xl px-4 py-3.5 space-y-2" style={card}>
              <Skeleton className="h-3 w-24" /><Skeleton className="h-6 w-20" /><Skeleton className="h-2.5 w-32" />
            </div>
          ))}
        </div>
        {/* Fraîcheur et tendances : colonnes des dépôts par mois, puis deux listes. */}
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3 items-start">
          <div className="rounded-2xl p-4 sm:p-5 space-y-3" style={card}>
            <Skeleton className="h-4 w-40" />
            <div className="flex items-end gap-0.5 h-32">
              {[30, 45, 20, 60, 80, 55, 70, 40, 90, 65, 50, 35].map((h, i) => <Skeleton key={i} className="flex-1 rounded-sm" style={{ height: `${h}%` }} />)}
            </div>
            <Skeleton className="h-3 w-48" />
          </div>
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="rounded-2xl p-4 sm:p-5 space-y-3" style={card}>
              <Skeleton className="h-4 w-40" />
              {Array.from({ length: 4 }, (_, j) => <Skeleton key={j} className="h-3 w-full" />)}
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3 items-start">
          {/* « Métiers en détail » (2026-11-19) : arbre sur deux colonnes, une famille ouverte sur ses métiers. */}
          <div className="rounded-2xl p-4 sm:p-5 space-y-3 lg:col-span-2" style={card}>
            <Skeleton className="h-4 w-40" />
            {[0, 1, 1, 1, 0, 0].map((level, j) => (
              <div key={j} className="space-y-1.5" style={{ paddingLeft: level ? 20 : 0 }}><Skeleton className="h-3 w-full" /><Skeleton className="h-1.5 rounded-sm" style={{ width: `${90 - j * 12}%` }} /></div>
            ))}
          </div>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="rounded-2xl p-4 sm:p-5 space-y-3" style={card}>
              <Skeleton className="h-4 w-40" />
              {Array.from({ length: 5 }, (_, j) => (
                <div key={j} className="space-y-1.5"><Skeleton className="h-3 w-full" /><Skeleton className="h-1.5 rounded-sm" style={{ width: `${90 - j * 15}%` }} /></div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** Profils d'un nombre des statistiques des CV (2026-11-19) : bandeau, ligne de contexte, cartes de profils. */
export function CvStatProfilesSkeleton() {
  return (
    <SkeletonRegion label="Chargement des profils…" className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-background)' }}>
      <div className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <Skeleton className="h-5 w-5 rounded-md" />
        <div className="space-y-1.5"><Skeleton className="h-5 w-56" /><Skeleton className="h-3 w-40" /></div>
      </div>
      <div className={`${PAGE_WIDTH} py-6 flex flex-col gap-3`}>
        <Skeleton className="h-3.5 w-1/2 mb-1" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row gap-3 sm:gap-6" style={card}>
            <div className="flex-1 space-y-2"><Skeleton className="h-4 w-48" /><Skeleton className="h-3.5 w-64" /><Skeleton className="h-3 w-full" /></div>
            <div className="sm:w-64 space-y-2"><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3.5 w-32" /><Skeleton className="h-9 w-full rounded-lg" /></div>
          </div>
        ))}
      </div>
    </SkeletonRegion>
  )
}

/**
 * CV Thèque (refonte du 2026-11-13) : ligne de titre, barre de recherche, filtres à gauche dès 1024 px, profils à droite.
 */
export function CvthequeSkeleton() {
  return (
    <SkeletonRegion label="Chargement de la CV Thèque">
      <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
        <div className="flex items-center gap-3 h-16 px-4 sm:px-6" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <Skeleton className="h-5 w-5 rounded" />
          <Skeleton className="h-5 w-32" />
          <span className="flex-1" />
          <Skeleton className="h-9 w-44 rounded-xl" />
        </div>
        <div className="lg:grid lg:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="hidden lg:block px-5 py-5 space-y-6" style={{ borderRight: '1px solid var(--color-border)' }}>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-9 w-full rounded-lg" />
              </div>
            ))}
          </div>
          <div>
            <div className="px-4 sm:px-6 py-4"><Skeleton className="h-11 w-full rounded-xl" /></div>
            <div className="px-4 sm:px-6 py-5 space-y-4">
              <Skeleton className="h-4 w-56" />
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="rounded-3xl p-6 flex gap-4" style={card}>
                  <Skeleton className="w-14 h-14 shrink-0" style={{ borderRadius: '9999px' }} />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-64" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

// ── Pages du bas du menu : Utilisateurs, Abonnement, Facturation, Organisation (ADR 0033, 0092) ─────────────────────────────────────
// Même structure que les pages : ligne de titre, puis le contenu centré (deux cartes côte à côte dès 1024 px pour
// l'abonnement et l'organisation). À changer avec elles.

const line = '1px solid var(--color-border)'

/** Ligne de titre des pages de compte : icône, titre, bouton à droite (« Inviter un utilisateur »). */
function AccountHeaderSkeleton({ action }: { action?: boolean }) {
  return (
    <div className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ borderBottom: line }}>
      <Skeleton className="h-5 w-5 rounded shrink-0" />
      <Skeleton className="h-5 w-32" />
      <span className="flex-1" />
      {action && <Skeleton className="h-10 w-44 rounded-xl" />}
    </div>
  )
}

const accountPage = { minHeight: 'calc(100vh - 68px)', background: 'var(--color-surface)' }

export function UsersSkeleton() {
  return (
    <SkeletonRegion label="Chargement des utilisateurs" style={accountPage}>
      <AccountHeaderSkeleton action />
      <div className={`${PAGE_WIDTH} py-6 space-y-5`}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="rounded-2xl p-4 flex items-center gap-3" style={card}>
              <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
              <div className="flex-1 min-w-0 space-y-2">
                <Skeleton className="h-5 w-8" />
                <Skeleton className="h-3 w-32 max-w-full" />
              </div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl overflow-hidden" style={card}>
          <div className="flex items-center gap-2 flex-wrap px-4 py-3" style={{ borderBottom: line }}>
            <Skeleton className="h-10 flex-1 min-w-[14rem] rounded-lg" />
            <Skeleton className="h-9 w-72 max-w-full rounded-lg" />
            <Skeleton className="h-10 w-36 rounded-lg" />
          </div>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 flex-wrap px-4 py-3.5" style={i > 0 ? { borderTop: line } : undefined}>
              {/* Cercle forcé en style : la classe rounded-md de Skeleton l'emporte sur rounded-full. */}
              <Skeleton className="w-9 h-9 shrink-0" style={{ borderRadius: '9999px' }} />
              <div className="flex-1 min-w-[10rem] space-y-1.5">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-48 max-w-full" />
              </div>
              <Skeleton className="h-7 w-28 rounded-lg" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="hidden md:block h-8 w-56 rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

export function SubscriptionSkeleton() {
  return (
    <SkeletonRegion label="Chargement de l’abonnement" style={accountPage}>
      <AccountHeaderSkeleton />
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-2 items-start`}>
        <div className="rounded-2xl p-5 sm:p-6 space-y-5" style={card}>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-4 w-28" />
            </div>
            <Skeleton className="h-7 w-24 rounded-full" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {Array.from({ length: 2 }, (_, i) => (
              <div key={i} className="space-y-1.5"><Skeleton className="h-3 w-20" /><Skeleton className="h-4 w-40 max-w-full" /></div>
            ))}
          </div>
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
        <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-10 w-60 max-w-full rounded-lg" />
        </div>
        <div className="rounded-2xl p-5 sm:p-6 space-y-5 lg:col-span-2" style={card}>
          <div className="space-y-2"><Skeleton className="h-5 w-24" /><Skeleton className="h-4 w-full max-w-xl" /></div>
          <div className="grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map(i => (
              <div key={i} className="rounded-xl p-4 space-y-3" style={{ border: line }}>
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-7 w-28" />
                {[0, 1, 2, 3].map(k => <Skeleton key={k} className="h-3.5 w-full" />)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  )
}

export function BillingSkeleton() {
  return (
    <SkeletonRegion label="Chargement de la facturation" style={accountPage}>
      <AccountHeaderSkeleton />
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start`}>
        <div className="grid gap-5">
          <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-10 w-40 rounded-lg" />
          </div>
          <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
            <Skeleton className="h-5 w-24" />
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-12 w-full rounded-lg" />)}
          </div>
        </div>
        <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
          <Skeleton className="h-5 w-52 max-w-full" />
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="space-y-1.5"><Skeleton className="h-3 w-28" /><Skeleton className="h-10 w-full rounded-lg" /></div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

export function OrganisationSkeleton() {
  return (
    <SkeletonRegion label="Chargement de l’organisation" style={accountPage}>
      <AccountHeaderSkeleton />
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-2 items-start`}>
        <div className="rounded-2xl p-5 sm:p-6" style={card}>
          <div className="flex items-center gap-4 mb-5">
            <Skeleton className="w-14 h-14 rounded-xl shrink-0" />
            <div className="flex-1 min-w-0 space-y-2">
              <Skeleton className="h-6 w-48 max-w-full" />
              <Skeleton className="h-4 w-56 max-w-full" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="space-y-1.5"><Skeleton className="h-3 w-20" /><Skeleton className="h-4 w-32 max-w-full" /></div>
            ))}
          </div>
        </div>
        <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
          <div className="space-y-2">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-3 w-full" />
          </div>
          <div className="space-y-1.5"><Skeleton className="h-3 w-40" /><Skeleton className="h-10 w-full rounded-lg" /></div>
          <div className="flex items-center gap-3">
            <Skeleton className="w-14 h-14 rounded-xl shrink-0" />
            <Skeleton className="h-9 w-36 rounded-lg" />
          </div>
          <Skeleton className="h-10 w-32 rounded-lg" />
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** /recruiter/profil : informations personnelles et mot de passe, deux cartes de formulaire. À changer avec la page. */
export function ProfileSkeleton() {
  const field = (key: number) => <div key={key} className="space-y-1.5"><Skeleton className="h-3 w-28" /><Skeleton className="h-10 w-full rounded-lg" /></div>
  const title = (
    <div className="space-y-2">
      <Skeleton className="h-5 w-48 max-w-full" />
      <Skeleton className="h-3 w-full" />
    </div>
  )
  return (
    <SkeletonRegion label="Chargement de votre profil" style={accountPage}>
      <AccountHeaderSkeleton />
      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-2 items-start`}>
        <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
          {title}
          <div className="grid gap-4 sm:grid-cols-2">{[0, 1].map(field)}</div>
          <div className="space-y-1.5"><Skeleton className="h-3 w-28" /><Skeleton className="h-4 w-52 max-w-full" /></div>
          {field(2)}
          <Skeleton className="h-10 w-32 rounded-lg" />
        </div>
        <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={card}>
          {title}
          {[0, 1, 2].map(field)}
          <Skeleton className="h-10 w-48 rounded-lg" />
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** /recruiter/alertes (ADR 0044) : réglage des e-mails puis la liste des alertes. À changer avec la page. */
export function AlertsSkeleton() {
  return (
    <SkeletonRegion label="Chargement des alertes" style={accountPage}>
      <AccountHeaderSkeleton />
      <div className={`${PAGE_WIDTH} py-6 space-y-5`}>
        <div className="rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4" style={card}>
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-48 max-w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
          <Skeleton className="h-6 w-40 rounded-full" />
        </div>
        <Skeleton className="h-5 w-40" />
        <div className="rounded-2xl" style={card}>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-4" style={i > 0 ? { borderTop: line } : undefined}>
              <Skeleton className="h-4 w-20 shrink-0" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-12 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** Accueil de MBC Search : onglets, salutation, carte du besoin et de ses critères, recherches précédentes. */
export function MbcSearchSkeleton() {
  return (
    <SkeletonRegion className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
      <div className={`${PAGE_WIDTH} pt-3 md:pt-5 pb-14`}>
        <div className="flex items-center justify-between gap-4 h-10">
          <div className="flex gap-6"><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-20" /></div>
          <Skeleton className="h-4 w-20 md:w-72" />
        </div>
        <Skeleton className="h-16 sm:h-8 md:h-10 w-72 sm:w-[28rem] max-w-full mt-3 md:mt-5 mb-4 md:mb-5" />
        <div className="grid rounded-2xl overflow-hidden min-[77.5rem]:grid-cols-[minmax(0,1fr)_20.5rem] min-[93.75rem]:grid-cols-[minmax(0,1fr)_23.75rem]" style={card}>
          <div className="@container flex flex-col min-w-0 min-h-64 min-[77.5rem]:min-h-[22.5rem]">
            <div className="flex-1 px-4 md:px-6 pt-4 md:pt-6 min-h-36"><Skeleton className="h-5 w-80 max-w-full" /></div>
            <div className="px-4 md:px-6 pb-4 space-y-3">
              <Skeleton className="h-3.5 w-40" />
              {['w-96', 'w-80', 'w-80'].map((w, i) => <Skeleton key={i} className={`h-10 md:h-3.5 ${w} max-w-full`} />)}
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3.5 px-4 md:px-6 py-3.5" style={{ borderTop: '1px solid var(--color-border)' }}>
              <Skeleton className="h-10 w-full md:w-72 rounded-lg" />
              <Skeleton className="h-16 md:h-4 @min-[49.75rem]:@max-[59.5rem]:h-14 w-72 @min-[49.75rem]:@max-[59.5rem]:w-44 max-w-full" />
              <Skeleton className="h-12 w-full md:w-52 md:ml-auto rounded-lg" />
            </div>
          </div>
          <div className="px-4 md:px-6 pt-4 pb-2 border-t min-[77.5rem]:border-t-0 min-[77.5rem]:border-l" style={{ background: 'var(--color-background)', borderColor: 'var(--color-border)' }}>
            <div className="min-h-10 mb-1.5 space-y-2"><Skeleton className="h-4 w-20" /><Skeleton className="h-3 w-56" /></div>
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 min-h-14" style={i > 0 ? { borderTop: '1px solid var(--color-border)' } : undefined}>
                <Skeleton className="h-5 w-5 rounded shrink-0" />
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3.5 w-14 ml-auto" />
              </div>
            ))}
          </div>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 mb-3"><Skeleton className="h-5 w-52" /><Skeleton className="h-4 w-72 max-w-full" /></div>
        <Skeleton className="hidden lg:block h-3.5 w-20 my-3" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 h-28 lg:h-[3.25rem]" style={{ borderTop: '1px solid var(--color-border)' }}>
            <Skeleton className="h-5 w-5 rounded shrink-0" />
            <Skeleton className="h-4 w-40 lg:w-64" />
            <Skeleton className="hidden lg:block h-4 flex-1 max-w-sm" />
            <Skeleton className="h-9 w-28 rounded-lg ml-auto" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  )
}
