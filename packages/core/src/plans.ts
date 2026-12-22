// Formules de MyBestConsultant et droits qu'elles donnent à une organisation (ADR 0034, demande du 2026-11-13). Une
// seule liste, lue par les pages d'abonnement, l'admin, le webhook Stripe et chaque contrôle côté serveur (invitations,
// offres actives, fonctions réservées, quotas du jour). Règles pures, testées dans plans.test.ts ; aucun import, pour
// pouvoir être lues partout (serveur et navigateur).

/** Formules enregistrées dans `tenants.plan`. `free` : formule de départ de toute organisation (auth.ts). */
export type PlanId = 'free' | 'essentiel' | 'pro' | 'custom'
/** Formules payées par carte depuis la page des formules (prix fixes ci-dessous). */
export type PaidPlanId = 'essentiel' | 'pro'

/** Prix mensuels en centimes (EUR) des formules payées par carte ; la page des formules affiche les mêmes. */
export const PLAN_PRICE_CENTS: Record<PaidPlanId, number> = { essentiel: 9900, pro: 19900 }

// `gold` et `max` : anciennes formules de l'admin (/admin/subscriptions), encore lisibles sur des organisations.
const PLAN_LABEL: Record<string, string> = {
  free: 'Gratuite', essentiel: 'Essentiel', pro: 'Pro', custom: 'Sur mesure', gold: 'Gold', max: 'Max',
}

/** Nom affiché d'une formule (sa valeur brute si elle est inconnue). */
export function planLabel(plan: string): string {
  return PLAN_LABEL[plan] ?? plan
}

/**
 * Fonctions réservées qu'une formule ouvre ou non. `aiScreening` et `aiInterviews` sont séparés depuis le 2026-12-22
 * (Essentiel a le screening sans les entretiens) ; `autoSelection` : e-mail automatique aux meilleurs candidats à la
 * publication d'une offre (auto-source-candidates.ts). Une fonction ajoutée ici prend, dans une offre sur mesure
 * enregistrée avant, la valeur de LEGACY_FEATURE_DEFAULT (plan-offers.ts).
 */
export const FEATURES = ['mbcSearch', 'mbcPhone', 'aiScreening', 'aiInterviews', 'autoSelection', 'aoSourcing', 'cvExport'] as const
export type Feature = (typeof FEATURES)[number]

export const FEATURE_LABEL: Record<Feature, string> = {
  mbcSearch: 'MBC Search',
  mbcPhone: 'Téléphones MBC Search',
  aiScreening: 'Screening des CV par IA',
  aiInterviews: 'Entretiens virtuels par IA',
  autoSelection: 'Sélection automatique des meilleurs profils',
  aoSourcing: 'Appels d\'offres',
  // Libellé affiché « CV format cabinet » (décision du 2026-10-29) ; « Format ESN » reste le nom dans le code.
  cvExport: 'Export « CV format cabinet »',
}

const NOT_INCLUDED: Record<Feature, string> = {
  mbcSearch: 'MBC Search n\'est pas compris',
  mbcPhone: 'Le téléphone des profils MBC Search n\'est pas compris',
  aiScreening: 'Le screening des CV par IA n\'est pas compris',
  aiInterviews: 'Les entretiens virtuels par IA ne sont pas compris',
  autoSelection: 'La sélection automatique des meilleurs profils n\'est pas comprise',
  aoSourcing: 'Le suivi des appels d\'offres n\'est pas compris',
  cvExport: 'L\'export « CV format cabinet » n\'est pas compris',
}

/** Quotas du jour (UTC) d'une organisation ; les plafonds pour toutes les organisations restent dans chaque module. */
export const DAILY_QUOTAS = ['mbcSearch', 'mbcReveal', 'mbcPhone', 'cvExport', 'aoSourcing', 'aoRewrite', 'aoRetry', 'vivierMatching', 'vivierImport', 'interviewAi'] as const
export type DailyQuota = (typeof DAILY_QUOTAS)[number]

/** Nom affiché de chaque quota du jour (offre sur mesure : page Abonnement, admin). */
export const DAILY_QUOTA_LABEL: Record<DailyQuota, string> = {
  mbcSearch: 'Recherches MBC Search',
  mbcReveal: 'Profils complets MBC Search',
  mbcPhone: 'Téléphones demandés dans MBC Search',
  cvExport: 'Exports « Format ESN »',
  aoSourcing: 'Recherches de candidats sur un AO',
  aoRewrite: 'Rédactions d\'AO par l\'IA',
  aoRetry: 'Relances d\'e-mails AO',
  vivierMatching: 'CV du vivier comparés aux offres',
  vivierImport: 'CV importés dans les viviers',
  interviewAi: 'Analyses IA (entretiens et screening)',
}

export interface Entitlements {
  /** Comptes de l'organisation, invitations en attente et comptes désactivés compris. */
  maxUsers: number
  /** Offres publiées et non expirées en même temps ; null : sans limite. */
  maxActiveJobs: number | null
  features: Record<Feature, boolean>
  dailyQuotas: Record<DailyQuota, number>
}

/**
 * Quotas du jour des formules standard. Ce sont les valeurs qu'avaient toutes les organisations avant les offres sur
 * mesure ; les modules les reprennent comme `perOrganisation` (mbc-search/access.ts, cv-export/access.ts, ao/…).
 * `interviewAi` (appels à l'IA des entretiens et du screening manuel, interview-rules.ts) n'existait pas : ajouté par la
 * revue de sécurité du 2026-11-13, assez large pour un usage normal (une centaine de CV et une dizaine d'entretiens).
 * `mbcSearch` passé de 60 à 300 le 2026-11-16 : un besoin part en plusieurs requêtes (ADR 0037), qui comptent chacune.
 * `vivierImport` (2026-12-08, ADR 0067) : chaque CV importé dans un vivier coûte au moins deux appels d'IA (profil,
 * classification), créés en arrière-plan par la file ; sans borne, une inscription libre pourrait en faire traiter des
 * milliers aux frais de la plateforme.
 */
export const STANDARD_DAILY_QUOTAS: Readonly<Record<DailyQuota, number>> = {
  mbcSearch: 300, mbcReveal: 100, mbcPhone: 20, cvExport: 20, aoSourcing: 20, aoRewrite: 30, aoRetry: 30, vivierMatching: 200, vivierImport: 300,
  interviewAi: 500,
}

/**
 * Tous les droits, sans limite d'offres actives : organisation « plateforme », anciennes formules de l'admin (Gold, Max),
 * formule « custom » sans offre acceptée (réglée avec l'équipe), et point de départ d'une offre sur mesure dans l'admin.
 * Ce sont les droits qu'avaient toutes les formules payées jusqu'au 2026-12-22.
 */
export const FULL_ENTITLEMENTS: Readonly<Entitlements> = {
  maxUsers: 15,
  maxActiveJobs: null,
  features: { mbcSearch: true, mbcPhone: true, aiScreening: true, aiInterviews: true, autoSelection: true, aoSourcing: true, cvExport: true },
  dailyQuotas: STANDARD_DAILY_QUOTAS,
}

/**
 * Droits des formules payées par carte, tels que la page publique des formules les promet (décision du 2026-12-22 :
 * appliquer la page à toutes les organisations, sans garder les droits d'avant aux abonnés en cours). Le tableau de
 * comparaison de cette page est construit à partir d'ici (plan-catalog.ts) : un droit changé ici change la page.
 * Annonces déjà en ligne au-delà de la limite : elles le restent, seules une nouvelle publication ou une réactivation
 * sont refusées (activeJobsDenial).
 */
export const PAID_PLAN_ENTITLEMENTS: Readonly<Record<PaidPlanId, Readonly<Entitlements>>> = {
  essentiel: {
    ...FULL_ENTITLEMENTS,
    maxActiveJobs: 3,
    features: { ...FULL_ENTITLEMENTS.features, aiInterviews: false, autoSelection: false },
  },
  pro: { ...FULL_ENTITLEMENTS, maxActiveJobs: 5 },
}

/**
 * Formule gratuite (l'« Essai » de la page des formules) : tous les droits, sauf le téléphone de MBC Search, réservé aux
 * formules payées (demande du 2026-11-17, ADR 0042 : jusqu'à 8 crédits Apollo par numéro, l'inscription est libre). Aussi
 * le plafond d'une formule payée qui ne l'est plus (entitlementsOf).
 */
export const UNPAID_ENTITLEMENTS: Readonly<Entitlements> = {
  ...FULL_ENTITLEMENTS,
  features: { ...FULL_ENTITLEMENTS.features, mbcPhone: false },
}

/** Formules payées sans conditions propres : tous les droits (« custom » : seulement sans offre acceptée lue). */
const FULL_RIGHTS_PLANS = new Set(['custom', 'gold', 'max'])

/** Droits d'une formule quand elle est payée et en cours ; formule gratuite ou inconnue : ceux de l'essai. */
export function planEntitlements(plan: unknown): Readonly<Entitlements> {
  if (plan === 'essentiel' || plan === 'pro') return PAID_PLAN_ENTITLEMENTS[plan]
  return FULL_RIGHTS_PLANS.has(String(plan)) ? FULL_ENTITLEMENTS : UNPAID_ENTITLEMENTS
}

/** Droits les plus bas de `a` et de `b`, limite par limite (null : sans limite) ; une fonction est ouverte si les deux l'ouvrent. */
export function lowerOf(a: Entitlements, b: Entitlements): Entitlements {
  const lowerLimit = (x: number | null, y: number | null) => (x === null ? y : y === null ? x : Math.min(x, y))
  return {
    maxUsers: Math.min(a.maxUsers, b.maxUsers),
    maxActiveJobs: lowerLimit(a.maxActiveJobs, b.maxActiveJobs),
    features: Object.fromEntries(FEATURES.map(f => [f, a.features[f] && b.features[f]])) as Record<Feature, boolean>,
    dailyQuotas: Object.fromEntries(DAILY_QUOTAS.map(q => [q, Math.min(a.dailyQuotas[q], b.dailyQuotas[q])])) as Record<DailyQuota, number>,
  }
}

/** États d'abonnement payé (essai compris). */
const PAYING = new Set(['active', 'trialing'])

/**
 * Droits en vigueur pour une organisation. `customTerms` : conditions de son offre sur mesure acceptée ; elles ne
 * s'appliquent qu'à la formule « custom ». Sinon, les droits de sa formule (planEntitlements). Formule qui n'est plus
 * payée (retard, résiliation, suspension) : les plus bas de sa formule et des droits de l'essai — ni les droits payés
 * sans les payer, ni plus de droits que la formule n'en donnait (revue de sécurité du 2026-11-13 pour les offres sur
 * mesure, étendue le 2026-12-22 à Essentiel et Pro : sans cela, ne plus payer Essentiel rouvrait les offres sans limite
 * et les entretiens IA de l'essai).
 */
export function entitlementsOf(tenant: { plan?: unknown; subscriptionStatus?: unknown }, customTerms?: Entitlements | null): Entitlements {
  const rights = tenant.plan === 'custom' && customTerms ? customTerms : planEntitlements(tenant.plan)
  return PAYING.has(String(tenant.subscriptionStatus)) ? rights : lowerOf(rights, UNPAID_ENTITLEMENTS)
}

/** Refus d'une fonction que la formule ne comprend pas ; null si elle la comprend. */
export function featureDenial(entitlements: Entitlements, feature: Feature): string | null {
  return entitlements.features[feature]
    ? null
    : `${NOT_INCLUDED[feature]} dans la formule de votre organisation : changez de formule (menu de l'organisation → Abonnement) ou contactez-nous pour l'ajouter.`
}

/**
 * Refus de publier (ou réactiver) `adding` offres quand la formule limite les offres actives et que `activeJobs + adding`
 * la dépasserait ; null sinon.
 */
export function activeJobsDenial(entitlements: Entitlements, activeJobs: number, adding = 1): string | null {
  const max = entitlements.maxActiveJobs
  if (max === null || activeJobs + adding <= max) return null
  const allowed = `Votre formule permet ${max} ${max > 1 ? 'offres actives' : 'offre active'} à la fois`
  if (adding === 1) return `${allowed} : désactivez-en une pour en publier une autre.`
  return `${allowed} et vous en avez ${activeJobs} : désactivez-en ou importez-en ${Math.max(0, max - activeJobs)} au plus.`
}

/** Refus d'inviter quand l'organisation a déjà le nombre de comptes de sa formule ; null sinon. */
export function usersDenial(entitlements: Entitlements, users: number): string | null {
  return users < entitlements.maxUsers
    ? null
    : `Votre formule permet ${entitlements.maxUsers} utilisateurs (invitations en attente et comptes désactivés compris) : retirez-en un, ou contactez-nous pour en ajouter.`
}
