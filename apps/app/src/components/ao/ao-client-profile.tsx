'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Building2, ExternalLink, Globe, Loader2, MapPin, Phone, RefreshCw, Search, Sparkles } from 'lucide-react'
import { Skeleton, SkeletonRegion } from '@/components/shared/skeleton'
import { PLAIN_EMAIL } from '@/lib/ao/origin'
import {
  MAX_CREDITS, canRefresh, formatRevenue, industryLabel, sameCompanyName, type ClientCompany, type ClientContact, type ClientLookup, type ClientLookupResponse,
} from '@/lib/ao/client-lookup/rules'
import { fieldLabel, formatDay, secondaryButton } from '@/app/admin/candidats/labels'
import { ClientEmailLink, type ClientEmailProposal } from './client-email'

// Section « Client » de la page d'un AO (ADR 0080) : société et contacts trouvés chez Apollo d'après ce que l'IA lit dans
// l'AO. La fiche enregistrée est relue à l'ouverture (sans frais) ; sans fiche, la recherche part seule.

/**
 * Temps passé sur l'offre avant que la recherche parte seule : les flèches ← et → font défiler les offres, et chaque
 * recherche coûte des crédits.
 */
const AUTO_DELAY_MS = 3_000
/** Recherche lancée dans un autre onglet ou par un collègue : fiche relue toutes les 5 s, 3 min au plus. */
const POLL_MS = 5_000
const POLL_TRIES = 36

const muted = { color: 'var(--admin-fg-muted)' }
const link = 'inline-flex items-center gap-1.5 hover:underline break-all'

export function AoClientProfile({ offerId, api, proposal }: { offerId: string; api: string; proposal?: ClientEmailProposal }) {
  const [answer, setAnswer] = useState<ClientLookupResponse>({})
  const [phase, setPhase] = useState<'reading' | 'searching' | 'idle'>('reading')
  const url = `${api}/${encodeURIComponent(offerId)}`
  // Page quittée : les réponses encore en route sont ignorées (le serveur finit et enregistre la recherche).
  const left = useRef(false)

  async function ask(init?: RequestInit, query = ''): Promise<ClientLookupResponse> {
    try {
      const res = await fetch(url + query, { ...init, cache: 'no-store' })
      return (await res.json()) as ClientLookupResponse
    } catch {
      return { error: 'Connexion interrompue : réessayez.' }
    }
  }

  async function search(refresh: boolean) {
    setPhase('searching')
    await settle(await ask({ method: 'POST' }, refresh ? '?refaire=1' : ''))
  }

  /** Affiche la réponse ; recherche en cours ailleurs : attend sa fin en relisant (sans en lancer une seconde, payante). */
  async function settle(first: ClientLookupResponse) {
    let res = first
    for (let i = 0; res.running && i < POLL_TRIES && !left.current; i++) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      res = await ask()
    }
    if (left.current) return
    const stuck = res.running ? 'Une recherche est déjà en cours pour cette offre : rechargez la page dans un instant.' : undefined
    const failed = first.running && !res.lookup && !res.denied ? 'La recherche en cours n’a pas abouti : réessayez.' : undefined
    // Fiche précédente gardée à l'écran si une nouvelle recherche échoue.
    setAnswer(prev => ({ ...res, lookup: res.lookup ?? prev.lookup, error: res.error ?? stuck ?? failed }))
    setPhase('idle')
  }
  // Lues par une ref : l'effet d'ouverture ne part qu'une fois par offre.
  const latest = useRef({ ask, search, settle })
  useEffect(() => { latest.current = { ask, search, settle } })

  useEffect(() => {
    left.current = false
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    void latest.current.ask().then(res => {
      if (gone) return
      setAnswer(res)
      if (res.auto) {
        setPhase('searching')
        timer = setTimeout(() => void latest.current.search(false), AUTO_DELAY_MS)
      } else if (res.running) {
        setPhase('searching')
        void latest.current.settle(res)
      } else setPhase('idle')
    })
    return () => { gone = true; left.current = true; clearTimeout(timer) }
  }, [])

  const { lookup, denied, error } = answer
  const [openedAt] = useState(() => Date.now())
  const searching = phase === 'searching'
  return (
    <section aria-labelledby="ao-client-title">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 id="ao-client-title" style={{ ...fieldLabel, marginBottom: 0, fontWeight: 400, fontFamily: 'inherit', lineHeight: 1.5 }}>Client et contacts (Apollo)</h3>
        {phase !== 'reading' && !denied && (lookup ? searching || canRefresh(lookup, openedAt) : !searching) && (
          <button type="button" onClick={() => void search(!!lookup)} disabled={searching} style={{ ...secondaryButton, fontSize: 13, opacity: searching ? 0.6 : 1 }}
            title={`Jusqu’à ${MAX_CREDITS} crédits Apollo ; ce qui a déjà été trouvé pour votre organisation est réutilisé.`}>
            {searching ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : lookup ? <RefreshCw size={14} aria-hidden /> : <Search size={14} aria-hidden />}
            {searching ? 'Recherche…' : lookup ? 'Rechercher à nouveau' : error ? 'Réessayer' : 'Rechercher le client'}
          </button>
        )}
      </div>
      <div aria-live="polite">
        {error && <p role="alert" className="text-sm mt-2" style={{ color: '#b91c1c' }}>{error}</p>}
        {denied && <p className="text-sm mt-2" style={muted}>{denied}</p>}
        {!lookup && phase === 'idle' && !error && !denied && (
          <p className="text-xs mt-2" style={muted}>Pas encore recherché. La recherche ne part pas seule pour une offre ignorée ou reçue il y a plus de 90 jours.</p>
        )}
      </div>
      {!lookup && phase !== 'idle' && (
        <SkeletonRegion label={searching ? 'Recherche du client et de ses contacts…' : 'Lecture de la fiche du client…'} className="mt-2">
          {searching && <p aria-hidden className="text-xs mb-2" style={muted}>L’IA identifie le client et les personnes à contacter : jusqu’à une minute. Vous pouvez continuer votre travail sur l’offre.</p>}
          <div className="grid md:grid-cols-2 gap-3">
            {[0, 1].map(i => (
              <div key={i} className="p-4 rounded-lg space-y-2" style={{ background: 'var(--admin-panel-raised)' }}>
                <Skeleton tone="admin" className="h-4 w-1/2" /><Skeleton tone="admin" className="h-3 w-3/4" /><Skeleton tone="admin" className="h-3 w-2/3" />
              </div>
            ))}
          </div>
        </SkeletonRegion>
      )}
      {lookup && <Result lookup={lookup} proposal={proposal} />}
    </section>
  )
}

function Result({ lookup, proposal }: { lookup: ClientLookup; proposal?: ClientEmailProposal }) {
  const { company, endClient, contacts, notes, warning } = lookup
  return (
    <div className="mt-2 space-y-3">
      {warning && (
        <p className="text-sm p-3 rounded-lg flex items-start gap-2" style={{ color: '#b45309', background: 'rgba(180,83,9,0.08)', border: '1px solid rgba(180,83,9,0.25)' }}>
          <AlertTriangle size={16} aria-hidden className="shrink-0 mt-0.5" />{warning}
        </p>
      )}
      <div className="grid md:grid-cols-2 gap-3 items-start">
        <div className="space-y-3">
          {company ? <Company company={company} label="Client" /> : (
            <p className="text-sm p-4 rounded-lg" style={{ ...muted, background: 'var(--admin-panel-raised)' }}>
              {lookup.status === 'no_client'
                ? 'L’appel d’offres ne dit pas qui est le client : rien n’a été demandé à Apollo.'
                : 'Société introuvable chez Apollo, ou trouvée sous un autre nom : rien n’est affiché plutôt qu’une autre société.'}
            </p>
          )}
          {endClient && <Company company={endClient} label="Client final" />}
        </div>
        {contacts.length > 0 && (
          <ul aria-label="Contacts du client" className="space-y-3">
            {contacts.map(c => <Contact key={c.id} contact={c} companyName={company?.name ?? ''} proposal={proposal} />)}
          </ul>
        )}
      </div>
      {notes.length > 0 && <ul className="text-xs space-y-0.5" style={muted}>{notes.map(n => <li key={n}>{n}</li>)}</ul>}
      <p className="text-xs" style={muted}>
        Recherché le {formatDay(lookup.at)} ; données d’Apollo, à vérifier, gardées 90 jours et jamais publiées.
        {contacts.length > 0 && ' À votre premier message, indiquez à la personne d’où viennent ses coordonnées (RGPD).'}
      </p>
    </div>
  )
}

function Company({ company: c, label }: { company: ClientCompany; label: string }) {
  const facts: [string, string][] = [
    ['Secteur', c.industry && industryLabel(c.industry)],
    ['Effectif', c.employees ? `${c.employees.toLocaleString('fr-FR')} personnes` : ''],
    ['Chiffre d’affaires', c.revenueUsd ? `${formatRevenue(c.revenueUsd)} (estimation)` : ''],
    ['Création', c.foundedYear ? String(c.foundedYear) : ''],
  ].filter((f): f is [string, string] => !!f[1])
  return (
    <div className="p-4 rounded-lg text-sm" style={{ background: 'var(--admin-panel-raised)' }}>
      <p className="font-semibold flex items-start gap-2"><Building2 size={16} aria-hidden className="shrink-0 mt-0.5" /><span className="min-w-0">{c.name} <span className="text-xs font-normal" style={muted}>{label}</span></span></p>
      {facts.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
          {facts.map(([name, value]) => <div key={name} className="contents"><dt style={muted}>{name}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
      <div className="mt-2 space-y-0.5">
        {c.address && <p className="flex items-start gap-1.5"><MapPin size={13} aria-hidden className="shrink-0 mt-1" />{c.address}</p>}
        {c.phone && <p><a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className={link}><Phone size={13} aria-hidden className="shrink-0" />{c.phone}</a></p>}
        {(c.website || c.linkedinUrl) && (
          <p className="flex flex-wrap gap-x-4">
            {c.website && <External href={c.website} icon={<Globe size={13} aria-hidden className="shrink-0" />}>{c.domain || 'Site web'}</External>}
            {c.linkedinUrl && <External href={c.linkedinUrl}>LinkedIn<span className="sr-only"> de {c.name}</span></External>}
          </p>
        )}
      </div>
    </div>
  )
}

function Contact({ contact: c, companyName, proposal }: { contact: ClientContact; companyName: string; proposal?: ClientEmailProposal }) {
  // Employeur dit seulement s'il n'est pas le client : la personne a pu changer de société.
  const elsewhere = c.company && !(companyName && sameCompanyName(c.company, companyName)) ? c.company : ''
  return (
    <li className="p-4 rounded-lg text-sm" style={{ background: 'var(--admin-panel-raised)' }}>
      <p className="font-semibold">{c.name}</p>
      {(c.title || elsewhere) && <p>{[c.title, elsewhere].filter(Boolean).join(' · ')}</p>}
      <p className="text-xs mt-1 flex items-start gap-1.5" style={muted}>
        {c.origin === 'ai' && <Sparkles size={12} aria-hidden className="shrink-0 mt-0.5" />}
        {c.origin === 'email' ? 'Interlocuteur de l’e-mail' : `Choisi par l’IA${c.reason ? ` : ${c.reason}` : ''}`}
      </p>
      <div className="mt-2 space-y-0.5">
        {/* Lien seulement pour une adresse simple (comme « Contact client ») : pas de destinataire caché. L'adresse écrite dans
            l'AO n'a pas de statut Apollo (engine.ts) : toute autre vient d'Apollo. */}
        {PLAIN_EMAIL.test(c.email)
          ? <p><ClientEmailLink email={c.email} name={c.name} fromApollo={c.origin === 'ai' || c.emailStatus !== ''} proposal={proposal} />{c.emailStatus === 'verified' && <span className="text-xs" style={muted}> vérifié</span>}</p>
          : <p className="text-xs" style={muted}>E-mail professionnel inconnu d’Apollo</p>}
        {c.linkedinUrl && <p><External href={c.linkedinUrl}>LinkedIn<span className="sr-only"> de {c.name}</span></External></p>}
        {c.location && <p className="text-xs" style={muted}>{c.location}</p>}
      </div>
    </li>
  )
}

function External({ href, icon, children }: { href: string; icon?: ReactNode; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={link}>{icon ?? <ExternalLink size={13} aria-hidden className="shrink-0" />}{children}</a>
}
