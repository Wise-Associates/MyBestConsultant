import type { CSSProperties, ReactNode } from 'react'
import { ChevronDown, Info } from 'lucide-react'
import { HoverCard } from '@/components/ui/hover-card'
import { CAP_RULES, CRITERION_HELP, criteriaOf, scoreAdjustment, type ScoreBreakdown } from '@/lib/score-breakdown'
import type { RecruiterWeights } from '@/lib/scoring-weights'
import { SOURCING_MIN_SCORE } from '@/lib/sourcing-rules'
import type { JobMatchResult } from '@/lib/matching-core'

// Détail d'un score dans le panneau d'un candidat du Matching IA (demande du 2026-11-05) : la part de chaque critère en pourcentage, ses
// points sur son poids, puis le total, le plafond qui l'abaisse et l'écart dû aux recommandations ; ce que mesure chaque
// critère au survol ou au toucher de son nom, et le mode de calcul complet dans les réglages de la notation (ScoringGuide). Calcul
// et textes : src/lib/score-breakdown.ts.

const muted: CSSProperties = { color: 'var(--color-text-muted)' }
const strong: CSSProperties = { color: 'var(--color-text)' }

/** Couleur de la barre, mêmes seuils que les pastilles de score de la page. */
const barColor = (percent: number) => (percent >= 85 ? '#10b981' : percent >= 70 ? '#3b82f6' : percent >= 55 ? '#f59e0b' : '#ef4444')
const pts = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })

/**
 * Un critère par ligne, sa barre, ses points ; jugements résumés au survol de la ligne, ou détaillés dessous avec les
 * passages du CV (`itemsOf`, score-passages.tsx).
 */
export function ScoreCriteriaList({ breakdown, match, itemsOf }: {
  breakdown: ScoreBreakdown; match: JobMatchResult & { score: number }
  itemsOf?: (criterion: string, weight: number) => ReactNode
}) {
  const adjustment = scoreAdjustment(match.source, match.score, breakdown.score, !!match.recommendation)
  return (
    <div>
      <ul aria-label="Détail du score" className={`flex flex-col ${itemsOf ? 'gap-5' : 'gap-2'}`}>
        {breakdown.parts.map(p => (
          <li key={p.key}>
            <div className="grid grid-cols-[96px_minmax(0,1fr)_52px] items-center gap-2.5 text-[12.5px]" title={`${p.label} : ${p.detail}`}>
              <HoverCard bare ariaLabel={`${p.label} : ce que mesure ce critère`}
                label={<span className="inline-flex items-center gap-1 font-medium" style={strong}>{p.label}<Info className="h-3 w-3" style={muted} aria-hidden /></span>}>
                <span className="block font-semibold mb-1">{p.label} · {p.max} points</span>
                {CRITERION_HELP[p.key]}
              </HoverCard>
              <span aria-hidden className="h-1.5 rounded-full overflow-hidden" style={{ background: 'color-mix(in srgb, var(--color-text) 8%, transparent)' }}>
                <span className="block h-full rounded-full" style={{ width: `${p.percent}%`, background: barColor(p.percent) }} />
              </span>
              <span className="text-right font-semibold tabular-nums" style={strong}>{pts(p.points)}/{p.max}</span>
            </div>
            {itemsOf?.(p.key, p.max)}
          </li>
        ))}
      </ul>
      {(breakdown.cap || adjustment) && (
        <p className="mt-2.5 text-[11.5px] leading-snug" style={muted}>
          Total des critères <b className="tabular-nums" style={strong}>{breakdown.total}</b>
          {breakdown.cap && <> · plafonné à <b className="tabular-nums" style={strong}>{breakdown.cap.value}</b> : {breakdown.cap.reason}</>}
          {adjustment && <> · {adjustment.label} <b className="tabular-nums" style={strong}>{adjustment.value > 0 ? '+' : '−'}{Math.abs(adjustment.value)}</b></>}
        </p>
      )}
    </div>
  )
}

const SCALE_TITLES = [
  { scale: 'matching', title: 'Matching des CV disponibles', who: 'base candidats, viviers, sourcing des AO' },
  { scale: 'final', title: 'Score final', who: 'candidatures et candidats ajoutés au funnel, screening du pipeline' },
] as const

/**
 * Mode de calcul des scores, replié : les deux barèmes (aux poids du recruteur, `weights`), preuves,
 * plafonds, recommandations, seuils.
 */
export function ScoringGuide({ weights }: { weights?: RecruiterWeights }) {
  return (
    <details className="group rounded-2xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer list-none rounded-2xl text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text) [&::-webkit-details-marker]:hidden"
        style={strong}>
        <span className="inline-flex items-center gap-2"><Info className="h-4 w-4" style={muted} aria-hidden />Comment le score est calculé</span>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" style={muted} aria-hidden />
      </summary>
      <div className="px-4 pb-4 text-xs leading-relaxed space-y-3" style={muted}>
        <p>
          L’IA ne donne pas de note. Elle compare les expériences du CV (postes, missions, projets, employeurs, durées) à
          l’offre et juge chaque critère par oui, partiel ou non. Chaque « oui » du contexte et des technologies doit citer
          une ligne d’expérience du CV, vérifiée par l’application : une compétence seulement listée dans le CV ne vaut que
          « partiel ». Quand les passages du CV ont été relevés, le détail d’un candidat les montre sous chaque critère, et
          « Voir dans le CV » les surligne dans le texte. Le score est ensuite calculé à partir de ces jugements : oui
          donne toute la part du critère, partiel la moitié, non rien. Deux barèmes : le matching trie les CV disponibles,
          le score final note les candidats du pipeline sur l’expérience, jamais sur les diplômes.
        </p>
        {SCALE_TITLES.map(({ scale, title, who }) => (
          <div key={scale}>
            <p className="font-semibold" style={strong}>{title} <span className="font-normal" style={muted}>({who})</span></p>
            <ul className="mt-1 space-y-2">
              {criteriaOf(scale, weights).map(c => (
                <li key={c.key}>
                  <span className="font-semibold" style={strong}>{c.label} · {c.weight} points{c.capped ? ' · essentiel' : ''}</span> — {c.help}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p>
          <span className="font-semibold" style={strong}>Plafonds des critères essentiels.</span> Un métier du titre non
          exercé limite le score à {CAP_RULES.role.non}, un métier seulement voisin à {CAP_RULES.role.partiel} ; un secteur
          exigé absent du parcours le limite à {CAP_RULES.domain.non}, un secteur voisin à {CAP_RULES.domain.partiel} ; tout
          autre critère essentiel qui manque (moins de {CAP_RULES.listMissingPercent} % des technologies demandées, lieu,
          séniorité, formation, langue, environnement du client) le limite à {CAP_RULES.missing}. Le plus bas s’applique :
          un critère essentiel qui manque ne se compense pas par les autres.
        </p>
        <p>
          <span className="font-semibold" style={strong}>Recommandations.</span> Les recommandations reçues par le
          candidat sur des expertises de l’offre ajustent le score, sans faire passer le seuil de {SOURCING_MIN_SCORE} à
          un candidat noté en dessous.
        </p>
        <p>
          <span className="font-semibold" style={strong}>Seuil.</span> À {SOURCING_MIN_SCORE} et plus, le candidat
          correspond à l’offre (filtre « Correspond », vivier, sourcing).
        </p>
      </div>
    </details>
  )
}
