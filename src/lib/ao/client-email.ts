import { titleWithoutReference } from './anonymize'
import { isPersonName } from './client-lookup/rules'
import { REFERENCE_CODE } from './name-match'

// E-mail de prise de contact avec le client d'un AO (demande du 2026-12-16, ADR 0080) : proposé d'après l'offre, relu et
// modifié par le recruteur, puis ouvert dans un nouveau message d'IONOS Webmail. MBC n'envoie rien. Proposé aux seules
// organisations à qui l'admin a ouvert la fiche du client. Règles pures, testées dans client-email.test.ts, utilisées par le
// navigateur.

export interface ClientEmail { subject: string; body: string }

/** Qui écrit : nom du recruteur, et présentation de son cabinet (client-email-presentation.ts), donnés par le serveur. */
export interface ClientEmailSender { name: string; presentation: string }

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

/** Objet et texte proposés. Sans nom de personne (boîte de service), sans référence ou sans intitulé, la phrase reste correcte. */
export function clientEmailDraft(
  offer: { title: string; description: string; subject: string }, contactName: string, sender: ClientEmailSender,
): ClientEmail {
  const reference = offerReference(offer)
  const title = titleWithoutReference(offer.title)
  const need = ['votre besoin', title, reference && `ayant comme référence ${reference}`].filter(Boolean).join(' ')
  return {
    subject: ['Votre besoin', title, reference && `(réf. ${reference})`].filter(Boolean).join(' ').slice(0, CLIENT_EMAIL_LIMITS.subject),
    body: [
      isPersonName(contactName) ? `Bonjour ${contactName.trim()},` : 'Bonjour,',
      `Je me rapproche de vous afin de solliciter un rendez-vous de qualification de ${need}.`,
      'Nous aimerions affiner notre compréhension concernant vos recherches afin de vous proposer des profils en adéquation avec votre besoin.',
      'Auriez-vous quelques instants à nous accorder ?',
      sender.presentation,
      'Je me tiens à disposition pour toutes demandes complémentaires.',
      `Cordialement,\n${sender.name}`.trim(),
    ].join('\n\n'),
  }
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
