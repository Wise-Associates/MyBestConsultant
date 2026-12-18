import { z } from 'zod'
import { sanitizeSocialConfig } from '@/lib/social-content'
import type { PublicationDraft, PublicationMode, PublicationPreview } from './dashboard-types'
import type { OfferRubrics } from './offer-rubrics'

/**
 * Versions à publier en cours de relecture, gardées dans l'onglet (sessionStorage) pour qu'un rechargement de la page ne
 * les perde pas (demande du 2026-12-18) : sinon l'IA devait tout rédiger à nouveau, sur le quota du jour. Règles pures ;
 * lecture et écriture : offer-publications.tsx. Elles nomment le client et des personnes : jamais d'un onglet à l'autre,
 * un jour au plus, effacées à la déconnexion (ao-draft-cleanup.tsx) et dès que l'offre est publiée ou abandonnée.
 */

export const DRAFTS_STORAGE_KEY = 'mbc-ao-drafts'
export const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Ce qui est gardé d'une offre : jamais une opération en cours, qu'un rechargement ne permet pas de suivre. */
export interface SavedDraft {
  mode: PublicationMode
  preview: PublicationPreview
  draft: PublicationDraft
  skillsText: string
  rubrics: OfferRubrics
}

// Une version d'une forme inattendue (gardée avant une mise à jour du site) est ignorée : elle ferait échouer la page.
const strings = z.array(z.string())
const DraftSchema: z.ZodType<PublicationDraft> = z.object({
  title: z.string(), companyName: z.string(), description: z.string(), location: z.string(),
  contractType: z.enum(['cdi', 'cdd', 'freelance', 'mission']),
  remote: z.enum(['onsite', 'hybrid', 'remote']),
  salary: z.number().nullable(),
  skills: strings, reviewed: z.boolean(), maskTerms: strings, anonymized: z.boolean(),
  social: z.object({ context: z.string(), pole: z.string(), hashtags: strings }).optional(),
  criteria: z.object({
    version: z.literal(1),
    criteria: z.array(z.object({
      id: z.string(), name: z.string(), weight: z.number(),
      labels: z.array(z.object({ label: z.string(), weight: z.number(), required: z.boolean() })),
    })),
    alternativeTitles: strings,
  }).optional(),
})
const PreviewSchema: z.ZodType<PublicationPreview> = z.object({
  draft: DraftSchema,
  similarJobs: z.array(z.object({ id: z.string(), title: z.string(), location: z.string() })),
  rewrite: z.enum(['ai', 'rules', 'raw']),
  notice: z.string(),
  watchNames: z.array(strings), maskedNames: strings, hiddenNames: z.array(strings),
  recruiter: z.string(),
  social: z.object({
    settings: z.object({
      config: z.unknown().transform(sanitizeSocialConfig),
      baseUrl: z.string(), calendlyUrl: z.string(), jobId: z.string(), tenantName: z.string(), publisherAbout: z.string(), fromPlatform: z.boolean(),
    }).nullable(),
    off: z.string(), notice: z.string(),
  }),
  criteriaSource: z.enum(['saved', 'ai', 'default']),
  criteriaNotice: z.string(),
})
const SavedDraftSchema: z.ZodType<SavedDraft> = z.object({
  mode: z.enum(['anonymized', 'raw']),
  preview: PreviewSchema, draft: DraftSchema, skillsText: z.string(),
  rubrics: z.object({
    context: z.string(), tasks: strings, profile: strings,
    terms: z.object({ start: z.string(), duration: z.string(), engagement: z.string(), experience: z.string(), other: strings }),
  }),
})

/** Texte à garder ; null s'il n'y a aucune version en cours (la clé est alors supprimée). */
export function serializeDrafts(byOffer: Record<string, { [K in keyof SavedDraft]: SavedDraft[K] | null }>, now: number): string | null {
  const offers = Object.entries(byOffer).flatMap(([id, { mode, preview, draft, skillsText, rubrics }]) =>
    (preview && draft && rubrics ? [[id, { mode, preview, draft, skillsText, rubrics }] as const] : []))
  return offers.length > 0 ? JSON.stringify({ at: now, offers: Object.fromEntries(offers) }) : null
}

/** Versions relues, par offre : vide si rien n'est gardé, si c'est illisible ou trop ancien ; une version invalide est écartée seule. */
export function parseDrafts(raw: string | null, now: number): Record<string, SavedDraft> {
  if (!raw) return {}
  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch {
    return {} // Texte abîmé : comme s'il n'y avait rien.
  }
  const envelope = z.object({ at: z.number(), offers: z.record(z.string(), z.unknown()) }).safeParse(stored)
  if (!envelope.success || now - envelope.data.at > DRAFT_MAX_AGE_MS) return {}
  return Object.fromEntries(Object.entries(envelope.data.offers).flatMap(([id, value]) => {
    const draft = SavedDraftSchema.safeParse(value)
    return draft.success ? [[id, draft.data]] : []
  }))
}
