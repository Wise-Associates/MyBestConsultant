import 'server-only'
import { AppwriteException, Query, type Models } from 'node-appwrite'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'
import { createAdminClient } from '@/lib/appwrite/client'
import { DB_ID, COLLECTIONS } from '@/lib/appwrite/config'
import { listAllByValues } from '@/lib/appwrite/list-all'
import { sourceKeyOf } from '@/lib/cv-classify'
import { registeredCandidateIds } from './registered-candidates'
import {
  RAG_ANOMALIES, buildCvRagDocument, encodeRagCursor, ragExclusion, readClassification,
  type CvRagDocument, type RagExclusion, type RagSource,
} from './cv-rag'

// Lecture des CV exposés à l'API RAG (ADR 0069) : une page de classifications, dans l'ordre de leur identifiant, jointe
// à leurs sources (compte candidat et son compte de connexion, CV du vivier de la plateforme). Les CV des viviers des
// organisations clientes ne sont jamais lus ici : écartés d'après la classification, avant toute lecture de leur source.
// Le lecteur retire de son index tout CV absent d'un parcours : une page qui écarterait des CV par erreur (format des
// données changé, base vide) est une erreur HTTP, jamais une page vide.

/** Le curseur reçu désigne une classification supprimée depuis la page précédente : la synchronisation doit repartir du début. */
export class RagCursorExpired extends Error {}
/** Aucune classification du tout (collection vide ou mauvais projet) : le lecteur ne doit pas vider son index. */
export class RagNothingToServe extends Error {}

export interface CvRagPage {
  documents: CvRagDocument[]
  /** Curseur opaque de la page suivante ; null : dernière page. */
  nextCursor: string | null
  /** CV de la page non exposés, par raison (journal seulement, jamais renvoyé). */
  excluded: Partial<Record<RagExclusion, number>>
  /** « raison:classification » des CV écartés pour une donnée en défaut (journal seulement). */
  anomalies: string[]
}

/** Au-delà de la moitié d'une page en anomalie (10 lignes au moins), la page est refusée : défaut général, pas d'un CV. */
const MASS_ANOMALY_MIN_ROWS = 10

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const latest = (...dates: string[]) => dates.filter(Boolean).sort().at(-1) ?? ''

export async function loadCvRagPage(
  { cursor, limit }: { cursor: string | null; limit: number }, secret: string, now = new Date(),
): Promise<CvRagPage> {
  const { databases, users } = createAdminClient()
  const queries = [
    Query.limit(limit), Query.orderAsc('$id'),
    Query.select(['$id', '$updatedAt', 'kind', 'sourceId', 'tenantId', 'sourceKey', 'model', 'data']),
  ]
  if (cursor) queries.push(Query.cursorAfter(cursor))
  let page: Models.DocumentList<Models.Document>
  try {
    page = await databases.listDocuments(DB_ID, COLLECTIONS.CV_CLASSIFICATIONS, queries)
  } catch (err) {
    // Appwrite refuse un curseur dont le document n'existe plus ; on le vérifie avant de répondre « recommencez ».
    if (cursor && err instanceof AppwriteException && (err.code === 400 || err.code === 404)) {
      let gone: boolean
      try {
        gone = !(await classificationExists(cursor))
      } catch (checkErr) {
        throw new Error(`classifications illisibles (vérification du curseur impossible : ${checkErr instanceof Error ? checkErr.message : checkErr})`, { cause: err })
      }
      if (gone) throw new RagCursorExpired('curseur expiré', { cause: err })
    }
    throw err
  }
  const rows = page.documents
  if (!cursor && rows.length === 0) throw new RagNothingToServe('aucune classification de CV dans ce projet')

  const candidateIds = rows.filter(r => r.kind === 'candidate').map(r => str(r.sourceId))
  // Seuls les CV du vivier de la plateforme sont lus ; ceux des organisations clientes restent hors périmètre.
  const platformVivierIds = rows.filter(r => r.kind === 'vivier' && r.tenantId === PLATFORM_TENANT_ID).map(r => str(r.sourceId))
  const [profiles, viviers] = await Promise.all([
    candidateIds.length ? listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', candidateIds, [
      Query.select(['$id', '$updatedAt', 'userId', 'email', 'role', 'optedOutOfOutreach', 'openToWork', 'cvFileId', 'cvProfileJson', 'firstName', 'lastName']),
    ]) : [],
    platformVivierIds.length ? listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', platformVivierIds, [
      Query.select(['$id', '$updatedAt', 'tenantId', 'cvFileId', 'cvProfileJson', 'candidateName']),
    ]) : [],
  ])
  const registered = await registeredCandidateIds(users, profiles)
  const profileById = new Map(profiles.map(d => [d.$id, d]))
  const vivierById = new Map(viviers.map(d => [d.$id, d]))

  const documents: CvRagDocument[] = []
  const excluded: CvRagPage['excluded'] = {}
  const anomalies: string[] = []
  const exclude = (reason: RagExclusion, id: string) => {
    excluded[reason] = (excluded[reason] ?? 0) + 1
    if (RAG_ANOMALIES.has(reason)) anomalies.push(`${reason}:${id}`)
  }
  for (const row of rows) {
    if (row.kind !== 'candidate' && row.kind !== 'vivier') { exclude('unreadable', row.$id); continue }
    // Un CV du vivier d'une organisation cliente n'a pas de source lue : il est hors périmètre, pas « disparu ».
    if (row.kind === 'vivier' && row.tenantId !== PLATFORM_TENANT_ID) { exclude('out_of_scope', row.$id); continue }
    const kind = row.kind
    const doc = kind === 'vivier' ? vivierById.get(str(row.sourceId)) : profileById.get(str(row.sourceId))
    const profile = doc ? parseProfile(doc, row.$id) : null
    const source: RagSource = {
      id: row.$id,
      kind,
      classificationTenantId: str(row.tenantId),
      model: str(row.model),
      storedSourceKey: str(row.sourceKey),
      classification: readClassification(row.data),
      updatedAt: latest(row.$updatedAt, doc?.$updatedAt ?? ''),
      source: doc ? {
        role: kind === 'candidate' ? str(doc.role) : undefined,
        registered: kind === 'vivier' || registered.has(doc.$id),
        tenantId: kind === 'vivier' ? str(doc.tenantId) : '',
        optedOut: doc.optedOutOfOutreach === true,
        openToWork: typeof doc.openToWork === 'boolean' ? doc.openToWork : null,
        currentSourceKey: sourceKeyOf(doc),
        profileJson: str(doc.cvProfileJson),
        names: [[str(doc.firstName), str(doc.lastName)].join(' ').trim(), str(doc.candidateName), str(profile?.candidateName)].filter(Boolean),
      } : null,
    }
    const reason = ragExclusion(source)
    if (reason) { exclude(reason, row.$id); continue }
    try {
      documents.push(buildCvRagDocument(source, { secret, now }))
    } catch (err) {
      // Toute la page échoue (mieux que d'écarter le CV, que le lecteur retirerait), avec la classification en cause.
      throw new Error(`document de la classification ${row.$id} : ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
  if (rows.length >= MASS_ANOMALY_MIN_ROWS && anomalies.length * 2 > rows.length) {
    throw new Error(`${anomalies.length} CV sur ${rows.length} en anomalie dans la page (${anomalies.slice(0, 5).join(' ')}…) : page refusée plutôt que de les faire retirer de l'index`)
  }
  return { documents, nextCursor: rows.length === limit ? encodeRagCursor(rows[rows.length - 1].$id, secret) : null, excluded, anomalies }
}

/** Profil extrait du CV, lu une fois ; illisible : journalisé (le CV reste exposé par sa classification, sans expériences). */
function parseProfile(doc: Models.Document, classificationId: string): { candidateName?: unknown } | null {
  const json = str(doc.cvProfileJson)
  if (!json) return null
  try {
    const p: unknown = JSON.parse(json)
    if (p && typeof p === 'object') return p as { candidateName?: unknown }
  } catch {
    // signalé ci-dessous
  }
  console.warn('[rag] profil du CV illisible : exposé sans expériences', classificationId)
  return null
}

async function classificationExists(id: string): Promise<boolean> {
  try {
    await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.CV_CLASSIFICATIONS, id, [Query.select(['$id'])])
    return true
  } catch (err) {
    // Seul un document absent dit « supprimée » ; une collection ou une base introuvable est une erreur de configuration.
    if (err instanceof AppwriteException && err.type === 'document_not_found') return false
    throw err
  }
}
