// Agent de contact des candidats (ADR 0084) : qui peut être contacté, ce que dit le premier message, quand l'agent se
// tait. Règles pures (heure injectée), testées dans rules.test.ts ; appliquées par service.ts et les actions du funnel.
import { normalizeWhatsApp } from '@/lib/whatsapp'

/** `simulation` : tout se passe dans l'application, rien n'est envoyé. `live` : messages WhatsApp réels. */
export type OutreachMode = 'simulation' | 'live'

/**
 * État d'une conversation. L'agent répond seulement dans les trois premiers ; `callback` et `handoff` attendent un
 * recruteur ; `declined`, `stopped` et `failed` sont fermés.
 */
export const OUTREACH_STATUSES = ['contacted', 'talking', 'interested', 'callback', 'handoff', 'declined', 'stopped', 'failed'] as const
export type OutreachStatus = (typeof OUTREACH_STATUSES)[number]

export const STATUS_LABEL: Record<OutreachStatus, string> = {
  contacted: 'Contacté', talking: 'En conversation', interested: 'Entretien proposé', callback: 'À rappeler',
  handoff: 'Répondre vous-même', declined: 'Pas intéressé', stopped: 'Ne plus contacter', failed: 'Envoi impossible',
}

export const agentAnswers = (status: OutreachStatus) => status === 'contacted' || status === 'talking' || status === 'interested'

export const OUTREACH_LIMITS = {
  /** Candidats contactés par clic, puis par jour. */
  batch: 20, contactsPerOrg: 50, contactsAll: 500,
  /** Réponses rédigées par l'IA par jour, puis dans une même conversation (au-delà, un recruteur prend la suite). */
  repliesPerOrg: 300, repliesAll: 3000, repliesPerConversation: 12,
  message: 2000,
} as const

export const MIN_SCORE = { min: 65, default: 75, max: 95 } as const
export const validMinScore = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= MIN_SCORE.min && n <= 100

/** Hors de cette durée depuis le dernier message du candidat, WhatsApp n'accepte que des modèles approuvés. */
export const REPLY_WINDOW_MS = 24 * 3600_000
export function canWriteFreely(lastInboundAt: string | null | undefined, now: Date): boolean {
  const at = lastInboundAt ? Date.parse(lastInboundAt) : NaN
  return Number.isFinite(at) && now.getTime() - at < REPLY_WINDOW_MS
}

/** Conversations supprimées 90 jours après leur dernier message. */
export const OUTREACH_RETENTION_DAYS = 90
/** Tant qu'une conversation a bougé depuis moins de 14 jours, le même numéro n'est pas contacté pour une autre offre. */
export const BUSY_MS = 14 * 86_400_000

export interface ContactFacts {
  score: number | undefined
  /** Sorti du funnel (KO, vivier) ou déjà embauché. */
  outOfFunnel: boolean
  /** Fiche « users » du candidat ; null : introuvable. */
  person: Record<string, unknown> | null
  alreadyContacted: boolean
}

/**
 * Raison de ne pas contacter ce candidat, ou null. `consent` : la raison tient au numéro ou au choix du candidat ; elle
 * interdit tout envoi réel, mais n'empêche pas une simulation, qui ne le touche pas. Le numéro WhatsApp vaut accord
 * (« vous autorisez les recruteurs et leur assistant IA à vous contacter », profil du candidat) ; un simple téléphone, jamais.
 */
export function contactRefusal(facts: ContactFacts, minScore: number): { reason: string; consent: boolean } | null {
  const no = (reason: string, consent = false) => ({ reason, consent })
  if (facts.alreadyContacted) return no('Déjà contacté par l’agent')
  if (facts.outOfFunnel) return no('Sorti du funnel ou déjà embauché')
  if (facts.score === undefined) return no('Pas encore noté')
  if (facts.score < minScore) return no(`Score sous ${minScore}`)
  if (!facts.person) return no('Fiche du candidat introuvable')
  if (facts.person.role !== 'candidate') return no('Profil d’un chasseur : passez par lui')
  if (facts.person.optedOutOfOutreach === true) return no('A demandé à ne plus être contacté', true)
  if (facts.person.openToWork === false) return no('N’est plus en recherche', true)
  if (!contactNumber(facts.person.whatsapp)) return no('N’a pas donné son numéro WhatsApp', true)
  return null
}

export const nameOf = (person: Record<string, unknown> | null) => `${person?.firstName ?? ''} ${person?.lastName ?? ''}`.trim() || 'Candidat sans nom'

/** Numéro international du candidat, ou null. */
export const contactNumber = (whatsapp: unknown): string | null =>
  // « +33 (0)6… » est enregistré « +3306… » : sans ce 0 de trop, WhatsApp et ses réponses donnent le même numéro.
  (typeof whatsapp === 'string' ? (normalizeWhatsApp(whatsapp).e164 ?? '').replace(/^\+330/, '+33') || null : null)

/**
 * Premier message. Hors d'une conversation, WhatsApp n'accepte qu'un modèle approuvé par Meta : ce texte est celui à
 * faire approuver, variables {{1}} à {{4}} dans cet ordre (docs/agent-contact.md). Le changer ici = le faire approuver.
 */
export const FIRST_MESSAGE = `Bonjour {{1}}, je suis {{2}}, l’assistant IA de {{3}}. Votre profil MyBestConsultant correspond à une offre : « {{4}} ».

Souhaitez-vous en savoir plus ? Je peux répondre à vos questions, ou demander à un recruteur de vous appeler.

Répondez STOP pour ne plus être contacté.`

/** Valeurs des variables : WhatsApp refuse les retours à la ligne et les longues suites d'espaces. */
export function firstMessageValues(v: { firstName: string; agent: string; organisation: string; jobTitle: string }): string[] {
  const clean = (s: string, max: number, fallback: string) => s.replace(/\s+/g, ' ').trim().slice(0, max) || fallback
  return [clean(v.firstName, 60, 'à vous'), clean(v.agent, 40, 'Alex'), clean(v.organisation, 100, 'MyBestConsultant'), clean(v.jobTitle, 150, 'une mission')]
}

export const firstMessageText = (values: string[]) => FIRST_MESSAGE.replace(/\{\{(\d)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? '')

/** Demande d'arrêt, reconnue sans IA : le mot seul, ou une formule sans ambiguïté. « stop » dans une phrase ne suffit pas. */
export function isStopRequest(text: string): boolean {
  const t = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  return /^(stop|arret|arreter|unsubscribe|desabonner|desinscrire|desinscription)( (svp|merci|s'il vous plait|please))?$/.test(t)
    || /\bne (me|m') ?(contactez|contacter|ecrivez|recontactez) (plus|pas)\b/.test(t)
    || /\bne plus (me|m'|etre) ?(contacter|contacte|ecrire|recontacter)\b/.test(t)
}

/** Textes fixes : l'IA ne les écrit pas, ils annoncent une action que le code vient de faire. */
export const FIXED_TEXT = {
  stop: 'C’est noté : nous ne vous contacterons plus. Bonne continuation.',
  declined: 'Merci de votre réponse, je le note. Bonne continuation.',
  callback: 'C’est noté : je transmets votre demande de rappel à un recruteur. Si vous ne l’avez pas déjà fait, indiquez-moi vos disponibilités.',
  human: 'Je transmets votre message à un recruteur, qui vous répondra ici.',
  textOnly: 'Je ne peux lire que les messages écrits. Pouvez-vous me l’écrire, ou préférez-vous qu’un recruteur vous rappelle ?',
  interview: (agent: string, link: string) =>
    `Je vous propose un entretien vidéo mené par ${agent}, une IA, quand vous voulez, depuis votre téléphone ou votre ordinateur :\n${link}\n\nVous préférez parler à une personne ? Écrivez-le, un recruteur vous rappellera.`,
} as const

/** Texte enregistré à la place d'un message que l'agent ne sait pas lire (vocal, photo…). */
export const UNREADABLE = '[Message vocal, image ou fichier : à consulter sur WhatsApp]'

/** Dernier message du candidat sans réponse ; null s'il en a une (`replyTo`) ou s'il n'a rien écrit. Ordre d'arrivée en base. */
export function pendingMessage<M extends { id: string; author: string; replyTo?: string }>(messages: readonly M[]): M | null {
  const last = messages.filter(m => m.author === 'candidate').at(-1)
  return last && !messages.some(m => m.replyTo === last.id) ? last : null
}

/** Un seul message du candidat depuis la dernière réponse : le recruteur n'est pas prévenu à chaque message suivant. */
export const isFirstUnanswered = (messages: readonly { author: string }[]): boolean => messages.at(-1)?.author === 'candidate' && messages.at(-2)?.author !== 'candidate'

/** Organisations autorisées (identifiants séparés par des virgules) ; vide : fonction fermée partout. */
export const outreachTenants = (value: string | undefined): string[] => (value ?? '').split(',').map(s => s.trim()).filter(Boolean)
