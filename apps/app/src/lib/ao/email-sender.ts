import 'server-only'
import { randomUUID } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import MailComposer from 'nodemailer/lib/mail-composer'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { keyFromBase64, seal, unseal } from '@/lib/crypto-box'
import {
  CLIENT_EMAIL_DAILY_LIMITS, depositCopy, pickSentFolder, senderPasswordProblem, senderSecretContext, serverKeepsSentCopy, smtpFailureMessage, type SenderInput,
} from './email-sender-input'
import { mailboxErrorMessage } from './imap-errors'
import { IMAP_TLS_PORT, ImapHostError, resolvePublicHost } from './imap-host'
import { takeDailySlot } from './state'

// Boîte d'envoi de chaque recruteur (ADR 0080, complément du 2026-12-22) : l'e-mail au client d'un AO part de sa boîte
// (SMTP) et une copie est déposée dans son dossier « Envoyés » (IMAP), comme s'il l'avait envoyé depuis sa messagerie.
// Collection ao_email_senders, sans permission client : un document par compte (identifiant = celui du compte Appwrite),
// supprimé avec le compte, le membre retiré et l'organisation. Mot de passe chiffré avec AO_CREDENTIALS_KEY, lié au
// compte, aux serveurs et à l'identifiant, jamais renvoyé au navigateur. Serveurs vérifiés comme ceux des boîtes AO
// (adresses publiques, connexion à l'adresse vérifiée, certificat vérifié, TLS exigé). Journaux sans adresse.

/** Sans la collection, MBC n'envoie pas : seule l'ouverture dans IONOS est proposée. */
export const isEmailSenderConfigured = () => !!COLLECTIONS.AO_EMAIL_SENDERS

/** Ce que voit le recruteur de sa boîte : jamais le mot de passe (ni chiffré, ni en clair). */
export interface EmailSenderView {
  address: string
  username: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  signature: string
  /** Dossier où MBC dépose les copies ; '' : aucun (pas trouvé, ou copie rangée par le serveur d'envoi). */
  sentFolder: string
  /** Qui range la copie des messages envoyés : le serveur d'envoi (Gmail), MBC dans `sentFolder`, ou personne. */
  sentCopy: 'server' | 'mbc' | 'none'
}

interface StoredSender extends Omit<EmailSenderView, 'sentCopy'> {
  userId: string
  tenantId: string
  passwordSealed: string
}

/** Erreur à montrer telle quelle au recruteur (réglages, envoi). */
export class EmailSenderError extends Error {}

const SMTP_TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 }
/**
 * Échange SMTP coupé au-delà : les délais de nodemailer ne bornent que l'attente entre deux réponses, un serveur qui
 * répond au compte-gouttes retiendrait la demande sans fin.
 */
const SMTP_HARD_LIMIT_MS = 45_000
/** Connexion IMAP coupée au-delà : un serveur qui répond au compte-gouttes ne retient pas la réponse au recruteur. */
const IMAP_HARD_LIMIT_MS = 30_000
/** Réponses IMAP bornées (imapflow accepte 1 Go par défaut) : il ne s'agit que de lister les dossiers et de déposer un message. */
const IMAP_MAX_BYTES = 2 * 1024 * 1024

const key = () => keyFromBase64(process.env.AO_CREDENTIALS_KEY, 'AO_CREDENTIALS_KEY')
const isMissingDocument = (err: unknown) => (err as { type?: string } | null)?.type === 'document_not_found'
const codeOf = (err: unknown) => (err as { code?: number } | null)?.code
const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

function toView(s: StoredSender): EmailSenderView {
  const sentCopy = serverKeepsSentCopy(s.smtpHost) ? 'server' : s.sentFolder ? 'mbc' : 'none'
  return { address: s.address, username: s.username, smtpHost: s.smtpHost, smtpPort: s.smtpPort, imapHost: s.imapHost, signature: s.signature, sentFolder: s.sentFolder, sentCopy }
}

async function storedSender(userId: string): Promise<StoredSender | null> {
  const { databases } = createAdminClient()
  const doc = await databases.getDocument(DB_ID, COLLECTIONS.AO_EMAIL_SENDERS, userId).catch(err => {
    if (isMissingDocument(err)) return null
    throw err
  }) as Record<string, unknown> | null
  if (!doc) return null
  const str = (k: string) => (typeof doc[k] === 'string' ? doc[k] : '')
  return {
    userId, tenantId: str('tenantId'), address: str('address'), username: str('username'), smtpHost: str('smtpHost'),
    smtpPort: typeof doc.smtpPort === 'number' ? doc.smtpPort : 465, imapHost: str('imapHost'), signature: str('signature'),
    sentFolder: str('sentFolder'), passwordSealed: str('passwordSealed'),
  }
}

/** Boîte d'envoi du recruteur, dans son organisation ; null s'il n'en a pas. */
async function senderOf(userId: string, tenantId: string): Promise<StoredSender | null> {
  const sender = await storedSender(userId)
  return sender && sender.tenantId === tenantId ? sender : null
}

export async function readEmailSender(userId: string, tenantId: string): Promise<EmailSenderView | null> {
  const sender = await senderOf(userId, tenantId)
  return sender && toView(sender)
}

function openPassword(s: Pick<StoredSender, 'userId' | 'smtpHost' | 'imapHost' | 'username' | 'passwordSealed'>): string {
  try {
    return unseal(s.passwordSealed, key(), senderSecretContext(s.userId, s))
  } catch (err) {
    // Clé changée, ou serveur / identifiant modifiés sans nouveau mot de passe (refusé par senderPasswordProblem).
    throw new EmailSenderError('Mot de passe de votre boîte d’envoi illisible : ressaisissez-le dans « Mon profil ».', { cause: err })
  }
}

type Connection = Pick<SenderInput, 'smtpHost' | 'smtpPort' | 'imapHost' | 'username' | 'password'>

/** Session SMTP ouverte et authentifiée. */
interface SmtpSession { send: (envelope: { from: string; to: string[] }, raw: Buffer) => Promise<unknown> }

/**
 * Ouvre une connexion SMTP authentifiée le temps de `work`, puis la ferme. Au-delà de SMTP_HARD_LIMIT_MS, elle est
 * fermée et `work` échoue. Connexion de bas niveau de nodemailer (et non son transport) : c'est la seule dont on tienne la
 * référence pour la fermer, TLS compris (vérifié contre un serveur de test : couper le socket d'origine laissait la
 * session TLS ouverte).
 */
async function withSmtp<T>(c: Connection, work: (session: SmtpSession) => Promise<T>): Promise<T> {
  const endpoint = await resolvePublicHost(c.smtpHost, 'SMTP')
  const connection = new SMTPConnection({
    // Adresse vérifiée (pas le nom, que le DNS pourrait résoudre autrement) ; le nom sert au certificat, vérifié.
    host: endpoint.address,
    servername: endpoint.servername,
    port: c.smtpPort,
    // 465 : TLS dès la connexion ; 587 : passage en TLS exigé, jamais d'identifiants en clair.
    secure: c.smtpPort === 465,
    requireTLS: true,
    // TLS 1.2 au moins, comme les boîtes AO (imap.ts) : serveur de messagerie choisi par le recruteur, tous n'offrent pas 1.3.
    tls: { servername: endpoint.servername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    ...SMTP_TIMEOUTS,
    logger: false,
  })
  // Échec de la connexion à tout moment (erreur, fermeture par le serveur, échéance) : fait échouer l'étape en cours.
  let fail: (err: Error) => void = () => undefined
  const failed = new Promise<never>((_, reject) => { fail = reject })
  // Observée par chaque étape (Promise.race) ; ce gestionnaire évite qu'un échec survenu entre deux étapes, ou après la
  // dernière, devienne une promesse rejetée sans gestionnaire (qui arrête le processus).
  failed.catch(() => undefined)
  connection.on('error', (err: Error) => fail(err))
  connection.once('end', () => fail(Object.assign(new Error('Connexion SMTP fermée par le serveur.'), { code: 'ECONNECTION' })))
  const timer = setTimeout(() => {
    fail(Object.assign(new Error(`Serveur SMTP trop lent : connexion coupée après ${SMTP_HARD_LIMIT_MS / 1000} s.`), { code: 'ETIMEDOUT' }))
    connection.close()
  }, SMTP_HARD_LIMIT_MS)
  const step = <R>(run: (done: (err: Error | null | undefined, result?: R) => void) => void) =>
    Promise.race([new Promise<R | undefined>((resolve, reject) => run((err, result) => (err ? reject(err) : resolve(result)))), failed])
  try {
    await step(done => connection.connect(err => done(err)))
    await step(done => connection.login({ user: c.username, pass: c.password }, done))
    return await work({ send: (envelope, raw) => step(done => connection.send(envelope, raw, done)) })
  } finally {
    clearTimeout(timer)
    closeSmtp(connection)
  }
}

/** QUIT puis fermeture (close() ne fait rien deux fois) ; jamais d'exception ici, elle masquerait l'erreur de la session. */
function closeSmtp(connection: SMTPConnection) {
  try {
    connection.quit()
  } catch (err) {
    console.warn('[ao-email] QUIT impossible, connexion fermée', errorOf(err))
  }
  connection.close()
}

/** Ouvre la boîte (IMAP) le temps de `work`, puis ferme la connexion, même en cas d'erreur ou de lenteur. */
async function withImap<T>(c: Connection, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const endpoint = await resolvePublicHost(c.imapHost, 'IMAP')
  const client = new ImapFlow({
    host: endpoint.address,
    servername: endpoint.servername,
    port: IMAP_TLS_PORT,
    secure: true,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user: c.username, pass: c.password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    maxLiteralSize: IMAP_MAX_BYTES,
    maxResponseSize: IMAP_MAX_BYTES,
  })
  // Après la connexion, imapflow signale une coupure (délai, serveur) par un événement 'error' : sans écouteur, Node le
  // lève hors de toute promesse et le processus s'arrête, juste après un envoi. La commande en cours échoue de son côté.
  client.on('error', err => console.warn('[ao-email] connexion IMAP interrompue', (err as { code?: unknown }).code ?? errorOf(err)))
  const timer = setTimeout(() => client.close(), IMAP_HARD_LIMIT_MS)
  try {
    await client.connect()
    try {
      return await work(client)
    } finally {
      await client.logout().catch(() => client.close())
    }
  } finally {
    clearTimeout(timer)
  }
}

const sentFolderIn = async (client: ImapFlow) => pickSentFolder((await client.list()).map(f => ({ path: f.path, name: f.name, specialUse: f.specialUse })))

/**
 * Vérifie la boîte : connexion et identifiants SMTP, puis IMAP et dossier des messages envoyés. Rend ce dossier ('' si
 * aucun) ; EmailSenderError avec la raison, dite pour le recruteur, sinon.
 */
async function checkSender(c: Connection): Promise<string> {
  try {
    await withSmtp(c, async () => undefined)
  } catch (err) {
    console.warn('[ao-email] test SMTP échoué', c.smtpHost, (err as { code?: unknown }).code ?? errorOf(err))
    throw new EmailSenderError(err instanceof ImapHostError ? err.message : smtpFailureMessage(err))
  }
  // Gmail range lui-même la copie : ni dépôt par MBC, ni IMAP à vérifier (il peut être désactivé dans le compte).
  if (serverKeepsSentCopy(c.smtpHost)) return ''
  try {
    return (await withImap(c, sentFolderIn)) ?? ''
  } catch (err) {
    console.warn('[ao-email] test IMAP échoué', c.imapHost, errorOf(err))
    throw new EmailSenderError(`Réception (IMAP, pour la copie dans « Envoyés ») : ${mailboxErrorMessage(err)}`)
  }
}

/**
 * « Tester et enregistrer » : la boîte n'est enregistrée que si l'envoi et la réception répondent. Tests limités par jour
 * (par recruteur, et par boîte visée comme les boîtes AO : le formulaire ne doit pas servir à essayer des mots de passe).
 */
export async function saveEmailSender(
  me: { userId: string; tenantId: string }, input: SenderInput, now = new Date(),
): Promise<{ sender?: EmailSenderView; warning?: string; error?: string }> {
  const existing = await senderOf(me.userId, me.tenantId)
  const problem = senderPasswordProblem(existing, input)
  if (problem) return { error: problem }
  const limits = CLIENT_EMAIL_DAILY_LIMITS
  if (!(await takeDailySlot('clientEmailTestUser', me.userId, now, limits.testsPerUser))) return { error: `${limits.testsPerUser} tests par jour au plus : réessayez demain.` }
  if (!(await takeDailySlot('clientEmailTestOrg', me.tenantId, now, limits.testsPerOrg))) {
    return { error: `${limits.testsPerOrg} tests de boîte d’envoi par jour au plus pour votre organisation : réessayez demain.` }
  }
  // Les deux serveurs : le test SMTP (le premier) dit à lui seul si le mot de passe est le bon.
  const login = input.username.toLowerCase()
  for (const target of [`${input.smtpHost}|${login}`, `${input.imapHost}|${login}`]) {
    if (!(await takeDailySlot('mailboxTarget', target, now, limits.testsPerTarget))) return { error: 'Trop de tests aujourd’hui pour cette boîte : réessayez demain.' }
  }
  if (!(await takeDailySlot('mailboxTestsAll', 'plateforme', now, limits.testsAll))) {
    console.error('[ao-email] plafond quotidien des tests de connexion atteint pour toute la plateforme', limits.testsAll)
    return { error: 'Les tests de connexion sont momentanément indisponibles : réessayez demain.' }
  }
  let sentFolder: string
  try {
    // Mot de passe enregistré déchiffré pour LES serveurs saisis : s'ils diffèrent, le déchiffrement échoue.
    const password = input.password || openPassword({ ...existing!, smtpHost: input.smtpHost, imapHost: input.imapHost, username: input.username })
    sentFolder = await checkSender({ ...input, password })
    const fields = {
      tenantId: me.tenantId, address: input.address, username: input.username, smtpHost: input.smtpHost, smtpPort: input.smtpPort,
      imapHost: input.imapHost, signature: input.signature, sentFolder,
      ...(input.password ? { passwordSealed: seal(input.password, key(), senderSecretContext(me.userId, input)) } : {}),
    }
    const { databases } = createAdminClient()
    if (existing) await databases.updateDocument(DB_ID, COLLECTIONS.AO_EMAIL_SENDERS, me.userId, fields)
    else {
      try {
        await databases.createDocument(DB_ID, COLLECTIONS.AO_EMAIL_SENDERS, me.userId, fields)
      } catch (err) {
        // Document d'une autre organisation (compte déplacé) ou créé entre-temps dans un autre onglet : remplacé, mot de passe compris.
        if (codeOf(err) !== 409) throw err
        await databases.updateDocument(DB_ID, COLLECTIONS.AO_EMAIL_SENDERS, me.userId, fields)
      }
    }
  } catch (err) {
    if (err instanceof EmailSenderError) return { error: err.message }
    throw err
  }
  const sender = await readEmailSender(me.userId, me.tenantId)
  if (!sender) throw new Error('boîte d’envoi enregistrée mais illisible')
  return sender.sentCopy !== 'none' ? { sender } : { sender, warning: 'Boîte enregistrée, mais aucun dossier des messages envoyés n’a été trouvé : vos e-mails partiront sans copie dans votre messagerie.' }
}

/** « Retirer » : la boîte et son mot de passe sont supprimés ; MBC n'envoie plus rien pour ce recruteur. */
export async function deleteEmailSender(userId: string): Promise<void> {
  if (!isEmailSenderConfigured()) return
  const { databases } = createAdminClient()
  await databases.deleteDocument(DB_ID, COLLECTIONS.AO_EMAIL_SENDERS, userId).catch(err => { if (!isMissingDocument(err)) throw err })
}

export interface OutgoingEmail {
  from: { name: string; address: string }
  to: { name: string; address: string }
  subject: string
  text: string
}

/**
 * Envoie l'e-mail depuis la boîte du recruteur, puis en dépose une copie dans son dossier « Envoyés ». L'e-mail est
 * construit une fois : le même message part et est déposé. EmailSenderError si l'envoi échoue ; une copie impossible
 * n'annule pas l'envoi (`copied` faux, avec la raison).
 */
export async function sendFromSender(
  me: { userId: string; tenantId: string }, email: OutgoingEmail, now = new Date(),
): Promise<{ copied: boolean; note?: string }> {
  const sender = await senderOf(me.userId, me.tenantId)
  if (!sender) throw new EmailSenderError('Enregistrez d’abord votre boîte d’envoi dans « Mon profil ».')
  const connection: Connection = { ...sender, password: openPassword(sender) }
  // Adresses passées en objets, jamais en texte : un nom n'est pas relu comme une adresse.
  const raw = await new MailComposer({
    from: email.from, to: email.to, subject: email.subject, text: email.text, date: now,
    messageId: `<${randomUUID()}@${email.from.address.split('@')[1]}>`,
  }).compile().build()
  try {
    await withSmtp(connection, session => session.send({ from: email.from.address, to: [email.to.address] }, raw))
  } catch (err) {
    console.error('[ao-email] envoi échoué', me.tenantId, sender.smtpHost, (err as { code?: unknown }).code ?? errorOf(err))
    throw new EmailSenderError(err instanceof ImapHostError ? err.message : smtpFailureMessage(err))
  }
  // Gmail a déjà rangé le message dans « Messages envoyés » : une copie de MBC le doublerait.
  if (serverKeepsSentCopy(sender.smtpHost)) return { copied: true }
  try {
    const folder = await withImap(connection, client => depositCopy(
      sender.sentFolder,
      async path => {
        // Rien rendu : connexion perdue avant l'envoi de la commande.
        if (!(await client.append(path, raw, ['\\Seen'], now))) throw new Error('copie non déposée (connexion IMAP perdue)')
      },
      () => sentFolderIn(client),
    ))
    if (folder && folder !== sender.sentFolder) {
      // Dossier retrouvé : gardé pour les envois suivants (sinon chacun referait l'essai manqué).
      await createAdminClient().databases.updateDocument(DB_ID, COLLECTIONS.AO_EMAIL_SENDERS, me.userId, { sentFolder: folder })
        .catch(err => console.error('[ao-email] dossier des messages envoyés non enregistré', errorOf(err)))
    }
    if (!folder) return { copied: false, note: 'Aucun dossier des messages envoyés dans votre boîte : pas de copie dans votre messagerie.' }
    return { copied: true }
  } catch (err) {
    console.error('[ao-email] copie dans « Envoyés » impossible', me.tenantId, sender.imapHost, errorOf(err))
    return { copied: false, note: `Copie non déposée dans vos « Envoyés » : ${mailboxErrorMessage(err, sender.sentFolder || 'Envoyés')}` }
  }
}
