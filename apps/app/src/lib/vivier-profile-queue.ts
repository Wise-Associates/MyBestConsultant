// File de création des profils du vivier (ADR 0067, demande du 2026-12-08 : « importer d'abord, créer les profils
// ensuite, en arrière-plan, même si l'on quitte la page »). L'import ne fait qu'envoyer le fichier et enregistrer le CV
// (`profileStatus` « pending ») ; le serveur crée ensuite les profils (lecture du CV par l'IA, comparaison aux offres,
// classification), plusieurs à la fois, dans des passages bornés dans le temps. Règles pures, testées
// (vivier-profile-queue.test.ts) ; passages : vivier-profile-queue-store.ts.

import { STANDARD_DAILY_QUOTAS } from '@mbc/core/plans'

/** État d'un CV dans la file ; null : hors de la file (profil créé, ou CV importé avant elle). */
export type ProfileStatus = 'pending' | 'processing' | 'failed'

/** Essais de création d'un profil avant « Échec » (« Analyser à nouveau » reste possible ensuite). */
export const MAX_PROFILE_ATTEMPTS = 2

/** Un CV « en cours » depuis plus longtemps a été abandonné (passage arrêté, déploiement) : il est repris. */
export const PROCESSING_STALE_MS = 10 * 60_000

/** Durée d'un passage : sous les 300 s d'une requête (Vercel, et attente des tâches à la bascule du VPS). */
export const RUN_BUDGET_MS = 240_000

/** Aucun CV n'est commencé quand il reste moins que cela : lecture par l'IA et comparaison aux offres peuvent durer. */
export const START_MARGIN_MS = 90_000

/** CV traités en même temps par un passage (comme l'import d'avant, 3 à la fois). */
export const QUEUE_CONCURRENCY = 3

export function parseProfileStatus(value: unknown): ProfileStatus | null {
  return value === 'pending' || value === 'processing' || value === 'failed' ? value : null
}

/** Nombre d'essais enregistré ; une valeur illisible compte comme aucun essai. */
export function parseAttempts(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
}

/**
 * Écriture qui prend un CV : « en cours », et l'essai compté tout de suite. Un CV qui fait tomber le processus (PDF
 * énorme, redémarrage, déploiement) a ainsi son essai compté et finit en « Échec » au lieu d'être repris sans fin.
 */
export function claimPatch(attemptsBefore: number): { profileStatus: ProfileStatus; profileAttempts: number } {
  return { profileStatus: 'processing', profileAttempts: attemptsBefore + 1 }
}

/** État à écrire après un essai (déjà compté par claimPatch) : profil créé → hors de la file ; échec → de nouveau en file, ou « Échec ». */
export function afterAttempt(ok: boolean, attemptsSoFar: number): { profileStatus: ProfileStatus | null } {
  if (ok) return { profileStatus: null }
  return { profileStatus: attemptsSoFar >= MAX_PROFILE_ATTEMPTS ? 'failed' : 'pending' }
}

/**
 * Ce qu'un passage fait d'un CV relu sous son verrou : le prendre (en file, ou « en cours » abandonné depuis
 * PROCESSING_STALE_MS), le passer en « Échec » (essais épuisés, y compris par un passage tombé en route), ou le laisser.
 */
export function claimDecision(status: ProfileStatus | null, attempts: number, updatedAt: string, now: Date): 'claim' | 'give-up' | 'skip' {
  if (!isClaimable(status, updatedAt, now)) return 'skip'
  return attempts >= MAX_PROFILE_ATTEMPTS ? 'give-up' : 'claim'
}

/** Un passage peut prendre ce CV : en file, ou « en cours » abandonné depuis PROCESSING_STALE_MS. */
function isClaimable(status: ProfileStatus | null, updatedAt: string, now: Date): boolean {
  if (status === 'pending') return true
  if (status !== 'processing') return false
  const at = new Date(updatedAt).getTime()
  return !Number.isFinite(at) || now.getTime() - at >= PROCESSING_STALE_MS
}

/** Il reste assez de temps au passage pour commencer un CV de plus. */
export function canStartAnother(now: Date, deadline: number): boolean {
  return deadline - now.getTime() >= START_MARGIN_MS
}

/** Étape affichée sur la carte du CV. */
export type ProfileStage = 'waiting' | 'working' | 'failed' | 'ready'

/** `profileReady` : le profil a des données (nom, compétences ou résumé). Hors de la file sans données : échec d'avant la file. */
export function profileStage(status: ProfileStatus | null, profileReady: boolean): ProfileStage {
  if (status === 'pending') return 'waiting'
  if (status === 'processing') return 'working'
  if (status === 'failed') return 'failed'
  return profileReady ? 'ready' : 'failed'
}

/** CV dont la page attend encore le profil (elle relit leur état tant qu'il en reste). */
export function isAwaitingProfile(stage: ProfileStage): boolean {
  return stage === 'waiting' || stage === 'working'
}

/** CV vu par la page : identifiant, état dans la file, profil créé, date d'import. */
export interface QueuedCv { $id: string; profileStatus: ProfileStatus | null; profileReady: boolean; createdAt: string }

/** Nombre de CV relus par la page à chaque tour (getVivierCvsState). */
export const POLL_MAX = 100

/**
 * CV dont la page relit l'état : ceux qui attendent leur profil, **les plus anciens d'abord** (la file les traite dans cet
 * ordre ; relire les plus récents laisserait le compteur figé tant qu'ils ne sont pas atteints), POLL_MAX au plus.
 */
export function pollTargets(cvs: readonly QueuedCv[], max = POLL_MAX): string[] {
  return cvs
    .filter(cv => isAwaitingProfile(profileStage(cv.profileStatus, cv.profileReady)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, max)
    .map(cv => cv.$id)
}

/**
 * Liste de la page après une relecture : CV relus remplacés ; CV demandés mais absents de la réponse retirés (supprimés
 * ailleurs, par un collègue ou un autre onglet : sinon la page les attendrait et les relirait sans fin).
 */
export function mergePolledCvs<T extends { $id: string }>(current: readonly T[], fresh: readonly T[], requested: readonly string[]): T[] {
  const byId = new Map(fresh.map(cv => [cv.$id, cv]))
  const gone = new Set(requested.filter(id => !byId.has(id)))
  return current.filter(cv => !gone.has(cv.$id)).map(cv => byId.get(cv.$id) ?? cv)
}

/**
 * CV importés dans les viviers par jour (UTC) : quota de la formule de l'organisation (`vivierImport`, plans.ts), et
 * plafond pour toutes les organisations (l'IA de la file est aux frais de la plateforme ; inscription libre).
 */
export const VIVIER_IMPORT_DAILY_LIMITS = { perOrganisation: STANDARD_DAILY_QUOTAS.vivierImport, allOrganisations: 5000 } as const

export type VivierImportRefusal = { kind: 'unverified' } | { kind: 'organisation'; limit: number } | { kind: 'platform' }

/** Message montré au recruteur quand un import (ou « Analyser à nouveau ») est refusé. */
export function vivierImportRefusalText(refusal: VivierImportRefusal): string {
  if (refusal.kind === 'unverified') return 'Vérifiez votre adresse e-mail (lien reçu à l’inscription) pour importer des CV dans les viviers.'
  if (refusal.kind === 'organisation') return `Limite de ${refusal.limit} CV importés par jour atteinte pour votre organisation : réessayez demain.`
  return 'Trop de CV importés aujourd’hui sur la plateforme : réessayez demain.'
}
