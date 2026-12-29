'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, Search, Sparkles } from 'lucide-react'
import { Skeleton, SkeletonRegion } from '@mbc/ui/shared/skeleton'
import {
  CONFIDENCE, CONTACT_ROLES, MAX_DOSSIER_CREDITS, PAIN_KINDS, REASON_KINDS, contactsByRole, formatGrowth, formatHistoryDate, groupTree, isInSameArea, numberedSources,
  outsideDirection, refreshScope, type ClientDirection, type ClientDossier, type CompanyResearch, type DossierCompany, type GroupNode, type ShownContact, type TenderReason, type WebSource,
} from '@/lib/ao/client-dossier/rules'
import { MAX_CREDITS, otherSiteWarning } from '@/lib/ao/client-lookup/rules'
import { formatDay, secondaryButton } from '@/app/admin/candidats/labels'
import { BackLink } from '@/components/recruiter/back-link'
import { CompanyCard, ContactCard } from './client-cards'
import type { ClientEmailProposal } from './client-email'
import { useDossierSearch } from './use-dossier-search'

// Page « Dossier client » d'un AO (ADR 0089) : pourquoi l'appel d'offres, les projets et points de douleur de la direction qui
// a le besoin, qui contacter, et ce que l'on sait de la société (ses autres projets repliés, demande du 2026-12-29).
// Le dossier enregistré est relu à l'ouverture (sans frais) ; sans dossier, la recherche part seule. Chaque information du
// web renvoie à sa page dans « Sources » ; ce que l'IA déduit est présenté comme tel.

const muted = { color: 'var(--admin-fg-muted)' }
const card = { background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' } as const
const raised = { background: 'var(--admin-panel-raised)' } as const
// Tailles dans le style : la règle globale des titres l'emporte sur les classes (comme ao-offer-detail.tsx).
const cardTitle = { margin: 0, fontSize: 17, fontWeight: 700, lineHeight: 1.3, color: 'var(--admin-fg)' } as const
const subTitle = { margin: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.4, color: 'var(--admin-fg)' } as const
const warningBox = { color: '#b45309', background: 'rgba(180,83,9,0.08)', border: '1px solid rgba(180,83,9,0.25)' } as const
const columns = 'grid gap-5 items-start @4xl:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] @4xl:grid-rows-[auto_1fr]'
const MODEL = { claude: 'Claude Sonnet', gpt4o: 'GPT' } as const

/** Rend le renvoi numéroté à une source. */
type RefTo = (source: WebSource | null | undefined) => ReactNode

interface Props {
  offer: { id: string; title: string; client: string }
  api: string
  proposal: ClientEmailProposal
  /** Page de l'offre, avec les filtres de la liste. */
  offerHref: string
  /** Hauteur de la barre fixe de l'espace, où se colle la barre du haut. */
  stickyTop: number
}

export function AoClientDossier({ offer, api, proposal, offerHref, stickyTop }: Props) {
  const { answer, phase, search } = useDossierSearch(`${api}/${encodeURIComponent(offer.id)}/dossier`)
  const { dossier, noClient, retry, denied, error } = answer
  const [openedAt] = useState(() => Date.now())
  const searching = phase === 'searching'
  const scope = dossier ? refreshScope(dossier, openedAt) : null
  const canSearch = phase !== 'reading' && !denied && (searching || (noClient ? !!retry : !dossier || scope !== null))
  const name = dossier?.companies[0]?.name || offer.client

  return (
    <article aria-labelledby="dossier-title" className="@container flex flex-col gap-5" style={{ color: 'var(--admin-fg)' }}>
      <div className="sticky z-10 -mx-4 sm:-mx-8 px-4 sm:px-8 py-3 flex items-center justify-between gap-3 flex-wrap"
        style={{ top: stickyTop, background: 'var(--admin-bg)', borderBottom: '1px solid var(--admin-line)' }}>
        <BackLink fallbackHref={offerHref} fallbackLabel="Appel d’offres" style={{ ...secondaryButton, padding: '8px 12px' }} />
        {canSearch && (
          <button type="button" onClick={() => void search(!!dossier || !!noClient)} disabled={searching} style={{ ...secondaryButton, padding: '8px 12px', opacity: searching ? 0.6 : 1 }}
            title={`Jusqu’à ${MAX_CREDITS + MAX_DOSSIER_CREDITS} crédits Apollo et plusieurs recherches web par l’IA.`}>
            {searching ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden /> : dossier || noClient ? <RefreshCw size={15} aria-hidden /> : <Search size={15} aria-hidden />}
            {searching ? 'Recherche en cours' : !dossier && !noClient ? 'Lancer la recherche' : scope === 'missing' ? 'Compléter la recherche' : 'Rechercher à nouveau'}
          </button>
        )}
      </div>

      <header>
        <p className="text-xs m-0 mb-1" style={muted}>Dossier client{dossier ? ` · recherché le ${formatDay(dossier.at)}` : ''}</p>
        <h1 id="dossier-title" style={{ margin: 0, fontSize: 'clamp(1.35rem, 2.4vw, 1.75rem)', fontWeight: 700, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{name || 'Client non nommé'}</h1>
        <p className="text-sm m-0 mt-1" style={{ ...muted, overflowWrap: 'anywhere' }}>{offer.title}</p>
      </header>

      <div aria-live="polite" className="flex flex-col gap-3 empty:hidden">
        {error && <p role="alert" className="text-sm m-0" style={{ color: '#b91c1c' }}>{error}</p>}
        {denied && <p className="text-sm m-0" style={muted}>{denied}</p>}
        {noClient && !searching && <p className="text-sm m-0 p-5 rounded-2xl" style={card}>L’appel d’offres ne dit pas qui est le client : il n’y a rien à chercher.</p>}
        {searching && (
          <p className="text-sm m-0 p-4 rounded-2xl flex items-start gap-2" style={card}>
            <Loader2 size={16} className="shrink-0 mt-0.5 animate-spin motion-reduce:animate-none" aria-hidden />
            Recherche chez Apollo et sur le web : jusqu’à cinq minutes. Vous pouvez quitter cette page, la recherche continue et le dossier est enregistré.
          </p>
        )}
        {!dossier && phase === 'idle' && !error && !denied && !noClient && (
          <p className="text-sm m-0" style={muted}>Pas encore recherché. La recherche ne part pas seule pour une offre ignorée ou reçue il y a plus de 90 jours.</p>
        )}
      </div>

      {dossier ? <Dossier dossier={dossier} proposal={proposal} /> : phase !== 'idle' && <DossierSkeleton />}
    </article>
  )
}

function Dossier({ dossier, proposal }: { dossier: ClientDossier; proposal: ClientEmailProposal }) {
  const { list, numberOf } = useMemo(() => numberedSources(dossier), [dossier])
  const refTo: RefTo = source => (source ? <SourceRef source={source} number={numberOf(source)} /> : null)
  return (
    <>
      {[dossier.warning, ...dossier.companies.map(c => (c.company ? otherSiteWarning(c.company) : ''))].filter(Boolean).map(warning => (
        <p key={warning} className="text-sm m-0 p-3 rounded-lg flex items-start gap-2" style={{ ...warningBox, overflowWrap: 'anywhere' }}><AlertTriangle size={16} aria-hidden className="shrink-0 mt-0.5" /><span className="min-w-0">{warning}</span></p>
      ))}
      {dossier.notes.length > 0 && (
        <ul className="text-sm m-0 p-3 rounded-lg space-y-1 list-none" style={warningBox}>{dossier.notes.map(note => <li key={note}>{note}</li>)}</ul>
      )}
      {/* Deux colonnes : la seconde ligne prend toute la hauteur des contacts en plus, sans espace entre les cartes de gauche. */}
      <div className={columns}>
        <div className="space-y-5 min-w-0">
          <Reason reason={dossier.reason} refTo={refTo} />
          <DirectionProjects direction={dossier.direction} refTo={refTo} />
          <PainPoints reason={dossier.reason} direction={dossier.direction} companies={dossier.companies} refTo={refTo} />
        </div>
        <Contacts contacts={dossier.contacts} companyName={dossier.companies[0]?.name ?? ''} proposal={proposal} refTo={refTo} />
        <div className="space-y-5 min-w-0 @4xl:col-start-1">
          {dossier.companies.map(c => <CompanySection key={c.part} item={c} direction={dossier.direction} refTo={refTo} />)}
          <Sources dossier={dossier} list={list} />
        </div>
      </div>
    </>
  )
}

/** Renvoi « [3] » vers la liste des sources, au bas de la page. */
function SourceRef({ source, number }: { source: WebSource; number: number }) {
  return (
    <a href={`#source-${number}`} title={source.title || source.url} aria-label={`Source ${number}`}
      className="ml-1.5 inline-block rounded px-1 text-xs font-normal tabular-nums hover:underline" style={{ ...card, ...muted }}>{number}</a>
  )
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm m-0" style={muted}>{children}</p>

function Reason({ reason, refTo }: { reason: TenderReason | null; refTo: RefTo }) {
  return (
    <section aria-labelledby="dossier-reason" className="rounded-2xl p-5 min-w-0 flex flex-col gap-4" style={card}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 id="dossier-reason" style={cardTitle}>Pourquoi cet appel d’offres</h2>
        {reason && (
          <p className="m-0 text-xs flex gap-2 flex-wrap">
            <span className="px-2 py-1 rounded-md font-semibold" style={raised}>{REASON_KINDS[reason.kind]}</span>
            <span className="px-2 py-1 rounded-md" style={{ ...raised, ...muted }}>{CONFIDENCE[reason.confidence]}</span>
          </p>
        )}
      </div>
      {!reason ? <Empty>La raison n’a pas pu être cherchée.</Empty> : (
        <>
          <div>
            <p className="m-0 text-[15px]" style={{ lineHeight: 1.6 }}>{reason.summary}</p>
            <p className="m-0 mt-1 text-xs flex items-center gap-1.5" style={muted}><Sparkles size={12} aria-hidden className="shrink-0" />Déduction de l’IA, à vérifier avec le client.</p>
          </div>
          {reason.quotes.length > 0 && (
            <div>
              <h3 style={subTitle}>Dans l’appel d’offres</h3>
              <ul className="mt-2 mb-0 p-0 space-y-2 list-none">
                {reason.quotes.map(quote => <li key={quote} className="pl-3 text-sm" style={{ borderLeft: '2px solid var(--admin-line-strong)' }}>«&nbsp;{quote}&nbsp;»</li>)}
              </ul>
            </div>
          )}
          {reason.facts.length > 0 && (
            <div>
              <h3 style={subTitle}>Publié sur le web</h3>
              <ul className="mt-2 mb-0 pl-5 space-y-1 text-sm list-disc">{reason.facts.map(f => <li key={f.fact}>{f.fact}{refTo(reason.sources[f.source])}</li>)}</ul>
            </div>
          )}
          {reason.hypotheses.length > 0 && (
            <div>
              <h3 style={subTitle}>Hypothèses à vérifier</h3>
              <ul className="mt-2 mb-0 pl-5 space-y-1 text-sm list-disc" style={muted}>{reason.hypotheses.map(h => <li key={h}>{h}</li>)}</ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}

const NOT_SEARCHED = 'Pas encore cherchés : « Compléter la recherche » les ajoute.'

/** Informations de l'IA écartées par le code, faute de preuve. */
function Dropped({ count, why }: { count: number; why: string }) {
  if (count === 0) return null
  return <p className="text-xs m-0" style={muted}>{count === 1 ? '1 information de l’IA écartée' : `${count} informations de l’IA écartées`} : {why}.</p>
}

/** Ce qui concerne le reste de la société : replié, sauf si rien n'a été trouvé pour la direction. */
function Folded({ title, count, open, children }: { title: string; count: number; open: boolean; children: ReactNode }) {
  return (
    <details open={open}>
      <summary className="cursor-pointer" style={{ ...subTitle, overflowWrap: 'anywhere' }}>{title} <span className="font-normal" style={muted}>({count})</span></summary>
      {children}
    </details>
  )
}

/** Projets de la direction (métier) qui a le besoin ; ceux du département de la mission d'abord (parseDirection). */
function DirectionProjects({ direction, refTo }: { direction: ClientDirection | null; refTo: RefTo }) {
  return (
    <section aria-labelledby="dossier-direction" className="rounded-2xl p-5 min-w-0 flex flex-col gap-4" style={card}>
      <div>
        <h2 id="dossier-direction" style={cardTitle}>Projets de la direction concernée</h2>
        {direction?.name && (
          <>
            <p className="m-0 mt-1 text-sm" style={{ overflowWrap: 'anywhere' }}><span className="font-semibold">{direction.name}</span><span style={muted}> · {direction.company}</span></p>
            <p className="m-0 mt-1 text-xs flex items-start gap-1.5" style={muted}>
              {!direction.inTender && <Sparkles size={12} aria-hidden className="shrink-0 mt-0.5" />}
              {direction.inTender ? 'Direction citée par l’appel d’offres.' : 'Direction déduite de la mission par l’IA, à vérifier avec le client.'}
            </p>
          </>
        )}
      </div>
      {!direction ? <Empty>{NOT_SEARCHED}</Empty>
        : !direction.name ? <Empty>L’appel d’offres ne permet pas de dire quelle direction a ce besoin.</Empty>
          : direction.projects.length === 0 ? <Empty>Aucun projet de cette direction trouvé avec une source vérifiable.</Empty> : (
            <ul className="m-0 p-0 grid gap-3 @2xl:grid-cols-2 list-none">
              {direction.projects.map(p => (
                <li key={p.name} className="p-4 rounded-lg text-sm min-w-0" style={{ ...raised, overflowWrap: 'anywhere' }}>
                  <p className="m-0 font-semibold">{p.name}{refTo(direction.sources[p.source])}</p>
                  {(p.period || p.place) && <p className="m-0 mt-0.5 text-xs" style={muted}>{[p.period, p.place].filter(Boolean).join(' · ')}</p>}
                  {isInSameArea(p, direction) && <p className="m-0 mt-1.5 text-xs"><span className="inline-block px-2 py-1 rounded-md font-semibold" style={card}>Même département que la mission ({p.area})</span></p>}
                  {p.detail && <p className="m-0 mt-1.5">{p.detail}</p>}
                  <p className="m-0 mt-1.5 text-xs" style={muted}>Lien avec la direction : {p.link}</p>
                </li>
              ))}
            </ul>
          )}
      <Dropped count={direction?.dropped ?? 0} why="source non vérifiable, ou aucun lien donné avec cette direction" />
    </section>
  )
}

/**
 * Ce qui pose problème dans les projets du client : d'abord ce qu'en dit l'AO, puis ce que le web publie sur la direction qui
 * a le besoin, enfin sur le reste de la société.
 */
function PainPoints({ reason, direction, companies, refTo }: { reason: TenderReason | null; direction: ClientDirection | null; companies: DossierCompany[]; refTo: RefTo }) {
  return (
    <section aria-labelledby="dossier-pains" className="rounded-2xl p-5 min-w-0 flex flex-col gap-4" style={card}>
      <div>
        <h2 id="dossier-pains" style={cardTitle}>Points de douleur des projets</h2>
        <p className="m-0 mt-1 text-xs" style={muted}>Ce qui pose problème dans ses projets, un angle pour votre premier message. Lisez la source avant d’en parler au client.</p>
      </div>
      <PainGroup title="Dans cet appel d’offres" empty={!reason ? 'La recherche n’a pas abouti.' : reason.painPoints ? 'L’appel d’offres ne cite aucun problème.' : NOT_SEARCHED}>
        {reason?.painPoints?.map(p => (
          <PainCard key={p.quote} label={PAIN_KINDS[p.kind]} problem={p.problem}><p className="m-0 mt-1.5" style={muted}>«&nbsp;{p.quote}&nbsp;»</p></PainCard>
        ))}
      </PainGroup>
      {direction?.name && (
        <PainGroup title={direction.name} empty="Aucun problème publié sur cette direction, trouvé avec une source vérifiable.">
          {direction.painPoints.map(p => <WebPainCard key={`${p.project}${p.problem}`} pain={p} source={direction.sources[p.source]} refTo={refTo} />)}
        </PainGroup>
      )}
      {companies.map(({ part, name, research }) => {
        const pains = research && outsideDirection(research, direction).painPoints
        const cards = research && pains?.map(p => <WebPainCard key={`${p.project}${p.problem}`} pain={p} source={research.sources[p.source]} refTo={refTo} />)
        if (direction?.name && cards) {
          return cards.length > 0 && (
            <Folded key={part} title={`Dans le reste de ${name}${part === 'client' ? '' : ', client final'}`} count={cards.length} open={direction.painPoints.length === 0}>
              <CardList>{cards}</CardList>
            </Folded>
          )
        }
        return (
          <PainGroup key={part} title={part === 'client' ? `Autres projets de ${name}` : `Projets de ${name}, client final`}
            empty={!research ? 'La recherche web n’a pas abouti.' : pains ? 'Aucun problème publié, trouvé avec une source vérifiable.' : NOT_SEARCHED}>
            {cards ?? undefined}
          </PainGroup>
        )
      })}
    </section>
  )
}

const CardList = ({ children }: { children: ReactNode }) => <ul className="mt-2 mb-0 p-0 grid gap-3 @2xl:grid-cols-2 list-none">{children}</ul>

function PainGroup({ title, empty, children }: { title: string; empty: string; children: ReactNode[] | undefined }) {
  return (
    <div>
      <h3 style={{ ...subTitle, overflowWrap: 'anywhere' }}>{title}</h3>
      {children?.length ? <CardList>{children}</CardList> : <div className="mt-2"><Empty>{empty}</Empty></div>}
    </div>
  )
}

function PainCard({ label, problem, children }: { label: string; problem: ReactNode; children: ReactNode }) {
  return (
    <li className="p-4 rounded-lg text-sm min-w-0" style={{ ...raised, overflowWrap: 'anywhere' }}>
      <p className="m-0 text-xs" style={muted}>{label}</p>
      <p className="m-0 mt-0.5 font-semibold">{problem}</p>
      {children}
    </li>
  )
}

/** Problème publié sur le web, avec la page qui le dit. */
function WebPainCard({ pain, source, refTo }: { pain: ClientDirection['painPoints'][number]; source: WebSource; refTo: RefTo }) {
  return (
    <PainCard label={[PAIN_KINDS[pain.kind], pain.project, pain.period].filter(Boolean).join(' · ')} problem={<>{pain.problem}{refTo(source)}</>}>
      {pain.detail && <p className="m-0 mt-1.5">{pain.detail}</p>}
    </PainCard>
  )
}

function Contacts({ contacts, companyName, proposal, refTo }: { contacts: ShownContact[]; companyName: string; proposal: ClientEmailProposal; refTo: RefTo }) {
  return (
    <section aria-labelledby="dossier-contacts" className="rounded-2xl p-5 min-w-0 flex flex-col gap-4 @4xl:row-span-2" style={card}>
      <h2 id="dossier-contacts" style={cardTitle}>Contacts{contacts.length > 0 && <span className="text-sm font-normal" style={muted}> ({contacts.length})</span>}</h2>
      {contacts.length === 0 && <Empty>Aucun contact trouvé, ni chez Apollo ni sur le web.</Empty>}
      {contactsByRole(contacts).map(({ role, contacts: people }) => (
        <div key={role}>
          <h3 style={subTitle}>{CONTACT_ROLES[role]}</h3>
          <ul className="mt-2 mb-0 p-0 space-y-3 list-none">
            {people.map(c => <ContactCard key={c.id} contact={c} companyName={companyName} proposal={proposal} sourceRef={refTo(c.source)} />)}
          </ul>
        </div>
      ))}
      {contacts.length > 0 && <p className="text-xs m-0" style={muted}>À votre premier message, indiquez à la personne d’où viennent ses coordonnées (RGPD).</p>}
    </section>
  )
}

function CompanySection({ item, direction, refTo }: { item: DossierCompany; direction: ClientDirection | null; refTo: RefTo }) {
  const { part, name, company, research } = item
  const title = `dossier-${part}`
  const cite = (index: number | null | undefined) => refTo(index === null || index === undefined ? null : research?.sources[index])
  const growth = ([['6 mois', company?.growth?.sixMonths], ['1 an', company?.growth?.oneYear], ['2 ans', company?.growth?.twoYears]] as const).filter(([, rate]) => typeof rate === 'number')
  // Activité trouvée en français sur le web d'abord ; celle d'Apollo est souvent en anglais.
  const about = research?.activity || company?.about
  return (
    <section aria-labelledby={title} className="rounded-2xl p-5 min-w-0 flex flex-col gap-5" style={card}>
      <h2 id={title} style={{ ...cardTitle, overflowWrap: 'anywhere' }}>{part === 'client' ? 'L’entreprise' : 'Client final'}<span className="text-sm font-normal" style={muted}> · {name}</span></h2>
      {part === 'endClient' && <Empty>Pour information : écrivez à votre client, pas au client final.</Empty>}
      {about && <p className="text-sm m-0" style={{ lineHeight: 1.6 }}>{about}{research?.activity ? cite(research.source) : ''}</p>}
      {company
        ? <CompanyCard company={company} label={part === 'client' ? 'Fiche Apollo' : 'Fiche Apollo du client final'} />
        : <Empty>Société inconnue d’Apollo{research?.headquarters ? <> · Siège : {research.headquarters}{cite(research.source)}</> : ''}</Empty>}
      {growth.length > 0 && (
        <div>
          <h3 style={subTitle}>Évolution de l’effectif</h3>
          <dl className="mt-2 mb-0 grid grid-cols-3 gap-2 max-w-md">
            {growth.map(([period, rate]) => (
              <div key={period} className="p-3 rounded-lg" style={raised}><dt className="text-xs" style={muted}>{period}</dt><dd className="m-0 font-semibold tabular-nums">{formatGrowth(rate as number)}</dd></div>
            ))}
          </dl>
        </div>
      )}

      <div>
        <h3 style={subTitle}>Histoire</h3>
        {research?.history.length ? (
          <ol className="mt-2 mb-0 p-0 list-none">
            {research.history.map(step => (
              <li key={`${step.date}${step.fact}`} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 text-sm">
                <span className="tabular-nums py-1.5" style={muted}>{formatHistoryDate(step.date)}</span>
                <span className="pl-4 py-1.5" style={{ borderLeft: '2px solid var(--admin-line-strong)' }}>{step.fact}{cite(step.source)}</span>
              </li>
            ))}
          </ol>
        ) : <div className="mt-2"><Empty>{research ? 'Aucune étape trouvée avec une source vérifiable.' : 'La recherche web n’a pas abouti.'}</Empty></div>}
      </div>

      <Group item={item} refTo={refTo} />

      <CompanyProjects research={research} direction={direction} cite={cite} />
      <Dropped count={research?.dropped ?? 0} why="source non vérifiable" />
    </section>
  )
}

/** Projets de la société ; repliés quand la direction qui a le besoin est connue, sans ceux déjà montrés pour elle. */
function CompanyProjects({ research, direction, cite }: { research: CompanyResearch | null; direction: ClientDirection | null; cite: (index: number) => ReactNode }) {
  const projects = research ? outsideDirection(research, direction).projects : []
  const list = (
    <CardList>
      {projects.map(p => (
        <li key={p.name} className="p-4 rounded-lg text-sm" style={raised}>
          <p className="m-0 font-semibold">{p.name}{cite(p.source)}</p>
          {p.period && <p className="m-0 text-xs" style={muted}>{p.period}</p>}
          {p.detail && <p className="m-0 mt-1.5">{p.detail}</p>}
        </li>
      ))}
    </CardList>
  )
  if (direction?.name && projects.length > 0) {
    return <Folded title="Projets du reste de l’entreprise" count={projects.length} open={direction.projects.length === 0}>{list}</Folded>
  }
  return (
    <div>
      <h3 style={subTitle}>{direction?.name ? 'Projets du reste de l’entreprise' : 'Projets connus'}</h3>
      {projects.length > 0 ? list : <div className="mt-2"><Empty>{research ? 'Aucun projet trouvé avec une source vérifiable.' : 'La recherche web n’a pas abouti.'}</Empty></div>}
    </div>
  )
}

/** Groupe : la tête, la maison mère et les actionnaires, la société et ses sœurs, puis ses filiales. */
function Group({ item, refTo }: { item: DossierCompany; refTo: RefTo }) {
  const { head, owners, sisters, subsidiaries, hiddenSubsidiaries } = groupTree(item)
  const own: GroupNode = { name: item.name, label: 'Cette société', detail: '', source: null }
  const levels = [head ? [head] : [], owners, [own, ...sisters], subsidiaries].filter(level => level.length > 0)
  const alone = levels.length === 1 && sisters.length === 0
  return (
    <div>
      <h3 style={subTitle}>Groupe</h3>
      {alone ? <div className="mt-2"><Empty>{item.research ? 'Aucune société liée trouvée.' : 'La recherche web n’a pas abouti.'}</Empty></div> : (
        <>
          <GroupLevel levels={levels} own={own} refTo={refTo} />
          {hiddenSubsidiaries > 0 && <p className="text-xs m-0 mt-2" style={muted}>Et {hiddenSubsidiaries.toLocaleString('fr-FR')} autres filiales connues d’Apollo.</p>}
        </>
      )}
    </div>
  )
}

/** Un niveau du groupe ; le suivant est emboîté sous la société dont il dépend (la première du niveau, celle de l'arbre). */
function GroupLevel({ levels: [level, ...below], own, refTo, nested = false }: { levels: GroupNode[][]; own: GroupNode; refTo: RefTo; nested?: boolean }) {
  return (
    <ul className={`mb-0 list-none space-y-1.5 ${nested ? 'mt-1.5 ml-2 pl-3 sm:pl-5' : 'mt-2 p-0'}`} style={nested ? { borderLeft: '2px solid var(--admin-line-strong)' } : undefined}>
      {level.map((node, i) => (
        <li key={`${node.label}${node.name}`} className="text-sm">
          <span className={`inline-flex flex-wrap items-baseline gap-x-2 px-2.5 py-1.5 rounded-lg ${node === own ? 'font-semibold' : ''}`}
            style={node === own ? { background: 'var(--admin-fg)', color: 'var(--admin-panel)' } : raised}>
            <span style={{ overflowWrap: 'anywhere' }}>{node.name}</span>
            <span className="text-xs font-normal" style={node === own ? undefined : muted}>{[node.label, node.detail].filter(Boolean).join(' · ')}</span>
          </span>
          {refTo(node.source)}
          {i === 0 && below.length > 0 && <GroupLevel levels={below} own={own} refTo={refTo} nested />}
        </li>
      ))}
    </ul>
  )
}

function Sources({ dossier, list }: { dossier: ClientDossier; list: WebSource[] }) {
  const models = [...new Set([dossier.reason?.by, dossier.direction?.by, ...dossier.companies.map(c => c.research?.by)].filter(by => by !== undefined))].map(by => MODEL[by])
  return (
    <section aria-labelledby="dossier-sources" className="rounded-2xl p-5 min-w-0" style={card}>
      <h2 id="dossier-sources" style={cardTitle}>Sources</h2>
      {list.length > 0 ? (
        <ol className="mt-3 mb-0 p-0 grid gap-x-8 gap-y-2 @6xl:grid-cols-2 list-none">
          {list.map((source, i) => (
            <li key={source.url} id={`source-${i + 1}`} className="text-sm flex gap-2 min-w-0 scroll-mt-36 rounded target:outline-2 target:outline-offset-4 target:outline-[var(--admin-fg)]">
              <span className="tabular-nums shrink-0" style={muted}>{i + 1}.</span>
              <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 hover:underline">
                <span style={{ overflowWrap: 'anywhere' }}>{source.title || source.url}</span>
                <span className="text-xs ml-1.5 inline-flex items-center gap-1" style={muted}>{hostOf(source.url)}<ExternalLink size={11} aria-hidden /></span>
              </a>
            </li>
          ))}
        </ol>
      ) : <div className="mt-2"><Empty>Aucune page du web citée.</Empty></div>}
      <p className="text-xs m-0 mt-4" style={muted}>
        Données d’Apollo{models.length > 0 && ` et pages publiques lues par ${models.join(' et ')}`}, à vérifier avant de vous en servir. Dossier gardé 90 jours au plus, jamais publié.
      </p>
    </section>
  )
}

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

export function DossierSkeleton() {
  return (
    <SkeletonRegion label="Chargement du dossier du client…">
      <div className={columns}>
        {[4, 5, 6].map((lines, i) => (
          <div key={lines} className={`rounded-2xl p-5 space-y-3 ${i === 1 ? '@4xl:row-span-2' : ''}`} style={card}>
            <Skeleton tone="admin" className="h-5 w-1/2" />
            {Array.from({ length: lines }, (_, line) => <Skeleton key={line} tone="admin" className={`h-3 ${line % 2 ? 'w-3/4' : 'w-full'}`} />)}
          </div>
        ))}
      </div>
    </SkeletonRegion>
  )
}
