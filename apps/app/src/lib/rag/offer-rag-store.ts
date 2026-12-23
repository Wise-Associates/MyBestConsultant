import 'server-only'
import { Query } from 'node-appwrite'
import { parseSender } from '@/lib/ao/origin'
import { docToAoOffer, listAoEmailsByIds, listAoOfferDetails } from '@/lib/ao/repo'
import { getAoSource, type AoSource } from '@/lib/ao/sources'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { siteUrls } from '@mbc/core/site-zone'
import { parseCriteriaSet, type OfferCriteriaSet } from '@/lib/offer-criteria'
import { buildAoRagDocument, buildJobRagDocument, isPublicJob, type AoRagDocument, type JobRagDocument } from './offer-rag'
import { readMatchingPage, type RagBatch, type RagFilter } from './rag-filter'
import { RagNothingToServe, assertFewAnomalies, listRagPage } from './rag-page'

// Lecture des AO et des offres publiques exposés à l'API RAG (ADR 0071), une page à la fois dans l'ordre des
// identifiants. Un AO dont l'e-mail ou la boîte est introuvable est écarté et journalisé : son organisation serait
// inconnue. Le lecteur retire de son index tout document absent d'un parcours : une page qui écarterait tout par erreur
// (aucun AO, boîtes illisibles) est une erreur HTTP, jamais une page vide. Avec des filtres (ADR 0082), une page lit
// plusieurs lots et ne garde que les documents voulus : ce n'est plus une synchronisation.

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const latest = (...dates: string[]) => dates.filter(Boolean).sort().at(-1) ?? ''

interface OfferPageParams { cursor: string | null; limit: number; filters: RagFilter[] }

export interface OfferRagPage<T> {
  documents: T[]
  /** Identifiant du dernier document lu ; null : dernière page. */
  nextCursor: string | null
}

/** Critères de matching (`ao_offer_details.matchingCriteria`) et date de modification des détails, par AO. */
async function aoDetailsExtra(ids: string[]): Promise<Map<string, { criteria: OfferCriteriaSet | null; updatedAt: string }>> {
  const docs = ids.length ? await listAllByValues(createAdminClient().databases, DB_ID, COLLECTIONS.AO_OFFER_DETAILS, '$id', ids, [
    Query.select(['$id', '$updatedAt', 'matchingCriteria']),
  ]) : []
  return new Map(docs.map(d => [d.$id, { criteria: parseCriteriaSet(d.matchingCriteria), updatedAt: d.$updatedAt }]))
}

export async function loadAoRagPage(params: OfferPageParams): Promise<OfferRagPage<AoRagDocument> & { anomalies: string[] }> {
  const { documents, nextId, batches } = await readMatchingPage(id => readAoBatch(id, params.limit), params)
  return { documents, nextCursor: nextId, anomalies: batches.flatMap(b => b.anomalies) }
}

async function readAoBatch(cursor: string | null, limit: number): Promise<RagBatch<AoRagDocument> & { anomalies: string[] }> {
  const rows = await listRagPage(COLLECTIONS.AO_OFFERS, [Query.limit(limit), Query.orderAsc('$id')], cursor)
  if (!cursor && rows.length === 0) throw new RagNothingToServe('aucun appel d\'offres dans ce projet')
  const offers = rows.map(docToAoOffer)
  const ids = offers.map(o => o.$id)
  const [emails, details, extra] = await Promise.all([listAoEmailsByIds(offers.map(o => o.emailId)), listAoOfferDetails(ids), aoDetailsExtra(ids)])
  // Boîtes de la page (quelques-unes) : l'organisation de chaque AO.
  const sourceIds = [...new Set([...emails.values()].map(e => e.sourceId).filter(Boolean))]
  const sources = new Map<string, AoSource | null>(await Promise.all(sourceIds.map(async id => [id, await getAoSource(id)] as const)))

  const urls = siteUrls()
  const documents: AoRagDocument[] = []
  const anomalies: string[] = []
  rows.forEach((row, i) => {
    const offer = offers[i]
    const email = emails.get(offer.emailId)
    const source = email ? sources.get(email.sourceId) : null
    // Sans e-mail ou sans boîte, l'organisation de l'AO est inconnue : jamais exposé sous une autre.
    if (!email || !source) { anomalies.push(`organisation_inconnue:${offer.$id}`); return }
    const detail = details.get(offer.$id)
    const more = extra.get(offer.$id)
    try {
      documents.push(buildAoRagDocument({
        offer,
        email,
        details: detail ? { engagement: detail.engagement, technologies: detail.technologies, channel: detail.channel, sourceUrl: detail.sourceUrl } : null,
        criteria: more?.criteria ?? null,
        organisationId: source.tenantId,
        senderNames: [email.fromName, parseSender(email.origin)?.name ?? '', detail?.contact?.name ?? ''].filter(Boolean),
        updatedAt: latest(row.$updatedAt, email.updatedAt, more?.updatedAt ?? ''),
      }, urls))
    } catch (err) {
      throw new Error(`document de l'AO ${offer.$id} : ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  })
  assertFewAnomalies(rows.length, anomalies, 'AO')
  return { documents, nextId: rows.length === limit ? rows[rows.length - 1].$id : null, anomalies }
}

/**
 * Offres publiques (actives, non expirées), ce que la page /jobs montre : ni critères de matching ni champs internes
 * (recruteur, compteurs). Une offre active expirée est écartée sans être une anomalie.
 */
export async function loadJobRagPage(params: OfferPageParams, now = new Date()): Promise<OfferRagPage<JobRagDocument>> {
  const { documents, nextId } = await readMatchingPage(id => readJobBatch(id, params.limit, now), params)
  return { documents, nextCursor: nextId }
}

async function readJobBatch(cursor: string | null, limit: number, now: Date): Promise<RagBatch<JobRagDocument>> {
  const rows = await listRagPage(COLLECTIONS.JOBS, [
    Query.equal('isActive', true), Query.limit(limit), Query.orderAsc('$id'),
    Query.select(['$id', '$createdAt', '$updatedAt', 'tenantId', 'title', 'description', 'skills', 'location', 'isActive', 'contractType', 'remote', 'salary', 'companyName', 'expiresAt']),
  ], cursor)
  const urls = siteUrls()
  const documents = rows
    .filter(r => isPublicJob({ isActive: r.isActive === true, expiresAt: str(r.expiresAt) || null }, now))
    .map(r => buildJobRagDocument({
      $id: r.$id,
      tenantId: str(r.tenantId),
      title: str(r.title),
      description: str(r.description),
      skills: Array.isArray(r.skills) ? r.skills.filter((x): x is string => typeof x === 'string') : [],
      location: str(r.location),
      contractType: str(r.contractType) || undefined,
      remote: str(r.remote) || undefined,
      salary: typeof r.salary === 'number' ? r.salary : undefined,
      companyName: str(r.companyName) || undefined,
      createdAt: r.$createdAt,
      updatedAt: r.$updatedAt,
      expiresAt: str(r.expiresAt) || undefined,
    }, urls))
  return { documents, nextId: rows.length === limit ? rows[rows.length - 1].$id : null }
}
