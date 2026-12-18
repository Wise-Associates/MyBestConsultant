import 'server-only'
import { readBrandByTenantId } from '@mbc/core/appwrite/brand'
import { getSocialConfig, isPlatformTenant } from '@/lib/social'
import type { OfferPresentation } from './offer-rubrics'
import { PLATFORM_RECRUITER } from './recruiter-opening'

/**
 * Rubrique 1 de l'offre (ADR 0083) : présentation de la société qui recrute, pour l'organisation au nom de laquelle
 * l'offre sera publiée (`jobTenantId` de publishAoOfferOf). Plateforme : celle de Wise Associates, réglée dans
 * « Réseaux sociaux » (sa valeur par défaut si le réglage est illisible). Organisation : sa marque employeur ; une
 * erreur de lecture est levée (readBrandByTenantId), jamais prise pour une présentation absente.
 */
export async function loadOfferPresentation(jobTenantId: string): Promise<OfferPresentation> {
  if (isPlatformTenant(jobTenantId)) {
    const { publisherIntro } = await getSocialConfig()
    return { name: PLATFORM_RECRUITER, about: publisherIntro, logoUrl: '', editHref: '/admin/social', platform: true }
  }
  const brand = await readBrandByTenantId(jobTenantId)
  return {
    name: brand?.name ?? '', about: brand?.profile.about ?? '', logoUrl: brand?.logoUrl ?? '',
    editHref: '/recruiter/marque-employeur', platform: false,
  }
}
