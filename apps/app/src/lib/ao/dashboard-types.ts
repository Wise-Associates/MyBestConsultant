import type { JobMatchResult } from '@/lib/matching-core'
import type { OfferCriteriaSet } from '@/lib/offer-criteria'
import type { RevisionRequest, RevisionResult } from '@/lib/criteria-revision'
import type { TitleRequest, TitleSuggestionsResult } from '@/lib/search/related-titles'
import type { SocialEdits } from '@/lib/social-content'
import type { SocialPreview } from './publication-social'
import type { BulkDeleteResult, ExpiredSearch } from './bulk-delete'
import type { AoOfferRow } from './filters'
import type { AoSyncReport } from './sync'
import type { TrackingStep } from './tracking'
import type { AoContract, AoEmail, AoRemote } from './types'

// Contrat du tableau des appels d'offres (src/components/ao/ao-offers-dashboard.tsx), affiché dans /admin/candidats
// (boîtes de la plateforme) et dans /recruiter/parametres/boites-ao (boîtes de l'organisation du recruteur). Chaque
// page fournit ses actions serveur, qui vérifient elles-mêmes l'appelant et son organisation (offer-actions.ts).

export interface PublicationDraft {
  title: string
  companyName: string
  description: string
  location: string
  contractType: AoContract
  remote: AoRemote
  salary: number | null
  skills: string[]
  /** Case « J'ai relu » cochée par la personne qui publie : la publication est refusée sans elle (ADR 0013). */
  reviewed: boolean
  /** Noms que l'IA dit avoir retirés (sigles, entités, projets) : masqués eux aussi à la publication. */
  maskTerms: string[]
  /**
   * false : publication non anonymisée, choisie par la personne qui publie (« Publier sans anonymiser ») — client et
   * noms gardés, coordonnées personnelles retirées (rawPublicOffer). Absent ou true : anonymisée (ADR 0013).
   */
  anonymized: boolean
  /**
   * « Le projet », pôle et hashtags du post LinkedIn, relus avec la version (ADR 0058) : ils remplacent ceux de l'IA à la
   * diffusion. Absents (aucun post prévu à la préparation) : rédigés par l'IA au moment de la diffusion, comme avant.
   */
  social?: SocialEdits
  /**
   * Critères de matching de l'offre (ADR 0061), relus avec la version : enregistrés à la publication comme pondération
   * générale de l'offre. Absents (navigateur d'avant ce changement) : offre notée sur le barème par défaut.
   */
  criteria?: OfferCriteriaSet
}

/** anonymized : version anonymisée (IA ou règles, ADR 0013) ; raw : l'offre telle que reçue, à relire (sans IA). */
export type PublicationMode = 'anonymized' | 'raw'

export interface PublicationPreview {
  draft: PublicationDraft
  /** Offres déjà en ligne au même intitulé et dans la même ville (risque de doublon). */
  similarJobs: { id: string; title: string; location: string }[]
  /**
   * ai : version rédigée par l'IA ; rules : par les règles automatiques seules (IA refusée ou en échec, voir `notice`) ;
   * raw : version non anonymisée (offre telle que reçue, coordonnées personnelles retirées).
   */
  rewrite: 'ai' | 'rules' | 'raw'
  /** Pourquoi l'IA n'a pas rédigé cette version ; vide sinon. */
  notice: string
  /** Noms à signaler s'ils réapparaissent pendant la relecture (mots normalisés, name-match.ts). */
  watchNames: string[][]
  /**
   * Version anonymisée : noms du client (et, pour la version de l'IA, ceux qu'elle dit avoir retirés) masqués à la
   * publication, tels qu'écrits. Montrés à la relecture : tout autre nom du client reste dans le texte. Vide pour une
   * version non anonymisée.
   */
  maskedNames: string[]
  /**
   * Noms du client et des expéditeurs que la publication masquera (hiddenNamesFor), pour que l'aperçu du post applique
   * exactement les mêmes règles (publicVersion) ; vide pour une version non anonymisée.
   */
  hiddenNames: string[][]
  /**
   * Organisation qui publie (« Wise Associates » pour la plateforme) : son nom ouvre le contexte de la version de l'IA
   * (« Altrion recrute pour… », recruiter-opening.ts) et n'est pas signalé à cette place ; vide s'il n'a pas pu être lu.
   */
  recruiter: string
  /** Post LinkedIn que la publication fera partir, construit dans le navigateur à partir de la version (ADR 0058). */
  social: SocialPreview
  /**
   * D'où viennent les critères de matching du brouillon : saved, enregistrés pour cet AO ; ai, proposés par l'IA ;
   * default, critères par défaut (IA refusée ou en échec : `criteriaNotice` dit pourquoi ; version non anonymisée).
   */
  criteriaSource: 'saved' | 'ai' | 'default'
  criteriaNotice: string
}

/** Candidat retenu pour une offre AO (les 5 meilleurs notés 65 ou plus, sourcing-rules.ts). */
export interface SourcedCandidate {
  id: string
  name: string
  score: number | null
  reason: string
  /** pool : base candidats ; vivier : CV ajouté à l'offre publiée ; application : candidature reçue. */
  origin: JobMatchResult['source']
}

export interface SourcingResult {
  candidates?: SourcedCandidate[]
  /** Date du calcul (null : jamais calculé pour cette offre). */
  computedAt?: string | null
  /** CV analysés (offre non publiée). */
  scanned?: number
  error?: string
  /** Pourquoi le moteur de matching n'a pas choisi les CV de ce calcul (rankingNotice, ADR 0087). */
  notice?: string
}

/** Commentaire tel qu'affiché : `mine` permet de proposer la suppression à son auteur seulement. */
export interface AoCommentView {
  id: string
  authorName: string
  body: string
  createdAt: string
  mine: boolean
}

/** Indicateurs du haut du tableau, sur toutes les offres de l'organisation (pas seulement celles qui passent les filtres). */
export interface AoOfferCounts {
  toReview: number
  published: number
  ignored: number
  /** E-mails fusionnés dans une offre déjà reçue (somme des sourceCount - 1). */
  duplicates: number
  /** Toutes les offres de l'organisation, sans filtre (les autres chiffres suivent les filtres : countQueries). */
  received: number
}

/** Place d'une offre dans la liste filtrée (page de l'offre) : offres précédente et suivante, dans l'ordre du tableau. */
export interface AoOfferNeighbours {
  previous: string | null
  next: string | null
  /** Rang de l'offre (1 pour la première) ; null si elle ne passe pas les filtres (statut changé depuis…). */
  position: number | null
  total: number
}

/** Le tableau : offres filtrées par le serveur (index de la liste, offer-index.ts). */
export interface AoPageView {
  /** Les `size` premières offres filtrées (moins s'il n'y en a pas autant). */
  rows: AoOfferRow[]
  /** Offres qui passent les filtres (AO_MAX_LISTED au plus : les plus récentes). */
  total: number
  /** Offres demandées (`nb` de l'adresse, par AO_PAGE_SIZE) : « Afficher 50 offres de plus » tant que size < total. */
  size: number
  counts: AoOfferCounts
  recentEmails: AoEmail[]
}

/**
 * Lot suivant du tableau (« Afficher 50 offres de plus », route GET …/liste de l'espace, `depuis` = offres déjà
 * affichées) : ses offres, leur suivi de publication, et le nombre d'offres filtrées à cet instant.
 */
export interface AoListPage {
  rows: AoOfferRow[]
  total: number
  tracking: Record<string, TrackingStep[]>
  /** Suivi illisible : les offres sont là, leurs icônes de suivi sont calculées sans les faits lus. */
  trackingError?: string
}

/**
 * « Offres échues » du tableau (route GET …/echues de l'espace) : offres à valider de l'organisation dont la date limite
 * est passée (expiredToReview), à relire avant leur suppression groupée, et nombre de celles écartées.
 */
export interface AoExpiredOffers extends ExpiredSearch {
  /** Plus de AO_MAX_LISTED offres à valider : seules les plus récentes ont été examinées. */
  capped: boolean
}

/**
 * Réponse d'un passage de « Synchroniser maintenant » (route POST …/sync de l'espace, enchaînée par AoSyncProvider),
 * avec, si la page AO est affichée, son tableau à jour (`query` : ses filtres, forme canonique).
 */
export interface AoSyncPassResult {
  report?: AoSyncReport
  view?: AoPageView & { query: string }
  error?: string
}

export interface AoDashboardActions {
  retryEmail(id: string): Promise<{ report?: AoSyncReport; error?: string }>
  deleteOffer(id: string): Promise<{ error?: string }>
  /**
   * Suppression des offres sélectionnées (BULK_DELETE_MAX par appel) : le détail par offre, ou `error` si l'envoi
   * entier est refusé (session expirée, sélection invalide) et que rien n'a été supprimé.
   */
  deleteOffers(ids: string[]): Promise<BulkDeleteResult | { error: string }>
  previewPublication(id: string, mode?: PublicationMode): Promise<{ preview?: PublicationPreview; error?: string }>
  /** `notice` : offre publiée, mais un point à signaler (critères de matching non enregistrés). */
  publish(id: string, input: PublicationDraft): Promise<{ jobId?: string; error?: string; notice?: string }>
  /** Critères de matching d'un AO pas encore publié (ADR 0061), gardés pour sa section Sourcing et sa publication ; null les retire. */
  saveCriteria?: (id: string, criteria: OfferCriteriaSet | null) => Promise<{ error?: string }>
  /** Assistant des critères (ADR 0062) : critères modifiés par l'IA selon la demande, jamais enregistrés par lui. */
  reviseCriteria?: (id: string, input: RevisionRequest) => Promise<RevisionResult>
  /** « Autres intitulés du métier » proposés (ADR 0062) : dictionnaire de la classification et métiers des CV. */
  suggestTitles?: (input: TitleRequest) => Promise<TitleSuggestionsResult>
  setStatus(id: string, status: 'to_review' | 'ignored'): Promise<{ error?: string }>
  /**
   * « Tout arrêter » du panneau d'une offre publiée : diffusion LinkedIn pas encore remise à Make et e-mails automatiques
   * aux candidats pas encore envoyés (stopAoPublicationTasksOf).
   */
  stopTasks?: (id: string) => Promise<{ message?: string; error?: string }>
  /** Section « Sourcing » du panneau (absente si la page ne fournit pas l'action) ; quota quotidien côté recruteurs. */
  sourcing?: (id: string, recompute?: boolean) => Promise<SourcingResult>
  listComments(offerId: string): Promise<{ comments?: AoCommentView[]; error?: string }>
  addComment(offerId: string, body: string): Promise<{ comment?: AoCommentView; error?: string }>
  deleteComment(commentId: string): Promise<{ error?: string }>
}

/** Liens propres à l'espace de la page. */
export interface AoDashboardPaths {
  /** La liste des offres ; la page d'une offre est `${list}/<id>`. */
  list: string
  statistics: string
  mailboxes: string
  /** Export Excel (GET, filtres du tableau en paramètres). */
  exportApi: string
  /** Lot suivant du tableau (GET, filtres et `depuis` en paramètres) : AoListPage. */
  listApi: string
  /** Offres à valider dont la date limite est passée (GET) : AoExpiredOffers. */
  expiredApi: string
  /** E-mail d'origine et pièces jointes : `${originalApi}/${emailId}`. */
  originalApi: string
  /** Fiche du client chez Apollo (ADR 0080) : `${clientApi}/<offre>` ; absent : pas de section « Client » (espace admin, fonction non activée ou non ouverte à l'organisation). */
  clientApi?: string
  /** Liste des offres publiées, quand l'offre publique n'est pas connue. */
  jobs: string
}

/** Textes propres à l'espace de la page. */
export interface AoDashboardCopy {
  title: string
  /** Boîtes lues, à la suite de « boîte(s) » : « de la plateforme », « de votre organisation ». */
  scope: string
  /** Sous le formulaire de publication : ce que la publication déclenche. */
  publishNote: string
  /**
   * Suivi de la publication : page où relancer une diffusion LinkedIn en échec ou sans confirmation. `jobParam` : nom du
   * paramètre d'adresse par lequel cette page reçoit l'offre publique à montrer (`?offre=<id>` du tableau de bord recruteur).
   */
  social: { href: string; label: string; jobParam?: string }
}
