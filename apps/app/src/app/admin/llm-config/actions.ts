'use server'

import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { ID, Query } from 'node-appwrite'
import { revalidatePath } from 'next/cache'
import type { ProviderConfig } from './types'
import { DEFAULT_CONFIG } from './types'
import { BUILTIN_MODEL_IDS, sanitizeOpenSourceModels, sanitizeRouting, sanitizeTemperature } from '@/lib/ai/models'
import { invalidateLLMConfigCache } from '@/lib/ai/llm-router'
import { forgetRecentLLMConfig, getLLMConfig as readLLMConfig } from '@/lib/ai/llm-config-store'
import { requireAdmin } from '@mbc/core/appwrite/auth'
import { claudeTokens, directCallRecord, openAiTokens, outcomeOf } from '@/lib/ai/usage'
import { recordLlmUsage } from '@/lib/ai/usage-store'

// LLM config is stored inside TEMPLATES_CONFIG's customColors JSON under __llm key
// (avoids needing new Appwrite attributes — collection is at its 16-attr limit)

async function getOrCreateTemplatesDoc() {
  const { databases } = createAdminClient()
  const result = await databases.listDocuments(DB_ID, COLLECTIONS.TEMPLATES_CONFIG, [Query.limit(1)])
  if (result.documents.length > 0) return result.documents[0]
  return databases.createDocument(DB_ID, COLLECTIONS.TEMPLATES_CONFIG, ID.unique(), {
    activeTemplate: 'modern_blue',
  })
}

// Returns the API keys: admin only. Server-side code reads @/lib/ai/llm-config-store instead.
export async function getLLMConfig(): Promise<ProviderConfig> {
  await requireAdmin()
  return readLLMConfig()
}

// Keep AI_CONFIG for activeProvider (legacy) but store full config in TEMPLATES_CONFIG
async function getOrCreateAIDoc() {
  const { databases } = createAdminClient()
  const result = await databases.listDocuments(DB_ID, COLLECTIONS.AI_CONFIG, [Query.limit(1)])
  if (result.documents.length > 0) return result.documents[0]
  return databases.createDocument(DB_ID, COLLECTIONS.AI_CONFIG, ID.unique(), {
    activeProvider: DEFAULT_CONFIG.activeProvider,
  })
}

export async function saveLLMConfig(input: ProviderConfig): Promise<{ error?: string }> {
  await requireAdmin()
  try {
    const { databases } = createAdminClient()

    // Seuls les champs du sélecteur de modèles sont normalisés ici ; les clés API et réglages
    // existants passent tels quels (la config complète vient de l'écran, qui l'a chargée intacte).
    const openSourceModels = sanitizeOpenSourceModels(input.openSourceModels)
    const validIds = new Set<string>([...BUILTIN_MODEL_IDS, ...openSourceModels.filter(m => m.enabled).map(m => m.id)])
    const cfg: ProviderConfig = {
      ...input,
      openSourceModels,
      moduleRouting: sanitizeRouting(input.moduleRouting, validIds),
      // Le modèle par défaut ne peut pas pointer vers un modèle supprimé/désactivé.
      activeProvider: validIds.has(input.activeProvider) ? input.activeProvider : DEFAULT_CONFIG.activeProvider,
    }

    // Store full config in TEMPLATES_CONFIG customColors.__llm (no new attribute needed)
    const tmplDoc = await getOrCreateTemplatesDoc()
    const existing = tmplDoc.customColors ? JSON.parse(tmplDoc.customColors as string) : {}
    existing.__llm = JSON.stringify(cfg)
    await databases.updateDocument(DB_ID, COLLECTIONS.TEMPLATES_CONFIG, tmplDoc.$id, {
      customColors: JSON.stringify(existing),
    })

    // Also update activeProvider in AI_CONFIG for backwards compat
    try {
      const aiDoc = await getOrCreateAIDoc()
      await databases.updateDocument(DB_ID, COLLECTIONS.AI_CONFIG, aiDoc.$id, {
        activeProvider: cfg.activeProvider,
      })
    } catch { /* AI_CONFIG update is best-effort */ }

    // Bascule immédiate : le routeur relit la config au prochain appel IA, sans redéploiement (entretien vocal compris).
    invalidateLLMConfigCache()
    forgetRecentLLMConfig()
    revalidatePath('/admin/llm-config')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Erreur' }
  }
}

export async function testProvider(
  provider: string,
  overrides?: { model?: string; apiUrl?: string; apiKey?: string; temperature?: number | null },
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  await requireAdmin()
  if (overrides?.apiUrl) {
    let protocol = ''
    try { protocol = new URL(overrides.apiUrl.trim()).protocol } catch { /* invalid URL */ }
    if (protocol !== 'http:' && protocol !== 'https:') {
      return { ok: false, latencyMs: 0, error: 'URL de l\'API invalide (http ou https uniquement)' }
    }
  }
  const start = Date.now()
  // Journal de consommation (ADR 0070) : un test fait depuis Config IA compte pour la plateforme.
  const usage = { feature: 'llm-config-test', tenantId: 'admin' }
  let direct: { model: string } | null = null
  try {
    if (overrides?.model && (overrides.apiUrl || overrides.apiKey)) {
      const apiKey = (overrides.apiKey || '').trim()
      const model = overrides.model.trim()
      direct = { model }

      // Claude uses Anthropic SDK — NOT OpenAI-compatible endpoint
      if (provider === 'claude') {
        const Anthropic = (await import('@anthropic-ai/sdk')).default
        const client = new Anthropic({ apiKey })
        const response = await client.messages.create({
          model,
          max_tokens: 20,
          messages: [{ role: 'user', content: 'Say hello' }],
        })
        const text = response.content[0]?.type === 'text' ? response.content[0].text : ''
        recordLlmUsage(directCallRecord(usage, { provider, model, durationMs: Date.now() - start, tokens: claudeTokens(response.usage), outcome: 'ok' }))
        return { ok: text.length > 0, latencyMs: Date.now() - start }
      }

      // OpenAI-compatible (teckia / gpt4o)
      const apiUrl = (overrides.apiUrl || 'https://api.openai.com/v1').trim()
      // Même température que les appels de callOpenAICompat (modèles open source seulement) ; valeur du client revalidée.
      const temperature = sanitizeTemperature(overrides.temperature)
      const res = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          max_tokens: 20,
          // "think" n'existe que pour Qwen3 (TeckiA) — les autres API compatibles OpenAI
          // (Groq, GPT-4o, autres modèles open source) le refusent (voir lib/ai/llm-router.ts).
          ...(model.toLowerCase().includes('qwen') ? { think: false } : {}),
          ...(typeof temperature === 'number' ? { temperature } : {}),
          messages: [{ role: 'user', content: 'Say hello' }],
        }),
        cache: 'no-store',
      })
      if (!res.ok) {
        const body = await res.text()
        recordLlmUsage(directCallRecord(usage, { provider, model, durationMs: Date.now() - start, tokens: null, outcome: `http-${res.status}` }))
        return { ok: false, latencyMs: Date.now() - start, error: `HTTP ${res.status}: ${body}` }
      }
      const data = await res.json()
      const msg = data.choices?.[0]?.message
      const content: string = msg?.content || msg?.reasoning || ''
      recordLlmUsage(directCallRecord(usage, { provider, model, durationMs: Date.now() - start, tokens: openAiTokens(data.usage), outcome: 'ok' }))
      return { ok: content.length > 0, latencyMs: Date.now() - start }
    }

    // No overrides — use saved DB config
    const { callLLM } = await import('@/lib/ai/llm-router')
    const { content } = await callLLM(
      [{ role: 'user', content: 'Reply with exactly: OK' }],
      'You are a test assistant.',
      // strict : sans repli, pour que le test reflète VRAIMENT ce modèle et pas un modèle de secours
      { provider, strict: true, usage },
    )
    return { ok: content.includes('OK'), latencyMs: Date.now() - start }
  } catch (e) {
    // Échec d'un test avec des valeurs saisies (SDK ou réseau) ; ceux de callLLM sont déjà notés par le routeur.
    if (direct) recordLlmUsage(directCallRecord(usage, { provider, model: direct.model, durationMs: Date.now() - start, tokens: null, outcome: outcomeOf(e) }))
    return { ok: false, latencyMs: Date.now() - start, error: e instanceof Error ? e.message : 'Erreur' }
  }
}
