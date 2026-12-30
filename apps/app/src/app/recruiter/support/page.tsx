import { redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { listUserTickets } from '@mbc/core/support'
import { SupportCenter } from '@/components/support/support-center'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

export default async function RecruiterSupportPage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter') redirect('/login')
  const tickets = await listUserTickets(user.userId)
  return <SupportCenter tickets={tickets} basePath="/recruiter/support" backHref="/recruiter/dashboard" now={new Date().toISOString()} width={PAGE_WIDTH} />
}
