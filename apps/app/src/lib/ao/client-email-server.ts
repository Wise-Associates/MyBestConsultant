import 'server-only'
import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { COLLECTIONS } from '@mbc/core/appwrite/config'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import type { UserProfile } from '@mbc/core/types'
import { LLMChainError, callLLM } from '@/lib/ai/llm-router'
import { PUBLICATION_AI } from '@/lib/ai/models'
import { outcomeOf } from '@/lib/ai/usage'
import { viewerCanUseAoOffer } from '@/lib/offer-viewer'
import { loadTenantAccess } from '@/lib/tenant-access'
import {
  assembleBody, clientEmailDraft, clientRecipients, closingFor, greetingFor, splitBody, templateEmail, type ClientEmailResponse, type ClientRecipient,
} from './client-email'
import {
  CLIENT_EMAIL_PROMPT, clientEmailRequest, factsFor, foreignLinks, parseClientEmailAnswer, parseDraftRequest, parseSendRequest, type DossierFacts,
} from './client-email-ai'
import { WISE_PRESENTATION } from './client-email-presentation'
import { clientEmailDenial } from './client-lookup/access'
import { storedDossier, storedLookup } from './client-lookup/store'
import { CLIENT_EMAIL_DAILY_LIMITS } from './email-sender-input'
import { EmailSenderError, isEmailSenderConfigured, readEmailSender, sendFromSender } from './email-sender'
import type { AoOfferRow } from './filters'
import { loadAoOfferRow } from './platform-view'
import { releaseDailySlot, takeDailySlot, takeOnceMark } from './state'

// E-mail au client d'un AO depuis /recruiter/parametres/boites-ao/<offre> (ADR 0080, complément du 2026-12-22) : rédaction
// par l'IA et envoi depuis la boîte du recruteur. Cœur des routes POST …/client/<offre>/email et …/client/<offre>/envoi
// (des routes et non des Server Actions : le navigateur exécute ces dernières une par une, une rédaction retiendrait
// « Publier »). Chaque demande vérifie l'appelant : recruteur, organisation à qui l'admin a ouvert la fonction, abonnement
// actif, adresse vérifiée, offre qu'il peut voir. Destinataire libre depuis le 2026-12-23 (une adresse simple ; avant :
// seulement les contacts de l'offre) : plafond d'envois du jour et marque anti-doublon restent. Journaux sans nom ni adresse.

/** Demande bornée : objet, message et consigne tiennent largement dedans. */
const MAX_REQUEST_BYTES = 20_000
const AI_TIMEOUT_MS = 45_000

export const reply = (body: ClientEmailResponse, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

interface Caller {
  user: UserProfile
  tenantId: string
  row: AoOfferRow
  recipients: Map<string, ClientRecipient>
  /** Ce que l'e-mail peut reprendre du dossier du client. */
  facts: DossierFacts | null
}

/** Appelant autorisé, avec l'offre et les adresses à qui il peut écrire ; sinon la réponse de refus. */
async function callerFor(req: NextRequest, offerId: string, now: Date): Promise<Caller | NextResponse> {
  // Le cookie de session ne suffit pas : la demande doit venir d'une page du site.
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return reply({ error: 'Accès refusé' }, 403)
  const user = await getCurrentUser()
  if (!user) return reply({ error: 'Session expirée : rechargez la page et reconnectez-vous.' }, 401)
  if (user.role !== 'recruiter' || !user.tenantId) return reply({ error: 'Accès refusé' }, 403)
  const tenantId = user.tenantId
  if (!(await readTenantDetails(tenantId)).aoClientLookup) return reply({ error: 'L’e-mail au client n’est pas activé pour votre organisation.' }, 403)
  if (!(await viewerCanUseAoOffer(user, offerId))) return reply({ error: 'Offre introuvable : rechargez la page.' }, 404)
  const { subscriptionStatus, entitlements } = await loadTenantAccess(tenantId)
  const denied = clientEmailDenial({ tenantId, subscriptionStatus, entitlements, emailVerified: user.emailVerification })
  if (denied) return reply({ error: denied }, 403)
  const row = await loadAoOfferRow(tenantId, offerId)
  if (!row) return reply({ error: 'Offre introuvable : rechargez la page.' }, 404)
  // Contacts trouvés chez Apollo : ceux du dossier de l'offre (fiche simple comprise), relus sans frais (rien si la recherche n'est pas configurée).
  const [lookup, dossier] = COLLECTIONS.AO_CLIENT_PROFILES
    ? await Promise.all([storedLookup(tenantId, row.$id, now), storedDossier(tenantId, row.$id, now)]) : [null, null]
  return {
    user, tenantId, row, recipients: clientRecipients(row, [...(lookup?.contacts ?? []), ...(dossier?.value.contacts ?? [])]),
    facts: factsFor(dossier?.value ?? null, lookup),
  }
}

async function readBody(req: NextRequest): Promise<unknown> {
  const text = await req.text()
  if (text.length > MAX_REQUEST_BYTES) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

const fullName = (user: UserProfile) => `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim()

/**
 * Route : appelant vérifié, demande lue, destinataire ; erreur inattendue journalisée et rendue en message. Le destinataire
 * est libre (une adresse simple : décision du 2026-12-23, le recruteur corrige une adresse ou s'envoie un test) ; son nom
 * vient de la fiche s'il est un contact de l'offre.
 */
async function handle<T extends { to: string }>(
  req: NextRequest, offerId: string, what: string, parse: (raw: unknown) => { data: T } | { error: string },
  run: (me: Caller, data: T, recipient: ClientRecipient, now: Date) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const now = new Date()
    const me = await callerFor(req, offerId, now)
    if (me instanceof NextResponse) return me
    const parsed = parse(await readBody(req))
    if ('error' in parsed) return reply({ error: parsed.error }, 400)
    const recipient = me.recipients.get(parsed.data.to.toLowerCase()) ?? { address: parsed.data.to, name: '' }
    return await run(me, parsed.data, recipient, now)
  } catch (err) {
    console.error(`[ao-email] ${what} impossible`, offerId.slice(0, 36), err instanceof Error ? err.message : String(err))
    return reply({ error: 'Service indisponible pour le moment : réessayez dans quelques instants.' }, 502)
  }
}

/**
 * Texte proposé par l'IA (premier texte, ou réécriture selon la consigne du recruteur). L'IA n'écrit que le corps ; appel
 * et formule finale sont remis par le code. IA indisponible, réponse illisible ou plafond du jour atteint : le texte type
 * pour un premier texte (le recruteur peut toujours écrire), un message pour une réécriture (son texte reste à l'écran).
 */
export const draftRoute = (req: NextRequest, offerId: string) => handle(req, offerId, 'rédaction', parseDraftRequest, async (me, { edit }, recipient, now) => {
  // Signature de la boîte d'envoi : illisible, le texte est signé du nom du recruteur (rien ne part sans sa relecture).
  const sender = isEmailSenderConfigured()
    ? await readEmailSender(me.user.userId, me.tenantId).catch(err => { console.error('[ao-email] boîte d’envoi illisible, texte signé du nom', err instanceof Error ? err.message : String(err)); return null })
    : null
  const signature = sender?.signature ?? ''
  const signer = { name: fullName(me.user), presentation: WISE_PRESENTATION, signature }
  const greeting = greetingFor(recipient.name)
  const closing = closingFor(signer)
  const model = templateEmail(me.row, signer.presentation)
  const parts = edit ? splitBody(edit.current.body, greeting, closing) : { greeting, middle: model.middle, closing }
  const fallback = (note: string) => (edit ? reply({ error: note }) : reply({ email: clientEmailDraft(me.row, recipient.name, signer), note }))

  const limit = CLIENT_EMAIL_DAILY_LIMITS.draftsPerOrg
  if (!(await takeDailySlot('clientEmailDraftOrg', me.tenantId, now, limit))) {
    return fallback(edit
      ? `${limit} textes rédigés par l’IA par jour au plus pour votre organisation : modifiez le message vous-même, ou réessayez demain.`
      : `${limit} textes rédigés par l’IA par jour au plus pour votre organisation : texte type proposé, à adapter.`)
  }
  let content: string
  try {
    const request = clientEmailRequest(me.row, me.facts, model, edit && { instruction: edit.instruction, current: { subject: edit.current.subject, middle: parts.middle } })
    const answer = await callLLM([{ role: 'user', content: request }], CLIENT_EMAIL_PROMPT, {
      ...PUBLICATION_AI, maxTokens: 2_000, timeoutMs: AI_TIMEOUT_MS, usage: { feature: 'ao-client-email', tenantId: me.tenantId },
    })
    content = answer.content
  } catch (err) {
    // Nature de l'échec seulement : le message du fournisseur peut citer la demande.
    console.error('[ao-email] IA indisponible', outcomeOf(err instanceof LLMChainError ? err.cause : err))
    return fallback(edit ? 'L’IA ne répond pas : réessayez, ou modifiez le message vous-même.' : 'IA indisponible : texte type proposé, à adapter.')
  }
  const answer = parseClientEmailAnswer(content)
  if (!answer) {
    console.error('[ao-email] réponse de l’IA illisible', me.row.$id)
    return fallback(edit ? 'L’IA n’a pas rendu de texte utilisable : réessayez, ou modifiez le message vous-même.' : 'Texte de l’IA inutilisable : texte type proposé, à adapter.')
  }
  const given = [model.subject, model.middle, edit?.current.subject ?? '', edit?.current.body ?? '', edit?.instruction ?? ''].join('\n')
  if (foreignLinks(`${answer.subject}\n${answer.middle}`, given).length > 0) {
    // Nombre seulement : le lien peut venir d'un expéditeur malveillant, il n'a rien à faire dans les journaux.
    console.warn('[ao-email] texte de l’IA écarté : lien ou adresse absents du modèle', me.row.$id)
    return fallback(edit
      ? 'Texte de l’IA écarté : il contenait un lien ou une adresse que vous n’avez pas donnés. Réessayez, ou modifiez le message vous-même.'
      : 'Texte de l’IA écarté (lien ou adresse absents de l’offre et du modèle) : texte type proposé, à adapter.')
  }
  return reply({ email: { subject: answer.subject, body: assembleBody(parts.greeting, answer.middle, parts.closing) }, projects: me.facts?.projects.map(p => p.name) ?? [] })
})

/** Envoi depuis la boîte du recruteur, copie dans ses « Envoyés ». Plafond du jour par organisation, pris avant l'envoi. */
export const sendRoute = (req: NextRequest, offerId: string) => handle(req, offerId, 'envoi', parseSendRequest, async (me, data, recipient, now) => {
  if (!isEmailSenderConfigured()) return reply({ error: 'L’envoi depuis MBC n’est pas activé sur la plateforme : ouvrez le message dans IONOS.' }, 503)
  const sender = await readEmailSender(me.user.userId, me.tenantId)
  if (!sender) return reply({ error: 'Enregistrez d’abord votre boîte d’envoi dans « Mon profil ».' }, 409)
  // Sa propre adresse (boîte d'envoi ou connexion) : un test (« M'envoyer un test »), à son nom, qu'il peut refaire.
  const own = [sender.address, me.user.email].some(a => !!a && a.toLowerCase() === recipient.address.toLowerCase())
  const to = own ? { address: recipient.address, name: fullName(me.user) } : recipient
  // Même message (objet et texte) au même destinataire, en cours d'envoi ou déjà parti : refusé (marque gardée 7 jours).
  // Une réponse perdue après l'envoi (connexion coupée) ferait sinon envoyer deux fois l'e-mail au client par « Réessayer ».
  const mark = own ? null : sendMarkId(me.user.userId, to.address, data)
  if (mark && !(await takeOnceMark(mark))) {
    return reply({ error: 'Ce même e-mail est en cours d’envoi ou a déjà été envoyé à ce contact : vérifiez vos messages envoyés avant de le renvoyer.' }, 409)
  }
  const limit = CLIENT_EMAIL_DAILY_LIMITS.sendsPerOrg
  let sent = false
  try {
    if (!(await takeDailySlot('clientEmailSendOrg', me.tenantId, now, limit))) {
      return reply({ error: `${limit} e-mails envoyés depuis MBC par jour au plus pour votre organisation : envoyez celui-ci depuis votre messagerie.` }, 429)
    }
    const { copied, note } = await sendFromSender({ userId: me.user.userId, tenantId: me.tenantId }, {
      from: { name: fullName(me.user), address: sender.address }, to, subject: data.subject, text: data.body,
    }, now)
    sent = true
    console.info(own ? '[ao-email] e-mail de test envoyé au recruteur' : '[ao-email] e-mail au client envoyé', me.tenantId, me.row.$id, copied ? 'copie déposée' : 'sans copie')
    return reply({ sent: true, copied, note })
  } catch (err) {
    if (err instanceof EmailSenderError) return reply({ error: err.message }, 502)
    throw err
  } finally {
    // Parti : la marque reste (c'est elle qui bloque le double envoi). Pas parti : retirée, on peut réessayer.
    if (!sent && mark) await releaseDailySlot(mark).catch(err => console.error('[ao-email] marque d’envoi non retirée', err instanceof Error ? err.message : String(err)))
  }
})

/** Marque d'un envoi : compte, destinataire, objet et message (35 caractères, document de ao_sync_state). */
const sendMarkId = (userId: string, to: string, email: { subject: string; body: string }) =>
  `cm_${createHash('sha256').update([userId, to.toLowerCase(), email.subject, email.body].join('\n')).digest('hex').slice(0, 32)}`
