import type { MetadataRoute } from 'next'

// app (espaces connectés) n'est pas à indexer : le site public est www (ADR 0068), avec son plan du site. Les offres
// ouvertes sur app désignent aussi www comme adresse canonique (packages/ui/src/jobs).
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } }
}
