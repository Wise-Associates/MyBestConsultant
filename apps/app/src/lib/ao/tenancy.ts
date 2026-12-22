import { createHash } from 'node:crypto'
import type { Entitlements } from '@mbc/core/plans'

// Organisations du module AO Offers (docs/adr/0005-ao-boites-par-organisation.md) : chaque organisation lit ses
// propres boîtes ; ses e-mails, offres, verrou de synchronisation et quotas d'IA lui sont propres.

/** Organisation « plateforme » : nos propres boîtes (aujourd'hui ao@wise-associates.fr), comme les offres publiées par l'admin. */
export const PLATFORM_TENANT_ID = 'admin'
export const PLATFORM_NAME = 'Wise Associates'

/** Statuts d'abonnement qui ouvrent la lecture des boîtes (décision du 2026-10-21 : tout abonnement actif, essai compris). */
const ENTITLED_STATUSES = new Set(['active', 'trialing'])

/** L'IA est à nos frais : seules les organisations abonnées (et la plateforme) ont leurs boîtes lues. */
export function canUseAoSourcing(tenantId: string, subscriptionStatus: string | null | undefined): boolean {
  return tenantId === PLATFORM_TENANT_ID || ENTITLED_STATUSES.has(subscriptionStatus ?? '')
}

export type AoRefusal = 'inactive' | 'not_included'

/**
 * Suivi des appels d'offres d'une organisation (boîtes lues, tableau AO, IA du tableau) : refusé si l'abonnement est
 * inactif (`inactive`) ou si sa formule ne le comprend pas (`not_included`, offre sur mesure, ADR 0034) ; null s'il est
 * ouvert. Toujours ouvert pour la plateforme.
 */
export function aoRefusal(tenantId: string, subscriptionStatus: string | null | undefined, entitlements: Entitlements): AoRefusal | null {
  if (!canUseAoSourcing(tenantId, subscriptionStatus)) return 'inactive'
  return tenantId === PLATFORM_TENANT_ID || entitlements.features.aoSourcing ? null : 'not_included'
}

// Identifiants de documents de ao_sync_state : 36 caractères au plus. Un identifiant d'organisation peut en avoir 36 :
// on en garde une empreinte courte.
const tenantKey = (tenantId: string) => createHash('sha1').update(tenantId).digest('hex').slice(0, 16)

/** Verrou de synchronisation d'une organisation : ses boîtes sont lues l'une après l'autre, ses compteurs sans concurrence. */
export function lockIdFor(tenantId: string): string {
  return `lock_${tenantKey(tenantId)}`
}

/**
 * Préfixe de chaque compteur quotidien (un caractère, distinct pour chacun). Tests de connexion des boîtes : par
 * organisation (c), par boîte visée toutes organisations confondues (m), pour toute la plateforme (g). Messages à
 * l'assistant IA (src/lib/assistant/host.ts) : par utilisateur (a), pour toute la plateforme (b). Générations « Format
 * ESN » des recruteurs (src/lib/cv-export/access.ts) : par organisation (x), pour toutes les organisations (y) ; dépôts
 * du modèle CV, cartographiés par l'IA, par organisation (u) et pour toutes (f) ; aperçus (p), par organisation. Recherches de candidats des recruteurs sur une offre AO
 * (sourcing-access.ts) : par organisation (s), pour toutes les organisations (q). « Réessayer » d'un e-mail AO par
 * les recruteurs (attempts.ts) : par organisation (r), pour toutes les organisations (w). Rédactions par l'IA de la
 * version publiée d'une offre AO par les recruteurs (publication-copy.ts) : par organisation (d), pour toutes (h).
 * CV du vivier général comparés aux offres (vivier-matching.ts) : par organisation (n), pour toutes (o). Photos des
 * affiches des publications sur les réseaux (src/lib/social.ts, payées par la clé OpenAI de Config IA) : par
 * organisation (i), pour toute la plateforme (e). Recherches et analyses de brief de MBC Search (src/lib/mbc-search) : par
 * organisation (k), pour toutes les organisations (z) ; profils complets révélés (crédits Apollo) : par organisation (j), pour
 * toutes (l). Appels à l'IA des entretiens et du screening manuel (src/lib/interview-rules.ts) : par organisation (ia), pour
 * toutes (ib) ; invitations à un entretien, par organisation (ic) ; appels de la salle d'entretien d'un candidat, par
 * session (id, src/lib/interview-room.ts) ; transcriptions des réponses orales de l'entretien vocal (ADR 0035), par
 * session (ie), par organisation (if), pour toutes (ig) ; voix d'Alex dans l'entretien vocal (ADR 0052), par session (ih),
 * par organisation (ii), pour toutes (ij) ; fichiers de questions d'entretien importés (ADR 0054), par organisation (il),
 * pour toutes (im).
 */
const COUNTER_PREFIX = {
  vision: 'v', tables: 't', mailboxTests: 'c', mailboxTarget: 'm', mailboxTestsAll: 'g', assistantUser: 'a', assistantAll: 'b',
  cvExportOrg: 'x', cvExportAll: 'y', cvTemplateOrg: 'u', cvTemplatePreview: 'p', aoSourcingOrg: 's', aoSourcingAll: 'q',
  aoRetryOrg: 'r', aoRetryAll: 'w', aoRewriteOrg: 'd', aoRewriteAll: 'h', vivierMatchOrg: 'n', vivierMatchAll: 'o',
  cvTemplateAll: 'f', socialScenes: 'i', socialScenesAll: 'e', mbcSearchOrg: 'k', mbcSearchAll: 'z', mbcRevealOrg: 'j', mbcRevealAll: 'l',
  // Lectures d'annonces d'origine (ADR 0031). Toutes les lettres étant prises, deux caractères : l'identifiant d'une
  // place tient encore dans les 36 caractères d'Appwrite (« pg_<16>_<jour>_<place> »).
  aoPageOrg: 'pg', aoPageAll: 'pa',
  interviewAiOrg: 'ia', interviewAiAll: 'ib', interviewInviteOrg: 'ic', interviewRoom: 'id', interviewRoomStt: 'ie',
  interviewSttOrg: 'if', interviewSttAll: 'ig', interviewRoomTts: 'ih', interviewTtsOrg: 'ii', interviewTtsAll: 'ij',
  interviewImportOrg: 'il', interviewImportAll: 'im',
  // Téléphones demandés dans MBC Search (ADR 0042).
  mbcPhoneOrg: 'pk', mbcPhoneAll: 'pl',
  // Nouveaux candidats comparés aux offres actives, pour toute la plateforme (correspondances IA, ADR 0047).
  autoMatchAll: 'am',
  // Pages de profils ouvertes depuis les statistiques des CV (ADR 0044) : par organisation, pour toutes.
  statsProfilesOrg: 'sp', statsProfilesAll: 'sq',
  // Textes du post LinkedIn rédigés par l'IA à la préparation de la publication d'un AO (ADR 0058) : par organisation, pour toutes.
  aoSocialOrg: 'so', aoSocialAll: 'sb',
  // Notation des candidats d'une offre sur les critères propres d'un recruteur (ADR 0061 phase 3) : par organisation, pour toutes.
  criteriaJudgeOrg: 'kj', criteriaJudgeAll: 'kk',
  // CV importés dans les viviers (ADR 0067) : par organisation, pour toutes.
  vivierImportOrg: 'vi', vivierImportAll: 'vj',
  // Demandes à l'assistant des critères de matching (ADR 0062) : par organisation, pour toutes.
  criteriaChatOrg: 'kc', criteriaChatAll: 'kd',
  // Fichiers envoyés par /api/upload (upload-rules.ts) : par compte, pour toute la plateforme.
  uploadUser: 'ul', uploadAll: 'um', vivierUploadUser: 'vu', vivierUploadAll: 'vw',
  // CV de profil enregistrés par un candidat (extraction du profil par l'IA, upload-rules.ts).
  cvProfileUser: 'cx',
  // Enregistrements d'entretien commencés (recording-upload.ts) : par organisation, pour toute la plateforme.
  recordingOrg: 'rk', recordingAll: 'rl',
  // E-mail au client d'un AO (email-sender-input.ts, CLIENT_EMAIL_DAILY_LIMITS) : textes rédigés par l'IA et envois, par
  // organisation ; tests de la boîte d'envoi, par recruteur et par organisation.
  clientEmailDraftOrg: 'ce', clientEmailSendOrg: 'cs', clientEmailTestUser: 'ct', clientEmailTestOrg: 'cu',
} as const
export type DailyCounter = keyof typeof COUNTER_PREFIX

/** Compteur quotidien (jour UTC) d'une organisation, ou d'une autre clé (boîte visée, « plateforme ») : 27 caractères. */
export function counterIdFor(counter: DailyCounter, key: string, now: Date): string {
  return `${COUNTER_PREFIX[counter]}_${tenantKey(key)}_${now.toISOString().slice(0, 10).replaceAll('-', '')}`
}

/**
 * Contexte authentifié avec le mot de passe chiffré d'une boîte (credentials.ts, scripts/ao-sources-migrate.mts) : il
 * n'est valable que pour cette boîte, ce serveur et cet identifiant. Changer le serveur ou l'identifiant d'une boîte
 * oblige à ressaisir le mot de passe : il ne peut pas être envoyé à un autre serveur sans être connu.
 */
export function mailboxSecretContext(source: { $id: string; host: string; username: string }): string {
  return `ao_source:${source.$id}|${source.host.trim().toLowerCase()}|${source.username.trim()}`
}
