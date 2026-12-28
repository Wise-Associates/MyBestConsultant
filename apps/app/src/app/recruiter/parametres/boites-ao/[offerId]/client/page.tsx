import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { Banner } from '@/components/ao/ao-banner'
import { AoClientDossier } from '@/components/ao/ao-client-dossier'
import { loadClientEmailSetup } from '@/lib/ao/client-email-setup'
import { isClientLookupConfigured } from '@/lib/ao/client-lookup/service'
import { filtersFromSearchParams, listSizeFromSearchParams, listToSearchParams } from '@/lib/ao/filters'
import { loadAoOfferRow, searchParamsOf } from '@/lib/ao/platform-view'
import { viewerCanUseAoOffer } from '@/lib/offer-viewer'

// Dossier complet du client d'un appel d'offres (ADR 0089) : raison de l'AO, points de douleur, contacts, histoire, groupe et projets. Page
// ouverte aux organisations à qui l'admin a ouvert la prospection (« Fiche client AO ») ; ailleurs, elle n'existe pas. La
// recherche, payante, ne part que du navigateur, par la route du dossier, qui refait ces contrôles.

/** Barre de navigation fixe de l'espace recruteur (comme la page de l'offre). */
const RECRUITER_NAVBAR_HEIGHT = 68

export default async function RecruiterAoClientDossierPage({ params, searchParams }: {
  params: Promise<{ offerId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')
  const { offerId } = await params
  // Filtres de la liste gardés pour le retour à l'offre.
  const sp = searchParamsOf(await searchParams)
  const query = listToSearchParams(filtersFromSearchParams(sp), listSizeFromSearchParams(sp)).toString()
  const offerHref = `/recruiter/parametres/boites-ao/${encodeURIComponent(offerId)}${query ? `?${query}` : ''}`
  const loaded = await Promise.all([
    loadAoOfferRow(user.tenantId, offerId), loadClientEmailSetup(user.userId, user.tenantId), viewerCanUseAoOffer(user, offerId),
  ]).catch((err: unknown) => {
    console.error('AO: dossier du client illisible', user.tenantId, offerId, err instanceof Error ? err.message : err)
    return null
  })
  if (!loaded) {
    return (
      <div className="admin-light min-h-full p-8 space-y-4">
        <Banner tone="error" text="Impossible de charger ce dossier pour le moment : rechargez la page dans quelques instants." />
        <Link href={offerHref} className="text-sm underline" style={{ color: 'var(--admin-fg-muted)' }}>Retour à l’appel d’offres</Link>
      </div>
    )
  }
  const [row, setup, allowed] = loaded
  if (!row || !setup || !allowed || !isClientLookupConfigured()) notFound()
  return (
    <div className="admin-light min-h-full px-4 sm:px-8 pb-8">
      <div className="mx-auto max-w-[1920px]">
        <AoClientDossier offer={{ id: row.$id, title: row.title, client: row.companyName }} api={setup.api} proposal={{ ...setup, offerId: row.$id }}
          offerHref={offerHref} stickyTop={RECRUITER_NAVBAR_HEIGHT} />
      </div>
    </div>
  )
}
