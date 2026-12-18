import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { getPendingGroupsCount } from './linkedin-groups/actions'
import { AdminNav } from './admin-nav'
import { countTicketsNeedingSupport } from '@mbc/core/support'
import { VerifyEmailBanner } from '@/components/shared/verify-email-banner'
import { AoDraftCleanup } from '@/components/ao/ao-draft-cleanup'
import { AoSyncProvider } from '@/components/ao/ao-sync-provider'
import { AdminPageHeaderSlot } from '@/components/admin/admin-page-header'
import { LogOut, Bell } from 'lucide-react'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (user.role !== 'admin') redirect('/login')

  const [pendingGroupsCount, supportCount] = await Promise.all([
    getPendingGroupsCount().catch(() => 0),
    countTicketsNeedingSupport().catch(() => 0),
  ])

  const initials = `${user.firstName?.charAt(0) ?? ''}${user.lastName?.charAt(0) ?? ''}`.toUpperCase()

  return (
    <>
    <VerifyEmailBanner verified={user.emailVerification} />
    <div className="mbc-navy-bg h-screen flex">

      {/* ── SIDEBAR ─────────────────────────────────────────────── */}
      <aside className="w-[240px] shrink-0 hidden lg:flex flex-col fixed top-0 left-0 h-screen z-30" style={{
        background: 'linear-gradient(180deg, #ffffff 0%, #f3f4f8 60%, #eceef4 100%)',
        borderRight: '1px solid #e2e4ec',
        boxShadow: '2px 0 12px rgba(11,29,81,0.06)',
      }}>

        {/* Logo : retour à l'accueil du site */}
        <Link href="/" title="Accueil du site" aria-label="My Best Consultant : accueil du site"
          className="h-[64px] flex items-center gap-3 px-4 no-underline transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
          style={{ borderBottom: '1px solid #e8eaf0' }}>
          <img src="/logo.png" alt="" className="h-10 w-auto object-contain shrink-0" />
          <div>
            <p className="text-sm font-bold leading-tight" style={{ color: '#0B1D51' }}>My Best Consultant</p>
            <p className="text-[11px] font-medium leading-tight" style={{ color: '#9298b0' }}>Admin</p>
          </div>
        </Link>

        {/* Nav */}
        <div className="flex-1 overflow-y-auto py-4">
          <AdminNav pendingGroupsCount={pendingGroupsCount} supportCount={supportCount} />
        </div>

        {/* User footer */}
        <div className="p-3" style={{ borderTop: '1px solid #e8eaf0' }}>
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl" style={{ background: 'rgba(11,29,81,0.04)', border: '1px solid rgba(11,29,81,0.07)' }}>
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 text-white"
              style={{ background: 'linear-gradient(135deg, #0B1D51 0%, #1a3a8f 100%)' }}>
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold leading-tight truncate" style={{ color: '#0B1D51' }}>{user.firstName} {user.lastName}</p>
              <p className="text-[10px] leading-tight truncate" style={{ color: '#9298b0' }}>{user.email}</p>
            </div>
            {/* Route de déconnexion d'app (ADR 0068, phase 4). */}
            <form action="/api/auth/logout" method="post">
              <button type="submit" title="Déconnexion"
                className="p-1.5 rounded-lg transition-all"
                style={{ color: '#9298b0' }}>
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* ── CONTENT ─────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 lg:ml-[240px]">

        {/* Topbar : porte aussi le titre et les actions de la page (AdminPageHeader) */}
        <header className="h-[64px] flex items-center gap-4 px-6 shrink-0" style={{
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}>
          {/* Mobile brand : retour à l'accueil du site */}
          <Link href="/" title="Accueil du site" aria-label="My Best Consultant : accueil du site"
            className="lg:hidden flex items-center gap-2.5 no-underline transition-opacity hover:opacity-80 shrink-0">
            <div className="w-7 h-7 rounded-md flex items-center justify-center text-white text-xs font-black"
              style={{ background: 'linear-gradient(135deg, #B8860B 0%, #DAA520 100%)' }}>M</div>
            <span className="hidden sm:inline text-white font-bold text-sm">Admin</span>
          </Link>
          <AdminPageHeaderSlot />

          {/* Right actions */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <button className="w-9 h-9 rounded-xl flex items-center justify-center transition-all hover:bg-white/8"
              style={{ color: 'rgba(255,255,255,0.4)', border: '1px solid rgba(255,255,255,0.07)' }}>
              <Bell className="h-4 w-4" />
            </button>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white text-xs font-bold"
              style={{ background: 'linear-gradient(135deg, #0B1D51 0%, #1a3a8f 100%)' }}>
              {initials}
            </div>
          </div>
        </header>

        {/* Main content */}
        <main className="flex-1 overflow-y-auto" style={{ color: 'rgba(255,255,255,0.87)' }}>
          <AoDraftCleanup />
          {/* « Synchroniser maintenant » de /admin/candidats continue d'une page admin à l'autre. */}
          <AoSyncProvider endpoint="/api/admin/candidats/sync" pagePath="/admin/candidats" scope="de la plateforme">
            {children}
          </AoSyncProvider>
        </main>
      </div>
    </div>
    </>
  )
}
