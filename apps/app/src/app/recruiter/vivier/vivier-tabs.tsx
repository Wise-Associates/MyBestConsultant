'use client'

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'

export type VivierView = 'general' | 'offres'

// Vivier général d'abord : la vue par défaut depuis le 2026-12-10 (demande de l'utilisateur, maquette « Viviers —
// redesign » ; avant : la liste des offres, demande du 2026-10-28).
const TABS: { id: VivierView; label: string }[] = [
  { id: 'general', label: 'Vivier général' },
  { id: 'offres', label: 'Viviers par offre' },
]

// « Viviers » montre une vue à la fois (demande du 2026-10-28 : les CV du vivier général ne doivent pas repousser
// la liste des offres). Les deux vues restent montées, masquées par `hidden` : un import ou une synchronisation en cours
// continue d'une vue à l'autre. Vue par défaut : le vivier général ; la liste des offres est gardée dans l'adresse
// (?vue=offres), pour que « Précédent » la retrouve. Toute autre valeur, dont ?vue=general des liens écrits avant le
// 2026-12-10, ouvre le vivier général.
export function VivierTabs({ heading, counts, general, offers }: {
  /** Titre de la page, à gauche des onglets (maquette du 2026-12-10). */
  heading: ReactNode
  counts: Record<VivierView, number>
  general: ReactNode
  offers: ReactNode
}) {
  // L'adresse fait foi : un onglet l'écrit (history.replaceState, que Next reporte dans useSearchParams), et le lien
  // « Viviers » du menu, sans ?vue, ramène au vivier général alors que la page reste montée (demande du 2026-12-10).
  const urlView: VivierView = useSearchParams().get('vue') === 'offres' ? 'offres' : 'general'
  // Le clic affiche son onglet tout de suite ; l'adresse écrite arrive juste après (transition de Next).
  const [view, setView] = useState(urlView)
  const [seenUrlView, setSeenUrlView] = useState(urlView)
  if (urlView !== seenUrlView) {
    setSeenUrlView(urlView)
    setView(urlView)
  }
  const tabRefs = useRef<Partial<Record<VivierView, HTMLButtonElement | null>>>({})

  function select(next: VivierView) {
    setView(next)
    const url = new URL(window.location.href)
    if (next === 'general') url.searchParams.delete('vue')
    else url.searchParams.set('vue', next)
    window.history.replaceState(null, '', url)
  }

  // Flèches gauche / droite entre les onglets (motif ARIA des onglets).
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = TABS[(index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length].id
    select(next)
    tabRefs.current[next]?.focus()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        {heading}
        <div role="tablist" aria-label="Vues du vivier" className="flex w-full sm:w-auto gap-1 rounded-xl p-1"
          style={{ background: 'color-mix(in srgb, var(--color-text) 6%, transparent)' }}>
          {TABS.map(({ id, label }, index) => {
            const active = view === id
            return (
              <button key={id} type="button" role="tab" id={`vivier-tab-${id}`} aria-selected={active} aria-controls={`vivier-panel-${id}`}
                tabIndex={active ? 0 : -1} ref={el => { tabRefs.current[id] = el }}
                onClick={() => select(id)} onKeyDown={e => onKeyDown(e, index)}
                className="flex flex-1 sm:flex-none items-center justify-center gap-2 min-h-11 rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                style={active
                  ? { background: 'var(--color-surface)', color: 'var(--color-text)', boxShadow: '0 1px 3px color-mix(in srgb, var(--color-text) 12%, transparent)' }
                  : { background: 'transparent', color: 'var(--color-text-muted)' }}>
                <span className="truncate">{label}</span>
                <span className="rounded-full px-2 py-0.5 text-xs font-bold tabular-nums"
                  style={active
                    ? { background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }
                    : { background: 'color-mix(in srgb, var(--color-text) 8%, transparent)', color: 'var(--color-text)' }}>
                  {counts[id]}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div role="tabpanel" id="vivier-panel-general" aria-labelledby="vivier-tab-general" hidden={view !== 'general'}>{general}</div>
      <div role="tabpanel" id="vivier-panel-offres" aria-labelledby="vivier-tab-offres" hidden={view !== 'offres'}>{offers}</div>
    </div>
  )
}
