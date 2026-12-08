import { z } from 'zod'

// Saisies de la page « Mon profil » du recruteur (/recruiter/profil, demande du 2026-12-08) : validées ici, côté
// serveur, avant tout appel à Appwrite. Règles pures, testées (recruiter-profile.test.ts).

/** Longueurs maximales des attributs `firstName` / `lastName` (100) et `phone` (30) de la collection `users`. */
export const PROFILE_LIMITS = { name: 100, phone: 30 } as const

/** Bornes d'Appwrite 1.7 pour un mot de passe (validateur `Password`) : un mot de passe hors bornes serait refusé. */
export const PASSWORD_LIMITS = { min: 8, max: 256 } as const

// Lettres de toutes les langues, accents combinés, espaces, apostrophes droite et typographique, traits d'union, points :
// ce nom est repris dans les e-mails et les pages de l'équipe, rien d'autre n'y a sa place.
const NAME_CHARS = /^[\p{L}\p{M}' ’.-]+$/u
// Chiffres, « + » en tête, espaces, points, tirets, parenthèses : « +33 6 12 34 56 78 », « 01.23.45.67.89 ».
const PHONE_CHARS = /^\+?[0-9 ().-]+$/

export interface ProfileInput { firstName: string; lastName: string; phone: string }

const NO_PROFILE: ProfileInput = { firstName: '', lastName: '', phone: '' }

function nameField(label: string, stored: string) {
  return z.string().trim()
    .min(1, `${label} est requis.`)
    .max(PROFILE_LIMITS.name, `${label} est limité à ${PROFILE_LIMITS.name} caractères.`)
    .refine(v => v === stored.trim() || NAME_CHARS.test(v),
      `${label} ne peut contenir que des lettres, des espaces, des apostrophes, des points et des traits d’union.`)
}

/**
 * Schéma des saisies du formulaire. `stored` = valeurs enregistrées : une valeur inchangée est acceptée telle quelle,
 * car l'inscription et les invitations acceptent presque tout (« Jean_Marc », « 06… poste 12 ») et un recruteur qui ne
 * corrige que son téléphone ne doit pas être bloqué par son prénom. Seules les valeurs saisies suivent les règles.
 */
export function profileInputSchema(stored: ProfileInput = NO_PROFILE) {
  return z.object({
    firstName: nameField('Le prénom', stored.firstName),
    lastName: nameField('Le nom', stored.lastName),
    // Facultatif : un collaborateur invité n'a pas toujours donné de numéro (src/lib/team.ts).
    phone: z.string().trim()
      .max(PROFILE_LIMITS.phone, `Le téléphone est limité à ${PROFILE_LIMITS.phone} caractères.`)
      .refine(v => v === '' || v === stored.phone.trim() || (PHONE_CHARS.test(v) && digitCount(v) >= 6 && digitCount(v) <= 15),
        'Numéro de téléphone invalide : chiffres, espaces et « + » seulement (ex. +33 6 12 34 56 78).'),
  })
}

function digitCount(value: string): number {
  return value.replace(/\D/g, '').length
}

export const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Saisissez votre mot de passe actuel.').max(PASSWORD_LIMITS.max, 'Mot de passe actuel incorrect.'),
  newPassword: z.string()
    .min(PASSWORD_LIMITS.min, `Le nouveau mot de passe doit faire ${PASSWORD_LIMITS.min} caractères au moins.`)
    .max(PASSWORD_LIMITS.max, `Le nouveau mot de passe est limité à ${PASSWORD_LIMITS.max} caractères.`),
  confirmPassword: z.string(),
})
  .refine(v => v.newPassword === v.confirmPassword, { message: 'Les deux nouveaux mots de passe ne sont pas identiques.', path: ['confirmPassword'] })
  .refine(v => v.newPassword !== v.currentPassword, { message: 'Le nouveau mot de passe doit être différent de l’actuel.', path: ['newPassword'] })

export type PasswordChangeInput = z.infer<typeof PasswordChangeSchema>

/** Premier message d'erreur d'une saisie refusée, à montrer tel quel. */
export function firstIssue(error: z.ZodError, fallback: string): string {
  return error.issues[0]?.message ?? fallback
}

/**
 * Issue des sessions après un changement de mot de passe réussi :
 * - `rotated` : toutes les sessions du compte fermées, une nouvelle ouverte pour ce navigateur ;
 * - `sessions-kept` : la fermeture a échoué, rien n'a changé côté sessions ;
 * - `signed-out` : sessions fermées (ce navigateur compris), nouvelle session impossible : se reconnecter.
 */
export type SessionRotation = 'rotated' | 'sessions-kept' | 'signed-out'

/**
 * Ferme toutes les sessions du compte puis en ouvre une pour ce navigateur. On change souvent de mot de passe parce
 * qu'on craint une intrusion : une session volée (cookie copié, connexion avec l'ancien mot de passe) doit tomber, celle
 * en cours comprise (le cookie volé peut être le sien). Étapes injectées pour être testées sans Appwrite.
 */
export async function rotateSessions(steps: {
  closeAllSessions: () => Promise<unknown>
  openSession: () => Promise<unknown>
  onError: (step: 'close' | 'open', err: unknown) => void
}): Promise<SessionRotation> {
  try {
    await steps.closeAllSessions()
  } catch (err) {
    steps.onError('close', err)
    return 'sessions-kept'
  }
  try {
    await steps.openSession()
    return 'rotated'
  } catch (err) {
    steps.onError('open', err)
    return 'signed-out'
  }
}

/** Message affiché après un changement de mot de passe réussi, selon l'issue des sessions. */
export const PASSWORD_CHANGED_NOTICE: Record<SessionRotation, string> = {
  rotated: 'Mot de passe modifié. Vos autres sessions (autres appareils, autres navigateurs) ont été fermées.',
  // Se déconnecter ne fermerait que la session en cours ; un nouveau changement refait la fermeture de toutes les sessions.
  'sessions-kept': 'Mot de passe modifié, mais vos autres sessions n’ont pas pu être fermées : changez de nouveau votre mot de passe dans quelques instants pour les fermer.',
  'signed-out': 'Mot de passe modifié. Toutes vos sessions ont été fermées : reconnectez-vous avec le nouveau mot de passe.',
}
