import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import type { DashboardSummary } from '@/lib/recruiter-dashboard'

// Indicateurs du haut du tableau de bord (demande du 2026-12-15) : quatre chiffres séparés par un filet — AO ouverts,
// personnes dans le funnel, réponses prêtes à envoyer, recrues trouvées. Règles : recruiter-dashboard.ts. Squelette de
// chargement : DashboardSkeleton.

const muted: CSSProperties = { color: 'var(--color-text-muted)' }

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

function Stat({ label, value, children }: { label: string; value: number | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 px-4 py-4 sm:px-6 sm:py-5 min-[90rem]:gap-1 min-[90rem]:px-5 min-[90rem]:py-3.5 min-w-0" style={{ background: 'var(--color-surface)' }}>
      <p className="text-xs sm:text-[13px] font-medium" style={muted}>{label}</p>
      <p className="text-[26px] sm:text-[32px] min-[90rem]:text-[26px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums" style={{ color: 'var(--color-text)' }}>{value ?? '—'}</p>
      <p className="text-xs sm:text-[13px]" style={muted}>{children}</p>
    </div>
  )
}

export function DashboardStats({ summary, aoToReview }: { summary: DashboardSummary; aoToReview: number }) {
  const { openJobs, funnel, applications } = summary
  return (
    <section aria-label="Indicateurs clés" className="grid grid-cols-2 lg:grid-cols-4 gap-px rounded-[20px] overflow-hidden"
      style={{ background: 'var(--color-border)', border: '1px solid var(--color-border)' }}>
      <Stat label="AO ouverts" value={openJobs}>
        {openJobs > 1 ? 'offres en ligne' : 'offre en ligne'}
        {aoToReview > 0 && <>
          {' · '}
          <Link href="/recruiter/parametres/boites-ao?status=to_review" className="font-semibold no-underline hover:underline" style={{ color: 'var(--color-primary)' }}>
            {aoToReview} AO à valider
          </Link>
        </>}
      </Stat>
      <Stat label="Personnes dans le funnel" value={funnel.people}>
        {funnel.jobs > 0 ? `sur ${count(funnel.jobs, 'offre', 'offres')} en ligne` : 'aucune sur les offres en ligne'}
      </Stat>
      <Stat label="Réponses prêtes à envoyer" value={funnel.readyAnswers}>
        {funnel.readyAnswers === null ? 'CV format cabinet non lus' : 'CV format cabinet prêt, pas encore envoyé au client'}
      </Stat>
      <Stat label="Recrues trouvées" value={applications.accepted}>
        sur {count(applications.total, 'candidature', 'candidatures')}
      </Stat>
    </section>
  )
}
