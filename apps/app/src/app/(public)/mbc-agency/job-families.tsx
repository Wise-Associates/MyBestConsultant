'use client'

import { useState } from 'react'
import { SOFT_INK } from './palette'

const CYBER = 'Cybersécurité'

const FAMILIES: { name: string; jobs: string[] }[] = [
  { name: 'Développement', jobs: ['Full stack', 'Tech Lead'] },
  { name: 'Data & IA', jobs: ['Data Engineer', 'Data Scientist'] },
  { name: 'Cloud & DevOps', jobs: ['Architecte Cloud', 'SRE', 'DevOps'] },
  { name: CYBER, jobs: [] }, // détaillée dans CYBER_PROFILES
  { name: 'Infrastructure', jobs: ['Systèmes', 'Réseaux'] },
  { name: 'Gestion de projet', jobs: ['PMO', 'Chef de projet IT'] },
  { name: 'Fonctionnel', jobs: ['MOA', 'Business Analyst'] },
  { name: 'Architecture & ERP', jobs: ['Architecte SI', 'SAP'] },
  { name: 'Qualité & support', jobs: ['QA', 'Support applicatif'] },
  { name: 'Produit & design', jobs: ['Product Owner', 'UX/UI'] },
]

const CYBER_PROFILES: { title: string; text: string }[] = [
  { title: 'Gouvernance, risques et conformité', text: 'RSSI, consultant GRC, DORA, ISO\u00a027001.' },
  { title: 'Défense et opérations', text: 'Analyste SOC, réponse à incident, ingénieur sécurité.' },
  { title: 'Sécurité technique', text: 'Pentester, architecte sécurité, IAM, sécurité cloud.' },
  { title: 'Qualification ciblée', text: 'Expérience, périmètre technique et certifications selon le besoin.' },
]

// Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes.
const PANEL_TITLE: React.CSSProperties = { color: 'var(--color-text)', fontSize: 30, fontWeight: 700, lineHeight: 1.2, letterSpacing: '-0.015em' }

/**
 * Les 10 familles de métiers : un clic affiche les métiers de la famille, la cybersécurité étant ouverte à l'arrivée.
 * Toutes les familles sont dans la page (masquées par `hidden`), pour que les moteurs de recherche les lisent.
 */
export function JobFamilies() {
  const [selected, setSelected] = useState(CYBER)

  return (
    <>
      <div className="mt-7 lg:mt-10 -ml-3.5 flex flex-wrap gap-x-1.5 gap-y-1">
        {FAMILIES.map(({ name }) => {
          const active = name === selected
          return (
            <button key={name} type="button" aria-pressed={active} onClick={() => setSelected(name)}
              className={`min-h-12 px-4 py-1 rounded-full cursor-pointer font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-text)] ${active ? '' : 'hover:bg-[var(--color-surface)]'}`}
              style={{
                fontSize: 'clamp(23px, 3.1vw, 42px)', lineHeight: 1.25, letterSpacing: '-0.035em',
                color: active ? 'var(--color-text)' : SOFT_INK,
                ...(active && { background: 'var(--color-primary)' }),
              }}>
              {name}
            </button>
          )
        })}
      </div>

      <div aria-live="polite" className="mt-7 lg:mt-11 pt-8 min-h-[230px]" style={{ borderTop: '2px solid var(--color-text)' }}>
        {FAMILIES.map(({ name, jobs }) => (
          <div key={name} hidden={name !== selected}>
            <div className="grid gap-x-16 gap-y-8 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <h3 style={PANEL_TITLE}>{name === CYBER ? 'Des profils cyber pour vos enjeux critiques.' : name}</h3>
              {name === CYBER ? (
                <ul className="grid gap-x-10 gap-y-7 lg:grid-cols-2">
                  {CYBER_PROFILES.map(({ title, text }) => (
                    <li key={title}>
                      <h4 style={{ color: 'var(--color-text)', fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{title}</h4>
                      <p className="mt-2 text-[17px] leading-normal text-pretty" style={{ color: SOFT_INK }}>{text}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="space-y-3.5">
                  {jobs.map(job => (
                    <li key={job} className="font-medium" style={{ color: 'var(--color-text)', fontSize: 'clamp(22px, 2.2vw, 30px)', lineHeight: 1.3, letterSpacing: '-0.02em' }}>{job}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
