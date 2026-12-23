import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { siteUrls } from '@mbc/core/site-zone'
import { sourceKeyOf } from '@/lib/cv-classify'
import { readMatchingPage, type RagBatch, type RagFilter } from './rag-filter'
import { RagNothingToServe, assertFewAnomalies, listRagPage } from './rag-page'
import { registeredCandidateIds } from './registered-candidates'
import {
  RAG_ANOMALIES, buildCvRagDocument, encodeRagCursor, ragExclusion, readClassification,
  type CvRagDocument, type RagExclusion, type RagSource,
} from './cv-rag'

// Lecture des CV exposés à l'API RAG (ADR 0069) : une page de classifications, dans l'ordre de leur identifiant, jointe
// à leurs sources (compte candidat et son compte de connexion, CV des viviers de la plateforme et des organisations
// clientes depuis le 2026-12-11 ; l'organisation d'un CV du vivier est lue sur le CV, pas sur sa classification).
// Le lecteur retire de son index tout CV absent d'un parcours : une page qui écarterait des CV par erreur (format des
// données changé, base vide) est une erreur HTTP, jamais une page vide. Avec des filtres (ADR 0082), une page lit
// plusieurs lots et ne garde que les documents voulus : ce n'est plus une synchronisation.

export interface CvRagPage {
  documents: CvRagDocument[]
  /** Curseur opaque de la page suivante ; null : dernière page. */
  nextCursor: string | null
  /** CV lus mais non exposés, par raison (journal seulement, jamais renvoyé) ; pas ceux qu'un filtre écarte. */
  excluded: Partial<Record<RagExclusion, number>>
  /** « raison:classification » des CV écartés pour une donnée en défaut (journal seulement). */
  anomalies: string[]
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const latest = (...dates: string[]) => dates.filter(Boolean).sort().at(-1) ?? ''

export async function loadCvRagPage(
  { cursor, limit, filters }: { cursor: string | null; limit: number; filters: RagFilter[] }, secret: string, now = new Date(),
): Promise<CvRagPage> {
  const { documents, nextId, batches } = await readMatchingPage(id => readCvBatch(id, limit, now), { cursor, limit, filters })
  const excluded: CvRagPage['excluded'] = {}
  for (const batch of batches) {
    for (const [reason, n] of Object.entries(batch.excluded) as [RagExclusion, number][]) excluded[reason] = (excluded[reason] ?? 0) + n
  }
  return { documents, nextCursor: nextId ? encodeRagCursor(nextId, secret) : null, excluded, anomalies: batches.flatMap(b => b.anomalies) }
}

type CvBatch = RagBatch<CvRagDocument> & Pick<CvRagPage, 'excluded' | 'anomalies'>

/** Un lot de `limit` classifications après `cursor`, jointes à leurs sources ; `nextId` est une classification (interne). */
async function readCvBatch(cursor: string | null, limit: number, now: Date): Promise<CvBatch> {
  const { databases, users } = createAdminClient()
  const queries = [
    Query.limit(limit), Query.orderAsc('$id'),
    Query.select(['$id', '$updatedAt', 'kind', 'sourceId', 'sourceKey', 'model', 'data']),
  ]
  // Curseur dont la classification a été supprimée : RagCursorExpired (rag-page.ts), la route répond 409.
  const rows = await listRagPage(COLLECTIONS.CV_CLASSIFICATIONS, queries, cursor)
  if (!cursor && rows.length === 0) throw new RagNothingToServe('aucune classification de CV dans ce projet')

  const candidateIds = rows.filter(r => r.kind === 'candidate').map(r => str(r.sourceId))
  const vivierIds = rows.filter(r => r.kind === 'vivier').map(r => str(r.sourceId))
  const [profiles, viviers] = await Promise.all([
    candidateIds.length ? listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', candidateIds, [
      Query.select(['$id', '$updatedAt', 'userId', 'email', 'role', 'optedOutOfOutreach', 'openToWork', 'cvFileId', 'cvProfileJson', 'firstName', 'lastName']),
    ]) : [],
    vivierIds.length ? listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', vivierIds, [
      Query.select(['$id', '$updatedAt', 'tenantId', 'cvFileId', 'cvProfileJson', 'candidateName']),
    ]) : [],
  ])
  const registered = await registeredCandidateIds(users, profiles)
  const profileById = new Map(profiles.map(d => [d.$id, d]))
  const vivierById = new Map(viviers.map(d => [d.$id, d]))

  const urls = siteUrls()
  const documents: CvRagDocument[] = []
  const excluded: CvRagPage['excluded'] = {}
  const anomalies: string[] = []
  const exclude = (reason: RagExclusion, id: string) => {
    excluded[reason] = (excluded[reason] ?? 0) + 1
    if (RAG_ANOMALIES.has(reason)) anomalies.push(`${reason}:${id}`)
  }
  for (const row of rows) {
    if (row.kind !== 'candidate' && row.kind !== 'vivier') { exclude('unreadable', row.$id); continue }
    const kind = row.kind
    const doc = kind === 'vivier' ? vivierById.get(str(row.sourceId)) : profileById.get(str(row.sourceId))
    const profile = doc ? parseProfile(doc, row.$id) : null
    const source: RagSource = {
      id: row.$id,
      sourceId: str(row.sourceId),
      kind,
      model: str(row.model),
      storedSourceKey: str(row.sourceKey),
      classification: readClassification(row.data),
      updatedAt: latest(row.$updatedAt, doc?.$updatedAt ?? ''),
      source: doc ? {
        role: kind === 'candidate' ? str(doc.role) : undefined,
        registered: kind === 'vivier' || registered.has(doc.$id),
        tenantId: kind === 'vivier' ? str(doc.tenantId) : '',
        hasFile: str(doc.cvFileId) !== '',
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
      documents.push(buildCvRagDocument(source, { now, urls }))
    } catch (err) {
      // Toute la page échoue (mieux que d'écarter le CV, que le lecteur retirerait), avec la classification en cause.
      throw new Error(`document de la classification ${row.$id} : ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
  assertFewAnomalies(rows.length, anomalies, 'CV')
  return { documents, nextId: rows.length === limit ? rows[rows.length - 1].$id : null, excluded, anomalies }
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
