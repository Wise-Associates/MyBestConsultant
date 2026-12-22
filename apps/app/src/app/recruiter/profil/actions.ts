'use server'

import { AppwriteException } from 'node-appwrite'
import { getCurrentUser, getSessionToken, setSessionCookies } from '@mbc/core/appwrite/auth'
import { createAdminClient, createSessionClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { translateAuthError } from '@/lib/appwrite/auth-errors'
import { deleteEmailSender, isEmailSenderConfigured, saveEmailSender, type EmailSenderView } from '@/lib/ao/email-sender'
import { parseSenderInput } from '@/lib/ao/email-sender-input'
import {
  PasswordChangeSchema, firstIssue, profileInputSchema, rotateSessions, type ProfileInput, type SessionRotation,
} from '@/lib/recruiter-profile'

// « Mon profil » du recruteur (/recruiter/profil, demande du 2026-12-08). Chaque action relit la session : elle ne
// modifie que le compte de l'appelant, jamais un compte désigné par le navigateur.

const SESSION_EXPIRED = 'Session expirée : rechargez la page et reconnectez-vous.'
const SERVER_DOWN = 'Enregistrement impossible pour le moment : réessayez dans quelques instants.'

/** Code et type d'une erreur Appwrite pour les journaux : jamais le corps de la requête (mot de passe, nom). */
function errorTag(err: unknown): string {
  if (err instanceof AppwriteException) return `${err.code} ${err.type || err.message}`
  return err instanceof Error ? err.message : String(err)
}

/** Prénom, nom et téléphone. Le nom du compte Appwrite suit (il figure dans les e-mails envoyés par Appwrite). */
export async function saveProfileAction(input: unknown): Promise<{ profile?: ProfileInput; error?: string }> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter') return { error: SESSION_EXPIRED }
  // Valeurs enregistrées : celles que le recruteur ne change pas sont acceptées telles quelles (profileInputSchema).
  const stored = { firstName: user.firstName ?? '', lastName: user.lastName ?? '', phone: user.phone ?? '' }
  const parsed = profileInputSchema(stored).safeParse(input)
  if (!parsed.success) return { error: firstIssue(parsed.error, 'Informations invalides.') }
  const { firstName, lastName, phone } = parsed.data
  try {
    const { databases, users } = createAdminClient()
    // Le nom du compte d'abord : s'il échoue, rien n'a changé ; si la fiche échoue ensuite, un nouvel essai refait les deux.
    // 128 caractères : longueur maximale d'un nom de compte Appwrite.
    await users.updateName(user.userId, `${firstName} ${lastName}`.slice(0, 128))
    await databases.updateDocument(DB_ID, COLLECTIONS.USERS, user.$id, { firstName, lastName, phone: phone || null })
    return { profile: parsed.data }
  } catch (err) {
    console.error('[profil] enregistrement du profil impossible', errorTag(err))
    return { error: SERVER_DOWN }
  }
}

/**
 * Nouveau mot de passe, après vérification du mot de passe actuel par Appwrite ; puis toutes les sessions du compte
 * sont fermées et une nouvelle est ouverte pour ce navigateur (rotateSessions). `outcome` : mot de passe changé.
 */
export async function changePasswordAction(input: unknown): Promise<{ outcome?: SessionRotation; error?: string }> {
  const parsed = PasswordChangeSchema.safeParse(input)
  if (!parsed.success) return { error: firstIssue(parsed.error, 'Mot de passe invalide.') }
  const user = await getCurrentUser()
  const sessionToken = await getSessionToken()
  if (!user || user.role !== 'recruiter' || !sessionToken) return { error: SESSION_EXPIRED }
  try {
    // Client de la session, pas le client admin des autres actions : avec la session, Appwrite vérifie lui-même le
    // mot de passe actuel et limite les essais par compte ; l'API admin changerait le mot de passe sans le vérifier
    // (une session volée suffirait alors à prendre le compte).
    const { account } = createSessionClient(sessionToken)
    await account.updatePassword(parsed.data.newPassword, parsed.data.currentPassword)
  } catch (err) {
    console.error('[profil] changement du mot de passe refusé', errorTag(err))
    return { error: translateAuthError(err, 'password') }
  }
  const { users } = createAdminClient()
  const outcome = await rotateSessions({
    closeAllSessions: () => users.deleteSessions(user.userId),
    openSession: async () => setSessionCookies(await users.createSession(user.userId), user.role),
    onError: (step, err) => console.error(
      step === 'close' ? '[profil] sessions non fermées après le changement du mot de passe' : '[profil] nouvelle session impossible après le changement du mot de passe',
      errorTag(err)),
  })
  return { outcome }
}

/**
 * Boîte d'envoi des e-mails aux clients des AO (ADR 0080, complément du 2026-12-22) : enregistrée seulement si l'envoi
 * (SMTP) et la réception (IMAP, copie dans « Envoyés ») répondent. Recruteur de la session, adresse vérifiée, organisation
 * à qui l'admin a ouvert la fiche du client ; boîte rangée sous SON compte, jamais un compte désigné par le navigateur.
 */
export async function saveEmailSenderAction(input: unknown): Promise<{ sender?: EmailSenderView; warning?: string; error?: string }> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter' || !user.tenantId) return { error: SESSION_EXPIRED }
  if (!isEmailSenderConfigured()) return { error: 'L’envoi depuis MBC n’est pas activé sur la plateforme.' }
  if (!user.emailVerification) return { error: 'Vérifiez votre adresse e-mail (lien reçu à l’inscription) pour enregistrer une boîte d’envoi.' }
  const parsed = parseSenderInput(input)
  if (!parsed.success) return { error: parsed.error }
  try {
    if (!(await readTenantDetails(user.tenantId)).aoClientLookup) return { error: 'L’e-mail aux clients des AO n’est pas activé pour votre organisation.' }
    return await saveEmailSender({ userId: user.userId, tenantId: user.tenantId }, parsed.data)
  } catch (err) {
    console.error('[profil] enregistrement de la boîte d’envoi impossible', errorTag(err))
    return { error: SERVER_DOWN }
  }
}

/** Retire la boîte d'envoi du recruteur et son mot de passe ; toujours permis, même fonction fermée depuis. */
export async function deleteEmailSenderAction(): Promise<{ ok?: boolean; error?: string }> {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter') return { error: SESSION_EXPIRED }
  try {
    await deleteEmailSender(user.userId)
    return { ok: true }
  } catch (err) {
    console.error('[profil] suppression de la boîte d’envoi impossible', errorTag(err))
    return { error: 'Suppression impossible pour le moment : réessayez dans quelques instants.' }
  }
}
