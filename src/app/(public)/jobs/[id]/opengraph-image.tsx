import { getJobById } from '@/lib/appwrite/jobs'
import { getBrandByTenantId } from '@/lib/appwrite/brand'
import { getSiteConfig } from '@/lib/site-config'
import { loadLogo, renderLogo, OG_SIZE } from '@/lib/og-image'

// Image d'aperçu d'une offre partagée (LinkedIn…) : logo de l'entreprise si sa page employeur est publiée,
// sinon logo du site. Intitulé et site sont écrits par LinkedIn à côté de la vignette (og:title, og:url).
// Jamais générée au build (pas de secrets dans l'image de production : scripts/check-prerendered.mjs).
export const dynamic = 'force-dynamic'
export const alt = "Offre d'emploi sur MyBestConsultant"
export const size = OG_SIZE
export const contentType = 'image/png'

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [job, config] = await Promise.all([getJobById(id), getSiteConfig()])
  const brand = job?.tenantId ? await getBrandByTenantId(job.tenantId) : null
  const brandLogo = brand?.published && brand.logoUrl ? await loadLogo(brand.logoUrl) : null
  if (brandLogo) return renderLogo({ logo: brandLogo, name: brand?.name ?? config.siteName })
  return renderLogo({ logo: await loadLogo(config.logoUrl), name: config.siteName })
}
