import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import type { AoOfferNeighbours } from '@/lib/ao/dashboard-types'
import { filtersFromSearchParams, listSizeFromSearchParams, listToSearchParams, type AoOfferRow } from '@/lib/ao/filters'
import { isClientLookupConfigured } from '@/lib/ao/client-lookup/service'
import { isEmailSenderConfigured, readEmailSender } from '@/lib/ao/email-sender'
import { loadAoNeighbours, loadAoOfferRow, searchParamsOf } from '@/lib/ao/platform-view'
import type { TrackingStep } from '@/lib/ao/tracking'
import { loadAoTracking } from '@/lib/ao/tracking-store'
import { loadOfferPresentation } from '@/lib/ao/offer-presentation'
import type { OfferPresentation } from '@/lib/ao/offer-rubrics'
import { Banner } from '@/components/ao/ao-banner'
import { AoOfferPage } from '@/components/ao/ao-offer-page'
import { AoAssignee } from '@/components/ao/ao-assignee'
import { getAoAssignee, listTenantRecruiters, recruiterOptions, type RecruiterOption } from '@/lib/recruiter-assignment'
import { viewerCanUseAoOffer } from '@/lib/offer-viewer'
import {
  assignRecruiterAoOffer, recruiterAoOfferSourcing, reviseRecruiterAoCriteria, saveRecruiterAoCriteria, setRecruiterAoOfferStatus, stopRecruiterAoPublicationTasks,
  suggestRecruiterAoTitles,
} from '../actions'

// Page d'un appel d'offres de l'organisation du recruteur : détail, préparation et publication, sourcing, et offres
// précédente et suivante de la liste filtrée (filtres de la liste gardés dans l'adresse). Offres des boîtes de son
// organisation seulement (organisation de la session). « Publier » répond tout de suite, la diffusion et le sourcing
// continuent après la réponse (after()) dans ce délai.
export const maxDuration = 300

/** Barre de navigation fixe de l'espace recruteur (site-navbar-client.tsx) : la barre du haut de l'offre se colle dessous. */
const RECRUITER_NAVBAR_HEIGHT = 68

export default async function RecruiterAoOfferPage({ params, searchParams }: {
  params: Promise<{ offerId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')
  const { offerId } = await params
  const sp = searchParamsOf(await searchParams)
  const filters = filtersFromSearchParams(sp)
  // Filtres et offres affichées (`nb`) de la liste : « Retour à la liste », précédente et suivante les gardent.
  const query = listToSearchParams(filters, listSizeFromSearchParams(sp)).toString()
  let row: AoOfferRow | null = null
  let neighbours: AoOfferNeighbours = { previous: null, next: null, position: null, total: 0 }
  try {
    [row, neighbours] = await Promise.all([loadAoOfferRow(user.tenantId, offerId), loadAoNeighbours(user.tenantId, filters, offerId)])
  } catch (err) {
    console.error('AO: offre de l\'organisation illisible', user.tenantId, offerId, err instanceof Error ? err.message : err)
    return (
      <div className="admin-light min-h-full p-8 space-y-4">
        <Banner tone="error" text="Impossible de charger cet appel d’offres pour le moment : rechargez la page dans quelques instants." />
        <Link href={`/recruiter/parametres/boites-ao${query ? `?${query}` : ''}`} className="text-sm underline" style={{ color: 'var(--admin-fg-muted)' }}>Retour à la liste</Link>
      </div>
    )
  }
  // Offre d'une autre organisation ou supprimée : introuvable, comme si elle n'existait pas.
  if (!row) notFound()
  // Suivi de l'offre publiée : lu à part, son échec n'empêche pas d'afficher l'offre.
  let tracking: TrackingStep[] | undefined
  let trackingError = ''
  try {
    tracking = (await loadAoTracking([row]))[row.$id]
  } catch (err) {
    console.error('AO: suivi de la publication de l\'organisation illisible', user.tenantId, offerId, err instanceof Error ? err.message : err)
    trackingError = 'Suivi de la publication indisponible (offre en ligne, LinkedIn, sourcing) : rechargez la page dans quelques instants.'
  }
  // Recruteur affecté : lu à part, son échec n'empêche pas d'afficher l'offre (le bloc est alors masqué). Masqué aussi
  // pour un membre sur l'offre publiée d'un collègue (ADR 0043 : l'action le refuse).
  let assignment: { recruiters: RecruiterOption[]; assigneeId: string } | null = null
  try {
    const [recruiters, assigneeId, allowed] = await Promise.all([listTenantRecruiters(user.tenantId), getAoAssignee(row.$id), viewerCanUseAoOffer(user, row.$id)])
    if (allowed) assignment = { recruiters: recruiterOptions(recruiters), assigneeId }
  } catch (err) {
    console.error('AO: recruteur affecté illisible', user.tenantId, offerId, err instanceof Error ? err.message : err)
  }
  // Fiche du client chez Apollo et e-mail proposé : ouverts par l'admin à l'organisation (ADR 0080). Lu à part, son échec
  // n'empêche pas d'afficher l'offre (les deux sont alors masqués ; la route de la fiche refait ce contrôle).
  let clientLookup = false
  try {
    clientLookup = (await readTenantDetails(user.tenantId)).aoClientLookup
  } catch (err) {
    console.error('AO: réglages de l\'organisation illisibles, fiche du client masquée', user.tenantId, err instanceof Error ? err.message : err)
  }
  // Boîte d'envoi du recruteur (e-mail au client envoyé depuis MBC) : illisible, la fenêtre propose IONOS seulement.
  let mailbox: string | null = null
  if (clientLookup && isEmailSenderConfigured()) {
    try {
      mailbox = (await readEmailSender(user.userId, user.tenantId))?.address ?? null
    } catch (err) {
      console.error('AO: boîte d\'envoi du recruteur illisible, envoi depuis MBC masqué', user.tenantId, err instanceof Error ? err.message : err)
    }
  }
  // Rubrique 1 (ADR 0083) : présentation de l'organisation (marque employeur), au nom de laquelle elle publie.
  let presentation: OfferPresentation | null = null
  try {
    presentation = await loadOfferPresentation(user.tenantId)
  } catch (err) {
    console.error('AO: présentation de l\'organisation illisible', user.tenantId, err instanceof Error ? err.message : err)
  }
  const assignOffer = assignRecruiterAoOffer.bind(null, row.$id)
  return (
    <AoOfferPage
      presentation={presentation}
      assignment={assignment && (
        <AoAssignee recruiters={assignment.recruiters} assigneeId={assignment.assigneeId}
          published={row.status === 'published'} assign={assignOffer} />
      )}
      row={row}
      tracking={tracking}
      trackingError={trackingError}
      neighbours={neighbours}
      query={query}
      actions={{
        setStatus: setRecruiterAoOfferStatus, sourcing: recruiterAoOfferSourcing, stopTasks: stopRecruiterAoPublicationTasks,
        saveCriteria: saveRecruiterAoCriteria, reviseCriteria: reviseRecruiterAoCriteria, suggestTitles: suggestRecruiterAoTitles,
      }}
      paths={{
        list: '/recruiter/parametres/boites-ao', originalApi: '/api/recruiter/ao/original', jobs: '/recruiter/annonces',
        clientApi: clientLookup && isClientLookupConfigured() ? '/api/recruiter/ao/client' : undefined,
      }}
      copy={{
        title: 'Appels d’offres',
        publishNote: 'Comme pour vos autres offres, la publication déclenche la diffusion sur les réseaux et le sourcing automatiques s’ils sont activés.',
        // ?offre=<id> : le tableau de bord fait défiler « Mes offres » jusqu'à cette offre (jobs-list-client.tsx).
        social: { href: '/recruiter/dashboard', label: 'Republier depuis le tableau de bord', jobParam: 'offre' },
      }}
      clientEmail={clientLookup ? { api: '/api/recruiter/ao/client', mailbox, settingsHref: isEmailSenderConfigured() ? '/recruiter/profil#envoi-ao' : null } : undefined}
      stickyTop={RECRUITER_NAVBAR_HEIGHT}
    />
  )
}
