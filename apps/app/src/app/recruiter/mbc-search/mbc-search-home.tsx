// Composant client : importé seulement par mbc-search-client.tsx (« use client »), qui en fait du code navigateur.
import { useMemo, useRef, type FormEvent } from 'react'
import { Search } from 'lucide-react'
import {
  briefWithCriteria, criterionValues, launchProblem, readBrief, type CriterionEdits, type CriterionKey,
} from '@/lib/mbc-search/brief-reading'
import { CRITERIA_LIMITS } from '@/lib/mbc-search/rules'
import type { MbcSearchEntry } from '@/lib/mbc-search/history'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'
import { ErrorNote, orangeInk } from './mbc-search-ui'
import { CriteriaPanel } from './mbc-search-criteria'
import { PreviousSearches } from './mbc-search-previous'

// Accueil de MBC Search (maquette du 2026-12-30, ADR 0093) : le recruteur écrit à gauche, les critères se remplissent à
// droite (brief-reading.ts, sans IA) ; « Lancer la recherche » ouvre la conversation. Puis ses recherches précédentes.

// Besoins d'exemple, fictifs, montrés tant que rien n'est écrit.
const EXAMPLES = [
  'Data engineer senior à Lyon, Spark et Kafka, passé par la banque',
  'Chef de projet SAP FI/CO confirmé en Île-de-France',
  'Consultant AMOA assurance à Nantes, Solvabilité II',
]

/** Besoin en cours d'écriture : gardé par la page tant que la recherche n'est pas lancée (onglet « Sélection » et retour). */
export interface HomeDraft {
  text: string
  /** Critères écrits par le recruteur : ils l'emportent sur ceux du texte. */
  typed: CriterionEdits
  /** Critères du texte qu'il a retirés (la valeur retirée : une autre, écrite ensuite, s'affiche). */
  removed: CriterionEdits
}
export const EMPTY_DRAFT: HomeDraft = { text: '', typed: {}, removed: {} }

type Filters = { emailOnly: boolean; recentOnly: boolean }

export function MbcSearchHome({
  firstName, configured, draft, onDraft, direct, onDirect, filters, onFilters, entries, historyAvailable, historyBusy, historyNote, resumeTitle,
  onStart, onOpenEntry, onRemoveEntry, onResume,
}: {
  firstName: string
  configured: boolean
  draft: HomeDraft
  onDraft: (d: HomeDraft) => void
  direct: boolean
  onDirect: (v: boolean) => void
  filters: Filters
  onFilters: (f: Filters) => void
  entries: MbcSearchEntry[]
  historyAvailable: boolean
  historyBusy: boolean
  historyNote: string | null
  resumeTitle: string | null
  onStart: (brief: string) => void
  onOpenEntry: (e: MbcSearchEntry, edit: boolean) => void
  onRemoveEntry: (e: MbcSearchEntry) => void
  onResume: () => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const { text, typed, removed } = draft
  const read = useMemo(() => readBrief(text), [text])
  const values = criterionValues(read, typed, removed)
  const brief = briefWithCriteria(text, read, typed, removed)
  const problem = launchProblem(text, values, brief)
  const ready = configured && problem === null

  const changeCriterion = (key: CriterionKey, value: string) => onDraft({
    text,
    typed: { ...typed, [key]: value },
    removed: { ...removed, [key]: value ? '' : read[key] },
  })
  const launch = (e?: FormEvent) => {
    e?.preventDefault()
    if (ready) onStart(brief)
  }

  return (
    <div className={`${PAGE_WIDTH} pt-3 md:pt-5 pb-14`}>
      {/* Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes. */}
      <h1 className="mb-4 md:mb-5" style={{ color: 'var(--color-text)', fontWeight: 300, fontSize: 'clamp(1.6875rem, 1.35rem + 1.4vw, 2.125rem)', lineHeight: 1.15, letterSpacing: '-0.022em' }}>
        Bonjour{firstName ? ` ${firstName}` : ''}, qui cherchez-vous&nbsp;?
      </h1>

      {!configured && <div className="mb-4"><ErrorNote>La recherche n&apos;est pas encore activée sur la plateforme (clé Apollo manquante). Contactez le support.</ErrorNote></div>}

      {/* Gris de la bordure choisi par l'utilisateur (2026-12-30), le même que le champ soit sélectionné ou non. */}
      <form onSubmit={launch}
        className="grid rounded-2xl overflow-hidden min-[77.5rem]:grid-cols-[minmax(0,1fr)_20.5rem] min-[93.75rem]:grid-cols-[minmax(0,1fr)_23.75rem]"
        style={{ background: 'var(--color-surface)', border: '1px solid color-mix(in srgb, #bbbbbb 45%, var(--color-surface))' }}>
        <div className="@container flex flex-col min-w-0 min-h-64 min-[77.5rem]:min-h-[22.5rem]">
          <label htmlFor="mbc-brief" className="sr-only">Profil recherché</label>
          <textarea id="mbc-brief" ref={input} value={text} onChange={e => onDraft({ ...draft, text: e.target.value })} maxLength={CRITERIA_LIMITS.brief}
            disabled={!configured} autoFocus aria-describedby={problem ? 'mbc-brief-problem' : undefined}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); launch() } }}
            placeholder="Décrivez le profil ou collez une fiche de poste"
            className="flex-1 w-full min-h-36 resize-none bg-transparent outline-none px-4 md:px-6 pt-4 md:pt-6 pb-2 text-[1.0625rem] md:text-xl leading-normal placeholder:text-[var(--color-text-muted)]"
            style={{ color: 'var(--color-text)' }} />
          {!text.trim() && (
            <div className="px-4 md:px-6 pb-4 flex flex-col items-start text-sm">
              <p className="mb-0.5" style={{ color: 'var(--color-text-muted)' }}>Ou partez d&apos;un exemple</p>
              {EXAMPLES.map(example => (
                <button key={example} type="button" disabled={!configured} onClick={() => { onDraft({ ...draft, text: example }); input.current?.focus() }}
                  className="py-2 md:py-1.5 text-left font-medium underline underline-offset-4 decoration-[var(--color-border)] hover:decoration-[var(--color-brand-orange)] disabled:opacity-40"
                  style={{ color: 'var(--color-text)' }}>
                  {example}
                </button>
              ))}
            </div>
          )}
          {problem && <p id="mbc-brief-problem" role="status" className="px-4 md:px-6 pb-3 text-sm" style={{ color: 'var(--color-text-muted)' }}>{problem}</p>}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3.5 px-4 md:pl-6 py-3.5" style={{ borderTop: '1px solid var(--color-border)' }}>
            <fieldset className="flex w-full md:w-auto rounded-[0.5625rem] p-[3px]" style={{ background: 'color-mix(in srgb, var(--color-text) 7%, var(--color-surface))' }}>
              <legend className="sr-only">Façon de chercher</legend>
              {([[false, 'Questions d’abord'], [true, 'Recherche directe']] as const).map(([value, label]) => (
                <label key={label} className="flex-1 cursor-pointer text-center text-sm whitespace-nowrap">
                  <input type="radio" name="mbc-mode" checked={direct === value} onChange={() => onDirect(value)} className="sr-only peer" />
                  <span className="block px-1.5 md:px-3 py-2.5 md:py-1.5 rounded-[0.4375rem] font-medium border border-transparent peer-checked:font-semibold peer-checked:bg-[var(--color-surface)] peer-checked:border-[var(--color-border)] peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--color-text)]"
                    style={{ color: 'var(--color-text)' }}>{label}</span>
                </label>
              ))}
            </fieldset>
            {/* L'une sous l'autre quand la carte est juste trop étroite pour tout tenir sur une ligne : le bouton y reste. */}
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm @min-[49.75rem]:@max-[59.5rem]:flex-col @min-[49.75rem]:@max-[59.5rem]:gap-y-0" style={{ color: 'var(--color-text)' }}>
              {([['emailOnly', 'E-mail disponible'], ['recentOnly', 'Profil mis à jour (6 mois)']] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 min-h-8 cursor-pointer">
                  <input type="checkbox" checked={filters[key]} onChange={e => onFilters({ ...filters, [key]: e.target.checked })} className="w-[1.0625rem] h-[1.0625rem]" style={{ accentColor: orangeInk }} />
                  {label}
                </label>
              ))}
            </div>
            {/* Texte foncé sur l'orange (maquette) : contraste de 5, contre 2,8 pour du blanc. */}
            <button type="submit" disabled={!ready}
              className="w-full md:w-auto md:ml-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-[0.625rem] text-[0.9375rem] font-semibold disabled:cursor-not-allowed enabled:hover:brightness-110"
              style={ready ? { background: 'var(--color-brand-orange)', color: 'var(--color-text)' }
                : { background: 'color-mix(in srgb, var(--color-text) 7%, var(--color-surface))', color: 'var(--color-text-muted)' }}>
              <Search className="h-5 w-5" strokeWidth={1.8} aria-hidden /> Lancer la recherche
            </button>
          </div>
        </div>
        <CriteriaPanel values={values} onChange={changeCriterion} />
      </form>

      <PreviousSearches entries={entries} available={historyAvailable} busy={historyBusy} configured={configured} note={historyNote} resumeTitle={resumeTitle}
        onOpen={onOpenEntry} onRemove={onRemoveEntry} onResume={onResume} />
    </div>
  )
}
