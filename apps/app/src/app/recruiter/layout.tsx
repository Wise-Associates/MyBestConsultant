import { Suspense } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { SiteNavbar } from '@mbc/ui/shared/site-navbar'
import { SiteFooter } from '@mbc/ui/shared/site-footer'
import { LoadingProvider } from '@/components/shared/loading-provider'
import { VerifyEmailBanner } from '@/components/shared/verify-email-banner'
import { RecruiterIdentityProvider } from '@/components/recruiter/identity-context'
import { MbcAssistant } from '@/components/assistant/mbc-assistant'
import { AoDraftCleanup } from '@/components/ao/ao-draft-cleanup'
import { AoSyncProvider } from '@/components/ao/ao-sync-provider'
import { RecruiterShell } from '@/components/recruiter/recruiter-sidebar'
import { SIDEBAR_COOKIE } from '@mbc/core/recruiter-nav'
import { RecruiterTrailRecorder } from '@/components/recruiter/back-link'
import { AccessNoticeBanner } from '@/components/recruiter/access-notice-banner'
import { accessNotice, type AccessNotice } from '@/lib/access-notice'
import { roleOf } from '@/lib/team-roles'
import { withTrialMonths } from '@/lib/trial-months'
import { accessClock } from '@/lib/trial-policy'

// « Modèle CV » s'ouvre depuis le menu de l'organisation sur n'importe quelle page de l'espace (2026-12-10) : son dépôt
// (cartographie par l'IA, deux réponses de 120 s) prend la durée maximale de la page où il est lancé. Valeur des pages
// qui en fixent une ; sans effet sur le VPS, appliquée par les plateformes qui la lisent (previews Vercel).
export const maxDuration = 300

export default async function RecruiterLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (user.role !== 'recruiter') redirect('/login')

  // Nom du recruteur + de son entreprise : sert à pré-remplir les modèles de message (ex. WhatsApp).
  let company = ''
  // Accès fermé ou fin d'essai proche (ADR 0092).
  let notice: AccessNotice | null = null
  if (user.tenantId) {
    try {
      const { databases } = createAdminClient()
      const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, user.tenantId)
      company = (tenant.name as string) ?? ''
      const clock = accessClock()
      notice = accessNotice(await withTrialMonths(tenant, clock), roleOf(user.userId, tenant as unknown as Record<string, unknown>), clock)
    } catch (err) {
      // Nom d'entreprise vide (les modèles s'adaptent) et pas de bandeau : chaque action revérifie les droits elle-même.
      console.error('[espace recruteur] organisation illisible', user.tenantId, err instanceof Error ? err.message : String(err))
    }
  }

  // Menu latéral réduit à ses icônes si le recruteur l'a choisi (recruiter-sidebar.tsx).
  const sidebarCollapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed'

  return (
    <LoadingProvider>
      {/* Après la barre (pas avant) : la barre est en position fixe et recouvrirait ce
          bandeau, qui resterait invisible tout en poussant le contenu vers le bas —
          un vide noir fantôme sous la barre. */}
      <SiteNavbar />
      <VerifyEmailBanner verified={user.emailVerification} />
      {notice && <AccessNoticeBanner notice={notice} />}
      <RecruiterIdentityProvider value={{ name: `${user.firstName} ${user.lastName}`.trim(), company }}>
        <main className="mbc-app">
          {/* Pages visitées dans l'onglet, pour les liens « Retour : <page d'origine> » (back-link.tsx). */}
          <Suspense fallback={null}>
            <RecruiterTrailRecorder />
          </Suspense>
          <AoDraftCleanup />
          {/* Rubriques de l'espace recruteur dans un menu à gauche, sur toutes ses pages (demande du 2026-11-13 : à la place
              du sous-menu horizontal). */}
          <RecruiterShell initialCollapsed={sidebarCollapsed} organisationName={company}>
            {/* « Synchroniser maintenant » des appels d'offres continue d'une page de l'espace recruteur à l'autre. */}
            <AoSyncProvider endpoint="/api/recruiter/ao/sync" pagePath="/recruiter/parametres/boites-ao" scope="de votre organisation">
              {children}
            </AoSyncProvider>
          </RecruiterShell>
          <MbcAssistant role="recruiter" verified={user.emailVerification} />
        </main>
      </RecruiterIdentityProvider>
      <SiteFooter />
    </LoadingProvider>
  )
}
