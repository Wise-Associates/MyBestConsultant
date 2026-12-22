export const DB_ID = process.env.APPWRITE_DB_ID!

export const COLLECTIONS = {
  USERS: process.env.APPWRITE_COLLECTION_USERS!,
  JOBS: process.env.APPWRITE_COLLECTION_JOBS!,
  APPLICATIONS: process.env.APPWRITE_COLLECTION_APPLICATIONS!,
  INTERVIEWS: process.env.APPWRITE_COLLECTION_INTERVIEWS!,
  TENANTS: process.env.APPWRITE_COLLECTION_TENANTS!,
  AI_CONFIG: process.env.APPWRITE_COLLECTION_AI_CONFIG!,
  TEMPLATES_CONFIG: process.env.APPWRITE_COLLECTION_TEMPLATES_CONFIG!,
  SITE_LAYOUT: process.env.APPWRITE_COLLECTION_SITE_LAYOUT!,
  SCREENINGS: process.env.APPWRITE_COLLECTION_SCREENINGS!,
  LINKEDIN_JOBS: process.env.APPWRITE_COLLECTION_LINKEDIN_JOBS!,
  LINKEDIN_CONFIG: process.env.APPWRITE_COLLECTION_LINKEDIN_CONFIG!,
  LINKEDIN_GROUP_QUEUE: process.env.APPWRITE_COLLECTION_LINKEDIN_GROUP_QUEUE!,
  ANALYTICS_CONFIG: process.env.APPWRITE_COLLECTION_ANALYTICS_CONFIG!,
  VIVIER_CVS: process.env.APPWRITE_COLLECTION_VIVIER_CVS!,
  VIVIER_OFFER_MATCHES: process.env.APPWRITE_COLLECTION_VIVIER_OFFER_MATCHES!,
  RECOMMENDATIONS: process.env.APPWRITE_COLLECTION_RECOMMENDATIONS!,
  FUNNEL_STAGES: process.env.APPWRITE_COLLECTION_FUNNEL_STAGES!,
  FUNNEL_EVENTS: process.env.APPWRITE_COLLECTION_FUNNEL_EVENTS!,
  JOB_MATCHES: process.env.APPWRITE_COLLECTION_JOB_MATCHES!,
  APPLICATION_EMAILS: process.env.APPWRITE_COLLECTION_APPLICATION_EMAILS!,
  SUPPORT_TICKETS: process.env.APPWRITE_COLLECTION_SUPPORT_TICKETS!,
  SUPPORT_MESSAGES: process.env.APPWRITE_COLLECTION_SUPPORT_MESSAGES!,
  SOCIAL_POSTS: process.env.APPWRITE_COLLECTION_SOCIAL_POSTS!,
  FUNNEL_PIPELINES: process.env.APPWRITE_COLLECTION_FUNNEL_PIPELINES!,
  AO_EMAILS: process.env.APPWRITE_COLLECTION_AO_EMAILS!,
  AO_OFFERS: process.env.APPWRITE_COLLECTION_AO_OFFERS!,
  AO_STATE: process.env.APPWRITE_COLLECTION_AO_STATE!,
  AO_SOURCES: process.env.APPWRITE_COLLECTION_AO_SOURCES!,
  AO_OFFER_DETAILS: process.env.APPWRITE_COLLECTION_AO_OFFER_DETAILS!,
  AO_OFFER_INDEX: process.env.APPWRITE_COLLECTION_AO_OFFER_INDEX!,
  AO_COMMENTS: process.env.APPWRITE_COLLECTION_AO_COMMENTS!,
  // Fiches des clients d'AO trouvées chez Apollo (ADR 0080) ; vide : la section « Client » n'est pas affichée.
  AO_CLIENT_PROFILES: process.env.APPWRITE_COLLECTION_AO_CLIENT_PROFILES ?? '',
  ASSISTANT_TURNS: process.env.APPWRITE_COLLECTION_ASSISTANT_TURNS!,
  MBC_SEARCHES: process.env.APPWRITE_COLLECTION_MBC_SEARCHES!,
  MBC_REVEALS: process.env.APPWRITE_COLLECTION_MBC_REVEALS!,
  MBC_SAVED_PEOPLE: process.env.APPWRITE_COLLECTION_MBC_SAVED_PEOPLE!,
  // Offres sur mesure des organisations (ADR 0034) ; vide : pas d'offre sur mesure, formules standard seulement.
  PLAN_OFFERS: process.env.APPWRITE_COLLECTION_PLAN_OFFERS ?? '',
  // Client de chaque offre (« Réponse client », ADR 0040) ; vide : client non renseignable, le reste de l'onglet marche.
  JOB_CLIENTS: process.env.APPWRITE_COLLECTION_JOB_CLIENTS ?? '',
  // Notations gardées du matching (ADR 0044) ; vide : pas de cache, chaque notation appelle l'IA.
  SCORE_CACHE: process.env.APPWRITE_COLLECTION_SCORE_CACHE ?? '',
  // Poids du matching d'un recruteur pour une offre (ADR 0049) ; vide : seulement ses poids globaux, pas de réglage par offre.
  JOB_SCORING_WEIGHTS: process.env.APPWRITE_COLLECTION_JOB_SCORING_WEIGHTS ?? '',
  // Jugements de l'IA pour les critères propres d'un recruteur (ADR 0061, phase 3) ; vide : critères propres sans libellé
  // nouveau seulement (poids et ★ des mêmes libellés).
  CRITERIA_JUDGEMENTS: process.env.APPWRITE_COLLECTION_CRITERIA_JUDGEMENTS ?? '',
  // Consommation de l'IA, une ligne par essai d'un modèle (ADR 0070) ; vide : lignes « [llm-usage] » des journaux seulement.
  LLM_USAGE: process.env.APPWRITE_COLLECTION_LLM_USAGE ?? '',
  // Classifications des CV (ADR 0044) ; vide : pas de classification (rien d'autre ne change).
  CV_CLASSIFICATIONS: process.env.APPWRITE_COLLECTION_CV_CLASSIFICATIONS ?? '',
  // Données légales des organisations (SIRET), une par organisation (ADR 0072 : `tenants` est à 16 attributs sur 16) ;
  // vide : le SIRET n'est pas demandé à l'inscription.
  TENANT_DETAILS: process.env.APPWRITE_COLLECTION_TENANT_DETAILS ?? '',
  // Journal des actions de l'admin sur les organisations et les comptes (ADR 0073) ; vide : suppression définitive refusée.
  ADMIN_AUDIT: process.env.APPWRITE_COLLECTION_ADMIN_AUDIT ?? '',
  // Alertes « profil idéal » des recruteurs (ADR 0045) ; vide : aucune alerte ni e-mail, la page « Alertes » le dit.
  RECRUITER_ALERTS: process.env.APPWRITE_COLLECTION_RECRUITER_ALERTS ?? '',
  SAVED_SEARCHES: process.env.APPWRITE_COLLECTION_SAVED_SEARCHES ?? '',
  CV_EXPORTS: process.env.APPWRITE_COLLECTION_CV_EXPORTS!,
  CV_TEMPLATES: process.env.APPWRITE_COLLECTION_CV_TEMPLATES!,
  VEILLE_CONFIG: process.env.APPWRITE_COLLECTION_VEILLE_CONFIG!,
  VEILLE_RUNS: process.env.APPWRITE_COLLECTION_VEILLE_RUNS!,
  // État de session des sites du scraper d'appels d'offres (ADR 0048) ; vide : pas de bandeau, la route répond 503.
  SCRAPER_STATUS: process.env.APPWRITE_COLLECTION_SCRAPER_STATUS ?? '',
  // Agent de contact des candidats (ADR 0084) : conversations et messages ; vides : fonction absente.
  OUTREACH_CONVERSATIONS: process.env.APPWRITE_COLLECTION_OUTREACH_CONVERSATIONS ?? '',
  OUTREACH_MESSAGES: process.env.APPWRITE_COLLECTION_OUTREACH_MESSAGES ?? '',
  /** Empreintes des numéros qui ont écrit STOP. */
  OUTREACH_STOPS: process.env.APPWRITE_COLLECTION_OUTREACH_STOPS ?? '',
} as const

export const BUCKETS = {
  CVS: process.env.APPWRITE_STORAGE_CVS!,
  LOGOS: process.env.APPWRITE_STORAGE_LOGOS!,
  RECORDINGS: process.env.APPWRITE_STORAGE_RECORDINGS!,
  VIVIER_CVS: process.env.APPWRITE_STORAGE_VIVIER_CVS!,
  SUPPORT: process.env.APPWRITE_STORAGE_SUPPORT!,
  CV_EXPORTS: process.env.APPWRITE_STORAGE_CV_EXPORTS!,
  CV_TEMPLATES: process.env.APPWRITE_STORAGE_CV_TEMPLATES!,
  SOCIAL_SCENES: process.env.APPWRITE_STORAGE_SOCIAL_SCENES!,
} as const
