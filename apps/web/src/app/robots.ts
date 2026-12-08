import type { MetadataRoute } from 'next'
import { SITE_URL } from '@mbc/core/og-logo'

// Adresse du site public (www) : les liens du plan du site et les adresses canoniques désignent www (ADR 0068).
const BASE_URL = SITE_URL

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/recruiter', '/candidate', '/api', '/login', '/register'],
    },
    sitemap: `${BASE_URL}/sitemap.xml`,
  }
}
