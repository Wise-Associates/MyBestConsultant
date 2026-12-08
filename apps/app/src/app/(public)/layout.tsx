import { SiteNavbar } from '@mbc/ui/shared/site-navbar'
import { SiteFooter } from '@mbc/ui/shared/site-footer'

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteNavbar />
      <main>{children}</main>
      <SiteFooter />
    </>
  )
}
