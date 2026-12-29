import 'server-only'
import { createHash } from 'node:crypto'
import { Query } from 'node-appwrite'
import { z } from 'zod'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { revealCutoff } from '@/lib/mbc-search/reveals'
import { clientDocumentIds, directionDocumentId, dossierDocumentId } from '../client-dossier/document-id'
import { DirectionSchema, ResearchSchema, StoredDossierSchema, type CompanyResearch, type StoredDossier } from '../client-dossier/rules'
import type { Dated } from './engine'
import { CompanySchema, LookupSchema, PersonSchema, type ClientCompany, type ClientLookup, type ClientPerson, type KnownPerson } from './rules'

// Fiches des clients d'AO (collection ao_client_profiles, sans permission client, ADR 0080) : la fiche de chaque offre
// (document de même identifiant que l'offre) et, pour ne pas les payer deux fois, les sociétés et personnes déjà trouvées
// par l'organisation. Gardées 90 jours comme les profils révélés (revealCutoff), puis purgées ; toute lecture filtre sur
// l'organisation de la session. À part de mbc_reveals : des contacts de clients ne sont pas des candidats (et mbc_reveals
// sert aussi aux exemples d'affinage).

const codeOf = (err: unknown) => (err as { code?: number }).code
/** Document absent ; une collection absente (404 aussi) est une panne : prise pour « aucune fiche », chaque ouverture paierait de nouveau. */
const isMissingDocument = (err: unknown) => (err as { type?: string }).type === 'document_not_found'

/** Dix caractères au plus (attribut `kind`). */
type Kind = 'lookup' | 'company' | 'person' | 'research' | 'dossier' | 'direction'

/** Identifiant d'une société, de sa recherche web ou d'une personne : organisation + ce qui la désigne (36 caractères). */
const cacheId = (kind: 'company' | 'person' | 'research', tenantId: string, key: string) =>
  kind[0] + createHash('sha256').update(`${tenantId}\n${kind}\n${key}`).digest('hex').slice(0, 35)

async function read<T>(id: string, tenantId: string, kind: Kind, schema: z.ZodType<T>, now: Date): Promise<Dated<T> | null> {
  const { databases } = createAdminClient()
  const doc = await databases.getDocument(DB_ID, COLLECTIONS.AO_CLIENT_PROFILES, id).catch(err => {
    if (isMissingDocument(err)) return null
    throw err
  }) as Record<string, unknown> | null
  if (!doc || doc.tenantId !== tenantId || doc.kind !== kind) return null
  const at = Date.parse(String(doc.fetchedAt))
  // Périmée, pas encore purgée : plus jamais montrée.
  if (!Number.isFinite(at) || at < revealCutoff(now).getTime()) return null
  let raw: unknown = null
  try { raw = JSON.parse(String(doc.dataJson)) } catch { /* illisible : traitée comme absente, journalisée ci-dessous */ }
  const parsed = schema.safeParse(raw)
  if (parsed.success) return { value: parsed.data, fetchedAt: new Date(at) }
  console.warn('[ao-client] donnée enregistrée illisible, ignorée', kind, id)
  return null
}

async function write(id: string, tenantId: string, kind: Kind, value: unknown, fetchedAt: Date): Promise<void> {
  const { databases } = createAdminClient()
  const data = { dataJson: JSON.stringify(value), fetchedAt: fetchedAt.toISOString() }
  try {
    await databases.createDocument(DB_ID, COLLECTIONS.AO_CLIENT_PROFILES, id, { ...data, tenantId, kind })
  } catch (err) {
    if (codeOf(err) !== 409) throw err
    await databases.updateDocument(DB_ID, COLLECTIONS.AO_CLIENT_PROFILES, id, data)
  }
}

export const datedLookup = (tenantId: string, offerId: string, now: Date) => read(offerId, tenantId, 'lookup', LookupSchema, now)
export const storedLookup = async (tenantId: string, offerId: string, now: Date): Promise<ClientLookup | null> =>
  (await datedLookup(tenantId, offerId, now))?.value ?? null
/** `keptSince` : date de la plus ancienne donnée de la fiche, pour qu'aucune ne soit gardée plus de 90 jours. */
export const saveLookup = (tenantId: string, offerId: string, lookup: ClientLookup, keptSince: Date) => write(offerId, tenantId, 'lookup', lookup, keptSince)
const remove = (id: string) =>
  createAdminClient().databases.deleteDocument(DB_ID, COLLECTIONS.AO_CLIENT_PROFILES, id).then(() => {}, err => { if (!isMissingDocument(err)) throw err })
/** Fiche simple et dossier d'une offre supprimée. */
export const deleteLookup = async (offerId: string): Promise<void> => {
  await Promise.all(clientDocumentIds(offerId).map(remove))
}

// Dossier complet (ADR 0089) : ce qui est propre à l'offre, et la recherche web sur chaque société, partagée par ses AO.
// La direction qui a le besoin a son propre document : dans celui du dossier, elle en ferait couper le reste (fitDossier).
export async function storedDossier(tenantId: string, offerId: string, now: Date): Promise<Dated<StoredDossier> | null> {
  const [dossier, direction] = await Promise.all([
    read(dossierDocumentId(offerId), tenantId, 'dossier', StoredDossierSchema, now), read(directionDocumentId(offerId), tenantId, 'direction', DirectionSchema, now),
  ])
  return dossier && { ...dossier, value: { ...dossier.value, direction: direction?.value ?? null } }
}
export async function saveDossier(tenantId: string, offerId: string, dossier: StoredDossier, keptSince: Date): Promise<void> {
  const { direction } = dossier
  await Promise.all([
    write(dossierDocumentId(offerId), tenantId, 'dossier', { ...dossier, direction: null }, keptSince),
    // Sans direction, celle d'une recherche précédente ne doit pas revenir avec ce dossier.
    direction ? write(directionDocumentId(offerId), tenantId, 'direction', direction, keptSince) : remove(directionDocumentId(offerId)),
  ])
}
export const storedResearch = (tenantId: string, query: { domain: string; name: string }, now: Date) =>
  read(cacheId('research', tenantId, companyKey(query)), tenantId, 'research', ResearchSchema, now)
export const saveResearch = (tenantId: string, query: { domain: string; name: string }, research: CompanyResearch, now: Date) =>
  write(cacheId('research', tenantId, companyKey(query)), tenantId, 'research', research, now)

const companyKey = (q: { domain: string; name: string }) => q.domain || `nom:${q.name.trim().toLowerCase()}`
export const storedCompany = (tenantId: string, query: { domain: string; name: string }, now: Date) =>
  read(cacheId('company', tenantId, companyKey(query)), tenantId, 'company', CompanySchema, now)
export const saveCompany = (tenantId: string, query: { domain: string; name: string }, company: ClientCompany, now: Date) =>
  write(cacheId('company', tenantId, companyKey(query)), tenantId, 'company', company, now)

/** Ce qui désigne une personne : son identifiant Apollo (décideur), ou son adresse, sinon son nom et sa société (interlocuteur). */
export const personKey = (p: KnownPerson | string) => (typeof p === 'string' ? `id:${p}` : p.email || `${p.name.toLowerCase()}|${p.domain}`)
export const storedPerson = (tenantId: string, key: string, now: Date) => read(cacheId('person', tenantId, key), tenantId, 'person', PersonSchema, now)
export const savePerson = (tenantId: string, key: string, person: ClientPerson, now: Date) => write(cacheId('person', tenantId, key), tenantId, 'person', person, now)

/** Supprime les fiches, sociétés et personnes plus anciennes que 90 jours, jusqu'à `deadline` (ms). */
export async function purgeClientProfiles(now: Date, deadline: number): Promise<number> {
  if (!COLLECTIONS.AO_CLIENT_PROFILES) return 0
  const { databases } = createAdminClient()
  let deleted = 0
  for (;;) {
    const page = await databases.listDocuments(DB_ID, COLLECTIONS.AO_CLIENT_PROFILES, [
      Query.lessThan('fetchedAt', revealCutoff(now).toISOString()), Query.select(['$id']), Query.limit(100),
    ])
    for (const d of page.documents) {
      await databases.deleteDocument(DB_ID, COLLECTIONS.AO_CLIENT_PROFILES, d.$id).catch(err => { if (!isMissingDocument(err)) throw err })
      deleted++
    }
    if (page.documents.length < 100 || Date.now() > deadline) return deleted
  }
}
