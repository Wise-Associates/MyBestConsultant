'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { startNavigationProgress } from '@mbc/ui/shared/navigation-progress'
import type { ClientEmailSetup } from './client-email'
import type { AoDashboardActions, AoDashboardCopy, AoDashboardPaths, AoOfferNeighbours } from '@/lib/ao/dashboard-types'
import type { AoOfferRow } from '@/lib/ao/filters'
import type { OfferPresentation, TermKey } from '@/lib/ao/offer-rubrics'
import { trackingSteps, type TrackingStep } from '@/lib/ao/tracking'
import { secondaryButton } from '@/app/admin/candidats/labels'
import { Banner } from './ao-banner'
import { AoOfferDetail } from './ao-offer-detail'
import { useAoPublications } from './offer-publications'

// Page d'une offre AO (/admin/candidats/<id>, /recruiter/parametres/boites-ao/<id>) : son détail, et la navigation vers
// la liste et vers les offres précédente et suivante de la liste filtrée (filtres gardés dans l'adresse, même ordre que
// le tableau). Flèches ← et → du clavier hors des champs de saisie.

interface Props {
  row: AoOfferRow
  /** Suivi de l'offre publiée lu par le serveur (tracking-store.ts) ; absent : calculé ici d'après l'offre. */
  tracking?: TrackingStep[]
  trackingError?: string
  neighbours: AoOfferNeighbours
  /** Filtres de la liste (forme canonique), gardés d'une offre à l'autre et au retour à la liste. */
  query: string
  actions: Pick<AoDashboardActions, 'setStatus' | 'sourcing' | 'stopTasks' | 'saveCriteria' | 'reviseCriteria' | 'suggestTitles'>
  paths: Pick<AoDashboardPaths, 'list' | 'originalApi' | 'jobs'>
  copy: Pick<AoDashboardCopy, 'title' | 'publishNote' | 'social'>
  /** E-mail au client d'un AO (client-email.tsx) ; absent : liens « mailto: ». */
  clientEmail?: ClientEmailSetup
  /** Page du client de l'offre, `<liste>/<offre>/client` (ADR 0089) : fonction configurée et ouverte à l'organisation. */
  hasClientDossier?: boolean
  /** Hauteur des barres fixes de l'espace au-dessus du contenu, où se colle la barre du haut de l'offre. */
  stickyTop: number
  /** Espace admin : titre dans la barre du haut du layout (AdminPageHeader). */
  titleInAdminBar?: boolean
  /** Rubrique 1 : présentation de la société qui recrute (offer-presentation.ts) ; null si elle n'a pas pu être lue. */
  presentation: OfferPresentation | null
  /** Bloc propre à l'espace, à l'étape 2 (recruteur affecté, côté recruteur). */
  assignment?: ReactNode
}

const navButton: CSSProperties = { ...secondaryButton, padding: '8px 12px' }

/** Champ de saisie qui a le focus : les flèches y déplacent le curseur, pas l'offre affichée. */
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}

export function AoOfferPage({ row, tracking, trackingError, neighbours, query, actions, paths, copy, clientEmail, hasClientDossier, stickyTop, titleInAdminBar, assignment, presentation }: Props) {
  const router = useRouter()
  const publications = useAoPublications()
  const { setOpenOffer } = publications
  const suffix = query ? `?${query}` : ''
  const listHref = `${paths.list}${suffix}`
  const offerHref = (id: string | null) => (id ? `${paths.list}/${encodeURIComponent(id)}${suffix}` : null)
  const previousHref = offerHref(neighbours.previous)
  const nextHref = offerHref(neighbours.next)
  const steps = tracking ?? trackingSteps(row)
  // « Objet et modalités » de la version complétés par l'AO (offer-rubrics.ts, withAoTerms).
  const aoTerms: Partial<Record<TermKey, string>> = {
    start: row.startDate, duration: row.duration, experience: row.experience,
    engagement: row.engagement === 'assistance' ? 'Assistance technique' : row.engagement === 'forfait' ? 'Forfait' : '',
  }

  // La fin d'une préparation ou d'une publication de cette offre se lit ici ; celle des autres offres fait un message.
  useEffect(() => {
    setOpenOffer(row.$id)
    return () => setOpenOffer(null)
  }, [row.$id, setOpenOffer])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Touche déjà traitée par un élément de la page (flèches des onglets de l'aperçu) : pas de changement d'offre.
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isTyping(e.target)) return
      const href = e.key === 'ArrowLeft' ? previousHref : e.key === 'ArrowRight' ? nextHref : null
      if (!href) return
      startNavigationProgress()
      router.push(href)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previousHref, nextHref, router])

  // Diffusion et sourcing avancent en arrière-plan après une publication : tant qu'une étape est en cours, la page est
  // relue toutes les 15 s, 15 min au plus (comme le tableau).
  const workingKey = steps.filter(s => s.tone === 'working').map(s => `${s.key}:${s.text}`).join('|')
  useEffect(() => {
    if (!workingKey) return
    let refreshes = 0
    const timer = setInterval(() => { if (++refreshes > 60) clearInterval(timer); else router.refresh() }, 15_000)
    return () => clearInterval(timer)
  }, [workingKey, router])

  const position = neighbours.position === null
    ? 'Hors de la liste filtrée'
    : `${neighbours.position.toLocaleString('fr-FR')} sur ${neighbours.total.toLocaleString('fr-FR')}`
  const navigation: ReactNode = (
    <nav aria-label="Navigation entre les offres" className="flex items-center gap-2 flex-wrap">
      <Link href={listHref} style={navButton}><ArrowLeft size={15} aria-hidden />Liste des AO</Link>
      <span className="text-xs tabular-nums px-1" style={{ color: 'var(--admin-fg-muted)' }}>{position}</span>
      <NavLink href={previousHref} label="AO précédent" shortcut="←" icon={<ChevronLeft size={15} aria-hidden />} />
      <NavLink href={nextHref} label="AO suivant" shortcut="→" icon={<ChevronRight size={15} aria-hidden />} iconAfter />
    </nav>
  )

  return (
    <div className="admin-light min-h-full px-4 sm:px-8 pb-8">
      {titleInAdminBar && <AdminPageHeader title={copy.title} description={row.title} />}
      <div className={`space-y-4 ${titleInAdminBar ? 'mx-auto max-w-[1920px]' : ''}`}>
        {publications.notice && <div className="pt-4"><Banner tone={publications.notice.tone} text={publications.notice.text} onClose={publications.clearNotice} /></div>}
        {trackingError && <div className="pt-4"><Banner tone="error" text={trackingError} /></div>}
        {/* Clé de l'offre : l'étape affichée repart de là où en est la nouvelle offre. */}
        <AoOfferDetail key={row.$id} row={row} actions={actions} paths={paths} clientEmail={clientEmail} publishNote={copy.publishNote}
          nextHref={nextHref} listHref={listHref} dossierHref={hasClientDossier ? `${paths.list}/${encodeURIComponent(row.$id)}/client${suffix}` : undefined} assignment={assignment} presentation={presentation}
          tracking={steps} social={copy.social}
          publication={publications.of(row.$id)} draftsRestored={publications.restored}
          onPrepare={mode => publications.prepare(row.$id, row.title, mode, { aoTerms, recruiter: presentation?.name ?? '' })}
          onStopPreparing={() => publications.stopPreparing(row.$id)}
          onPublish={(draft, skillsText) => publications.publish(row.$id, row.title, draft, skillsText)}
          onEdit={patch => publications.edit(row.$id, patch)}
          onCancel={() => publications.cancel(row.$id)}
          navigation={navigation} stickyTop={stickyTop} />
      </div>
    </div>
  )
}

/** Offre précédente ou suivante ; grisée en bout de liste. Sur mobile, la flèche seule : la barre tient sur une ligne. */
function NavLink({ href, label, shortcut, icon, iconAfter }: { href: string | null; label: string; shortcut: string; icon: ReactNode; iconAfter?: boolean }) {
  const text = <span className="hidden sm:inline">{label}</span>
  const content = iconAfter ? <>{text}{icon}</> : <>{icon}{text}</>
  if (!href) return <span aria-disabled="true" aria-label={label} style={{ ...navButton, opacity: 0.45, cursor: 'not-allowed' }}>{content}</span>
  return <Link href={href} aria-label={label} title={`${label} (touche ${shortcut})`} style={navButton}>{content}</Link>
}
