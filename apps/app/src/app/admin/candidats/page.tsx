import { requireAdmin } from '@mbc/core/appwrite/auth'
import type { AoPageView } from '@/lib/ao/dashboard-types'
import { filtersFromSearchParams, listSizeFromSearchParams } from '@/lib/ao/filters'
import { emptyAoView, loadPlatformAoView, searchParamsOf } from '@/lib/ao/platform-view'
import type { TrackingStep } from '@/lib/ao/tracking'
import { loadAoTracking } from '@/lib/ao/tracking-store'
import { scraperSessionAlerts } from '@/lib/veille/scraper-status'
import { isScraperStatusStorageConfigured, listScraperStatuses } from '@/lib/veille/scraper-status-store'
import { AoOffersDashboard, type MailboxIssue } from '@/components/ao/ao-offers-dashboard'
import { addAoOfferComment, deleteAoOffer, deleteAoOfferComment, deleteAoOffers, listAoOfferComments, retryAoEmail } from './actions'

// « Réessayer » (Server Action de cette page) traite un e-mail tout de suite (150 s au plus). La publication se fait sur la
// page de l'offre (./[offerId]).
// « Synchroniser maintenant » passe par /api/admin/candidats/sync, enchaîné par AoSyncProvider (layout admin).
export const maxDuration = 300

/**
 * Bandeaux « session expirée » des sites du scraper d'appels d'offres (Partenaire GC, ADR 0048). Ne rejette jamais :
 * une lecture impossible devient un bandeau, et les offres restent affichées.
 */
async function loadSessionAlerts(): Promise<string[]> {
  if (!isScraperStatusStorageConfigured()) return []
  try {
    return scraperSessionAlerts(await listScraperStatuses())
  } catch (err) {
    console.error('AO Offers: état des sessions du scraper illisible', err instanceof Error ? err.message : err)
    return ['État de la session Partenaire GC du scraper indisponible pour le moment : la lecture en cause est dans les journaux du serveur (« état des sessions du scraper illisible »).']
  }
}

// Filtres dans l'adresse : la liste est filtrée par le serveur. Chaque offre a sa page (./[offerId]).
export default async function AdminAoOffersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin()
  const sp = searchParamsOf(await searchParams)
  const filters = filtersFromSearchParams(sp)
  const size = listSizeFromSearchParams(sp)
  // Lu en même temps que les offres.
  const sessionAlertsLoad = loadSessionAlerts()
  let view: AoPageView = emptyAoView()
  let inboxConfigured = false
  let mailboxIssues: MailboxIssue[] = []
  let loadError = ''
  try {
    const { sources, ...pageView } = await loadPlatformAoView(filters, size)
    view = pageView
    const enabled = sources.filter(s => s.enabled)
    inboxConfigured = enabled.length > 0
    mailboxIssues = enabled.filter(s => s.lastError).map(s => ({ label: s.label, error: s.lastError, at: s.lastSyncAt }))
  } catch (err) {
    console.error('AO Offers: chargement impossible', err instanceof Error ? err.message : err)
    loadError = 'Impossible de charger les offres AO. Vérifiez que les collections AO existent (npm run ao:setup, npm run schema:push), que APPWRITE_COLLECTION_AO_EMAILS / _AO_OFFERS / _AO_SOURCES / _AO_OFFER_DETAILS / _AO_OFFER_INDEX sont définies et que l’index de la liste est rempli (npm run ao:index).'
  }
  // Suivi des offres publiées (offre en ligne, LinkedIn, sourcing) : lu à part, son échec n'empêche pas d'afficher les offres.
  let tracking: Record<string, TrackingStep[]> = {}
  let trackingError = ''
  try {
    tracking = await loadAoTracking(view.rows)
  } catch (err) {
    console.error('AO Offers: suivi des publications illisible', err instanceof Error ? err.message : err)
    trackingError = 'Suivi des publications indisponible (offre en ligne, LinkedIn, sourcing) : la lecture en cause est dans les journaux du serveur (« suivi des publications illisible »). Si l’erreur persiste, vérifiez APPWRITE_COLLECTION_SOCIAL_POSTS et APPWRITE_COLLECTION_JOB_MATCHES.'
  }
  const sessionAlerts = await sessionAlertsLoad
  return (
    <AoOffersDashboard
      titleInAdminBar
      view={view}
      filters={filters}
      inboxConfigured={inboxConfigured}
      mailboxIssues={mailboxIssues}
      sessionAlerts={sessionAlerts}
      loadError={loadError}
      tracking={tracking}
      trackingError={trackingError}
      actions={{
        retryEmail: retryAoEmail, deleteOffer: deleteAoOffer, deleteOffers: deleteAoOffers,
        listComments: listAoOfferComments, addComment: addAoOfferComment, deleteComment: deleteAoOfferComment,
      }}
      paths={{
        list: '/admin/candidats',
        statistics: '/admin/candidats/statistiques',
        mailboxes: '/admin/candidats/boites',
        exportApi: '/api/admin/candidats/export',
        listApi: '/api/admin/candidats/liste',
        expiredApi: '/api/admin/candidats/echues',
        originalApi: '/api/admin/candidats/original',
        jobs: '/admin/jobs',
      }}
      copy={{
        title: 'Candidats',
        scope: 'de la plateforme',
      }}
    />
  )
}
