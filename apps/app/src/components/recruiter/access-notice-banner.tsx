import Link from 'next/link'
import { AlertCircle, Clock } from 'lucide-react'
import type { AccessNotice } from '@/lib/access-notice'

/** Le bandeau, pour la page de confirmation d'un paiement (payment-status.tsx). */
export const ACCESS_NOTICE_ID = 'acces-organisation'

/** Bandeau d'accès (access-notice.ts), sous la barre du site, sur toutes les pages de l'espace recruteur. */
export function AccessNoticeBanner({ notice }: { notice: AccessNotice }) {
  const color = notice.tone === 'error' ? '#b91c1c' : '#92400e'
  const Icon = notice.tone === 'error' ? AlertCircle : Clock
  return (
    <div id={ACCESS_NOTICE_ID} role="status" className="flex items-start sm:items-center justify-center gap-2 px-4 py-2.5 text-sm"
      style={{ background: notice.tone === 'error' ? '#fef2f2' : '#fffbeb', color, borderBottom: '1px solid var(--color-border)' }}>
      <Icon className="h-4 w-4 mt-0.5 sm:mt-0 shrink-0" aria-hidden />
      <p>
        {notice.text}{' '}
        {notice.link && <Link href={notice.link.href} className="font-semibold underline whitespace-nowrap" style={{ color }}>{notice.link.label}</Link>}
      </p>
    </div>
  )
}
