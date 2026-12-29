import 'server-only'
import { AppwriteException, Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { BUCKETS, COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { listAllDocuments } from '@mbc/core/appwrite/list-all'
import { deleteClassification, type ClassifiedKind } from '@/lib/appwrite/cv-classifications'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { deleteVivierOfferMatchesOf } from '@/lib/appwrite/vivier-offer-matches'
import { acquireSyncLock, releaseSyncLock } from '@/lib/ao/state'
import { lockIdFor } from '@/lib/ao/tenancy'
import { parseBrand } from '@mbc/core/brand'
import { signalMatching } from '@mbc/core/matching-signal'
import { deleteJudgementsOfCandidate } from '@/lib/criteria-judgements-store'
import { deleteEvidenceOfCandidates, deleteEvidenceOfJob } from '@/lib/score-evidence-store'
import { deleteCvExportsForCandidate, isCvExportStorageConfigured } from '@/lib/cv-export/store'
import { vivierExportKey } from '@/lib/cv-export/stored'
import { isCvTemplateStorageConfigured } from '@/lib/cv-export/templates'
import { getStripe, stripeStatusOf } from '@/lib/stripe'
import { deleteAccountCascade } from './account-deletion'
import { closeAudit, isAdminAuditConfigured, pendingOrgDeletion, writeAudit } from './audit-store'
import { confirmationMatches } from './confirmation'
import { isLiveStripeStatus, logoFileIdsIn, orgDeletionBlockers, type OrgMember } from './deletion-guards'

// Suppression définitive d'une organisation (ADR 0073, phase 2), second temps après la suspension. Une liste d'étapes
// (STEPS) dans un ordre fixé : ses offres fermées d'abord (plus aucune candidature n'arrive), ce qui dépend d'une
// candidature ou d'une offre avec elle, les comptes de l'organisation ensuite, une vérification que rien n'est arrivé
// entre-temps, l'organisation elle-même en dernier — tant qu'elle existe, sa page permet de reprendre. Chaque étape
// supprime ce qui reste, un parent toujours après ses enfants (un échec ne laisse jamais un enfant sans le parent qui
// permet de le retrouver) : relancée, elle reprend là où elle s'était arrêtée. Un appel travaille environ BUDGET_MS puis
// rend la main (la page relance jusqu'à la fin) ; l'entrée « en cours » du journal marque la suppression commencée et
// garde ce qui n'a pas pu être supprimé (`restes`, la fin est alors « échec »).
// Gardés exprès : journal de consommation de l'IA (90 jours, ADR 0070), client et factures Stripe (obligation
// comptable), état technique des boîtes AO sans donnée personnelle (points de reprise, compteurs purgés après 7 jours),
// comptes des candidats inscrits qui ont postulé et le CV de leur profil (à eux), fichiers du bucket des logos (bucket
// partagé, rien ne prouve qu'une image citée par l'organisation lui appartient : identifiants notés dans le journal
// pour un examen à la main). Une étape dont la collection n'est pas configurée est ignorée et l'aperçu le dit.

const BUDGET_MS = 40_000
const PAGE = 100
/** Lots plus petits pour les parents qui suppriment aussi leurs enfants (une offre, ses pondérations…). */
const PARENT_PAGE = 20
/**
 * Statut d'une opération plus ancien que ce délai : abandonnée, elle ne bloque plus la suppression. La file des profils
 * du vivier ne passe plus sur une organisation suspendue (vivier-profile-queue-store.ts).
 */
const STALE_MS = 15 * 60_000

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
/** Document ou fichier déjà supprimé ; une collection ou un bucket introuvable (configuration) reste une erreur. */
const isMissing = (err: unknown) => err instanceof AppwriteException && (err.type === 'document_not_found' || err.type === 'storage_file_not_found')
const ignoreMissing = (err: unknown) => { if (!isMissing(err)) throw err }

/** Ce qu'une suppression note dans son entrée du journal, d'un appel à l'autre. */
interface Notes {
  /** Ce qui n'a pas pu être supprimé (noms de stockages) : la fin sera « échec ». */
  restes: string[]
  /** Fichiers du bucket des logos cités par l'organisation, gardés (voir plus haut). */
  imagesGardees: string[]
}

async function inParallel<T>(items: T[], width: number, task: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += width) await Promise.all(items.slice(i, i + width).map(task))
}

async function countWhere(collection: string, queries: string[]): Promise<number> {
  const res = await createAdminClient().databases.listDocuments(DB_ID, collection, [...queries, Query.select(['$id']), Query.limit(1)])
  return res.total
}

/**
 * Supprime par lots les documents de `collection` qui répondent à `queries`, `before` d'abord pour chacun (enfants,
 * fichiers, index de recherche). true : plus rien ; false : délai atteint, à reprendre. Lève si un lot ne diminue pas
 * (suppression refusée sans erreur) plutôt que de tourner jusqu'au délai.
 */
async function purge(collection: string, queries: string[], deadline: number, before?: (doc: Models.Document) => Promise<void>, pageSize = PAGE): Promise<boolean> {
  const { databases } = createAdminClient()
  let previousFirst = ''
  for (;;) {
    if (Date.now() > deadline) return false
    const { documents } = await databases.listDocuments(DB_ID, collection, [...queries, Query.limit(pageSize)])
    if (documents.length === 0) return true
    if (documents[0].$id === previousFirst) throw new Error(`suppression sans effet dans ${collection} (${previousFirst})`)
    previousFirst = documents[0].$id
    await inParallel(documents, 5, async doc => {
      if (before) await before(doc)
      await databases.deleteDocument(DB_ID, collection, doc.$id).catch(ignoreMissing)
    })
  }
}

/** Enfants d'un document (peu nombreux), supprimés en entier avant lui. */
const purgeChildren = async (collection: string | undefined, queries: string[], before?: (doc: Models.Document) => Promise<void>) => {
  if (collection) await purge(collection, queries, Number.POSITIVE_INFINITY, before)
}

async function deleteFile(bucket: string | undefined, fileId: string): Promise<void> {
  if (!bucket || !fileId) return
  await createAdminClient().storage.deleteFile(bucket, fileId).catch(ignoreMissing)
}

/** Identifiants de fichiers d'un champ JSON ; illisible : erreur (le document garderait des fichiers introuvables ensuite). */
function fileIdsOf(raw: unknown, pick: (item: unknown) => unknown, where: string): string[] {
  if (!str(raw)) return []
  let list: unknown
  try {
    list = JSON.parse(str(raw))
  } catch {
    throw new Error(`liste de fichiers illisible (${where}) : à corriger avant de reprendre`)
  }
  return Array.isArray(list) ? list.map(item => str(pick(item))).filter(Boolean) : []
}

interface Step {
  label: string
  /** null : collection non configurée, étape ignorée. */
  count: (tenantId: string) => Promise<number | null>
  run: (tenantId: string, deadline: number, notes: Notes) => Promise<boolean>
}

/** Documents de l'organisation (attribut `tenantId`). */
const byTenant = (label: string, collection: string | undefined, before?: (doc: Models.Document) => Promise<void>, pageSize = PAGE): Step => ({
  label,
  count: tenantId => (collection ? countWhere(collection, [Query.equal('tenantId', tenantId)]) : Promise.resolve(null)),
  run: (tenantId, deadline) => (collection ? purge(collection, [Query.equal('tenantId', tenantId)], deadline, before, pageSize) : Promise.resolve(true)),
})

/** Un document d'identifiant celui de l'organisation (offre sur mesure, données légales). */
const tenantDocument = (label: string, collection: string | undefined): Step => ({
  label,
  count: async tenantId => (collection ? countWhere(collection, [Query.equal('$id', tenantId)]) : null),
  run: async tenantId => {
    if (collection) await createAdminClient().databases.deleteDocument(DB_ID, collection, tenantId).catch(ignoreMissing)
    return true
  },
})

/** Ses offres fermées en premier : plus aucune candidature n'arrive pendant la suppression. */
const closeJobsStep: Step = {
  label: 'Offres fermées aux candidatures',
  count: tenantId => countWhere(COLLECTIONS.JOBS, [Query.equal('tenantId', tenantId), Query.equal('isActive', true)]),
  run: async (tenantId, deadline) => {
    const { databases } = createAdminClient()
    for (;;) {
      if (Date.now() > deadline) return false
      const { documents } = await databases.listDocuments(DB_ID, COLLECTIONS.JOBS, [Query.equal('tenantId', tenantId), Query.equal('isActive', true), Query.select(['$id']), Query.limit(PAGE)])
      if (documents.length === 0) return true
      await inParallel(documents, 5, async doc => {
        await databases.updateDocument(DB_ID, COLLECTIONS.JOBS, doc.$id, { isActive: false }).catch(ignoreMissing)
        // Une offre fermée quitte le moteur de matching : sa suppression, plus loin, n'est pas signalée de nouveau.
        // « deleted » dès maintenant : si le moteur est en panne, ce signal est gardé et renvoyé (matching-signal.ts).
        signalMatching('offres', doc.$id, 'deleted')
      })
    }
  },
}

/** Entretien : ses enregistrements, ceux de la liste et ceux envoyés sans y être rattachés (nommés d'après lui). */
async function beforeInterview(doc: Models.Document): Promise<void> {
  for (const id of fileIdsOf(doc.recordings, item => (item as { fileId?: unknown } | null)?.fileId, `entretien ${doc.$id}`)) await deleteFile(BUCKETS.RECORDINGS, id)
  if (!BUCKETS.RECORDINGS) return
  const names = [`interview-${doc.$id}-candidat-complet.webm`, `interview-${doc.$id}-ERROR.txt`]
  const loose = await createAdminClient().storage.listFiles(BUCKETS.RECORDINGS, [Query.equal('name', names), Query.limit(100)])
  for (const file of loose.files) await deleteFile(BUCKETS.RECORDINGS, file.$id)
}

/**
 * Candidature : son historique du funnel, les extraits de CV derrière son score, ses pièces jointes, et son CV quand il
 * n'est cité par aucune fiche ni aucune autre candidature (copie d'un CV du vivier faite par « Ajouter dans le funnel »,
 * CV envoyé pour cette candidature) — le CV du profil d'un candidat inscrit reste à lui.
 */
async function beforeApplication(doc: Models.Document): Promise<void> {
  await purgeChildren(COLLECTIONS.FUNNEL_EVENTS, [Query.equal('applicationId', doc.$id)])
  await deleteEvidenceOfCandidates([`a:${doc.$id}`])
  for (const id of fileIdsOf(doc.documentsJson, item => item, `candidature ${doc.$id}`)) await deleteFile(BUCKETS.CVS, id)
  const cv = str(doc.cvFileId)
  if (!cv) return
  const cited = await countWhere(COLLECTIONS.USERS, [Query.equal('cvFileId', cv)])
    || await countWhere(COLLECTIONS.APPLICATIONS, [Query.equal('cvFileId', cv), Query.notEqual('$id', doc.$id)])
  if (!cited) await deleteFile(BUCKETS.CVS, cv)
}

/** Offre : file des groupes LinkedIn, pondérations et critères, jugements des critères propres, extraits de CV derrière les scores. */
async function beforeJob(doc: Models.Document): Promise<void> {
  await purgeChildren(COLLECTIONS.LINKEDIN_GROUP_QUEUE, [Query.equal('jobId', doc.$id)])
  await purgeChildren(COLLECTIONS.JOB_SCORING_WEIGHTS, [Query.equal('jobId', doc.$id)])
  await purgeChildren(COLLECTIONS.CRITERIA_JUDGEMENTS, [Query.equal('jobId', doc.$id)])
  await deleteEvidenceOfJob(doc.$id)
}

/**
 * CV d'un vivier et ce qui en dépend (comme deleteVivierCv) : versions « Format ESN », correspondances aux offres,
 * fichier s'il n'est cité par aucun CV d'une autre organisation, classification (et index de recherche), jugements,
 * extraits du CV derrière ses scores.
 */
async function beforeVivierCv(doc: Models.Document): Promise<void> {
  const exportKey = vivierExportKey(doc.$id)
  if (exportKey && isCvExportStorageConfigured()) await deleteCvExportsForCandidate(exportKey)
  if (COLLECTIONS.VIVIER_OFFER_MATCHES) await deleteVivierOfferMatchesOf(doc.$id)
  await deleteEvidenceOfCandidates([`v:${doc.$id}`])
  const fileId = str(doc.cvFileId)
  if (fileId) {
    const elsewhere = await countWhere(COLLECTIONS.VIVIER_CVS, [Query.equal('cvFileId', fileId), Query.notEqual('tenantId', str(doc.tenantId))])
    if (elsewhere === 0) await deleteFile(BUCKETS.VIVIER_CVS, fileId)
  }
  await deleteClassification('vivier', doc.$id)
  await deleteJudgementsOfCandidate(`v:${doc.$id}`)
}

/** E-mail d'appel d'offres : ses offres, chacune après ses détails et sa ligne d'index (retrouvés par elle seule). */
async function beforeAoEmail(email: Models.Document): Promise<void> {
  const { databases } = createAdminClient()
  const offerIds: string[] = []
  await purgeChildren(COLLECTIONS.AO_OFFERS, [Query.equal('emailId', email.$id)], async offer => {
    offerIds.push(offer.$id)
    if (COLLECTIONS.AO_OFFER_DETAILS) await databases.deleteDocument(DB_ID, COLLECTIONS.AO_OFFER_DETAILS, offer.$id).catch(ignoreMissing)
    if (COLLECTIONS.AO_OFFER_INDEX) await databases.deleteDocument(DB_ID, COLLECTIONS.AO_OFFER_INDEX, offer.$id).catch(ignoreMissing)
  })
  for (const id of offerIds) signalMatching('appels-d-offres', id, 'deleted')
}

/** Demande au support : ses messages et leurs pièces jointes. */
async function beforeSupportTicket(ticket: Models.Document): Promise<void> {
  await purgeChildren(COLLECTIONS.SUPPORT_MESSAGES, [Query.equal('ticketId', ticket.$id)], async message => {
    for (const id of fileIdsOf(message.attachments, item => (item as { id?: unknown } | null)?.id, `message ${message.$id}`)) await deleteFile(BUCKETS.SUPPORT, id)
  })
}

async function aoSourceIds(tenantId: string): Promise<string[]> {
  if (!COLLECTIONS.AO_SOURCES) return []
  return (await listAllDocuments(createAdminClient().databases, DB_ID, COLLECTIONS.AO_SOURCES, [Query.equal('tenantId', tenantId), Query.select(['$id'])])).map(d => d.$id)
}

/** E-mails des boîtes AO de l'organisation, chacun après ses offres. */
const aoEmailsStep: Step = {
  label: 'E-mails et appels d’offres',
  count: async tenantId => {
    if (!COLLECTIONS.AO_SOURCES || !COLLECTIONS.AO_EMAILS) return null
    const sources = await aoSourceIds(tenantId)
    let total = 0
    for (let i = 0; i < sources.length; i += PAGE) total += await countWhere(COLLECTIONS.AO_EMAILS, [Query.equal('sourceId', sources.slice(i, i + PAGE))])
    return total
  },
  run: async (tenantId, deadline) => {
    if (!COLLECTIONS.AO_SOURCES || !COLLECTIONS.AO_EMAILS) return true
    const sources = await aoSourceIds(tenantId)
    for (let i = 0; i < sources.length; i += PAGE) {
      if (!(await purge(COLLECTIONS.AO_EMAILS, [Query.equal('sourceId', sources.slice(i, i + PAGE))], deadline, beforeAoEmail, PARENT_PAGE))) return false
    }
    return true
  },
}

/** Modèle CV : fichier avant le document (le document est le seul moyen de retrouver le fichier). */
const cvTemplateStep: Step = {
  label: 'Modèle CV',
  count: async tenantId => (isCvTemplateStorageConfigured() ? countWhere(COLLECTIONS.CV_TEMPLATES, [Query.equal('$id', tenantId)]) : null),
  run: async tenantId => {
    if (!isCvTemplateStorageConfigured()) return true
    const { databases } = createAdminClient()
    let doc: Models.Document
    try {
      doc = await databases.getDocument(DB_ID, COLLECTIONS.CV_TEMPLATES, tenantId)
    } catch (err) {
      ignoreMissing(err)
      return true
    }
    await deleteFile(BUCKETS.CV_TEMPLATES, str(doc.fileId))
    await databases.deleteDocument(DB_ID, COLLECTIONS.CV_TEMPLATES, tenantId).catch(ignoreMissing)
    return true
  },
}

/**
 * Comptes de l'organisation (toutes les fiches, quel que soit le rôle), supprimés comme un compte seul. Ce qu'un compte
 * laisse après sa suppression est noté (sa fiche partie, il ne serait plus retrouvé à la reprise).
 */
const accountsStep: Step = {
  label: 'Comptes de l’organisation',
  count: tenantId => countWhere(COLLECTIONS.USERS, [Query.equal('tenantId', tenantId)]),
  run: async (tenantId, deadline, notes) => {
    const { databases } = createAdminClient()
    for (;;) {
      if (Date.now() > deadline) return false
      const { documents } = await databases.listDocuments(DB_ID, COLLECTIONS.USERS, [Query.equal('tenantId', tenantId), Query.limit(5)])
      if (documents.length === 0) return true
      for (const profile of documents) {
        // Fiche sans compte de connexion (inscription inachevée) : seule la fiche est à supprimer.
        if (!str(profile.userId)) {
          await databases.deleteDocument(DB_ID, COLLECTIONS.USERS, profile.$id).catch(ignoreMissing)
          continue
        }
        const res = await deleteAccountCascade(str(profile.userId), profile.$id, tenantId)
        if (res.error) throw new Error(res.error)
        notes.restes.push(...res.leftovers.map(store => `compte ${profile.userId} : ${store}`))
      }
    }
  },
}

/**
 * L'organisation en dernier. Les images de son logo, de sa couverture et de sa galerie ne sont pas supprimées : le bucket
 * des logos est partagé (logo du site, autres organisations, photos de candidats) et n'importe quelle adresse s'y colle
 * dans la marque employeur ; leurs identifiants sont notés dans le journal pour être examinés à la main.
 */
const organisationStep: Step = {
  label: 'Organisation',
  count: async () => 1,
  run: async (tenantId, _deadline, notes) => {
    const { databases } = createAdminClient()
    let tenant: Models.Document
    try {
      tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
    } catch (err) {
      ignoreMissing(err)
      return true
    }
    const brand = parseBrand(str(tenant.brandJson))
    notes.imagesGardees.push(...logoFileIdsIn([str(tenant.logoUrl), brand.coverUrl, ...brand.gallery].join(' '), BUCKETS.LOGOS))
    await databases.deleteDocument(DB_ID, COLLECTIONS.TENANTS, tenantId).catch(ignoreMissing)
    return true
  },
}

/** Tout ce qui précède l'organisation, dans l'ordre. */
const STEPS: Step[] = [
  closeJobsStep,
  byTenant('Publications sur les réseaux', COLLECTIONS.SOCIAL_POSTS, doc => deleteFile(BUCKETS.SOCIAL_SCENES, doc.$id)),
  byTenant('Entretiens IA (et enregistrements)', COLLECTIONS.INTERVIEWS, beforeInterview, PARENT_PAGE),
  byTenant('Screenings', COLLECTIONS.SCREENINGS),
  byTenant('E-mails aux candidats', COLLECTIONS.APPLICATION_EMAILS),
  byTenant('Candidatures (funnel, pièces jointes, CV propres)', COLLECTIONS.APPLICATIONS, beforeApplication, PARENT_PAGE),
  byTenant('Correspondances IA (base candidats)', COLLECTIONS.JOB_MATCHES),
  byTenant('Correspondances du vivier général', COLLECTIONS.VIVIER_OFFER_MATCHES),
  byTenant('Clients des offres', COLLECTIONS.JOB_CLIENTS),
  byTenant('Alertes des recruteurs', COLLECTIONS.RECRUITER_ALERTS),
  byTenant('Offres (groupes LinkedIn, pondérations, jugements)', COLLECTIONS.JOBS, beforeJob, PARENT_PAGE),
  byTenant('CV des viviers (et fichiers)', COLLECTIONS.VIVIER_CVS, beforeVivierCv, PARENT_PAGE),
  byTenant('Classifications des CV', COLLECTIONS.CV_CLASSIFICATIONS, doc => deleteClassification(str(doc.kind) as ClassifiedKind, str(doc.sourceId))),
  byTenant('CV format cabinet', isCvExportStorageConfigured() ? COLLECTIONS.CV_EXPORTS : '', doc => deleteFile(BUCKETS.CV_EXPORTS, str(doc.fileId))),
  cvTemplateStep,
  byTenant('Commentaires des appels d’offres', COLLECTIONS.AO_COMMENTS),
  byTenant('Fiches client des appels d’offres (Apollo)', COLLECTIONS.AO_CLIENT_PROFILES),
  byTenant('Boîtes d’envoi des e-mails aux clients des AO', COLLECTIONS.AO_EMAIL_SENDERS),
  aoEmailsStep,
  byTenant('Index des appels d’offres', COLLECTIONS.AO_OFFER_INDEX),
  byTenant('Boîtes d’appels d’offres', COLLECTIONS.AO_SOURCES),
  byTenant('Étapes des pipelines', COLLECTIONS.FUNNEL_STAGES),
  byTenant('Pipelines', COLLECTIONS.FUNNEL_PIPELINES),
  byTenant('Recherches enregistrées', COLLECTIONS.SAVED_SEARCHES),
  byTenant('Historique MBC Search', COLLECTIONS.MBC_SEARCHES),
  byTenant('Personnes enregistrées (MBC Search)', COLLECTIONS.MBC_SAVED_PEOPLE),
  byTenant('Profils révélés (MBC Search)', COLLECTIONS.MBC_REVEALS),
  byTenant('Demandes au support (messages, pièces jointes)', COLLECTIONS.SUPPORT_TICKETS, beforeSupportTicket, PARENT_PAGE),
  accountsStep,
  tenantDocument('Offre sur mesure', COLLECTIONS.PLAN_OFFERS),
  tenantDocument('Données légales et suspension', COLLECTIONS.TENANT_DETAILS),
]

/** Abonnement Stripe encore actif sur le client de l'organisation ou enregistré sur elle (offre sur mesure comprise). */
async function hasLiveStripeSubscription(tenant: Models.Document): Promise<boolean> {
  const customer = str(tenant.stripeCustomerId)
  const recorded = str(tenant.stripeSubscriptionId)
  if (!customer && !recorded) return false
  const stripe = getStripe()
  if (customer) {
    const { data } = await stripe.subscriptions.list({ customer, status: 'all', limit: 100 })
    if (data.some(sub => isLiveStripeStatus(sub.status))) return true
  }
  if (!recorded) return false
  try {
    return isLiveStripeStatus((await stripe.subscriptions.retrieve(recorded)).status)
  } catch (err) {
    if (stripeStatusOf(err) === 404) return false
    throw err
  }
}

/** Opérations en cours dans l'organisation (libellés) : verrous non expirés, statuts récents. */
async function operationsInProgress(tenantId: string, now: number): Promise<string[]> {
  const { databases } = createAdminClient()
  const out: string[] = []
  const lockHeld = async (id: string) => {
    if (!COLLECTIONS.AO_STATE) return false
    try {
      const doc = await databases.getDocument(DB_ID, COLLECTIONS.AO_STATE, id)
      return Date.parse(str(doc.expiresAt)) > now
    } catch (err) {
      ignoreMissing(err)
      return false
    }
  }
  if (await lockHeld(lockIdFor(tenantId))) out.push('synchronisation des boîtes d’appels d’offres')
  if (await lockHeld(`vpq_${tenantId}`)) out.push('création des profils du vivier')
  const recent = Query.greaterThan('$updatedAt', new Date(now - STALE_MS).toISOString())
  const busy = async (collection: string | undefined, queries: string[]) => !!collection && (await countWhere(collection, [Query.equal('tenantId', tenantId), recent, ...queries])) > 0
  if (await busy(COLLECTIONS.VIVIER_CVS, [Query.equal('profileStatus', 'processing')])) out.push('profils du vivier en création')
  if (await busy(COLLECTIONS.SOCIAL_POSTS, [Query.equal('status', ['queued', 'images_ready'])])) out.push('diffusion d’une offre sur les réseaux')
  if (await busy(COLLECTIONS.INTERVIEWS, [Query.equal('status', 'in_progress')])) out.push('entretien IA en cours')
  return out
}

export interface OrgDeletionPreview {
  name: string
  members: (OrgMember & { active: boolean })[]
  counts: { label: string; count: number | null }[]
  /** Raisons d'un refus, la sélection des comptes mise à part (vérifiée à la demande). */
  blockers: string[]
  /** Suppression déjà commencée (entrée « en cours ») : seule la reprise est proposée. */
  started: boolean
}

async function orgMembers(tenantId: string, ownerAuthId: string): Promise<(OrgMember & { active: boolean })[]> {
  const { databases, users } = createAdminClient()
  const profiles = await listAllDocuments(databases, DB_ID, COLLECTIONS.USERS, [Query.equal('tenantId', tenantId), Query.select(['$id', 'userId', 'firstName', 'lastName'])])
  return Promise.all(profiles.map(async p => {
    const authId = str(p.userId)
    const active = authId ? await users.get(authId).then(u => u.status, (err: unknown) => {
      if (err instanceof AppwriteException && err.type === 'user_not_found') return false
      throw err
    }) : false
    return { profileId: p.$id, authId, name: `${str(p.firstName)} ${str(p.lastName)}`.trim(), owner: authId !== '' && authId === ownerAuthId, active }
  }))
}

/** Aperçu de la suppression : comptes, nombres par étape, refus. null : organisation introuvable. */
export async function orgDeletionPreview(adminId: string, tenantId: string, now = Date.now()): Promise<OrgDeletionPreview | null> {
  const { databases } = createAdminClient()
  let tenant: Models.Document
  try {
    tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
  } catch (err) {
    ignoreMissing(err)
    return null
  }
  // Stripe injoignable ou non configuré : abonnement invérifiable, la suppression est refusée (jamais supposé terminé).
  let stripeUnknown = false
  const [details, members, started, liveSubscription, operations, counts] = await Promise.all([
    readTenantDetails(tenantId),
    orgMembers(tenantId, str(tenant.recruiterId)),
    pendingOrgDeletion(tenantId),
    hasLiveStripeSubscription(tenant).catch((err: unknown) => {
      console.error('[admin organisations] abonnement Stripe invérifiable', tenantId, errorText(err))
      stripeUnknown = true
      return false
    }),
    operationsInProgress(tenantId, now),
    Promise.all([...STEPS, organisationStep].map(async step => ({ label: step.label, count: await step.count(tenantId) }))),
  ])
  const blockers = started ? [] : orgDeletionBlockers(
    { tenantId, suspended: details.suspendedAt !== null, liveSubscription, members, operationsInProgress: operations },
    members.map(m => m.profileId),
  )
  if (!started) {
    const stillActive = members.filter(m => m.active)
    // Organisation suspendue mais compte encore ouvert : suspension pas allée au bout (sinon, « suspendez d'abord » suffit).
    if (details.suspendedAt !== null && stillActive.length) blockers.push(`Comptes encore actifs : ${stillActive.map(m => m.name || m.profileId).join(', ')}. Reprenez la suspension.`)
    if (members.some(m => m.authId === adminId)) blockers.push('Votre propre compte fait partie de cette organisation.')
    if (!isAdminAuditConfigured()) blockers.push('Journal des suppressions non configuré (APPWRITE_COLLECTION_ADMIN_AUDIT).')
    if (stripeUnknown) blockers.push('Abonnement Stripe invérifiable (Stripe injoignable ou STRIPE_SECRET_KEY absente) : réessayez plus tard.')
  }
  return { name: str(tenant.name), members, counts, blockers, started: started !== null }
}

export type OrgDeletionResult = { error: string } | { done: boolean; step?: string; deleted?: true }

/**
 * Verrou des actions de l'admin qui ouvrent ou ferment l'organisation (lancement de la suppression, réactivation) :
 * jamais les deux à la fois. Document d'AO_STATE, expiré de lui-même (verrou de synchronisation).
 */
export async function withOrgAdminLock<T>(tenantId: string, busy: T, act: () => Promise<T>): Promise<T> {
  const lock = await acquireSyncLock(`orgadm_${tenantId}`, 'admin', new Date())
  if (!lock) return busy
  try {
    return await act()
  } finally {
    await releaseSyncLock(lock)
  }
}

/** Lancement : refus revérifiés, comptes cochés, nom tapé, puis l'entrée « en cours » (avant toute suppression). */
async function startDeletion(adminId: string, tenantId: string, start: { selectedMemberIds: string[]; confirmation: string }): Promise<{ error: string } | { id: string; details: Record<string, unknown> }> {
  const preview = await orgDeletionPreview(adminId, tenantId)
  if (!preview) return { error: 'Organisation introuvable.' }
  if (preview.started) return { error: 'Suppression déjà commencée : rechargez la page pour la reprendre.' }
  const blockers = [...preview.blockers]
  const memberIds = new Set(preview.members.map(m => m.profileId))
  const selected = new Set(start.selectedMemberIds)
  if ([...selected].some(id => !memberIds.has(id)) || [...memberIds].some(id => !selected.has(id))) {
    blockers.push('Cochez chacun des comptes de l’organisation (et seulement eux) : rechargez la page si la liste a changé.')
  }
  if (blockers.length) return { error: blockers.join(' ') }
  if (!confirmationMatches(start.confirmation, preview.name)) return { error: 'Tapez le nom exact de l’organisation pour confirmer.' }
  const details = { comptes: preview.members.length, nombres: Object.fromEntries(preview.counts.map(c => [c.label, c.count])), restes: [], imagesGardees: [] }
  const id = await writeAudit({ action: 'organisation.supprimer', entityType: 'organisation', entityId: tenantId, adminId, status: 'en cours', details })
  return { id, details }
}

/**
 * Lance (`start`) ou reprend la suppression définitive. Rend `done: false` quand le délai de l'appel est atteint ou que
 * des données sont arrivées pendant la suppression (la page relance), `done: true` quand l'organisation n'existe plus.
 */
export async function runOrgDeletion(adminId: string, tenantId: string, start: { selectedMemberIds: string[]; confirmation: string } | null): Promise<OrgDeletionResult> {
  const deadline = Date.now() + BUDGET_MS
  let entry: { id: string; details: Record<string, unknown> } | null = await pendingOrgDeletion(tenantId)
  if (!entry) {
    if (!start) return { error: 'Aucune suppression en cours pour cette organisation.' }
    const started = await withOrgAdminLock(tenantId, { error: 'Une autre action sur cette organisation est en cours : réessayez dans quelques instants.' } as const,
      () => startDeletion(adminId, tenantId, start))
    if ('error' in started) return started
    entry = started
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const notes: Notes = { restes: list(entry.details.restes), imagesGardees: list(entry.details.imagesGardees) }
  const keepNotes = () => closeAudit(entry.id, 'en cours', { ...entry.details, ...notes })
  for (const step of STEPS) {
    try {
      if (!(await step.run(tenantId, deadline, notes))) {
        await keepNotes()
        return { done: false, step: step.label }
      }
    } catch (err) {
      console.error('[admin organisations] suppression interrompue', tenantId, step.label, errorText(err))
      await keepNotes()
      // L'entrée reste « en cours » : la suppression se reprend depuis la page de l'organisation.
      return { error: `Suppression interrompue à l’étape « ${step.label} » : rien n’est perdu, reprenez-la. Cause dans les journaux du serveur.` }
    }
  }
  // Vérification avant l'organisation : une donnée arrivée pendant la suppression (étape déjà passée) la fait reprendre.
  const remaining = (await Promise.all(STEPS.map(async step => ({ label: step.label, count: await step.count(tenantId) })))).filter(c => c.count)
  if (remaining.length) {
    await keepNotes()
    return { done: false, step: `Vérification : ${remaining.map(c => c.label).join(', ')}` }
  }
  await organisationStep.run(tenantId, deadline, notes)
  await closeAudit(entry.id, notes.restes.length ? 'échec' : 'terminée', { ...entry.details, ...notes, termineeLe: new Date().toISOString() })
  return { done: true, deleted: true }
}
