// Composant client : importé seulement par mbc-search-home.tsx, qui fait partie du code navigateur.
import { useRef, useState } from 'react'
import { Briefcase, Building2, ChartNoAxesColumnIncreasing, MapPin, Star, X, type LucideIcon } from 'lucide-react'
import { HOME_CRITERIA, type CriterionKey, type CriterionValues } from '@/lib/mbc-search/brief-reading'
import { CRITERIA_LIMITS } from '@/lib/mbc-search/rules'
import { lineStrong, orangeInk } from './mbc-search-ui'

// Critères de l'accueil de MBC Search (ADR 0093), à droite du besoin : remplis pendant la saisie, ajoutés, modifiés ou
// retirés ici par le recruteur.

const ICONS: Record<CriterionKey, LucideIcon> = { title: Briefcase, place: MapPin, level: ChartNoAxesColumnIncreasing, skills: Star, sector: Building2 }
const rowId = (key: CriterionKey) => `mbc-critere-${key}`

function CriterionInput({ label, value, onDone }: { label: string; value: string; onDone: (value: string | null, focusRow: boolean) => void }) {
  // Une seule fin de saisie : retirer du document un champ qui a le focus peut aussi déclencher sa sortie (blur), et
  // Échap enregistrerait alors la valeur qu'il devait abandonner.
  const done = useRef(false)
  const finish = (next: string | null, focusRow: boolean) => {
    if (done.current) return
    done.current = true
    onDone(next, focusRow)
  }
  return (
    <input aria-label={label} placeholder={label} defaultValue={value} maxLength={CRITERIA_LIMITS.item} autoFocus onFocus={e => e.target.select()}
      onBlur={e => finish(e.target.value.trim(), false)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value.trim(), true) }
        if (e.key === 'Escape') finish(null, true)
      }}
      className="flex-1 min-w-0 h-10 rounded-lg px-2.5 text-base md:text-sm" style={{ background: 'var(--color-surface)', border: `1px solid ${lineStrong}`, color: 'var(--color-text)' }} />
  )
}

export function CriteriaPanel({ values, onChange }: { values: CriterionValues; onChange: (key: CriterionKey, value: string) => void }) {
  const [editing, setEditing] = useState<CriterionKey | null>(null)
  const missing = HOME_CRITERIA.filter(c => !values[c.key])
  const filled = HOME_CRITERIA.length - missing.length
  // Le champ ou la croix vient de disparaître : le focus revient à la ligne, pas en haut de la page.
  const focusRow = (key: CriterionKey) => requestAnimationFrame(() => document.getElementById(rowId(key))?.focus())

  return (
    <div className="px-4 md:px-6 pt-4 pb-2 border-t min-[77.5rem]:border-t-0 min-[77.5rem]:border-l"
      style={{ background: 'var(--color-background)', borderColor: 'var(--color-border)' }}>
      <div aria-live="polite" className="min-h-10 mb-1.5 text-[0.8125rem] leading-snug" style={{ color: 'var(--color-text-muted)' }}>
        <p className="text-[0.9375rem]" style={{ color: 'var(--color-text)', fontWeight: 600 }}>
          {filled === 0 ? 'Critères' : `${filled} critère${filled > 1 ? 's' : ''} sur ${HOME_CRITERIA.length}`}
        </p>
        <p>
          {filled === 0 ? 'Ils se remplissent pendant que vous écrivez'
            : missing.length === 0 ? 'Tous les critères sont remplis' : `À préciser : ${missing.map(c => c.label.toLowerCase()).join(', ')}`}
        </p>
      </div>
      <ul aria-label="Critères de la recherche">
        {HOME_CRITERIA.map(({ key, label }, i) => {
          const value = values[key]
          const Icon = ICONS[key]
          return (
            <li key={key} className="flex items-center gap-3 min-h-14" style={i > 0 ? { borderTop: '1px solid var(--color-border)' } : undefined}>
              <Icon className="h-5 w-5 shrink-0" strokeWidth={1.7} style={{ color: value ? orangeInk : 'var(--color-text-muted)' }} aria-hidden />
              {editing === key ? (
                <CriterionInput label={label} value={value} onDone={(next, focus) => {
                  setEditing(null)
                  if (next !== null && next !== value) onChange(key, next)
                  if (focus) focusRow(key)
                }} />
              ) : (
                <>
                  <button id={rowId(key)} type="button" onClick={() => setEditing(key)} title={value || undefined}
                    className="flex-1 min-w-0 min-h-12 text-left text-[0.9375rem]" style={{ color: 'var(--color-text)' }}>
                    {value ? (
                      <>
                        <span className="block text-[0.8125rem] leading-tight" style={{ color: 'var(--color-text-muted)' }}>{label}</span>
                        <span className="block truncate" style={{ fontWeight: 600 }}>{value}</span>
                      </>
                    ) : (
                      <span className="flex items-center justify-between gap-3" style={{ fontWeight: 500 }}>
                        {label} <span className="text-sm" style={{ color: orangeInk }}>Ajouter</span>
                      </span>
                    )}
                  </button>
                  {value && (
                    <button type="button" onClick={() => { onChange(key, ''); focusRow(key) }} aria-label={`Retirer : ${label}`}
                      className="inline-flex items-center justify-center w-11 h-11 md:w-8 md:h-8 rounded-lg shrink-0 hover:bg-[var(--color-border)]" style={{ color: 'var(--color-text-muted)' }}>
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
