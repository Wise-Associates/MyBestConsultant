import { createHash } from 'node:crypto'

// Documents d'un client d'AO dans ao_client_profiles, tous retrouvés d'après l'offre, sans recherche. La fiche simple
// (ADR 0080) a l'identifiant de l'offre.

const documentId = (key: string) => `d${createHash('sha256').update(key).digest('hex').slice(0, 35)}`
/** Dossier du client (ADR 0089). */
export const dossierDocumentId = (offerId: string) => documentId(offerId)
/** Projets et points de douleur de la direction qui a le besoin : à part, un document ne contenant que 20 000 caractères. */
export const directionDocumentId = (offerId: string) => documentId(`direction\n${offerId}`)
/** Tout ce qui part avec une offre supprimée (contacts : données personnelles). */
export const clientDocumentIds = (offerId: string) => [offerId, dossierDocumentId(offerId), directionDocumentId(offerId)]
