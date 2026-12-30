import { PRIVACY_SECTION_ID } from '@mbc/core/site-links'
import { webHref } from '@mbc/core/site-zone'

const LINKS = [
  { label: 'Mentions légales', path: '/legal' },
  { label: 'Politique de confidentialité', path: `/legal#${PRIVACY_SECTION_ID}` },
]

interface Props {
  /** Fond de la page : gris du thème sur fond clair, blanc atténué sur fond sombre (connexion, entretien IA). */
  tone?: 'light' | 'dark'
  className?: string
}

/**
 * Ligne de liens légaux des pages d'app où une personne sans espace ouvert confie ses données (inscription, connexion,
 * offres, entretien IA) : app n'a pas de pied de page, et le RGPD demande cette information au moment de la collecte.
 * Nouvel onglet : un formulaire commencé ou un entretien prêt ne doit pas être perdu.
 */
export function LegalLinks({ tone = 'light', className = '' }: Props) {
  return (
    <nav aria-label="Informations légales" className={`flex flex-wrap items-center justify-center gap-x-4 text-xs ${className}`}
      style={{ color: tone === 'dark' ? 'rgba(255,255,255,0.62)' : 'var(--color-text-muted)' }}>
      {LINKS.map(({ label, path }) => (
        <a key={path} href={webHref(path)} target="_blank" rel="noreferrer"
          className="inline-flex min-h-11 items-center no-underline hover:underline" style={{ color: 'inherit' }}>
          {label}<span className="sr-only"> (nouvel onglet)</span>
        </a>
      ))}
    </nav>
  )
}
