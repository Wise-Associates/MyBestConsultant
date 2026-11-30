import { getBrandBySlug } from '@/lib/appwrite/brand'
import { getSiteConfig } from '@/lib/site-config'
import { loadLogo, renderPreview, OG_SIZE } from '@/lib/og-image'

// Image d'aperçu d'une page employeur sans image de couverture (la couverture, quand elle existe, reste
// l'image de la page : voir generateMetadata). Page en brouillon : image générique du site, rien de la marque.
// Jamais générée au build (pas de secrets dans l'image de production : scripts/check-prerendered.mjs).
export const dynamic = 'force-dynamic'
export const alt = 'Page entreprise sur MyBestConsultant'
export const size = OG_SIZE
export const contentType = 'image/png'

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const [brand, config] = await Promise.all([getBrandBySlug(slug), getSiteConfig()])
  if (!brand?.published) {
    return renderPreview({ logo: await loadLogo(config.logoUrl), name: config.siteName, title: config.siteTagline || config.siteName })
  }
  return renderPreview({
    logo: (brand.logoUrl ? await loadLogo(brand.logoUrl) : null) ?? await loadLogo(config.logoUrl),
    name: brand.name,
    title: `${brand.name} recrute`,
    subtitle: brand.profile.tagline || undefined,
  })
}
