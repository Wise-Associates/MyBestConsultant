'use client'

import type { ReactNode } from 'react'
import { Building2, ExternalLink, Globe, MapPin, Phone, Sparkles } from 'lucide-react'
import type { ShownContact } from '@/lib/ao/client-dossier/rules'
import { HIDDEN_EMAIL, formatRevenue, industryLabel, sameCompanyName, type ClientCompany } from '@/lib/ao/client-lookup/rules'
import { PLAIN_EMAIL } from '@/lib/ao/origin'
import { ClientEmailLink, type ClientEmailProposal } from './client-email'

// Société et contact d'un client d'AO : cartes du dossier complet (ao-client-dossier.tsx, ADR 0089).

const muted = { color: 'var(--admin-fg-muted)' }
const link = 'inline-flex items-center gap-1.5 hover:underline break-all'
const ORIGIN: Record<ShownContact['origin'], string> = { email: 'Interlocuteur de l’e-mail', ai: 'Choisi par l’IA', web: 'Cité sur le web pour cette fonction' }

export function CompanyCard({ company: c, label }: { company: ClientCompany; label: string }) {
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

/** `sourceRef` : renvoi à la page qui cite la personne (dossier). */
export function ContactCard({ contact: c, companyName, proposal, sourceRef }: { contact: ShownContact; companyName: string; proposal?: ClientEmailProposal; sourceRef?: ReactNode }) {
  // Employeur dit seulement s'il n'est pas le client : la personne a pu changer de société.
  const elsewhere = c.company && !(companyName && sameCompanyName(c.company, companyName)) ? c.company : ''
  return (
    <li className="p-4 rounded-lg text-sm" style={{ background: 'var(--admin-panel-raised)' }}>
      <p className="font-semibold">{c.name}</p>
      {(c.title || elsewhere) && <p>{[c.title, elsewhere].filter(Boolean).join(' · ')}</p>}
      <p className="text-xs mt-1 flex items-start gap-1.5" style={muted}>
        {c.origin === 'ai' && <Sparkles size={12} aria-hidden className="shrink-0 mt-0.5" />}
        {c.origin === 'web' && <Globe size={12} aria-hidden className="shrink-0 mt-0.5" />}
        <span>{ORIGIN[c.origin]}{c.origin === 'ai' && c.reason ? ` : ${c.reason}` : ''}{sourceRef}</span>
      </p>
      <div className="mt-2 space-y-0.5">
        {/* Lien seulement pour une adresse simple (comme « Contact client ») : pas de destinataire caché. L'adresse écrite dans
            l'AO n'a pas de statut Apollo (engine.ts) : toute autre vient d'Apollo. */}
        {PLAIN_EMAIL.test(c.email)
          ? <p><ClientEmailLink email={c.email} name={c.name} fromApollo={c.origin !== 'email' || c.emailStatus !== ''} proposal={proposal} />{c.emailStatus === 'verified' && <span className="text-xs" style={muted}> vérifié</span>}</p>
          : <p className="text-xs" style={muted}>{c.emailStatus === HIDDEN_EMAIL ? 'Adresse masquée : elle n’est pas au nom du client' : 'E-mail professionnel inconnu d’Apollo'}</p>}
        {c.linkedinUrl && <p><External href={c.linkedinUrl}>LinkedIn<span className="sr-only"> de {c.name}</span></External></p>}
        {c.location && <p className="text-xs" style={muted}>{c.location}</p>}
      </div>
    </li>
  )
}

export function External({ href, icon, children }: { href: string; icon?: ReactNode; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={link}>{icon ?? <ExternalLink size={13} aria-hidden className="shrink-0" />}{children}</a>
}
