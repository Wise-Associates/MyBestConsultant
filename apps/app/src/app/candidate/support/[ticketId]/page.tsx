import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { getUserTicket } from '@mbc/core/support'
import { TicketView } from '@/components/support/ticket-view'

export default async function CandidateTicketPage({ params }: { params: Promise<{ ticketId: string }> }) {
  const { ticketId } = await params
  const user = await getCurrentUser()
  if (!user || user.role !== 'candidate') redirect('/login')
  const data = await getUserTicket(ticketId, user.userId)
  if (!data) notFound()
  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <TicketView initialTicket={data.ticket} initialMessages={data.messages} mode="user" backHref="/candidate/support" />
    </div>
  )
}
