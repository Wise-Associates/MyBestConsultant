import { z } from 'zod'

// Réglages d'une organisation choisis par l'admin dans la liste « Entreprises » (durée de l'essai : « Abonnements »), enregistrés dans `tenant_details`
// (src/lib/appwrite/tenant-details.ts). Règles pures, testées dans organisation-settings.test.ts.

export interface OrganisationSettings {
  /** Fiche du client d'un AO chez Apollo et e-mail de prise de contact (ADR 0080) : à nos frais ; fermée par défaut. */
  aoClientLookup: boolean
  /** Photos des publications sur les réseaux sans limite par jour (ADR 0015, sceneUnlimited) : à nos frais ; limitées par défaut. */
  posterPhotosUnlimited: boolean
  /** Rédactions d'AO par l'IA par jour (« Préparer la publication », ADR 0013) ; null : le nombre de la formule. */
  aoRewritePerDay: number | null
  /** Durée de l'essai gratuit, en mois depuis la création de l'organisation (ADR 0092) ; null : TRIAL_MONTHS (plans.ts). */
  trialMonths: number | null
}

export const REWRITE_LIMIT_MAX = 1_000
const rewriteLimit = z.number().int().min(0).max(REWRITE_LIMIT_MAX).nullable()

export const TRIAL_MONTHS_MAX = 60
export const trialMonthsSchema = z.number().int().min(1).max(TRIAL_MONTHS_MAX).nullable()

/** Durée d'essai saisie par l'admin ; vide : null (durée par défaut) ; `invalid` : ni vide ni un nombre entier permis. */
export function parseTrialMonths(raw: string): number | null | 'invalid' {
  const parsed = trialMonthsSchema.safeParse(raw.trim() ? Number(raw) : null)
  return parsed.success ? parsed.data : 'invalid'
}

/** Un réglage à la fois, tel que l'envoie la liste. */
export const settingChangeSchema = z.union([
  z.object({ aoClientLookup: z.boolean() }).strict(),
  z.object({ posterPhotosUnlimited: z.boolean() }).strict(),
  z.object({ aoRewritePerDay: rewriteLimit }).strict(),
  z.object({ trialMonths: trialMonthsSchema }).strict(),
])
export type SettingChange = z.infer<typeof settingChangeSchema>

/** Réglages d'un document `tenant_details` ; une valeur absente ou invalide ne donne jamais un droit de plus que la formule. */
export function organisationSettingsOf(doc: Record<string, unknown>): OrganisationSettings {
  return {
    aoClientLookup: doc.aoClientLookup === true,
    posterPhotosUnlimited: doc.posterPhotosUnlimited === true,
    aoRewritePerDay: rewriteLimit.catch(null).parse(doc.aoRewritePerDay ?? null),
    trialMonths: trialMonthsSchema.catch(null).parse(doc.trialMonths ?? null),
  }
}

/**
 * Rédactions par jour d'une organisation. `shared` : compte aussi dans le plafond de toutes les organisations, qui protège
 * des inscriptions libres ; pas un nombre choisi par l'admin, que ce plafond pourrait sinon rendre inatteignable.
 */
export const rewriteQuota = (configured: number | null, planLimit: number) => ({ limit: configured ?? planLimit, shared: configured === null })
