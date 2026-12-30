// Composant client : importé seulement par mbc-search-home.tsx, qui fait partie du code navigateur.
import { useState } from 'react'
import { ArrowRight, Bookmark, History, MessageSquareText, X } from 'lucide-react'
import type { MbcSearchEntry } from '@/lib/mbc-search/history'
import { searchAction, searchSummary } from '@/lib/mbc-search/previous-searches'
import { lineStrong, orangeInk, orangeTint, surface } from './mbc-search-ui'

// « Recherches précédentes » de l'accueil de MBC Search (ADR 0093) : un tableau, une ligne empilée par recherche sous 1024 px.

type Filter = 'all' | 'saved' | 'history'
/** Lignes montrées avant « Afficher les N recherches ». */
const SHORT_LIST = 6

const shortDate = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })
}
const EMPTY_FILTER: Record<Filter, string> = {
  all: '',
  saved: 'Aucune recherche enregistrée : ouvrez une recherche, puis cliquez sur son marque-page pour la garder avec sa discussion.',
  history: 'Aucune recherche dans l’historique : les vôtres sont toutes enregistrées.',
}

export function PreviousSearches({ entries, available, busy, configured, note, resumeTitle, onOpen, onRemove, onResume }: {
  entries: MbcSearchEntry[]
  /** Faux : historique illisible ou non activé. */
  available: boolean
  busy: boolean
  configured: boolean
  note: string | null
  /** Conversation en cours (quittée par « Nouvelle recherche » ou la flèche) : on peut y revenir. */
  resumeTitle: string | null
  /** `edit` : ouvrir les critères au lieu de relancer la recherche telle quelle. */
  onOpen: (e: MbcSearchEntry, edit: boolean) => void
  onRemove: (e: MbcSearchEntry) => void
  onResume: () => void
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [showAll, setShowAll] = useState(false)
  const saved = entries.filter(e => e.pinned)
  const unsaved = entries.filter(e => !e.pinned)
  const lists: Record<Filter, MbcSearchEntry[]> = { all: [...saved, ...unsaved], saved, history: unsaved }
  const listed = lists[filter]
  const shown = showAll ? listed : listed.slice(0, SHORT_LIST)

  return (
    <section className="mt-8" aria-labelledby="mbc-previous">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 mb-2">
        {/* Tailles des titres écrites en style : la règle globale (globals.css, modèle du site) l'emporte sur les classes. */}
        <h2 id="mbc-previous" className="w-full md:w-auto" style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4, letterSpacing: '-0.01em' }}>Recherches précédentes</h2>
        {entries.length > 0 && (
          <div role="group" aria-label="Recherches à afficher" className="flex gap-5 text-sm">
            {([['all', 'Toutes'], ['saved', 'Enregistrées'], ['history', 'Historique']] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className="py-2 md:py-1 whitespace-nowrap"
                style={{ color: filter === key ? 'var(--color-text)' : 'var(--color-text-muted)', fontWeight: 500, borderBottom: `2px solid ${filter === key ? 'var(--color-brand-orange)' : 'transparent'}` }}>
                {label} ({lists[key].length})
              </button>
            ))}
          </div>
        )}
      </div>

      {resumeTitle && (
        <button type="button" onClick={onResume}
          className="w-full my-3 text-left text-sm rounded-xl px-4 py-3 flex items-center gap-3"
          style={{ border: '1px solid var(--color-brand-orange)', background: orangeTint(5), color: 'var(--color-text)' }}>
          <MessageSquareText className="h-4 w-4 shrink-0" style={{ color: orangeInk }} aria-hidden />
          <span className="flex-1 min-w-0 truncate"><span className="font-semibold">Reprendre la conversation</span> · {resumeTitle}</span>
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
        </button>
      )}
      {note && <p role="status" className="text-sm my-2" style={{ color: 'var(--color-text-muted)' }}>{note}</p>}

      {!available ? (
        <p className="text-sm rounded-xl px-4 py-3" style={{ ...surface, color: 'var(--color-text-muted)' }}>
          Historique indisponible pour le moment : la recherche fonctionne, sans garder vos recherches.
        </p>
      ) : listed.length === 0 ? (
        <p className="text-sm py-3" style={{ color: 'var(--color-text-muted)' }}>
          {entries.length === 0 ? 'Aucune pour le moment : vos recherches apparaîtront ici, avec leurs critères et le nombre de profils trouvés.' : EMPTY_FILTER[filter]}
        </p>
      ) : (
        <>
          <table className="w-full text-[0.9375rem] block lg:table lg:table-fixed" style={{ color: 'var(--color-text)' }}>
            <thead className="sr-only lg:not-sr-only lg:table-header-group">
              <tr className="text-left text-[0.8125rem]" style={{ color: 'var(--color-text-muted)', borderBottom: '1px solid var(--color-border)' }}>
                <th scope="col" className="font-medium py-2 pl-1 pr-3 w-[32%]">Recherche</th>
                <th scope="col" className="font-medium py-2 px-3">Critères</th>
                <th scope="col" className="font-medium py-2 px-3 text-right w-32 xl:w-44">Profils</th>
                <th scope="col" className="font-medium py-2 px-3 w-24">Date</th>
                <th scope="col" className="w-40"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="block lg:table-row-group">
              {shown.map(e => {
                const action = searchAction(e)
                const summary = searchSummary(e)
                return (
                  <tr key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 py-3.5 lg:table-row lg:hover:bg-[var(--color-background)]"
                    style={{ borderBottom: '1px solid var(--color-border)' }}>
                    <td className="col-span-2 lg:h-[3.25rem] lg:pl-1 lg:pr-3">
                      <span className="flex items-center gap-3 font-semibold">
                        {e.pinned
                          ? <Bookmark className="h-5 w-5 shrink-0" fill="currentColor" strokeWidth={1.7} style={{ color: 'var(--color-brand-orange)' }} aria-label="Recherche enregistrée" />
                          : <History className="h-5 w-5 shrink-0" strokeWidth={1.7} style={{ color: 'var(--color-text-muted)' }} aria-hidden />}
                        <span className="min-w-0 break-words lg:truncate" title={e.name}>{e.name}</span>
                      </span>
                    </td>
                    <td className="col-span-2 text-sm lg:text-[0.9375rem] lg:px-3 text-[var(--color-text-muted)] lg:text-[var(--color-text)]">
                      <span className="block line-clamp-2 lg:line-clamp-1" title={summary}>{summary}</span>
                    </td>
                    <td className="col-start-1 text-sm lg:text-[0.9375rem] lg:px-3 lg:text-right tabular-nums">
                      {action.note && <span className="text-[0.8125rem] font-medium mr-2 lg:block lg:mr-0 lg:leading-tight xl:inline xl:mr-2.5" style={{ color: orangeInk }}>{action.note}</span>}
                      <span className="whitespace-nowrap">{e.total.toLocaleString('fr-FR')}<span className="lg:sr-only"> profil{e.total > 1 ? 's' : ''}</span></span>
                    </td>
                    <td className="col-start-1 text-sm lg:px-3 whitespace-nowrap tabular-nums" style={{ color: 'var(--color-text-muted)' }}>{shortDate(e.lastRunAt)}</td>
                    <td className="col-start-2 row-start-3 row-span-2 self-center">
                      <span className="flex items-center justify-end gap-1.5">
                        <button type="button" onClick={() => onOpen(e, action.edit)} disabled={!configured || busy}
                          className="min-w-[6.5rem] h-11 lg:h-9 px-3 rounded-lg text-sm font-semibold disabled:opacity-40 hover:border-[var(--color-text)]!"
                          style={{ background: 'var(--color-surface)', border: `1px solid ${lineStrong}`, color: 'var(--color-text)' }}>
                          {action.label}<span className="sr-only"> : {e.name}</span>
                        </button>
                        <button type="button" onClick={() => onRemove(e)} disabled={busy}
                          aria-label={e.pinned ? `Retirer ${e.name} des recherches enregistrées` : `Supprimer ${e.name} de l'historique`}
                          title={e.pinned ? 'Retirer des recherches enregistrées' : 'Supprimer de l’historique'}
                          className="inline-flex items-center justify-center w-11 h-11 lg:w-8 lg:h-8 rounded-lg shrink-0 disabled:opacity-40 hover:bg-[var(--color-border)]" style={{ color: 'var(--color-text-muted)' }}>
                          <X className="h-4 w-4" aria-hidden />
                        </button>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {listed.length > shown.length && (
            <button type="button" onClick={() => setShowAll(true)} className="mt-3 py-2 text-sm font-semibold underline-offset-4 hover:underline" style={{ color: 'var(--color-text)' }}>
              Afficher les {listed.length} recherches
            </button>
          )}
        </>
      )}
    </section>
  )
}
