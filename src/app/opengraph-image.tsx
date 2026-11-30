import { getSiteConfig } from '@/lib/site-config'
import { loadLogo, renderPreview, OG_SIZE } from '@/lib/og-image'

// Image d'aperçu par défaut des liens vers le site (accueil, pages sans image propre) : logo du site
// (Admin → en-tête), relu au plus toutes les heures pour suivre un changement de logo sans redéployer.
export const revalidate = 3600
export const alt = 'MyBestConsultant'
export const size = OG_SIZE
export const contentType = 'image/png'

export default async function Image() {
  const config = await getSiteConfig()
  return renderPreview({
    logo: await loadLogo(config.logoUrl),
    name: config.siteName,
    title: config.siteTagline || config.siteName,
  })
}
