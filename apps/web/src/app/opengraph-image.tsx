import { renderPreviewLogo, OG_SIZE } from '@mbc/ui/og-image'

// Image d'aperçu des liens vers le site (accueil, pages sans image propre) : le logo de la plateforme.
// Jamais générée au build (pas de secrets dans l'image de production : scripts/check-prerendered.mjs).
export const dynamic = 'force-dynamic'
export const alt = 'MyBestConsultant'
export const size = OG_SIZE
export const contentType = 'image/png'

export default function Image() {
  return renderPreviewLogo()
}
