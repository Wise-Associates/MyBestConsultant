import { titleWithoutReference } from './anonymize'
import { isPersonName } from './client-lookup/rules'
import { REFERENCE_CODE } from './name-match'
import { PLAIN_EMAIL } from './origin'

// E-mail de prise de contact avec le client d'un AO (demande du 2026-12-16, ADR 0080) : rédigé par l'IA d'après l'offre et
// le dossier du client (client-email-ai.ts ; texte type ci-dessous si elle ne répond pas), relu et modifié par le recruteur, puis envoyé par MBC
// depuis sa boîte (email-sender.ts) ou ouvert dans un nouveau message d'IONOS Webmail. Proposé aux seules organisations à
// qui l'admin a ouvert la fiche du client. Règles pures, testées dans client-email.test.ts, aussi utilisées par le
// navigateur.

export interface ClientEmail { subject: string; body: string }

/** Qui écrit : nom du recruteur, présentation de son cabinet (client-email-presentation.ts) et signature de sa boîte d'envoi ('' : aucune). */
export interface ClientEmailSender { name: string; presentation: string; signature?: string }

/**
 * Réponse des routes de rédaction (`email`) et d'envoi (`email`, `note` ; `sent`, `copied`, `note`). `note` : à dire au
 * recruteur sans être une erreur (texte type faute d'IA, copie non déposée). `projects` : projets du client trouvés sur le web
 * et donnés à l'IA, qu'elle a pu citer : à vérifier avant l'envoi.
 */
export interface ClientEmailResponse { error?: string; email?: ClientEmail; note?: string; projects?: string[]; sent?: boolean; copied?: boolean }

/** Bornes des champs de la fenêtre. */
export const CLIENT_EMAIL_LIMITS = { subject: 200, body: 5_000 } as const

/** Référence de la demande chez le client (« DH040037 ») : dans l'intitulé, sinon la description, sinon l'objet de l'e-mail ; '' sans référence. */
export function offerReference(offer: { title: string; description: string; subject: string }): string {
  for (const text of [offer.title, offer.description, offer.subject]) {
    const found = text.match(REFERENCE_CODE)
    if (found) return found[0]
  }
  return ''
}

/** Formule d'appel : le nom seulement pour une personne (pas « Bonjour Service achats, »). */
export const greetingFor = (contactName: string) => (isPersonName(contactName) ? `Bonjour ${contactName.trim()},` : 'Bonjour,')

/** Formule de politesse et signature : celle de la boîte d'envoi si le recruteur en a une, sinon son nom. */
export const closingFor = (sender: Pick<ClientEmailSender, 'name' | 'signature'>) =>
  `Cordialement,\n${sender.signature?.trim() || sender.name.trim()}`.trim()

/**
 * Objet et corps du texte type (sans appel ni formule finale). Sans référence ou sans intitulé, la phrase reste correcte.
 * Aussi le modèle donné à l'IA.
 */
export function templateEmail(offer: { title: string; description: string; subject: string }, presentation: string): { subject: string; middle: string } {
  const reference = offerReference(offer)
  const title = titleWithoutReference(offer.title)
  const need = ['votre besoin', title, reference && `ayant comme référence ${reference}`].filter(Boolean).join(' ')
  return {
    subject: ['Votre besoin', title, reference && `(réf. ${reference})`].filter(Boolean).join(' ').slice(0, CLIENT_EMAIL_LIMITS.subject),
    middle: [
      `Je me rapproche de vous afin de solliciter un rendez-vous de qualification de ${need}.`,
      'Nous aimerions affiner notre compréhension concernant vos recherches afin de vous proposer des profils en adéquation avec votre besoin.',
      'Auriez-vous quelques instants à nous accorder ?',
      presentation,
      'Je me tiens à disposition pour toutes demandes complémentaires.',
    ].filter(Boolean).join('\n\n'),
  }
}

/** Coupe `text` à `max` caractères sans laisser un demi-caractère (emoji coupé en deux). */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, Math.max(0, max))
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

/**
 * Corps complet : appel, corps, formule finale. Le corps est raccourci s'il le faut pour que le tout tienne dans la borne
 * du message (sinon ni « Réécrire » ni « Envoyer » ne l'accepteraient).
 */
export function assembleBody(greeting: string, middle: string, closing: string): string {
  const frame = [greeting, closing].filter(Boolean)
  const room = CLIENT_EMAIL_LIMITS.body - frame.reduce((n, part) => n + part.length + 2, 0)
  return [greeting, clipText(middle.trim(), room).trim(), closing].filter(Boolean).join('\n\n')
}

// Appel et formule finale écrits ou retouchés par le recruteur, reconnus pour être gardés tels quels à la réécriture.
const GREETING = /^(bonjour|bonsoir|madame|monsieur|mesdames|cher|chère|hello|salut|dear|hi)\b/i
const CLOSING = /\n\n((bien |très )?cordialement|bien à vous|sincères salutations|salutations|merci|bonne (journée|fin de journée|soirée)|à (bientôt|très bientôt)|respectueusement|best regards|regards)\b[^\n]*(\n[^\n]*)*$/i
const GREETING_MAX = 120
const CLOSING_MAX = 1_200

/**
 * Message à réécrire par l'IA, en trois parts : appel, corps (seul confié à l'IA) et formule finale. Les deux bouts sont
 * toujours remis par le code, l'IA ne peut changer ni le nom ni la signature : ceux proposés s'ils sont restés tels quels,
 * sinon ceux que le recruteur a écrits (premier paragraphe « Bonjour… », fin « Cordialement… »), sinon rien.
 */
export function splitBody(body: string, greeting: string, closing: string): { greeting: string; middle: string; closing: string } {
  let text = body.trim()
  let head = ''
  if (greeting && text.startsWith(greeting)) head = greeting
  else {
    const first = text.split('\n\n', 1)[0]
    if (GREETING.test(first) && first.length <= GREETING_MAX && first.length < text.length) head = first
  }
  text = text.slice(head.length).trim()
  let tail = ''
  if (closing && text.endsWith(closing) && text.length > closing.length) tail = closing
  else {
    const found = `\n\n${text}`.match(CLOSING)
    if (found && found[0].trim().length <= CLOSING_MAX && found[0].trim().length < text.length) tail = found[0].trim()
  }
  return { greeting: head, middle: text.slice(0, text.length - tail.length).trim(), closing: tail }
}

/** Objet et texte type proposés (IA indisponible). */
export function clientEmailDraft(
  offer: { title: string; description: string; subject: string }, contactName: string, sender: ClientEmailSender,
): ClientEmail {
  const { subject, middle } = templateEmail(offer, sender.presentation)
  return { subject, body: assembleBody(greetingFor(contactName), middle, closingFor(sender)) }
}

/** Un contact du client à qui l'e-mail peut être écrit. */
export interface ClientRecipient { address: string; name: string }

/**
 * Contacts de l'offre que la page montre (interlocuteur lu dans l'e-mail, ou à défaut l'expéditeur du message d'origine
 * hors veille ; contacts trouvés chez Apollo), adresses simples seulement. Clé : adresse en minuscules. Le serveur y lit le
 * nom du destinataire (« Bonjour <nom> ») ; depuis le 2026-12-23, le recruteur peut aussi écrire à une autre adresse (choix
 * de l'utilisateur : corriger une adresse, s'envoyer un test), sans nom.
 */
export function clientRecipients(row: {
  contact: { name: string; email: string } | null; senderAddress: string; senderName: string; channel: string
}, apolloContacts: readonly { name: string; email: string }[]): Map<string, ClientRecipient> {
  // Même repli que la carte « Interlocuteur du client » (ao-offer-detail.tsx) : la veille a notre scanner pour expéditeur.
  const contact = row.contact ?? (row.senderAddress && row.channel !== 'scraping' ? { name: row.senderName, email: row.senderAddress } : null)
  const recipients = new Map<string, ClientRecipient>()
  for (const person of [...(contact ? [contact] : []), ...apolloContacts]) {
    const address = person.email.trim()
    if (PLAIN_EMAIL.test(address) && !recipients.has(address.toLowerCase())) recipients.set(address.toLowerCase(), { address, name: person.name.trim() })
  }
  return recipients
}

/**
 * IONOS Webmail (Open-Xchange App Suite). Cet hôte et non email.ionos.fr : la connexion d'IONOS y ramène toujours, la
 * session s'y trouve.
 */
const IONOS_WEBMAIL = 'https://mailbusiness.ionos.fr/appsuite/'
/**
 * Adresse plus longue : quand IONOS doit d'abord connecter le recruteur, il la refait passer par son serveur, qui répond
 * « 431 Request Header Too Large » (mesuré le 2026-12-16 dans un navigateur : 2 891 caractères acceptés, 3 291 refusés).
 * Le texte proposé en fait environ 1 700.
 */
const MAX_FRAGMENT = 2_500

// Un demi-caractère (emoji coupé par une limite de longueur) ferait lever encodeURIComponent.
const encode = (s: string) => encodeURIComponent(s.replace(/[\uD800-\uDFFF]/gu, ''))

/**
 * Adresse d'un nouveau message prérempli : le format avec lequel App Suite s'inscrit lui-même pour les liens « mailto: »
 * (`registerProtocolHandler`, réglages d'IONOS). `withBody` faux : texte trop long pour l'adresse, à coller.
 */
export function ionosComposeUrl(to: string, email: ClientEmail): { url: string; withBody: boolean } {
  const fragment = (body: string) => {
    const mailto = `mailto:${encode(to)}?subject=${encode(email.subject)}${body && `&body=${encode(body)}`}`
    return `app=io.ox/mail&mailto=${encodeURIComponent(mailto)}`
  }
  // IONOS lit le texte comme du HTML : un « <b> » tiré de l'AO y deviendrait une balise.
  const full = fragment(email.body.replaceAll('<', '‹').replaceAll('>', '›'))
  const withBody = full.length <= MAX_FRAGMENT
  return { url: `${IONOS_WEBMAIL}#${withBody ? full : fragment('')}`, withBody }
}
