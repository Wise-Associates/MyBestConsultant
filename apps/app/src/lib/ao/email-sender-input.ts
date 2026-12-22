import { z } from 'zod'
import { HOSTNAME } from './hostname'
import { PLAIN_EMAIL } from './origin'

// Boîte d'envoi d'un recruteur (ADR 0080, complément du 2026-12-22) : l'e-mail proposé au client d'un AO part de SA boîte
// (serveur SMTP), et une copie est déposée dans son dossier « Envoyés » (serveur IMAP, même identifiant). Saisie,
// règles du mot de passe, choix du dossier, messages d'erreur. Règles pures, testées dans email-sender-input.test.ts ; le
// serveur (email-sender.ts) vérifie les noms d'hôte à la connexion (imap-host.ts).

/**
 * Messageries proposées dans le formulaire (demande du 2026-12-22) : leurs serveurs sont remplis d'office, l'identifiant est
 * l'adresse. IONOS d'abord (boîtes de Wise Associates). « Autre messagerie » laisse saisir les serveurs.
 */
export const SENDER_PRESETS = {
  ionos: { label: 'IONOS (ionos.fr)', smtpHost: 'smtp.ionos.fr', smtpPort: 465, imapHost: 'imap.ionos.fr' },
  gmail: { label: 'Gmail / Google Workspace', smtpHost: 'smtp.gmail.com', smtpPort: 465, imapHost: 'imap.gmail.com' },
} as const

export type SenderPreset = keyof typeof SENDER_PRESETS | 'custom'

/** Messagerie proposée qui correspond aux serveurs enregistrés (identifiant = adresse), sinon « autre ». */
export function presetOf(s: { smtpHost: string; smtpPort: number; imapHost: string; username: string; address: string }): SenderPreset {
  if (s.username && s.username.toLowerCase() !== s.address.toLowerCase()) return 'custom'
  const found = (Object.keys(SENDER_PRESETS) as (keyof typeof SENDER_PRESETS)[])
    .find(k => SENDER_PRESETS[k].smtpHost === s.smtpHost && SENDER_PRESETS[k].smtpPort === s.smtpPort && SENDER_PRESETS[k].imapHost === s.imapHost)
  return found ?? 'custom'
}

/**
 * Serveurs d'envoi qui rangent eux-mêmes une copie de chaque message dans « Messages envoyés » : Gmail (comptes Google
 * Workspace compris). MBC n'en dépose pas une seconde (elle apparaîtrait en double) et n'a pas besoin de l'IMAP.
 */
const KEEPS_SENT_COPY = new Set(['smtp.gmail.com', 'smtp.googlemail.com'])
export const serverKeepsSentCopy = (smtpHost: string) => KEEPS_SENT_COPY.has(smtpHost.trim().toLowerCase())

/** 465 : TLS dès la connexion ; 587 : STARTTLS exigé. Jamais le port 25 ni un envoi en clair. */
export const SMTP_PORTS = [465, 587] as const

export const SIGNATURE_MAX = 1_000

/**
 * Plafonds du jour. Fonction ouverte organisation par organisation par l'admin (ADR 0080) : ce ne sont pas des quotas de
 * formule mais des garde-fous (IA payée par la plateforme ; boîte d'un recruteur dont la session serait volée). Tests de
 * connexion : par recruteur, par organisation, et, communes avec les boîtes AO (mailboxes.ts), par boîte visée (serveur
 * SMTP et serveur IMAP, chacun avec l'identifiant) et pour toute la plateforme : le formulaire ne doit pas servir à
 * essayer en série les mots de passe d'une boîte de tiers.
 */
export const CLIENT_EMAIL_DAILY_LIMITS = {
  draftsPerOrg: 300, sendsPerOrg: 200, testsPerUser: 20, testsPerOrg: 30, testsPerTarget: 10, testsAll: 500,
} as const

const withoutControls = (text: string) => Array.from(text).filter(c => c === '\n' || (c >= ' ' && c !== '\u007f')).join('')

// Nom d'hôte vérifié dès la saisie, avant toute place de test prise : un nom fantaisiste ne doit pas ouvrir une nouvelle
// limite « par boîte visée ».
const host = (kind: string, example: string) =>
  z.string().trim().toLowerCase().min(3, `Indiquez le serveur ${kind} (par exemple ${example}).`).max(253, 'Nom de serveur trop long.')
    .regex(HOSTNAME, `Serveur ${kind} invalide : un nom d’hôte, par exemple ${example} (sans port ni adresse IP).`)

const Schema = z.object({
  address: z.string().trim().max(254, 'Adresse trop longue.').regex(PLAIN_EMAIL, 'Adresse e-mail invalide (par exemple prenom.nom@cabinet.fr).'),
  // Vide : l'adresse (cas d'IONOS, de Gmail, d'Outlook).
  username: z.string().trim().max(320, 'Identifiant trop long.').default(''),
  password: z.string().max(500, 'Mot de passe trop long.').default(''),
  smtpHost: host('d’envoi (SMTP)', SENDER_PRESETS.ionos.smtpHost),
  smtpPort: z.coerce.number().refine(p => (SMTP_PORTS as readonly number[]).includes(p), 'Port d’envoi : 465 (TLS) ou 587 (STARTTLS).'),
  imapHost: host('de réception (IMAP)', SENDER_PRESETS.ionos.imapHost),
  // Caractères de contrôle retirés (sauf les retours à la ligne) : le texte part tel quel dans l'e-mail.
  signature: z.string().max(SIGNATURE_MAX * 2).default('')
    .transform(v => withoutControls(v.replace(/\r\n?/g, '\n')).replace(/\n{3,}/g, '\n\n').trim())
    .pipe(z.string().max(SIGNATURE_MAX, `Signature de ${SIGNATURE_MAX} caractères au plus.`)),
})

export interface SenderInput {
  address: string
  username: string
  /** '' : inchangé (modification sans changer de serveur ni d'identifiant). */
  password: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  signature: string
}

/** Saisie du formulaire → valeurs normalisées, ou le premier message d'erreur à afficher. */
export function parseSenderInput(raw: unknown): { success: true; data: SenderInput } | { success: false; error: string } {
  const parsed = Schema.safeParse(raw)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'Saisie invalide.' }
  const data = parsed.data
  return { success: true, data: { ...data, username: data.username || data.address } }
}

/** Ce qui lie le mot de passe chiffré : changer l'un de ces champs oblige à le ressaisir (pas d'envoi d'un mot de passe à un autre serveur). */
type Bound = { smtpHost: string; imapHost: string; username: string }

/** Mot de passe exigé à la création, et dès que l'un des serveurs ou l'identifiant changent ; null : rien à redire. */
export function senderPasswordProblem(existing: Bound | null, input: Bound & { password: string }): string | null {
  if (input.password) return null
  if (!existing) return 'Indiquez le mot de passe de la boîte.'
  if (existing.smtpHost !== input.smtpHost || existing.imapHost !== input.imapHost || existing.username !== input.username) {
    return 'Serveur ou identifiant modifié : ressaisissez le mot de passe.'
  }
  return null
}

/** Contexte authentifié avec le mot de passe chiffré (crypto-box.ts) : le compte, ses deux serveurs et l'identifiant. */
export const senderSecretContext = (userId: string, b: Bound) => `email-sender:${userId}:${b.smtpHost}:${b.imapHost}:${b.username}`

/** Noms usuels du dossier des messages envoyés, quand le serveur ne le signale pas (attribut \Sent, RFC 6154). */
const SENT_NAMES = new Set(['sent', 'sent items', 'sent messages', 'sent mail', 'envoyés', 'éléments envoyés', 'messages envoyés', 'gesendete objekte', 'gesendet'])

/** Dossier où déposer la copie : celui que le serveur marque \Sent, sinon un nom usuel ; null : aucun trouvé. */
export function pickSentFolder(folders: readonly { path: string; name: string; specialUse?: string }[]): string | null {
  const marked = folders.find(f => f.specialUse === '\\Sent')
  if (marked) return marked.path
  return folders.find(f => SENT_NAMES.has(f.name.trim().toLowerCase()))?.path ?? null
}

const BAD_CERTIFICATE = /^(ERR_TLS_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_(GET|VERIFY))/

/**
 * Échec d'envoi (nodemailer) en message pour le recruteur. Jamais le texte du serveur : nodemailer le recopie et il cite
 * souvent l'adresse refusée.
 */
export function smtpFailureMessage(err: unknown): string {
  const e = (err ?? {}) as { code?: unknown; responseCode?: unknown }
  const code = typeof e.code === 'string' ? e.code : ''
  if (code === 'EAUTH' || e.responseCode === 535) {
    return 'Identifiant ou mot de passe refusé par le serveur d’envoi (SMTP). Gmail, Outlook : utilisez un mot de passe d’application.'
  }
  if (code === 'EENVELOPE') return 'Adresse refusée par le serveur d’envoi : l’expéditeur doit être une adresse de votre boîte, et le destinataire exister.'
  if (code === 'ETLS' || BAD_CERTIFICATE.test(code)) return 'Connexion sécurisée impossible avec le serveur d’envoi : vérifiez son nom et le port (465 ou 587).'
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) {
    return 'Serveur d’envoi injoignable : vérifiez son nom et le port (465 ou 587), ou réessayez plus tard.'
  }
  if (typeof e.responseCode === 'number' && e.responseCode >= 500) return 'Le serveur d’envoi a refusé le message : réessayez, ou envoyez-le depuis votre messagerie.'
  return 'Envoi impossible pour le moment : réessayez dans quelques instants.'
}

/**
 * Dépose la copie d'un e-mail envoyé : dans le dossier enregistré, puis, s'il refuse (renommé, supprimé, ou serveur qui
 * ne dit pas pourquoi), dans celui que la boîte désigne maintenant. Rend le dossier utilisé, null s'il n'y en a aucun ;
 * lève si le dépôt échoue. Appels IMAP injectés (email-sender.ts).
 */
export async function depositCopy(stored: string, append: (path: string) => Promise<void>, findSent: () => Promise<string | null>): Promise<string | null> {
  if (stored) {
    try {
      await append(stored)
      return stored
    } catch (err) {
      const found = await findSent()
      // Même dossier : le refus ne vient pas d'un dossier disparu, il est remonté tel quel.
      if (!found || found === stored) throw err
      await append(found)
      return found
    }
  }
  const found = await findSent()
  if (found) await append(found)
  return found
}
