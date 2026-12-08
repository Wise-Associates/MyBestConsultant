import Link from 'next/link'
import { ArrowRight, Check } from 'lucide-react'
import { JobFamilies } from './job-families'
import { CREAM, GOLD, GOLD_INK, GOLD_TEXT, HERO_GRADIENT, SAND, SOFT_INK } from './palette'
import styles from './method-steps.module.css'

export const metadata = {
  title: 'MBC Agency — Agence de recrutement spécialisée dans l\'IT | MyBestConsultant',
  description: '72 heures pour vous présenter des profils IT ciblés, en CDI ou freelance. Le recrutement IT nouvelle génération : humain, précis et réactif.',
}

// Page de présentation de MBC Agency (refonte du 2026-12-16). Tous les textes viennent de la présentation de l'agence
// (« MBC Agency V4 », 11 pages) : ne rien ajouter qui n'y figure pas. Les clients cités ont donné leur accord.

const CONTACT_HREF = '/contact?sujet=agence'

type Item = { title: string; text: string }

const STEPS: Item[] = [
  { title: 'Cadrage', text: 'Comprendre le besoin, les compétences et le contexte.' },
  { title: 'Sourcing', text: 'Identifier les profils pertinents avec des outils intelligents.' },
  { title: 'Qualification', text: 'Échanger avec les candidats et vérifier les critères clés.' },
  { title: 'Présentation', text: 'Transmettre une sélection ciblée et organiser les échanges.' },
]

const OFFERS: (Item & { background: string })[] = [
  { title: 'CDI', text: 'Renforcez durablement vos équipes avec des talents adaptés.', background: 'var(--color-surface)' },
  { title: 'Freelance', text: 'Mobilisez des experts pour vos projets et besoins ponctuels.', background: GOLD },
]

const CRITERIA = ['Compétences', 'Disponibilité', 'Mobilité', 'Attentes qualifiées']

const VALUES: Item[] = [
  { title: 'Une équipe accessible', text: 'Des échanges directs et une relation de confiance.' },
  { title: 'Une spécialisation IT', text: 'Comprendre les métiers, les compétences et les enjeux de vos projets.' },
  { title: 'Une approche moderne', text: 'Associer expertise humaine et outils de sourcing intelligents.' },
]

const LOCAL: Item[] = [
  { title: 'Recherche géographique ciblée', text: 'Prise en compte de vos sites et bassins d’emploi.' },
  { title: 'Modes de travail', text: 'Présentiel, hybride ou télétravail selon vos besoins.' },
  { title: 'Mobilité et disponibilité', text: 'Des critères intégrés dès la qualification.' },
]

const CLIENTS = ['Wise Associates', 'MPG Partners', 'Alcyon']

const REASONS: Item[] = [
  { title: 'Rapidité', text: 'Un engagement de présentation sous 72\u00a0heures.' },
  { title: 'Précision', text: 'Une sélection spécialisée IT et cyber.' },
  { title: 'Proximité humaine', text: 'Des échanges directs, au-delà du simple CV.' },
  { title: 'Ancrage local', text: 'Une recherche adaptée à vos contraintes de mobilité.' },
]

// Tailles écrites ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes.
const H2_STYLE: React.CSSProperties = { color: 'var(--color-text)', fontSize: 'clamp(34px, 4.6vw, 60px)', fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 1.04, textWrap: 'balance' }
const WRAP = 'mx-auto max-w-[1240px] px-4 sm:px-6'
const SECTION = `${WRAP} py-16 lg:py-28`
const hairline = { borderTop: '1px solid var(--color-border)' } as const

function ContactButton() {
  return (
    <Link href={CONTACT_HREF}
      className="inline-flex min-h-14 items-center gap-2.5 whitespace-nowrap rounded-full px-5 sm:px-7 text-[15px] sm:text-[17px] font-semibold no-underline transition-transform hover:-translate-y-0.5 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-text)]"
      style={{ background: 'var(--color-text)', color: 'var(--color-surface)' }}>
      Confiez-nous votre recherche <ArrowRight className="h-[18px] w-[18px]" aria-hidden />
    </Link>
  )
}

/** Un titre court et sa phrase. */
function Point({ title, text, size = 21, color = 'var(--color-text)', textColor = SOFT_INK }: Item & { size?: number; color?: string; textColor?: string }) {
  return (
    <>
      <h3 style={{ color, fontSize: size, fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.2 }}>{title}</h3>
      <p className="mt-2 text-lg leading-normal text-pretty" style={{ color: textColor }}>{text}</p>
    </>
  )
}

/** Les trois profils présentés au bout des 4 étapes (décor). */
function Profiles() {
  return (
    <span className="flex">
      {[0, 1, 2].map(i => (
        <span key={i} className={`h-16 w-16 overflow-hidden rounded-full px-3 pt-3 ${i ? '-ml-4' : ''}`}
          style={{ background: 'var(--color-surface)', border: `3px solid ${SAND}`, color: 'var(--color-text)' }}>
          <svg viewBox="0 0 24 24" fill="currentColor" className="block w-full">
            <circle cx="12" cy="6.5" r="5" />
            <path d="M2 24c0-6.2 4.3-10.2 10-10.2S22 17.8 22 24z" />
          </svg>
        </span>
      ))}
    </span>
  )
}

export default function MbcAgencyPage() {
  return (
    <div style={{ background: 'var(--color-surface)', color: 'var(--color-text)' }}>
      {/* ── La promesse et la méthode ── */}
      <section style={{ background: HERO_GRADIENT }}>
        <div className={`${WRAP} pt-11 pb-13 lg:py-18`}>
          <p className="text-[17px] leading-normal"><strong>My Best Consultant Agency</strong> · Agence de recrutement spécialisée dans{'\u00a0'}l’IT</p>
          <h1 className="mt-5" style={{ color: 'var(--color-text)', fontSize: 'clamp(42px, 6.7vw, 97px)', fontWeight: 300, letterSpacing: '-0.05em', lineHeight: 1.02, textWrap: 'balance' }}>
            <strong className="block font-extrabold" style={{ color: GOLD_TEXT }}>72{'\u00a0'}heures</strong> pour identifier vos talents{'\u00a0'}IT.
          </h1>
          <p className="mt-6 text-2xl leading-normal text-pretty">Et pour vous présenter des profils IT ciblés, en CDI ou freelance.</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-12 gap-y-6">
            <ContactButton />
            <p className="max-w-[420px] text-[19px] leading-normal" style={{ color: SOFT_INK }}>
              Le recrutement IT nouvelle génération{'\u00a0'}: humain, précis et réactif.
            </p>
          </div>

          <h2 className="mt-11 lg:mt-17" style={{ ...H2_STYLE, fontSize: 'clamp(26px, 2.5vw, 34px)', letterSpacing: '-0.03em', lineHeight: 1.15 }}>
            Une méthode structurée en 4{'\u00a0'}étapes.
          </h2>
          <ol className={`mt-7 ${styles.steps}`}>
            {STEPS.map(({ title, text }, i) => (
              <li key={title} className={styles.step} style={{ '--step': i } as React.CSSProperties}>
                <div className={styles.marker} aria-hidden>
                  {i === STEPS.length - 1 ? <Profiles /> : <span className="h-5 w-5 rounded-full" style={{ background: 'var(--color-text)' }} />}
                </div>
                <div className="max-w-[270px]">
                  <h3 style={{ color: 'var(--color-text)', fontSize: 24, fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.2 }}>{title}</h3>
                  <p className="mt-2 text-[17px] leading-normal" style={{ color: SOFT_INK }}>{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Les offres ── */}
      <section style={{ background: CREAM }}>
        <div className={SECTION}>
          <h2 style={H2_STYLE}>Deux offres, <span style={{ color: GOLD_TEXT }}>une même exigence.</span></h2>
          <div className="mt-8 lg:mt-13 overflow-hidden rounded-[28px]">
            <div className="grid sm:grid-cols-2">
              {OFFERS.map(({ title, text, background }) => (
                <div key={title} className="p-7 lg:p-13" style={{ background }}>
                  <h3 style={{ color: 'var(--color-text)', fontSize: 'clamp(46px, 6.4vw, 92px)', fontWeight: 800, letterSpacing: '-0.055em', lineHeight: 1 }}>{title}</h3>
                  <p className="mt-10 lg:mt-22 max-w-[380px] text-xl leading-normal text-pretty">{text}</p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1.5 px-7 lg:px-13 py-7" style={{ background: SAND }}>
              <h3 style={{ color: 'var(--color-text)', fontSize: 24, fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.2 }}>Cabinets de conseil et entreprises</h3>
              <p className="text-lg leading-normal">Un accompagnement adapté à vos contraintes de recrutement.</p>
            </div>
            <ul className="grid sm:grid-cols-2 lg:flex lg:justify-between gap-x-8 gap-y-4 px-7 lg:px-13 py-6.5" style={{ background: 'var(--hero-bg)', color: 'white' }}>
              {CRITERIA.map(criterion => (
                <li key={criterion} className="flex items-center gap-3 text-[19px] font-semibold">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--color-primary)', color: 'var(--color-text)' }}>
                    <Check className="h-4 w-4" strokeWidth={3.2} aria-hidden />
                  </span>
                  {criterion}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ── Les métiers ── */}
      <section style={{ background: SAND }}>
        <div className={SECTION}>
          <h2 style={H2_STYLE}><span style={{ color: GOLD_TEXT }}>10 familles</span> de métiers{'\u00a0'}IT.</h2>
          <JobFamilies />
        </div>
      </section>

      {/* ── La relation, l'ancrage local et les clients ── */}
      <section style={{ background: CREAM }}>
        <div className={SECTION}>
          <div className="grid gap-x-22 gap-y-11 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div>
              <h2 style={{ ...H2_STYLE, fontSize: 'clamp(32px, 4vw, 56px)', fontWeight: 300, letterSpacing: '-0.045em', lineHeight: 1.06 }}>
                Le sérieux du recrutement. <strong className="block font-bold" style={{ color: GOLD_TEXT }}>La proximité humaine.</strong>
              </h2>
              <p className="mt-6 max-w-[420px] text-xl leading-normal text-pretty">Un interlocuteur et des échanges tout au long du recrutement.</p>
            </div>
            <ul className="space-y-7">
              {VALUES.map(item => <li key={item.title}><Point {...item} /></li>)}
            </ul>
          </div>

          <div className="mt-12 lg:mt-20 rounded-[28px] p-7 lg:p-13" style={{ background: SAND }}>
            <h2 style={{ ...H2_STYLE, fontSize: 'clamp(28px, 3vw, 42px)', lineHeight: 1.1 }}>Des talents au plus près de vos équipes.</h2>
            <ul className="mt-8 grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
              {LOCAL.map(item => <li key={item.title}><Point {...item} /></li>)}
            </ul>
          </div>

          <div className="mt-12 lg:mt-20 flex flex-col lg:flex-row lg:items-baseline gap-x-16 gap-y-6 pt-9" style={hairline}>
            <h2 style={{ color: GOLD_INK, fontSize: 20, fontWeight: 600 }}>Ils nous font confiance.</h2>
            <ul className="flex flex-wrap gap-x-16 gap-y-6">
              {CLIENTS.map(client => (
                <li key={client}>
                  <p className="font-bold" style={{ fontSize: 'clamp(24px, 2.6vw, 34px)', letterSpacing: '-0.03em', lineHeight: 1.2 }}>{client}</p>
                  <p className="mt-1.5 text-base" style={{ color: SOFT_INK }}>Cabinet de conseil</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ── Les quatre raisons ── */}
      <section style={{ background: 'var(--hero-bg)' }}>
        <div className={`${WRAP} py-14 lg:py-22`}>
          <h2 style={{ ...H2_STYLE, color: 'white' }}>Quatre raisons de choisir MBC{'\u00a0'}Agency.</h2>
          <ul className="mt-8 lg:mt-13 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {REASONS.map(item => (
              <li key={item.title} className="pt-6" style={{ borderTop: '1px solid var(--hero-line)' }}>
                <Point {...item} size={26} color="var(--color-primary)" textColor="var(--hero-fg-muted)" />
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Contact ── */}
      <section style={{ background: GOLD }}>
        <div className={`${WRAP} py-16 lg:py-28 flex flex-wrap items-end justify-between gap-x-16 gap-y-9`}>
          <div className="min-w-0 flex-[1_1_340px]">
            <h2 style={{ ...H2_STYLE, fontSize: 'clamp(44px, 7vw, 100px)', fontWeight: 800, letterSpacing: '-0.06em', lineHeight: 1 }}>
              Et si on travaillait ensemble{'\u00a0'}?
            </h2>
            <p className="mt-6 text-xl leading-normal text-pretty">
              <strong>Votre prochain besoin IT ou cyber{'\u00a0'}:</strong> une première sélection ciblée sous 72{'\u00a0'}heures, en CDI ou freelance.
            </p>
          </div>
          <ContactButton />
        </div>
      </section>
    </div>
  )
}
