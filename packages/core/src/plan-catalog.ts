import { PAID_PLAN_ENTITLEMENTS, PLAN_PRICE_CENTS, UNPAID_ENTITLEMENTS, type Entitlements, type Feature, type PaidPlanId } from './plans'

// Formules présentées sur la page publique /abonnement (maquettes du 2026-11-13, bureau et mobile) et sur la page
// « Abonnement » de l'espace recruteur : textes des cartes, tableau de comparaison, questions fréquentes. Les prix et les
// droits (offres actives, utilisateurs, fonctions) viennent de plans.ts — ceux que Stripe facture et que le serveur
// applique —, jamais écrits ici : la page ne peut pas promettre ce que le serveur refuse.

export interface PlanCard {
  /** `essai` : la formule de départ (enregistrée `free`), présentée sur la page publique seulement. */
  id: 'essai' | PaidPlanId
  name: string
  tagline: string
  /** Prix (« 99 € », « Gratuit ») et unité à côté (« / mois »). */
  priceLabel: string
  unit: string
  /** Ligne sous le prix (« Sans engagement », « pendant 6 mois »). */
  note: string
  /** Bouton de la page publique (visiteur). */
  cta: string
  /** Carte mise en avant (« Le plus choisi »). */
  highlight: boolean
  /** Phrase avant la liste (« Tout Essentiel, et : »). */
  featuresIntro?: string
  features: string[]
}

const euros = (planId: PaidPlanId) => `${PLAN_PRICE_CENTS[planId] / 100} €`

export const PLAN_CARDS: PlanCard[] = [
  {
    id: 'essai',
    name: 'Essai',
    tagline: 'Découvrez la plateforme sans risque',
    priceLabel: 'Gratuit',
    unit: '',
    note: 'pendant 6 mois',
    cta: 'Démarrer mon essai',
    highlight: false,
    features: [
      'Accès complet à la plateforme pendant 6 mois',
      'Sans engagement',
      'Aucune carte bancaire requise',
    ],
  },
  {
    id: 'essentiel',
    name: 'Essentiel',
    tagline: 'Pour recruter efficacement',
    priceLabel: euros('essentiel'),
    unit: '/ mois',
    note: 'Sans engagement',
    cta: 'Choisir Essentiel',
    highlight: true,
    features: [
      `Jusqu’à ${PAID_PLAN_ENTITLEMENTS.essentiel.maxActiveJobs} annonces actives simultanément`,
      'Matching automatique des candidats par IA',
      'Screening CV par intelligence artificielle',
      'MBC Search, suivi de vos appels d’offres et export des CV au format cabinet',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'Le recrutement piloté par l’IA, de bout en bout',
    priceLabel: euros('pro'),
    unit: '/ mois',
    note: 'Sans engagement',
    cta: 'Choisir Pro',
    highlight: false,
    featuresIntro: 'Tout Essentiel, et :',
    features: [
      `Jusqu’à ${PAID_PLAN_ENTITLEMENTS.pro.maxActiveJobs} annonces actives simultanément`,
      'Recrutement complet piloté par IA : screening et entretien virtuel',
      'Sélection automatique des meilleurs profils',
    ],
  },
]

/** Formules payées par carte, dans l'ordre des cartes. */
export const PAID_PLAN_CARDS = PLAN_CARDS.filter((card): card is PlanCard & { id: PaidPlanId } => card.id !== 'essai')

/** Offre sur mesure : préparée par l'équipe (devis), acceptée depuis la page « Abonnement » de l'organisation. */
export const CUSTOM_PLAN_CARD = {
  name: 'Sur mesure',
  tagline: 'Pour les équipes et les volumes importants',
  priceLabel: 'Sur devis',
  note: 'Facturation mensuelle ou annuelle',
  features: [
    'Utilisateurs, annonces actives et quotas d’IA adaptés à votre activité',
    'Fonctions choisies pour votre organisation',
    'Paiement par carte ou sur facture (virement)',
  ],
} as const

/** Lien « Demander un devis » : page de contact, sujet prérempli. */
export const QUOTE_REQUEST_HREF = '/contact?sujet=devis'

/** « Essentiel — 99 €/mois » : titre de la fenêtre de paiement par carte. */
export function checkoutLabel(planId: PaidPlanId): string {
  const card = PAID_PLAN_CARDS.find(c => c.id === planId)
  return `${card?.name ?? planId} — ${PLAN_PRICE_CENTS[planId] / 100} €/mois`
}

// ── Comparer les formules ────────────────────────────────────────────────────

/** Case du tableau : comprise, non comprise, ou un texte (« 3 », « Au choix »). */
export type ComparisonCell = true | false | string

export const COMPARISON_COLUMNS = [
  { id: 'essai', name: 'Essai', sub: 'Gratuit, 6 mois', highlight: false },
  { id: 'essentiel', name: 'Essentiel', sub: `${euros('essentiel')} / mois`, highlight: true },
  { id: 'pro', name: 'Pro', sub: `${euros('pro')} / mois`, highlight: false },
  { id: 'custom', name: 'Sur mesure', sub: 'Sur devis', highlight: false },
] as const

type ComparisonCells = [ComparisonCell, ComparisonCell, ComparisonCell, ComparisonCell]

/** Droits de l'essai (formule gratuite), d'Essentiel et de Pro, dans l'ordre des colonnes. */
const COLUMN_RIGHTS = [UNPAID_ENTITLEMENTS, PAID_PLAN_ENTITLEMENTS.essentiel, PAID_PLAN_ENTITLEMENTS.pro] as const

/** Cases d'une ligne : une par formule standard (lue dans ses droits), puis celle de l'offre sur mesure. */
function cellsOf(cell: (rights: Entitlements) => ComparisonCell, customCell: ComparisonCell): ComparisonCells {
  const [essai, essentiel, pro] = COLUMN_RIGHTS
  return [cell(essai), cell(essentiel), cell(pro), customCell]
}

const featureCells = (feature: Feature) => cellsOf(rights => rights.features[feature], 'Au choix')

/** Une ligne par fonction, une case par colonne (dans l'ordre de COMPARISON_COLUMNS). */
export const COMPARISON_ROWS: { label: string; cells: ComparisonCells }[] = [
  { label: 'Annonces actives simultanément', cells: cellsOf(r => (r.maxActiveJobs === null ? 'Sans limite' : String(r.maxActiveJobs)), 'Selon vos besoins') },
  { label: 'Utilisateurs', cells: cellsOf(r => String(r.maxUsers), 'Selon vos besoins') },
  // Aucune formule ne le ferme (pas une fonction de plans.ts) : compris partout, offre sur mesure comprise.
  { label: 'Matching automatique des candidats par IA', cells: [true, true, true, true] },
  { label: 'Screening CV par IA', cells: featureCells('aiScreening') },
  { label: 'Entretien virtuel par IA', cells: featureCells('aiInterviews') },
  { label: 'Sélection automatique des meilleurs profils', cells: featureCells('autoSelection') },
  { label: 'MBC Search, recherche de profils', cells: featureCells('mbcSearch') },
  { label: 'Téléphone des profils MBC Search', cells: featureCells('mbcPhone') },
  { label: 'Suivi de vos appels d’offres reçus par e-mail', cells: featureCells('aoSourcing') },
  { label: 'Export des CV au format cabinet', cells: featureCells('cvExport') },
  { label: 'Facturation', cells: ['Gratuit pendant 6 mois', 'Mensuelle', 'Mensuelle', 'Mensuelle ou annuelle'] },
  { label: 'Moyen de paiement', cells: ['Aucune carte bancaire', 'Carte bancaire', 'Carte bancaire', 'Carte ou virement'] },
]

// ── Questions fréquentes ─────────────────────────────────────────────────────

export const PRICING_FAQ: { question: string; answer: string }[] = [
  {
    question: 'Une carte bancaire est-elle demandée pour l’essai ?',
    answer: 'Non. L’essai de 6 mois ne demande aucune carte bancaire.',
  },
  {
    // Décision du 2026-12-30 (accessClosure, plans.ts) ; avant : l'équipe contactait l'organisation, rien n'était fermé.
    question: 'Que se passe-t-il à la fin des 6 mois d’essai ?',
    answer: 'Votre espace vous prévient 30 jours avant. Sans formule choisie, la publication d’annonces et les fonctions payantes se ferment ; vos annonces en ligne, vos candidats et vos données sont conservés, et tout se rouvre dès que vous choisissez une formule.',
  },
  {
    question: 'Puis-je résilier à tout moment ?',
    answer: 'Oui. Essentiel et Pro sont sans engagement : vous résiliez depuis la page « Abonnement » de votre espace. Votre formule reste ouverte jusqu’à la fin du mois payé, sans nouveau prélèvement.',
  },
  {
    // Changement de formule : sur l'abonnement en cours, prorata sur la facture suivante (billing.ts, ADR 0034).
    question: 'Puis-je changer de formule en cours de mois ?',
    answer: 'Oui, depuis la page « Abonnement » de votre espace. Le changement s’applique tout de suite ; la différence est calculée au prorata et figure sur votre prochaine facture.',
  },
  {
    // Décision du 2026-12-22 : les annonces en ligne au-delà de la limite restent en ligne (activeJobsDenial, plans.ts).
    question: 'Que se passe-t-il si j’ai plus d’annonces actives que ma formule n’en permet ?',
    answer: 'Vos annonces en ligne le restent. Vous pourrez en publier ou en réactiver une autre une fois sous la limite de votre formule : désactivez une annonce, ou passez à une formule supérieure.',
  },
  {
    question: 'Quels moyens de paiement acceptez-vous ?',
    answer: 'La carte bancaire pour Essentiel et Pro, avec un paiement sécurisé par Stripe. Pour une formule sur mesure, la carte ou le virement sur facture.',
  },
  {
    question: 'Que comprend la formule Sur mesure ?',
    answer: 'Le nombre d’utilisateurs, d’annonces actives et les quotas d’IA sont fixés avec vous selon votre activité, ainsi que les fonctions dont votre organisation a besoin.',
  },
]

/** Mention des prix (décision du 2026-11-13 : prix TTC). */
export const PRICES_NOTE = 'Prix indiqués toutes taxes comprises (TTC), TVA de 20 % incluse'
