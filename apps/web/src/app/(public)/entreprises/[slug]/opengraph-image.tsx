import { renderPreviewLogo, OG_SIZE } from '@mbc/ui/og-image'

// Image d'aperçu d'une page employeur : le logo de la plateforme, comme toutes les pages.
// Jamais générée au build (pas de secrets dans l'image de production : scripts/check-prerendered.mjs).
export const dynamic = 'force-dynamic'
export const alt = 'Page entreprise sur MyBestConsultant'
export const size = OG_SIZE
export const contentType = 'image/png'

export default function Image() {
  return renderPreviewLogo()
}
