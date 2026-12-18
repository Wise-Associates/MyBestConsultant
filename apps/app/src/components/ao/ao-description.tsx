import type { CSSProperties } from 'react'
import { Building2, CalendarClock, ListChecks, UserCheck, type LucideIcon } from 'lucide-react'
import { parseDescription, type DescriptionBlock, type DescriptionSection, type SectionKind } from '@/lib/description-sections'
import { BRAND } from '@/app/admin/candidats/labels'

// Description d'une offre AO lue par l'admin : les missions demandées et le profil attendu sont
// mis en avant (cartes), le contexte et les modalités restent en texte simple, aéré.

const SECTION_UI: Record<SectionKind, { icon?: LucideIcon; highlight: boolean; card?: CSSProperties }> = {
  context: { icon: Building2, highlight: false },
  tasks: { icon: ListChecks, highlight: true, card: { background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' } },
  // Orange de la marque à 6 % (fond) et 20 % (bordure) : le profil est ce que l'admin compare aux consultants.
  profile: { icon: UserCheck, highlight: true, card: { background: `${BRAND}0F`, border: `1px solid ${BRAND}33`, borderLeft: `3px solid ${BRAND}` } },
  terms: { icon: CalendarClock, highlight: false },
  other: { highlight: false },
}

/** Libellé court en tête de ligne (« Rémunération : … ») : mis en gras pour la lecture en diagonale. */
const LEAD_LABEL = /^([^:]{2,40}?)\s*:\s+(.+)$/

export function AoDescription({ text }: { text: string }) {
  const sections = parseDescription(text)
  if (sections.length === 0) return <p className="text-sm" style={{ color: 'var(--admin-fg-muted)' }}>—</p>
  // Missions et profil se suivent : côte à côte dès que la place le permet, les autres sections sur toute la largeur.
  return <div className="flex flex-wrap gap-4">{sections.map((s, i) => <Section key={i} section={s} />)}</div>
}

function Section({ section }: { section: DescriptionSection }) {
  const { icon: Icon, highlight, card } = SECTION_UI[section.kind]
  return (
    <div className={card ? 'min-w-0 flex-[1_1_28rem] rounded-xl p-4 space-y-2.5' : 'min-w-0 basis-full space-y-2.5'} style={card}>
      {section.title && (
        // Taille en ligne : la règle globale `h3` (globals.css, hors couche) l'emporte sur `text-sm`.
        <h3 className="flex items-center gap-2 text-admin-fg" style={{ fontSize: 15, fontWeight: 600 }}>
          {Icon && <Icon size={15} aria-hidden style={{ color: highlight ? BRAND : 'var(--admin-fg-muted)' }} />}
          {section.title}
        </h3>
      )}
      {section.blocks.map((block, i) => <Block key={i} block={block} highlight={highlight} />)}
    </div>
  )
}

function Block({ block, highlight }: { block: DescriptionBlock; highlight: boolean }) {
  const color = highlight ? 'var(--admin-fg)' : 'var(--admin-fg-muted)'
  if (block.type === 'paragraph') {
    return <p className="text-sm leading-relaxed" style={{ color, maxWidth: '56rem' }}><Inline text={block.text} /></p>
  }
  return (
    <ul className="space-y-1.5">
      {block.items.map((item, i) => {
        const lead = LEAD_LABEL.exec(item)
        const labelled = lead && lead[1].split(/\s+/).length <= 3
        return (
          <li key={i} className="flex gap-2.5 text-sm leading-relaxed" style={{ color }}>
            <span aria-hidden className="shrink-0 rounded-full" style={{ width: 5, height: 5, marginTop: 9, background: highlight ? BRAND : 'var(--admin-hover)' }} />
            <span>{labelled ? <><Strong>{lead[1].replace(/\*\*/g, '')}</Strong> : <Inline text={lead[2]} /></> : <Inline text={item} />}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** « **gras** » et « *italique* » écrits par l'IA. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g).map((part, i) => {
        if (i % 2 === 0) return part
        return part.startsWith('**') ? <Strong key={i}>{part.slice(2, -2)}</Strong> : <em key={i}>{part.slice(1, -1)}</em>
      })}
    </>
  )
}

function Strong({ children }: { children: string }) {
  return <strong className="font-semibold" style={{ color: 'var(--admin-fg)' }}>{children}</strong>
}
