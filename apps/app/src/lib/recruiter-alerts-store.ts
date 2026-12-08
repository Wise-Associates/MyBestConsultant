import 'server-only'
import { AppwriteException, ID, Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { mapLimit } from '@/lib/concurrency'
import { viewerCanOpenJob } from '@mbc/core/job-ownership'
import { loadOfferViewer } from '@/lib/offer-viewer'
import { wrapEmailHtml } from '@mbc/core/email-template'
import {
  ALERT_THRESHOLD_DEFAULT, alertDocId, alertEmailsEnabled, alertEmailWanted, alertProfilePath, alertSubjectKey, alertThresholdOf, idealCandidateEmail,
  meetsAlertRule, parseAlertEmailStatus, parseAlertSource, type AlertEmailStatus, type AlertSource, type IdealCandidate,
} from '@/lib/recruiter-alerts'
import type { UserProfile } from '@mbc/core/types'

// Alertes des recruteurs sur leurs offres (ADR 0045, seuil et sources revus par l'ADR 0047) : enregistrement, e-mail au
// recruteur, lecture pour la page « Alertes » et préférences (e-mails, seuil). Appelé à la réception d'une candidature
// (screenReceivedApplication, screening-core : toujours, ADR 0051) et par les notations de la base candidats
// (matching-core) et des nouveaux candidats (ai-matches-store) ; plus pour les viviers (le recruteur a importé le CV
// lui-même). Jamais depuis le navigateur : aucune vérification d'appelant ici. Une alerte ne fait jamais échouer une
// notation.

export const isRecruiterAlertsConfigured = () => !!COLLECTIONS.RECRUITER_ALERTS

/** Préférences gardées dans le compte Appwrite du recruteur, comme ses poids (scoring-weights-store.ts). */
const PREF_KEY = 'alertEmails'
/** Score à partir duquel le recruteur est prévenu (ADR 0047 ; absent : ALERT_THRESHOLD_DEFAULT). */
const THRESHOLD_PREF_KEY = 'alertThreshold'

const origin = () => process.env.NEXT_PUBLIC_APP_URL ?? 'https://mybestconsultant.fr'
const isMissing = (err: unknown) => err instanceof AppwriteException && err.code === 404
const isConflict = (err: unknown) => (err as { code?: unknown } | null)?.code === 409
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const fullName = (doc: Models.Document | null) => (doc ? `${str(doc.firstName)} ${str(doc.lastName)}`.trim() : '')

async function getOrNull(collection: string, id: string): Promise<Models.Document | null> {
  try {
    return await createAdminClient().databases.getDocument(DB_ID, collection, id)
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}

function cached<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let hit = cache.get(key)
  if (!hit) {
    hit = load()
    cache.set(key, hit)
  }
  return hit
}

/**
 * Prévient le recruteur de chaque candidature reçue, quel que soit son score (ADR 0051), et de chaque candidat noté au
 * moins à son seuil (70 par défaut, réglable dans « Alertes ») : une alerte enregistrée, puis un e-mail — toujours pour
 * une candidature, sinon s'il ne les a pas coupés (`alertEmailWanted`). Une seule fois par offre, recruteur et sujet — la candidature, ou la personne (identifiant fixe : une
 * seconde notation n'envoie rien). Recruteur : `recipientId`, sinon le recruteur affecté à l'offre, sinon son auteur ;
 * seulement un recruteur de l'organisation de l'offre qui peut l'ouvrir (viewerCanOpenJob, ADR 0043 : un membre, les
 * offres qui lui sont affectées ; offre partagée de la plateforme : personne). Ne lève jamais : un échec est journalisé.
 */
export async function alertIdealCandidates(candidates: IdealCandidate[]): Promise<void> {
  // Plus bas des seuils réglables : celui du recruteur est vu une fois ses préférences lues.
  const ideal = candidates.filter(c => meetsAlertRule(c, ALERT_THRESHOLD_DEFAULT) && c.jobId && c.subjectId)
  if (ideal.length === 0) return
  if (!isRecruiterAlertsConfigured()) {
    console.warn('[alertes] collection non configurée : aucune alerte pour', ideal.length, 'profil(s) idéal(aux)')
    return
  }
  const jobs = new Map<string, Promise<Models.Document | null>>()
  const people = new Map<string, Promise<Models.Document | null>>()
  await mapLimit(ideal, 3, async candidate => {
    try {
      await alertOne(candidate, jobs, people)
    } catch (err) {
      console.error('[alertes] alerte non enregistrée', candidate.jobId, candidate.source, err instanceof Error ? err.message : err)
    }
  })
}

async function alertOne(
  candidate: IdealCandidate, jobs: Map<string, Promise<Models.Document | null>>, people: Map<string, Promise<Models.Document | null>>,
): Promise<void> {
  const job = await cached(jobs, candidate.jobId, () => getOrNull(COLLECTIONS.JOBS, candidate.jobId))
  const tenantId = str(job?.tenantId)
  if (!job || !tenantId) return
  const recipientId = candidate.recipientId || str(job.recruiterId) || str(job.postedBy)
  if (!recipientId) return
  const recipient = await cached(people, recipientId, () => getOrNull(COLLECTIONS.USERS, recipientId))
  if (!recipient) {
    console.warn('[alertes] recruteur à prévenir introuvable', candidate.jobId, recipientId)
    return
  }
  // Admin de la plateforme (AO de la plateforme), compte d'une autre organisation : pas d'alerte.
  if (recipient.role !== 'recruiter' || recipient.tenantId !== tenantId || !str(recipient.userId)) return
  // Un membre qui a importé dans son vivier général un CV proche d'une offre d'un collègue n'apprend pas son intitulé.
  const viewer = await loadOfferViewer({ $id: recipient.$id, userId: str(recipient.userId), tenantId })
  if (!viewerCanOpenJob({ tenantId, recruiterId: job.recruiterId }, viewer)) return

  const { databases, users, messaging } = createAdminClient()
  const recipientUserId = str(recipient.userId)
  // Préférences lues avant d'enregistrer l'alerte : un score sous le seuil du recruteur n'en crée pas. Illisibles : le
  // seuil par défaut, et pas d'e-mail (adresse vérifiée inconnue, ou e-mails coupés) ; l'alerte reste dans la page.
  let settings: { enabled: boolean; threshold: number } | null
  try {
    // Adresse non vérifiée : pas d'e-mail (inscription libre : un compte ouvert avec l'adresse d'un tiers lui ferait
    // envoyer des données de candidats ; revue de sécurité du 2026-11-18). L'alerte reste dans la page.
    const [auth, prefs] = await Promise.all([users.get(recipientUserId), users.getPrefs(recipientUserId) as Promise<Record<string, unknown>>])
    settings = {
      enabled: auth.emailVerification === true && alertEmailWanted(candidate.source, prefs[PREF_KEY]),
      threshold: alertThresholdOf(prefs[THRESHOLD_PREF_KEY]),
    }
  } catch (err) {
    console.error('[alertes] préférences du recruteur illisibles : e-mail non envoyé', recipientId, err instanceof Error ? err.message : err)
    settings = null
  }
  const threshold = settings?.threshold ?? ALERT_THRESHOLD_DEFAULT
  if (!meetsAlertRule(candidate, threshold)) return

  const id = alertDocId(candidate.jobId, recipientId, alertSubjectKey(candidate))
  try {
    await databases.createDocument(DB_ID, COLLECTIONS.RECRUITER_ALERTS, id, {
      tenantId, recipientId, jobId: candidate.jobId, source: candidate.source, subjectId: candidate.subjectId,
      candidateId: candidate.candidateId ?? (candidate.source === 'base' ? candidate.subjectId : null),
      score: candidate.score === null ? null : Math.round(candidate.score), emailStatus: 'pending' satisfies AlertEmailStatus,
    })
  } catch (err) {
    // Déjà prévenu pour cette candidature, ou cette personne, et cette offre.
    if (isConflict(err)) return
    throw err
  }

  const setStatus = (emailStatus: AlertEmailStatus) => databases.updateDocument(DB_ID, COLLECTIONS.RECRUITER_ALERTS, id, { emailStatus })
  if (!settings) {
    await setStatus('failed')
    return
  }
  if (!settings.enabled) {
    await setStatus('off')
    return
  }
  try {
    const mail = idealCandidateEmail({
      recipientName: str(recipient.firstName),
      candidateName: await candidateName(candidate),
      jobTitle: str(job.title),
      score: candidate.score,
      source: candidate.source,
      threshold,
      highlights: candidate.highlights,
      profileUrl: `${origin()}${alertProfilePath(candidate.source, candidate.subjectId)}`,
      jobUrl: `${origin()}/recruiter/pipeline/${candidate.jobId}/matching`,
      offerUrl: `${origin()}/recruiter/offres/${candidate.jobId}`,
      alertsUrl: `${origin()}/recruiter/alertes`,
    })
    await messaging.createEmail(ID.unique(), mail.subject, wrapEmailHtml(mail.heading, mail.bodyHtml), [], [recipientUserId], [], [], [], [], false, true)
  } catch (err) {
    console.error('[alertes] e-mail au recruteur non envoyé', recipientId, err instanceof Error ? err.message : err)
    await setStatus('failed')
    return
  }
  await setStatus('sent')
}

/** Nom affiché dans l'e-mail ; '' si la personne n'est plus lisible (l'e-mail dit « Un candidat »). */
async function candidateName(candidate: IdealCandidate): Promise<string> {
  if (candidate.source === 'vivier') {
    const cv = await getOrNull(COLLECTIONS.VIVIER_CVS, candidate.subjectId)
    return str(cv?.candidateName)
  }
  const profileId = candidate.source === 'base' ? candidate.subjectId : candidate.candidateId
  return profileId ? fullName(await getOrNull(COLLECTIONS.USERS, profileId)) : ''
}

export interface AlertRow {
  id: string
  createdAt: string
  source: AlertSource
  /** null : alerte d'une recherche enregistrée (filtres, sans score). */
  score: number | null
  emailStatus: AlertEmailStatus
  /** null : offre supprimée (`jobGone`) ou que le recruteur n'ouvre plus ; alerte d'une recherche enregistrée. */
  jobTitle: string | null
  jobGone: boolean
  /** Alerte d'une recherche enregistrée : son nom ; null si elle a été supprimée. */
  searchName: string | null
  /** null : la personne n'existe plus (compte supprimé, CV retiré). */
  candidateName: string | null
  profileHref: string | null
  matchingHref: string
}

/** Nombre d'alertes affichées : les plus récentes. */
export const ALERTS_SHOWN = 100

/**
 * Alertes du recruteur connecté, les plus récentes d'abord, avec le nom de la personne et l'intitulé de l'offre relus
 * maintenant (rien de personnel n'est copié dans l'alerte). Offre : seulement si elle l'ouvre encore (réaffectée depuis :
 * « Offre non accessible ») ; CV du vivier : ceux de son organisation (viviers partagés, ADR 0066).
 */
export async function listRecruiterAlerts(user: Pick<UserProfile, '$id' | 'userId' | 'tenantId'>): Promise<AlertRow[]> {
  const profileId = user.$id
  const { databases } = createAdminClient()
  const res = await databases.listDocuments(DB_ID, COLLECTIONS.RECRUITER_ALERTS, [
    Query.equal('recipientId', profileId), Query.orderDesc('$createdAt'), Query.limit(ALERTS_SHOWN),
  ])
  const alerts = res.documents.flatMap(doc => {
    const source = parseAlertSource(doc.source)
    return source ? [{ doc, source }] : []
  })
  const ids = (pick: (a: (typeof alerts)[number]) => string) => alerts.map(pick).filter(Boolean)
  const searchIds = ids(a => (a.source === 'recherche' ? str(a.doc.searchId) : ''))
  const [jobs, candidates, cvs, searches] = await Promise.all([
    listAllByValues(databases, DB_ID, COLLECTIONS.JOBS, '$id', ids(a => str(a.doc.jobId)), [Query.select(['$id', 'title', 'tenantId', 'recruiterId'])]),
    listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', ids(a => (a.source === 'vivier' ? '' : str(a.doc.candidateId))),
      [Query.select(['$id', 'firstName', 'lastName', 'role'])]),
    listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', ids(a => (a.source === 'vivier' ? str(a.doc.subjectId) : '')),
      [Query.select(['$id', 'candidateName', 'fileName', 'tenantId'])]),
    COLLECTIONS.SAVED_SEARCHES && searchIds.length > 0
      ? listAllByValues(databases, DB_ID, COLLECTIONS.SAVED_SEARCHES, '$id', searchIds, [Query.select(['$id', 'name', 'ownerId'])])
      : Promise.resolve([]),
  ])
  const searchName = new Map(searches.filter(s => s.ownerId === profileId).map(s => [s.$id, str(s.name) || 'Sans nom']))
  const viewer = await loadOfferViewer(user)
  const jobTitle = new Map(jobs.map(j => [j.$id, viewerCanOpenJob({ tenantId: j.tenantId, recruiterId: j.recruiterId }, viewer) ? str(j.title) || 'Sans intitulé' : null]))
  const personName = new Map(candidates.filter(u => u.role === 'candidate').map(u => [u.$id, fullName(u) || 'Candidat']))
  // Viviers partagés par l'organisation (ADR 0066) : CV de tous ses recruteurs, jamais d'une autre organisation.
  const cvName = new Map(cvs.filter(cv => !!user.tenantId && cv.tenantId === user.tenantId).map(cv => [cv.$id, str(cv.candidateName) || str(cv.fileName) || 'CV importé']))

  return alerts.map(({ doc, source }) => {
    const subjectId = str(doc.subjectId)
    const name = source === 'vivier' ? cvName.get(subjectId) : personName.get(str(doc.candidateId))
    return {
      id: doc.$id,
      createdAt: doc.$createdAt,
      source,
      score: typeof doc.score === 'number' ? doc.score : null,
      emailStatus: parseAlertEmailStatus(doc.emailStatus),
      jobTitle: jobTitle.get(str(doc.jobId)) ?? null,
      jobGone: !jobTitle.has(str(doc.jobId)),
      searchName: source === 'recherche' ? searchName.get(str(doc.searchId)) ?? null : null,
      candidateName: name ?? null,
      profileHref: name ? alertProfilePath(source, subjectId) : null,
      matchingHref: `/recruiter/pipeline/${str(doc.jobId)}/matching`,
    }
  })
}

/** Réglages d'alerte de ce compte Auth (e-mails, seuil) ; préférences illisibles : `unreadable` (journalisé). */
export async function loadAlertEmails(authUserId: string): Promise<{ enabled: boolean; threshold: number; unreadable: boolean }> {
  try {
    const prefs = await createAdminClient().users.getPrefs(authUserId) as Record<string, unknown>
    return { enabled: alertEmailsEnabled(prefs[PREF_KEY]), threshold: alertThresholdOf(prefs[THRESHOLD_PREF_KEY]), unreadable: false }
  } catch (err) {
    console.error('[alertes] préférences du recruteur non lues', err instanceof Error ? err.message : err)
    return { enabled: true, threshold: ALERT_THRESHOLD_DEFAULT, unreadable: true }
  }
}

/** Active ou coupe les e-mails d'alerte ; les autres préférences (poids, invitation) sont relues et gardées. */
export async function saveAlertEmails(authUserId: string, enabled: boolean): Promise<void> {
  const { users } = createAdminClient()
  const prefs = await users.getPrefs(authUserId) as Record<string, unknown>
  await users.updatePrefs(authUserId, { ...prefs, [PREF_KEY]: enabled })
}

/** Seuil des alertes (une valeur de ALERT_THRESHOLD_OPTIONS, vérifiée par l'action) ; les autres préférences sont gardées. */
export async function saveAlertThreshold(authUserId: string, threshold: number): Promise<void> {
  const { users } = createAdminClient()
  const prefs = await users.getPrefs(authUserId) as Record<string, unknown>
  await users.updatePrefs(authUserId, { ...prefs, [THRESHOLD_PREF_KEY]: threshold })
}

/**
 * Alertes qui concernent un candidat (son profil : candidature, base candidats, recherche enregistrée), supprimées avec
 * son compte (RGPD, ADR 0047). Lève en cas d'échec : la suppression du compte s'arrête. Collection non configurée : rien.
 */
export async function deleteAlertsAboutCandidate(candidateId: string): Promise<void> {
  if (!isRecruiterAlertsConfigured()) return
  const { databases } = createAdminClient()
  const rows = await listAllByValues(databases, DB_ID, COLLECTIONS.RECRUITER_ALERTS, 'candidateId', [candidateId], [Query.select(['$id'])])
  for (const row of rows) {
    await databases.deleteDocument(DB_ID, COLLECTIONS.RECRUITER_ALERTS, row.$id).catch(err => { if (!isMissing(err)) throw err })
  }
}
