import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import type { CSSProperties } from 'react'
import { Search, Upload } from 'lucide-react'
import { RecruitmentHeader, StepFooter, offerHeader } from '@/components/recruiter/recruitment-header'
import { getCurrentUser } from '@/lib/appwrite/auth'
import { getJobById } from '@/lib/appwrite/jobs'
import { loadCriteriaContext } from '@/lib/criteria-rescore'
import { TOP_MATCH_SCORE, foundPeople, type PersonSource } from '@/lib/found-people'
import { viewerCanOpenJob } from '@/lib/job-ownership'
import { getJobMatches } from '@/lib/matching-core'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { loadRecruitmentProgress } from '@/lib/recruitment-progress-store'
import { loadWeightsForJob } from '@/lib/scoring-weights-store'
import { SOURCING_MIN_SCORE } from '@/lib/sourcing-rules'

// « Trouver un candidat », deuxième étape du recrutement (demande du 2026-12-15) : combien de bons profils l'IA a trouvés
// pour l'annonce, d'où ils viennent et les meilleurs. Lecture seule, mêmes personnes et mêmes scores que l'étape
// « Analyser » (poids et critères du recruteur compris) ; aucun appel d'IA à l'ouverture.

const width = 'max-w-[1400px] min-[90rem]:max-w-[1920px] px-4 sm:px-6 min-[90rem]:px-8'
const muted: CSSProperties = { color: 'var(--color-text-muted)' }
const card = 'rounded-[20px] p-5 sm:p-6'
const cardStyle: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
const tile: CSSProperties = { background: 'color-mix(in srgb, var(--color-text) 3.5%, transparent)' }
const button = 'h-9 px-3 rounded-[10px] inline-flex items-center gap-2 text-[13px] font-semibold no-underline transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'

/** Du foncé au clair, une seule teinte de marque : la couleur ne fait que relier la barre à sa légende. */
const SOURCES: { key: PersonSource; label: string; color: string }[] = [
  { key: 'vivier', label: 'Mon vivier', color: 'var(--color-text)' },
  { key: 'mbcSearch', label: 'MBC Search', color: 'color-mix(in srgb, var(--color-brand-orange) 55%, white)' },
  { key: 'pool', label: 'Base candidats', color: 'color-mix(in srgb, var(--color-text) 45%, white)' },
  { key: 'application', label: 'Candidatures reçues', color: 'color-mix(in srgb, var(--color-text) 20%, white)' },
]
const SOURCE_LABEL = Object.fromEntries(SOURCES.map(s => [s.key, s.label])) as Record<PersonSource, string>

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'

export default async function FindCandidatesPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) redirect('/login')
  const job = await getJobById(jobId)
  if (!job) notFound()
  // Offre que le recruteur ouvre (ADR 0043 : un membre, les siennes seulement).
  const viewer = await loadOfferViewer(user)
  if (!viewerCanOpenJob(job, viewer)) redirect('/recruiter/dashboard')

  const [saved, progress] = await Promise.all([loadWeightsForJob(user.userId, jobId), loadRecruitmentProgress(job, viewer)])
  const criteria = await loadCriteriaContext(jobId, saved)
  const { matches } = await getJobMatches(jobId, user.tenantId, saved.weights, saved.candidates, criteria ?? undefined)
  const people = foundPeople(matches)

  // Le vivier d'une offre partagée par la plateforme ne s'ouvre pas : ses CV vont au vivier général.
  const importHref = job.tenantId === user.tenantId ? `/recruiter/vivier/${jobId}` : '/recruiter/vivier'
  const figures = [
    { label: 'Dans mon vivier', value: people.bySource.vivier, note: 'notés pour cette annonce' },
    { label: `Plus de ${TOP_MATCH_SCORE} % de matching`, value: people.top, note: 'à appeler en premier', strong: people.top > 0 },
    { label: 'Bons profils', value: people.good, note: `${SOURCING_MIN_SCORE} % de matching ou plus` },
  ]

  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <RecruitmentHeader offer={offerHeader(job)} current="trouver" progress={progress} width={width} />

      <div className={`${width} mx-auto py-6`}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px] min-[90rem]:grid-cols-[minmax(0,1fr)_520px] items-start">
          <section aria-labelledby="profils" className={card} style={cardStyle}>
            <h2 id="profils" className="font-bold" style={{ color: 'var(--color-text)', fontSize: 18 }}>Combien ai-je de bons profils ?</h2>
            <p className="text-[13px] mt-0.5" style={muted}>Le matching compare chaque CV à mon annonce.</p>
            <dl className="grid sm:grid-cols-3 gap-2.5 mt-4">
              {figures.map(f => (
                <div key={f.label} className="rounded-xl px-4 py-3.5" style={tile}>
                  <dt className="text-[13px] font-medium" style={muted}>{f.label}</dt>
                  <dd className="text-[28px] leading-tight font-semibold tabular-nums mt-0.5" style={{ color: f.strong ? '#047857' : 'var(--color-text)' }}>{f.value}</dd>
                  <dd className="text-[13px]" style={muted}>{f.note}</dd>
                </div>
              ))}
            </dl>

            <h3 className="font-semibold mt-6 mb-2" style={{ color: 'var(--color-text)', fontSize: 13 }}>
              {people.total === 0 ? 'Où chercher' : people.total === 1 ? 'D’où vient la personne trouvée' : `D’où viennent les ${people.total} personnes`}
            </h3>
            {people.total > 0 && (
              <div aria-hidden className="flex gap-0.5 h-3 rounded-full overflow-hidden mb-1">
                {SOURCES.filter(s => people.bySource[s.key] > 0).map(s => (
                  <span key={s.key} className="min-w-1.5" style={{ flex: `${people.bySource[s.key]} 1 0`, background: s.color }} />
                ))}
              </div>
            )}
            <ul>
              {/* Vivier et MBC Search toujours : c'est là que le recruteur ajoute des profils. */}
              {SOURCES.filter(s => s.key === 'vivier' || s.key === 'mbcSearch' || people.bySource[s.key] > 0).map((s, i) => (
                <li key={s.key} className="min-h-13 py-2 flex items-center gap-2.5 text-sm" style={i === 0 ? undefined : { borderTop: '1px solid var(--color-border)' }}>
                  <span aria-hidden className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ background: s.color }} />
                  <span className="flex-1 min-w-0" style={{ color: 'var(--color-text)' }}><span className="font-semibold">{s.label}</span> · <span className="tabular-nums">{people.bySource[s.key]}</span></span>
                  {s.key === 'vivier' && (
                    <Link href={importHref} className={button} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                      <Upload className="h-3.5 w-3.5" aria-hidden />Importer des CV
                    </Link>
                  )}
                  {s.key === 'mbcSearch' && (
                    <Link href="/recruiter/mbc-search" className={button} style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                      <Search className="h-3.5 w-3.5" aria-hidden />Chercher des profils
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="meilleurs" className={card} style={cardStyle}>
            <h2 id="meilleurs" className="font-bold mb-3" style={{ color: 'var(--color-text)', fontSize: 16 }}>Les meilleurs en matching</h2>
            {people.best.length === 0 ? (
              <p className="text-[13px]" style={muted}>
                {people.total === 0 ? 'Personne n’a encore été comparé à cette annonce. « Rafraîchir », à l’étape « Analyser », lance le matching.'
                  : `Personne n’atteint encore ${SOURCING_MIN_SCORE} % de matching.`}
              </p>
            ) : (
              <ol className="flex flex-col gap-1.5">
                {people.best.map(p => (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-2 rounded-xl" style={tile}>
                    <span aria-hidden className="w-8 h-8 shrink-0 rounded-full inline-flex items-center justify-center text-xs font-semibold" style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>{initials(p.name)}</span>
                    <div className="flex-1 min-w-0">
                      {p.href
                        ? <Link href={p.href} className="block truncate text-[13px] font-semibold no-underline hover:underline rounded-sm focus-visible:outline-2 focus-visible:outline-(--color-text)" style={{ color: 'var(--color-text)' }}>{p.name}</Link>
                        : <span className="block truncate text-[13px] font-semibold" style={{ color: 'var(--color-text)' }}>{p.name}</span>}
                      <span className="block text-xs" style={muted}>{SOURCE_LABEL[p.source]}{p.inFunnel && p.source !== 'application' ? ' · dans le funnel' : ''}</span>
                    </div>
                    <span className="text-sm font-bold tabular-nums" style={{ color: '#047857' }}>{p.score} %</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
        <StepFooter jobId={jobId} current="trouver" />
      </div>
    </div>
  )
}
