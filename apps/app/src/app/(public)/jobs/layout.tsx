import { LegalLinks } from '@/components/shared/legal-links'

// Offres sur app : la ligne de liens légaux est dans un <footer>, que la barre « Postuler » des téléphones cherche pour
// s'effacer à son arrivée (use-apply-bar-visible.ts). Sur www, les mêmes pages ont le pied de page du site.
export default function JobsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <footer className="px-4 py-1" style={{ background: 'var(--color-background)', borderTop: '1px solid var(--color-border)' }}>
        <LegalLinks />
      </footer>
    </>
  )
}
