import type { MetadataRoute } from 'next'
import { SITE_URL } from '@mbc/core/og-logo'
import { getActiveJobs } from '@mbc/core/appwrite/jobs'
import { getPublishedBlogPosts } from '@/lib/blog'
import { getPublishedBrands } from '@mbc/core/appwrite/brand'

// Adresse du site public (www) : les liens du plan du site et les adresses canoniques désignent www (ADR 0068).
const BASE_URL = SITE_URL

// Généré à chaque requête : au build, l'image de production n'a pas les secrets d'Appwrite (ADR 0027) et le plan du
// site sortirait sans offre ni article jusqu'au déploiement suivant. Il suit aussi les offres publiées depuis.
export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [jobs, posts, brands] = await Promise.all([
    getActiveJobs().catch(() => []),
    getPublishedBlogPosts().catch(() => []),
    getPublishedBrands(),
  ])

  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE_URL, changeFrequency: 'daily', priority: 1 },
    { url: `${BASE_URL}/jobs`, changeFrequency: 'hourly', priority: 0.9 },
    { url: `${BASE_URL}/blog`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${BASE_URL}/entreprises`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${BASE_URL}/a-propos-de-nous`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${BASE_URL}/contact`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${BASE_URL}/abonnement`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${BASE_URL}/mbc-agency`, changeFrequency: 'monthly', priority: 0.5 },
  ]

  const jobPages: MetadataRoute.Sitemap = jobs.map(job => ({
    url: `${BASE_URL}/jobs/${job.$id}`,
    lastModified: job.createdAt,
    changeFrequency: 'weekly',
    priority: 0.8,
  }))

  const blogPages: MetadataRoute.Sitemap = posts.map(post => ({
    url: `${BASE_URL}/blog/${post.slug}`,
    lastModified: post.publishedAt,
    changeFrequency: 'monthly',
    priority: 0.6,
  }))

  const employerPages: MetadataRoute.Sitemap = brands.map(b => ({
    url: `${BASE_URL}/entreprises/${b.slug}`,
    changeFrequency: 'weekly',
    priority: 0.6,
  }))

  return [...staticPages, ...jobPages, ...employerPages, ...blogPages]
}
