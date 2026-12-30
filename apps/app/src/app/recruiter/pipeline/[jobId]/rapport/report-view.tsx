import type { CSSProperties } from 'react'
import Link from 'next/link'
import { ArrowRight, Check } from 'lucide-react'
import { PrintButton } from '@/app/recruiter/annonces/[jobId]/print-button'
import { BackLink } from '@/components/recruiter/back-link'
import type { OfferHeader } from '@/components/recruiter/recruitment-header'
import { initialsOf, type RecruitmentReport } from '@/lib/recruitment-report'
import { RECRUITMENT_STEPS } from '@/lib/recruitment-steps'
import type { ClientRow } from '../client/data'
import { CvFiles } from '../client/retained-section'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

// Rapport du recrutement : les cinq étapes, de l'annonce au CV, sur une page à imprimer. Document interne : les candidats y
// sont nommés.

const muted: CSSProperties = { color: 'var(--color-text-muted)' }
const text: CSSProperties = { color: 'var(--color-text)' }
const cardStyle: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
/** Espace insécable avant « : » et « % » : ni l'un ni l'autre ne passe seul à la ligne. */
const typo = (s: string) => s.replace(/ (?=[:%])/g, '\u00a0')
const link = 'no-print text-[13px] font-semibold no-underline hover:underline rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'

export function ReportView({ jobId, offer, report, chosen, today }: {
  jobId: string; offer: OfferHeader; report: RecruitmentReport
  /** Recrue, sinon candidats retenus : leurs CV à télécharger. */
  chosen: ClientRow[]
  today: string
}) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--page-bg)' }}>
      <div className={`${PAGE_WIDTH} recruitment-report pt-5 pb-14 flex flex-col gap-5`}>
        <BackLink fallbackHref={`/recruiter/pipeline/${jobId}/client`} className="no-print self-start inline-flex items-center gap-1.5 text-xs font-semibold no-underline transition-opacity hover:opacity-80" style={muted} />
        <header className="flex items-start justify-between gap-x-6 gap-y-3 flex-wrap">
          <div className="min-w-0 flex-1 basis-80">
            <p className="text-xs font-semibold uppercase tracking-wider mb-1" style={muted}>Rapport du recrutement</p>
            {/* En style : les règles h1–h6 de globals.css (hors couche Tailwind) l'emportent sur les classes de taille. */}
            <h1 style={{ ...text, fontWeight: 300, fontSize: '1.625rem', lineHeight: 1.3 }}>{offer.title}</h1>
            <p className="text-[13px] mt-1" style={muted}>{offer.meta}</p>
            <p className="text-[13px]" style={muted}>Document interne, établi le {today} : les candidats y sont nommés.</p>
          </div>
          <PrintButton />
        </header>

        <dl className="grid grid-cols-2 md:grid-cols-4 rounded-[20px] overflow-hidden" style={cardStyle}>
          {report.figures.map(f => (
            // Filets en bordures (celles du bord passent sous le cadre) : un fond visible entre les cases disparaît à l'impression.
            <div key={f.label} className="px-4 sm:px-5 py-4 min-w-0 -ml-px -mt-px border-l border-t" style={{ borderColor: 'var(--color-border)' }}>
              <dt className="text-[13px] font-medium" style={muted}>{f.label}</dt>
              {/* Un nom est plus long qu'un nombre : plus petit, sur deux lignes au besoin. */}
              <dd className={`font-semibold tabular-nums wrap-break-word ${f.value.length > 9 ? 'text-lg leading-snug' : 'text-[26px] leading-tight'}`} style={text}>{f.value}</dd>
              <dd className="text-[13px]" style={muted}>{typo(f.note)}</dd>
            </div>
          ))}
        </dl>

        <ol className="flex flex-col gap-3">
          {report.steps.map((s, i) => (
            <li key={s.key} className="report-step flex gap-3.5 rounded-[20px] px-4 sm:px-5 py-4" style={cardStyle}>
              <span aria-hidden className="w-7.5 h-7.5 shrink-0 rounded-full inline-flex items-center justify-center text-[13px] font-bold"
                style={s.state === 'done' ? { background: '#04785714', color: '#047857' }
                  : s.state === 'current' ? { background: 'color-mix(in srgb, var(--color-brand-orange) 18%, white)', color: 'color-mix(in srgb, var(--color-brand-orange) 50%, black)' }
                    : { border: '1px solid var(--color-border)', ...muted }}>
                {s.state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-x-3 gap-y-0.5 flex-wrap">
                  <h2 className="font-bold" style={{ ...text, fontSize: 16 }}>{i + 1}. {s.title}</h2>
                  <span className="flex-1 text-[13px]" style={muted}>{[s.state === 'current' && 'En cours', s.state === 'todo' && 'À venir', s.date].filter(Boolean).join(' · ')}</span>
                  <Link href={RECRUITMENT_STEPS[i].href(jobId)} className={`${link} inline-flex items-center gap-1`} style={{ color: 'var(--color-primary)' }}>
                    Revoir l’étape<span className="sr-only"> {s.title}</span><ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
                <ul className="mt-1.5 flex flex-col gap-0.5 text-sm" style={text}>
                  {s.facts.map(fact => <li key={fact}>{typo(fact)}</li>)}
                </ul>
              </div>
            </li>
          ))}
        </ol>

        {/* Téléchargement des CV : à l'écran seulement, l'étape 5 dit déjà lesquels existent. */}
        {chosen.map(r => r.retained && r.retained.cv !== null && typeof r.retained.cv === 'object' && (
          <section key={r.appId} aria-label={`CV de ${r.name}`} className="no-print rounded-[20px] px-4 sm:px-5 py-4 grid gap-4 sm:grid-cols-2 items-center" style={cardStyle}>
            <div className="flex items-center gap-3.5 min-w-0">
              <span aria-hidden className="w-11 h-11 shrink-0 rounded-full inline-flex items-center justify-center text-sm font-semibold" style={{ background: 'var(--color-text)', color: 'var(--color-surface)' }}>{initialsOf(r.name)}</span>
              <div className="min-w-0">
                <p className="text-xs" style={muted}>CV format cabinet</p>
                <p className="text-[15px] font-semibold" style={text}>{r.name}</p>
              </div>
            </div>
            <CvFiles candidateId={r.candidateId} name={r.name} cv={r.retained.cv} />
          </section>
        ))}
      </div>

      {/* À l'impression : le rapport seul, sans le menu ni les boutons. */}
      <style>{`
        @media print {
          @page { size: A4; margin: 14mm; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          html, body { background: white !important; }
          body *:not(:has(.recruitment-report), .recruitment-report, .recruitment-report *) { display: none !important; }
          body *:has(.recruitment-report) { display: block !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: none !important; }
          .recruitment-report { max-width: none !important; padding: 0 !important; }
          .report-step { break-inside: avoid; }
          .no-print { display: none !important; }
        }
      `}</style>
    </div>
  )
}
