'use client'

import { Check } from 'lucide-react'
import type { AoOfferRow } from '@/lib/ao/filters'
import { AO_STEPS, canOpenStep, stepResult, type AoStep, type AoStepState } from '@/lib/ao/offer-steps'
import { BRAND, CONTRACT_LABEL, ENGAGEMENT_LABEL, REMOTE_LABEL, formatAmount } from '@/app/admin/candidats/labels'

// Page d'un appel d'offres en 5 étapes (ADR 0083) : la barre d'étapes et la carte « L'essentiel », visible à chaque étape.

/** Orange pastel du numéro de l'étape affichée (demande : pas de rond orange vif) ; opaque, il est posé sur l'anthracite. */
const PASTEL = `color-mix(in srgb, ${BRAND} 22%, white)`

/**
 * Barre des 5 étapes : l'étape affichée, les étapes faites (coche et résultat), celles qu'on ne peut pas encore ouvrir.
 * Sur une ligne à toutes les largeurs : sur mobile, seule l'étape affichée garde son nom à l'écran.
 */
export function AoOfferStepper({ current, state, onSelect }: { current: AoStep; state: AoStepState; onSelect: (step: AoStep) => void }) {
  return (
    <nav aria-label="Étapes de l’appel d’offres" className="rounded-2xl p-2" style={{ background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' }}>
      <ol className="flex gap-1 m-0 p-0 list-none">
        {AO_STEPS.map(({ step, label, hint }) => {
          const isCurrent = step === current
          const open = canOpenStep(step, state)
          const result = isCurrent ? null : stepResult(step, state, current)
          return (
            <li key={step} className={`min-w-0 sm:flex-1 ${isCurrent ? 'flex-1' : ''}`}>
              <button type="button" onClick={() => onSelect(step)} disabled={!open} aria-current={isCurrent ? 'step' : undefined}
                className="w-full min-h-[52px] flex items-center gap-2 px-1.5 sm:px-2 lg:gap-2.5 lg:px-3 py-2 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
                style={isCurrent
                  ? { background: 'var(--admin-fg)', color: 'var(--admin-panel)', border: 'none' }
                  : { background: 'transparent', color: open ? 'var(--admin-fg)' : 'var(--admin-fg-muted)', border: 'none', opacity: open ? 1 : 0.6 }}>
                {result
                  ? (
                    <span className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center" style={{ background: 'rgba(4,120,87,0.1)', color: '#047857' }}>
                      <Check size={15} strokeWidth={2.5} aria-hidden />
                    </span>
                  )
                  : (
                    <span className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-[13px] font-bold tabular-nums"
                      style={isCurrent ? { background: PASTEL, color: '#9a3412' } : { border: '1px solid var(--admin-line-strong)' }}>
                      {step}
                    </span>
                  )}
                <span className={isCurrent ? 'min-w-0' : 'min-w-0 sr-only sm:not-sr-only'}>
                  <span className="block text-[13px] font-semibold">{label}</span>
                  <span className={`text-xs ${result ? 'block' : 'hidden lg:block'}`} style={{ color: isCurrent ? 'var(--admin-line)' : result ? '#047857' : 'var(--admin-fg-muted)' }}>
                    {result ?? hint}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** Les informations clés de l'AO (internes : client compris), à droite de chaque étape. */
export function AoOfferEssentials({ row }: { row: AoOfferRow }) {
  const facts: [string, string][] = [
    ['Client', row.companyName || 'Non précisé'],
    ['Lieu', [row.location, row.remote ? REMOTE_LABEL[row.remote] : ''].filter(Boolean).join(', ') || '—'],
    ['Démarrage', row.startDate || '—'],
    ['Durée', row.duration || '—'],
    ['Type de mission', ENGAGEMENT_LABEL[row.engagement]],
    ['Contrat', CONTRACT_LABEL[row.contractType]],
    ['TJM / salaire', formatAmount(row.salary, row.contractType)],
    ['Expérience', row.experience || '—'],
    ['Date limite', row.deadline || '—'],
  ]
  return (
    <section aria-labelledby="ao-essentials-title" className="rounded-2xl p-4" style={{ background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' }}>
      {/* Taille dans le style : la règle globale des titres de globals.css l'emporte sur les classes. */}
      <h2 id="ao-essentials-title" className="uppercase mb-2.5" style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 600, letterSpacing: '0.06em', color: 'var(--admin-fg-muted)' }}>L’essentiel</h2>
      <dl className="grid gap-x-3 gap-y-1.5 text-[13px] m-0" style={{ gridTemplateColumns: 'auto 1fr' }}>
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt style={{ color: 'var(--admin-fg-muted)' }}>{label}</dt>
            <dd className="m-0 font-medium min-w-0 break-words" style={{ color: 'var(--admin-fg)' }}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
