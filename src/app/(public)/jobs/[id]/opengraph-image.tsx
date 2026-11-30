import { getJobById } from '@/lib/appwrite/jobs'
import { getBrandByTenantId } from '@/lib/appwrite/brand'
import { getSiteConfig } from '@/lib/site-config'
import { loadLogo, renderPreview, OG_SIZE } from '@/lib/og-image'

// Image d'aperçu d'une offre partagée (LinkedIn…) : logo de l'entreprise si sa page employeur est publiée,
// sinon logo du site ; intitulé, entreprise, lieu et contrat, déjà publics sur la page de l'offre.
// Jamais générée au build (pas de secrets dans l'image de production : scripts/check-prerendered.mjs).
export const dynamic = 'force-dynamic'
export const alt = "Offre d'emploi sur MyBestConsultant"
export const size = OG_SIZE
export const contentType = 'image/png'

const CONTRACT_LABELS: Record<string, string> = { cdi: 'CDI', cdd: 'CDD', freelance: 'Freelance', mission: 'Mission' }

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [job, config] = await Promise.all([getJobById(id), getSiteConfig()])
  const brand = job?.tenantId ? await getBrandByTenantId(job.tenantId) : null
  const brandLogo = brand?.published && brand.logoUrl ? await loadLogo(brand.logoUrl) : null
  const logo = brandLogo ?? await loadLogo(config.logoUrl)

  if (!job) {
    return renderPreview({ logo, name: config.siteName, title: config.siteTagline || config.siteName })
  }
  const details = [job.companyName, job.location, job.contractType ? CONTRACT_LABELS[job.contractType] : undefined]
    .filter(Boolean)
    .join(' · ')
  return renderPreview({
    logo,
    name: brandLogo && brand ? brand.name : config.siteName,
    title: job.title,
    subtitle: details,
  })
}
