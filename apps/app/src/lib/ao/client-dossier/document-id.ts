import { createHash } from 'node:crypto'

/**
 * Document du dossier d'un client (ADR 0089) dans ao_client_profiles, d'après l'offre : la suppression de l'offre (repo.ts)
 * le retrouve sans recherche. La fiche simple (ADR 0080) a, elle, l'identifiant de l'offre.
 */
export const dossierDocumentId = (offerId: string) => `d${createHash('sha256').update(offerId).digest('hex').slice(0, 35)}`
