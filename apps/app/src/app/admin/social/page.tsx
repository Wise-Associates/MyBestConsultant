import { getActiveJobs } from '@mbc/core/appwrite/jobs'
import { canonicalCallbackUrl, directDelivery, getSocialConfig, isBufferConfigured, isDevToolsEnabled, isDiffusionConfigured, isMakeConfigured, isZernioConfigured, listRecentPosts } from '@/lib/social'
import { ACCOUNT_ENV, LINKEDIN_ORGANIZATION_ENV, isOrganizationUrn } from '@/lib/zernio'
import { getLLMConfig } from '@/lib/ai/llm-config-store'
import { isSceneStorageConfigured } from '@/lib/social-poster/store'
import { SocialClient } from './social-client'
import { SocialDevPanel } from './social-dev-panel'

// « Publier » et « Réessayer » (Server Actions de cette page) : photo de l'affiche par OpenAI (jusqu'à 2 min) puis envoi à Zernio, Buffer ou Make.
export const maxDuration = 300

// Variable renseignée (valeur jamais envoyée au navigateur : seul l'état l'est).
const has = (name: string) => !!(process.env[name] ?? '').trim()

export default async function SocialAdminPage() {
  const [config, posts, jobs] = await Promise.all([getSocialConfig(), listRecentPosts(60).catch(() => []), getActiveJobs().catch(() => [])])
  const dev = isDevToolsEnabled()
  // Statut de la photo des affiches, outils développeur seulement.
  const llm = dev ? await getLLMConfig() : null
  return (
    <SocialClient
      initialConfig={config}
      initialPosts={posts}
      jobs={jobs.slice(0, 100).map(j => ({ id: j.$id, title: j.title, company: j.companyName ?? '' }))}
      env={{ configured: isDiffusionConfigured(), direct: directDelivery() }}
      devPanel={dev ? (
        <SocialDevPanel
          env={{ buffer: isBufferConfigured(), webhook: (process.env.MAKE_SOCIAL_WEBHOOK_URL ?? '').startsWith('https://'), secret: (process.env.SOCIAL_WEBHOOK_SECRET ?? '').length >= 16, configured: isMakeConfigured() }}
          callbackUrl={await canonicalCallbackUrl()}
          posterEnv={{ openai: !!(llm?.openaiApiKey || process.env.OPENAI_API_KEY), scenes: isSceneStorageConfigured() }}
          zernioEnv={{
            active: isZernioConfigured(), key: !!process.env.ZERNIO_API_KEY?.trim(),
            linkedin: has(ACCOUNT_ENV.linkedin), organization: isOrganizationUrn((process.env[LINKEDIN_ORGANIZATION_ENV] ?? '').trim()),
            facebook: has(ACCOUNT_ENV.facebook), instagram: has(ACCOUNT_ENV.instagram), x: has(ACCOUNT_ENV.x),
          }}
        />
      ) : null}
    />
  )
}
