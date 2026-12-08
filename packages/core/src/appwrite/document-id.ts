/** Identifiant de document Appwrite (36 caractères au plus, lettres, chiffres, « . », « _ », « - »). */
const DOCUMENT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/

/**
 * Vrai pour un identifiant de document Appwrite. node-appwrite 15 colle l'identifiant tel quel dans l'adresse de la
 * requête : « ../../users/documents/x », « # » ou « ? » feraient lire un autre document. À vérifier avant toute lecture
 * par un identifiant venu de l'extérieur.
 */
export const isDocumentId = (id: unknown): id is string => typeof id === 'string' && DOCUMENT_ID.test(id)
