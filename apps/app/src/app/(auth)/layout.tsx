import { SiteNavbar } from '@mbc/ui/shared/site-navbar'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteNavbar />
      <main>{children}</main>
    </>
  )
}
