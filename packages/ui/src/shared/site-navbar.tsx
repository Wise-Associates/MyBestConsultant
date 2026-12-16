import { getViewer } from '@mbc/core/appwrite/auth'
import { getSiteConfig, getLayoutConfig } from '@mbc/core/site-config'
import { SiteNavbarClient } from './site-navbar-client'
import { countUnreadForUser } from '@mbc/core/support'
import { currentZone } from '@mbc/core/site-zone'
import type { UserRole } from '@mbc/core/types'

const NAV_BY_ROLE: Record<UserRole, { label: string; href: string }[]> = {
  // « Mon vivier » est dans les rubriques de l'espace chasseur (HunterSubnav), plus dans la barre (2026-11-10).
  hunter: [
    { label: 'Offres', href: '/jobs' },
    { label: 'Mon espace', href: '/hunter/dashboard' },
  ],
  candidate: [
    { label: 'Offres', href: '/jobs' },
    { label: 'Mon compte', href: '/candidate/dashboard' },
  ],
  // « Mon espace » du recruteur : MBC Search, sa page d'arrivée (dashboard-routes.ts, demande du 2026-11-13).
  recruiter: [
    { label: 'Offres', href: '/jobs' },
    { label: 'Mon espace', href: '/recruiter/mbc-search' },
  ],
  admin: [
    { label: 'Offres', href: '/jobs' },
    { label: 'Admin', href: '/admin/dashboard' },
  ],
}

/** Barre d'app pour un visiteur (connexion, inscription, offres). */
const APP_VISITOR_NAV = [{ label: 'Offres', href: '/jobs' }]

export async function SiteNavbar() {
  const [user, config, layout] = await Promise.all([
    getViewer(),
    getSiteConfig(),
    getLayoutConfig(),
  ])
  // Pastille du bouton « Support Helpdesk » : réponses du support pas encore lues (recruteurs et candidats).
  const supportUnread = user && user.role !== 'admin' ? await countUnreadForUser(user.userId) : 0

  // The role-specific links above are app navigation (dashboard shortcuts), not site
  // content — the rest of the menu is entirely admin-managed from /admin/pages so any
  // page (code-defined or created through the CMS) can be added without a code change (www only, see navLinks below).
  const roleLinks = user ? (NAV_BY_ROLE[user.role] ?? []) : []
  const roleHrefs = new Set(roleLinks.map(l => l.href))
  const managedLinks = layout.header.navLinks.filter(l => !roleHrefs.has(l.href))
  // « Marque employeur » (annuaire des marques employeurs) est toujours proposé, sans dépendre du menu géré en admin.
  const employersLink = [...roleLinks, ...managedLinks].some(l => l.href === '/entreprises') ? [] : [{ label: 'Marque employeur', href: '/entreprises' }]
  // « MBC Agency » (cabinet de conseil en recrutement, demande du 2026-11-16) : de même, en fin de menu, sauf si l'admin
  // l'a déjà placé dans le menu géré.
  const agencyLink = managedLinks.some(l => l.href === '/mbc-agency') ? [] : [{ label: 'MBC Agency', href: '/mbc-agency' }]
  // Sur app, seulement la navigation des espaces (demande du 2026-12-16) : les pages du site public, menu géré en admin
  // compris, sont sur www et feraient quitter l'application. Le logo y ramène.
  const navLinks = currentZone() === 'app'
    ? (user ? roleLinks : APP_VISITOR_NAV)
    : [...roleLinks, ...employersLink, ...managedLinks, ...agencyLink]

  return (
    <SiteNavbarClient
      siteName={config.siteName}
      logoUrl={config.logoUrl || undefined}
      navLinks={navLinks}
      user={user ? { firstName: user.firstName, lastName: user.lastName, role: user.role } : null}
      supportUnread={supportUnread}
      logoHeight={layout.header.logoHeight}
    />
  )
}
