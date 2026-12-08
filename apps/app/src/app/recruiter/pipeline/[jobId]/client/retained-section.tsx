'use client'

import { useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { AlertTriangle, Download, FileText, Loader2, Send } from 'lucide-react'
import { downloadExport } from '@/components/cv-export/esn-export-dialog'
import type { CvExportAccess } from '@/lib/cv-export/recruiter'
import { cvReady, cvStale, cvStepBanner, initialsOf, type CabinetCv } from '@/lib/recruitment-report'
import { reportHref, type RecruitmentProgress } from '@/lib/recruitment-steps'
import type { ClientRow } from './data'

// Haut de l'étape « CV format cabinet » (demande du 2026-12-15, maquette version A) : le candidat retenu, ses deux CV —
// français et anglais —, puis la réponse à envoyer et le rapport du recrutement.

const muted: CSSProperties = { color: 'var(--color-text-muted)' }
const cardStyle: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' }
const secondary: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }
const primary: CSSProperties = { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }
const button = 'h-10 px-3.5 rounded-[10px] inline-flex items-center justify-center gap-2 text-[13px] font-semibold no-underline cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50 disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text)'
const LANGS = [{ lang: 'fr', label: 'Français' }, { lang: 'en', label: 'Anglais' }] as const

/** Les deux versions du CV d'un candidat, chacune avec son téléchargement. */
export function CvFiles({ candidateId, name, cv }: { candidateId: string; name: string; cv: CabinetCv }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function download(lang: 'fr' | 'en') {
    setBusy(lang)
    setError('')
    const result = await downloadExport(`/api/recruiter/cv-export/${encodeURIComponent(candidateId)}?mode=${cv.mode}&lang=${lang}`)
    if ('error' in result) setError(result.error)
    setBusy(null)
  }

  return (
    <div className="min-w-0">
      <ul className="rounded-xl" style={{ border: '1px solid var(--color-border)' }}>
        {LANGS.map(({ lang, label }, i) => {
          const file = cv[lang]
          return (
            <li key={lang} className="flex items-center gap-3 px-4 py-2.5" style={i === 0 ? undefined : { borderTop: '1px solid var(--color-border)' }}>
              <FileText className="h-4 w-4 shrink-0" style={muted} aria-hidden />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{label}</span>
                <span className="block text-[13px]" style={muted}>{file ? `Généré le ${file.on}` : 'Pas encore généré'}</span>
              </span>
              {file && (
                <button type="button" onClick={() => download(lang)} disabled={busy !== null} className={`${button} no-print`} style={secondary}>
                  {busy === lang ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
                  Télécharger<span className="sr-only"> le CV de {name}, {label.toLowerCase()}</span>
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p role="alert" className="text-[13px] mt-2" style={{ color: '#b91c1c' }}>{error}</p>}
    </div>
  )
}

export function RetainedSection({ jobId, rows, cvExport, progress, onGenerate, onSend }: {
  jobId: string
  rows: ClientRow[]
  cvExport: CvExportAccess | null
  progress: RecruitmentProgress
  onGenerate: (row: ClientRow) => void
  /** Ouvre « Envoyer une sélection au client » avec ces candidats cochés. */
  onSend: (appIds: string[]) => void
}) {
  const retained = rows.filter(r => r.retained)
  const ready = retained.filter(r => cvReady(r.retained!.cv))
  const sendable = ready.filter(r => !r.submission && !r.shared)
  const banner = cvStepBanner(sendable.length, ready.length > 0, progress, sendable.some(r => cvStale(r.retained!.cv) !== null))

  return (
    <>
      {retained.length === 0 ? (
        <p className="rounded-[20px] px-5 sm:px-6 py-4 text-[13px]" style={{ ...cardStyle, ...muted }}>
          Aucun candidat retenu pour l’instant : il le devient une fois toutes ses étapes validées dans le{' '}
          <Link href={`/recruiter/pipeline/${jobId}`} className="font-semibold" style={{ color: 'var(--color-text)' }}>funnel</Link>. Son CV se prépare ensuite ici.
        </p>
      ) : retained.map(row => <RetainedCard key={row.appId} row={row} cvExport={cvExport} onGenerate={() => onGenerate(row)} />)}

      {banner && (
        <section aria-label={banner.title} className="rounded-[20px] px-5 sm:px-6 py-5 flex items-center gap-x-4 gap-y-3 flex-wrap" style={{ background: 'var(--color-text)', color: 'var(--color-surface)' }}>
          <div className="flex-1 basis-72 min-w-0">
            <p className="text-lg font-bold">{banner.title}</p>
            <p className="text-[13px]" style={{ opacity: 0.8 }}>{banner.text}</p>
          </div>
          {sendable.length > 0 && (
            <button type="button" onClick={() => onSend(sendable.map(r => r.appId))} className={`${button} h-12 px-4 text-sm bg-transparent`} style={{ border: '1px solid currentColor', color: 'inherit' }}>
              <Send className="h-4 w-4" aria-hidden />Envoyer au client
            </button>
          )}
          <Link href={reportHref(jobId)} className={`${button} h-12 px-5 text-[15px] font-bold`} style={{ background: 'var(--color-brand-orange)', color: '#1C1C1E' }}>
            <FileText className="h-4.5 w-4.5" aria-hidden />Voir le rapport du recrutement
          </Link>
        </section>
      )}
    </>
  )
}

function RetainedCard({ row, cvExport, onGenerate }: { row: ClientRow; cvExport: CvExportAccess | null; onGenerate: () => void }) {
  const { cv, on, hired } = row.retained!
  const files = cv !== null && typeof cv === 'object' ? cv : null
  const stale = cvStale(cv)
  const unavailable = row.hunterProfile ? 'Profil proposé par un chasseur de têtes : demandez-lui son CV, il n’a pas de CV format cabinet.'
    : cv === 'unreadable' ? 'CV enregistrés illisibles pour le moment : rechargez la page dans quelques instants.'
      : cv === 'gone' ? 'Le compte du candidat a été supprimé, son CV format cabinet avec lui.'
        : !cvExport ? '« CV format cabinet » est indisponible pour le moment.' : null
  return (
    <section aria-label={`CV format cabinet de ${row.name}`} className="rounded-[20px] p-5 sm:p-6 grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-start" style={cardStyle}>
      <div className="min-w-0 flex items-center gap-3.5">
        <span aria-hidden className="w-12 h-12 shrink-0 rounded-full inline-flex items-center justify-center font-semibold" style={{ background: 'var(--color-text)', color: 'var(--color-surface)' }}>{initialsOf(row.name)}</span>
        <div className="flex-1 min-w-0">
          <p className="text-xs" style={muted}>{hired ? 'Recrue validée' : 'Candidat retenu'}{on ? ` le ${on}` : ''}</p>
          <p className="text-[17px] font-semibold" style={{ color: 'var(--color-text)' }}>{row.name}</p>
        </div>
        {row.score !== undefined && <p className="text-[22px] font-bold tabular-nums" style={{ color: '#047857' }}>{row.score}<span className="text-[13px] font-medium" style={muted}>/100</span></p>}
      </div>

      <div className="min-w-0 flex flex-col gap-3">
        <div>
          <h2 className="font-bold" style={{ color: 'var(--color-text)', fontSize: 16 }}>Son CV format cabinet, en français et en anglais</h2>
          {!files && !unavailable && <p className="text-[13px] mt-0.5" style={muted}>Le contenu du CV est repris mot pour mot dans le modèle de votre cabinet. Seule l’identité est retirée.</p>}
        </div>
        {unavailable && <p className="text-[13px]" style={muted}>{unavailable}</p>}
        {files && <CvFiles candidateId={row.candidateId} name={row.name} cv={files} />}
        {stale && (
          <p className="flex items-start gap-2 text-[13px]" style={{ color: '#b45309' }}>
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
            {stale === 'cv' ? 'Le candidat a remplacé son CV depuis : générez une nouvelle version.' : 'Votre modèle Word a changé depuis : générez une nouvelle version.'}
          </p>
        )}
        {!unavailable && cvExport && (cvExport.template ? (
          <button type="button" onClick={onGenerate} className={`${button} self-start`} style={cvReady(cv) && !stale ? secondary : primary}>
            <FileText className="h-4 w-4" aria-hidden />{files ? (cvReady(files) ? 'Générer une nouvelle version' : 'Générer les deux versions') : 'Générer le CV'}
          </button>
        ) : (
          <Link href="/recruiter/cvtheque" className={`${button} self-start`} style={primary}>
            <FileText className="h-4 w-4" aria-hidden />Déposer d’abord le modèle de votre cabinet
          </Link>
        ))}
      </div>
    </section>
  )
}
