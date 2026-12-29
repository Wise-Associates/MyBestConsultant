// Contrat entre le module assistant (portable : voir src/assistant/README.md) et le site qui l'accueille.
// Le module n'importe rien du site : tout ce qui dépend du site (session, base, réponses, support)
// passe par AssistantHost.

export type ChatRole = 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
  /** Réponse relue par `store.list` : ce qui a répondu (`answer().provider`). Le site peut s'en servir dans `answer`. */
  provider?: string
}

/** Fiche d'un élément cité par une réponse (ex. le profil d'un CV), affichée sous elle. */
export interface AnswerCard {
  /** Libellé du lien cité dans la réponse (« CV 1 »). */
  label: string
  title: string
  /** Quelques mots chacun (métier, ville…), affichés sur une ligne. */
  facts: string[]
  /** Texte plus long, repliable sous son libellé. */
  details: { label: string; text: string } | null
  links: { label: string; href: string }[]
}

/** Fiches d'une réponse ; null : elles n'ont pas pu être lues, et la fenêtre le dit. */
export type AnswerCards = AnswerCard[] | null

/** Message affiché par la fenêtre ; `cards` absent : question, ou site sans fiches. */
export interface DisplayedMessage extends ChatMessage {
  cards?: AnswerCards
}

/** Utilisateur de la session du site. */
export interface AssistantUser {
  id: string
  role: string
}

/** Résultat d'une prise de quota : accordée, ou refusée par la limite de l'utilisateur ou par celle du site. */
export type QuotaCheck = 'ok' | 'user-limit' | 'site-limit'

/** Rangement d'une discussion : enregistrée (gardée plus longtemps) ou non et, au choix, dans un groupe. */
export interface Filing {
  saved: boolean
  /** Nom du groupe ; toujours null pour une discussion non enregistrée. */
  group: string | null
}

/** Rangement demandé ; `group` absent : « Enregistrer » garde le groupe actuel, que la fenêtre n'a peut-être pas à jour. */
export interface FilingRequest { saved: boolean; group?: string | null }

/** Échange relu en base pour la liste des discussions et la recherche. */
export interface TurnRecord extends Filing {
  conversationId: string
  question: string
  /** Vide quand la lecture ne demande pas les réponses. */
  answer: string
  /** Date ISO : toujours dans le même format, elle se compare comme du texte. */
  createdAt: string
}

/** Discussion de la liste « Mes discussions ». */
export interface ConversationSummary extends Filing {
  id: string
  title: string
  /** Date ISO du dernier échange. */
  lastAt: string
}

export interface NewTurn {
  conversationId: string
  /** Premier échange de la discussion ; sinon elle doit encore exister (`append`). */
  isNew: boolean
  question: string
  answer: string
  provider: string
}

export interface ConversationStore {
  /** Nouvel identifiant de conversation (36 caractères au plus : lettres, chiffres, `_`, `-`). */
  newId(): string
  /**
   * Les `maxTurns` derniers échanges d'une conversation DE CET UTILISATEUR, du plus ancien au plus récent, à plat
   * (question puis réponse). [] si la conversation n'existe pas ou appartient à quelqu'un d'autre.
   */
  list(userId: string, conversationId: string, maxTurns: number): Promise<ChatMessage[]>
  /** Dernière conversation de l'utilisateur, ou null s'il n'en a pas. */
  latestId(userId: string): Promise<string | null>
  /**
   * Enregistre une question et sa réponse en une seule écriture : jamais de question sans réponse. L'échange prend le
   * rangement de sa discussion (celui d'aujourd'hui : l'utilisateur a pu l'enregistrer pendant la réponse). Lève une erreur
   * si la discussion a été supprimée entre-temps : elle ne doit pas réapparaître.
   */
  append(user: AssistantUser, turn: NewTurn): Promise<void>
  /** Donne à `visit`, un par un, tous les échanges de l'utilisateur ; les réponses seulement si `withAnswers`. */
  scan(userId: string, withAnswers: boolean, visit: (turn: TurnRecord) => void): Promise<void>
  /** Rangement d'une conversation DE CET UTILISATEUR (celui de son dernier échange), ou null si elle est introuvable. */
  filing(userId: string, conversationId: string): Promise<Filing | null>
  /** Range une conversation de l'utilisateur : tous ses échanges, le dernier en dernier (summarizeTurns en dépend). */
  file(userId: string, conversationId: string, filing: Filing, now: Date): Promise<void>
  /** Supprime une conversation de l'utilisateur, enregistrée ou non. */
  remove(userId: string, conversationId: string): Promise<void>
  // Obligations RGPD du site, appelées par sa tâche planifiée et par sa suppression de compte (pas par le module).
  /** Supprime les échanges écrits avant `unsaved`, ou avant `saved` dans une discussion enregistrée ; renvoie leur nombre. */
  purgeBefore(cutoffs: { unsaved: Date; saved: Date }): Promise<number>
  /** Supprime tous les échanges de l'utilisateur, enregistrés compris. */
  deleteForUser(userId: string): Promise<void>
}

export type HandoffResult = { ok: true; url: string } | { ok: false; error: string }

export interface AssistantHost {
  /** Nom du site, tel que l'assistant le cite. */
  siteName: string
  /** Utilisateur connecté qui a droit à l'assistant, sinon null. Vérifié côté serveur à chaque appel. */
  getUser(): Promise<AssistantUser | null>
  store: ConversationStore
  /** Prend une place dans les quotas du jour (par utilisateur, pour tout le site…), ou dit lequel est atteint. */
  takeQuota(user: AssistantUser, now: Date): Promise<QuotaCheck>
  /**
   * Répond à la question avec le modèle ou le service du site. `history` : derniers échanges de la conversation, déjà
   * bornés (trimHistory), du plus ancien au plus récent. `provider` : ce qui a répondu, enregistré avec l'échange. Une
   * erreur levée ici va dans les journaux : son message ne contient jamais le texte de l'utilisateur.
   */
  answer(user: AssistantUser, question: string, history: ChatMessage[]): Promise<{ text: string; provider: string }>
  /**
   * Facultatif : fiches des éléments cités par chaque réponse de `answers`, dans le même ordre ([] : aucune). Relues à
   * chaque affichage avec les droits de l'utilisateur À CE MOMENT : elles ne sont jamais enregistrées avec la discussion.
   */
  cards?(user: AssistantUser, answers: string[]): Promise<AnswerCard[][]>
  /** Transmet la conversation à une personne (ticket de support, e-mail…). */
  handoff(user: AssistantUser, transcript: string): Promise<HandoffResult>
}
