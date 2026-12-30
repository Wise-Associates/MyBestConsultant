'use client'

import { useState } from 'react'
import { AlertCircle, Plus, Star, X } from 'lucide-react'
import { CRITERIA_LIMITS, type MbcRevealed } from '@/lib/mbc-search/rules'
import type { MbcEvaluation } from '@/lib/mbc-search/evaluation'

// Petits éléments partagés par les écrans de MBC Search (couleurs du thème du site seulement).

export const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
export const orangeTint = (pct: number) => `color-mix(in srgb, var(--color-brand-orange) ${pct}%, transparent)`
/** Orange de marque lisible en petit texte sur fond clair (contraste de 4,5 au moins ; l'orange pur : 2,8). */
export const orangeInk = 'color-mix(in srgb, var(--color-brand-orange) 72%, black)'
/** Bordure d'un champ ou d'un bouton, plus marquée qu'un filet. */
export const lineStrong = 'color-mix(in srgb, var(--color-text) 45%, var(--color-surface))'

/** État du profil complet d'une ligne : en cours, révélé, ou introuvable chez Apollo. */
export type Reveal = { state: 'loading' } | { state: 'done'; profile: MbcRevealed } | { state: 'missing' }

/** Évaluation d'un profil révélé par l'IA pendant la visite (non enregistrée). */
export type Evaluation = { state: 'loading' } | { state: 'done'; evaluation: MbcEvaluation } | { state: 'error'; text: string }

/**
 * Bouton « Enregistrer » d'une personne (ligne et panneau) : marque-page plein = enregistrée, un clic la retire.
 * `reason` : pourquoi il est grisé (affiché au survol et dans le panneau).
 */
/**
 * « Demander le téléphone » d'un profil révélé (ADR 0042) : compris dans la formule (formules payées), demande ou
 * relecture en cours, raison d'une demande impossible (sinon null), demander, vérifier une demande en attente.
 */
export type PhoneControl = { included: boolean; busy: boolean; disabled: string | null; onRequest: () => void; onCheck: () => void }
export type SaveButton = { saved: boolean; saving: boolean; disabled: boolean; reason: string | null; onToggle: () => void }

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-2xl p-4 text-sm"
      style={{ ...surface, borderColor: 'var(--color-brand-orange)', color: 'var(--color-text)' }}>
      <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} />
      {children}
    </p>
  )
}

const initials = (name: string) => name.split(/\s+/).filter(w => /^\p{L}/u.test(w)).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || '?'

/**
 * Photo du profil révélé posée sur ses initiales. Le cadre de taille fixe reste toujours : une photo d'Apollo expirée,
 * ou masquée par un bloqueur, retirait l'élément de la grille et décalait toutes les colonnes de la ligne.
 */
export function Avatar({ name, photoUrl, size = 40 }: { name: string; photoUrl?: string; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span aria-hidden className="relative rounded-full shrink-0 inline-flex items-center justify-center font-bold overflow-hidden"
      style={{ width: size, height: size, fontSize: size * 0.34, background: orangeTint(14), color: 'var(--color-text)' }}>
      {initials(name)}
      {photoUrl && photoUrl !== failed && (
        // Photo servie par Apollo depuis des hôtes variés : <img> simple, sans passer par l'optimiseur de Next.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl} alt="" referrerPolicy="no-referrer" onError={() => setFailed(photoUrl)} className="absolute inset-0 w-full h-full object-cover" />
      )}
    </span>
  )
}

/**
 * Valeurs d'un critère en puces, avec un champ pour en ajouter (Entrée ou +). `starred` : puces marquables
 * (compétences obligatoires), un clic sur l'étoile bascule.
 */
export function ChipField({ id, label, hint, placeholder, values, onChange, starred, onStar, limits = CRITERIA_LIMITS }: {
  id: string; label: string; hint?: string; placeholder: string; values: string[]; onChange: (v: string[]) => void
  starred?: string[]; onStar?: (v: string) => void
  /** Nombre de puces et longueur de chacune (critères par défaut ; étiquettes du suivi : FOLLOW_LIMITS). */
  limits?: { items: number; item: number }
}) {
  const [draft, setDraft] = useState('')
  const full = values.length >= limits.items
  const add = () => {
    const v = draft.trim().slice(0, limits.item)
    if (!v || full || values.some(x => x.toLowerCase() === v.toLowerCase())) return
    onChange([...values, v])
    setDraft('')
  }
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <label htmlFor={id} className="text-xs font-bold" style={{ color: 'var(--color-text)' }}>{label}</label>
        {hint && <span className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>{hint}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {values.map(v => {
          const on = starred?.some(s => s.toLowerCase() === v.toLowerCase()) ?? false
          return (
            <span key={v} className="inline-flex items-center gap-0.5 pl-1 pr-1 py-0.5 rounded-full text-xs font-semibold"
              style={on ? { background: orangeTint(12), border: '1px solid var(--color-brand-orange)', color: 'var(--color-text)' }
                : { ...surface, color: 'var(--color-text)' }}>
              {onStar ? (
                <button type="button" onClick={() => onStar(v)} aria-pressed={on} aria-label={on ? `${v} : obligatoire (cliquer pour rendre facultative)` : `${v} : facultative (cliquer pour rendre obligatoire)`}
                  className="rounded-full p-1 hover:opacity-70" style={{ color: on ? 'var(--color-brand-orange)' : 'var(--color-text-muted)' }}>
                  <Star className="h-3 w-3" fill={on ? 'currentColor' : 'none'} />
                </button>
              ) : <span className="w-1.5" />}
              {v}
              <button type="button" onClick={() => onChange(values.filter(x => x !== v))} aria-label={`Retirer ${v}`}
                className="rounded-full p-1 hover:opacity-70 focus-visible:outline-2" style={{ color: 'var(--color-text-muted)' }}>
                <X className="h-3 w-3" />
              </button>
            </span>
          )
        })}
      </div>
      <div className="mt-1.5 flex items-center gap-1 rounded-lg px-2" style={surface}>
        <input id={id} value={draft} onChange={e => setDraft(e.target.value)} onBlur={add} disabled={full} maxLength={limits.item}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          placeholder={full ? `${limits.items} au plus` : placeholder}
          className="flex-1 min-w-0 bg-transparent py-1.5 text-sm outline-none" style={{ color: 'var(--color-text)' }} />
        {draft.trim() && (
          <button type="button" onClick={add} aria-label={`Ajouter à ${label}`} className="rounded p-0.5" style={{ color: 'var(--color-text)' }}>
            <Plus className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  )
}

/** Interrupteur libellé (filtres de la recherche). */
export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5 text-sm cursor-pointer" style={{ color: 'var(--color-text)' }}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
      <span aria-hidden className="relative w-8 h-[18px] rounded-full shrink-0 transition-colors peer-focus-visible:outline peer-focus-visible:outline-2"
        style={{ background: checked ? 'var(--color-brand-orange)' : 'var(--color-border)' }}>
        <span className="absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white transition-all" style={{ left: checked ? 16 : 2 }} />
      </span>
    </label>
  )
}

/** Onglets « recherche » et « Sélection (N) » de MBC Search ; `count` null : personnes enregistrées illisibles. */
export function ViewTabs({ searchLabel, active, count, onSelect }: {
  searchLabel: string; active: 'search' | 'selection'; count: number | null; onSelect: (tab: 'search' | 'selection') => void
}) {
  return (
    <div role="tablist" aria-label="MBC Search" className="flex gap-6">
      {([['search', searchLabel], ['selection', `Sélection${count === null ? '' : ` (${count})`}`]] as const).map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={active === key} onClick={() => onSelect(key)}
          className="relative py-2.5 text-sm whitespace-nowrap" style={{ color: active === key ? 'var(--color-text)' : 'var(--color-text-muted)', fontWeight: active === key ? 600 : 500 }}>
          {label}
          {active === key && <span aria-hidden className="absolute left-0 right-0 bottom-0 h-0.5 rounded-full" style={{ background: 'var(--color-brand-orange)' }} />}
        </button>
      ))}
    </div>
  )
}

/** Profils complets révélés aujourd'hui, sur la limite de l'organisation ; sur mobile, les nombres seuls. */
export function RevealGauge({ used, limit }: { used: number; limit: number }) {
  return (
    <p className="inline-flex items-center gap-2.5 text-sm whitespace-nowrap" style={{ color: 'var(--color-text-muted)' }}
      title="Chaque profil complet coûte un crédit Apollo à la plateforme. Le compteur repart à zéro chaque jour (minuit UTC).">
      <span className="sr-only md:not-sr-only">Profils complets aujourd&apos;hui</span>
      <span aria-hidden className="hidden md:block w-[4.5rem] h-[5px] rounded-full overflow-hidden" style={{ background: 'var(--color-border)' }}>
        <span className="block h-full" style={{ width: `${Math.min(100, (used / limit) * 100)}%`, background: 'var(--color-brand-orange)' }} />
      </span>
      <strong className="tabular-nums" style={{ color: 'var(--color-text)', fontWeight: 600 }}>{used} / {limit}</strong>
      <span aria-hidden className="md:hidden -ml-1">profils</span>
    </p>
  )
}
