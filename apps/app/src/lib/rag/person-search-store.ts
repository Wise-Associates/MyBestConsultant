import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { siteUrls } from '@mbc/core/site-zone'
import { foundPeople, matchingPeople, nameRank, type FoundPeople, type NamedCv } from './person-search'
import { registeredCandidateIds } from './registered-candidates'

// Lecture des CV par nom (règles : person-search.ts), dans le périmètre de l'API RAG (ragExclusion) : viviers de
// l'organisation, et candidats inscrits par eux-mêmes qui acceptent d'être contactés.

/** Lus au plus dans chaque collection : un bout de nom (« li ») est aussi dans des centaines d'autres (« Julie »). */
const MAX_READ = 500

/** `partial` : d'autres documents répondent, au-delà de MAX_READ ; le nom est à préciser. */
interface NamedCvs { cvs: NamedCv[]; partial: boolean }

async function readNamed(collectionId: string, queries: string[]): Promise<{ docs: Models.Document[]; partial: boolean }> {
  const { documents } = await createAdminClient().databases.listDocuments(DB_ID, collectionId, [...queries, Query.limit(MAX_READ)])
  return { docs: documents, partial: documents.length === MAX_READ }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** CV des viviers de l'organisation, les plus récents d'abord. */
async function vivierCvs(tenantId: string, terms: string[]): Promise<NamedCvs> {
  const { docs, partial } = await readNamed(COLLECTIONS.VIVIER_CVS, [
    Query.equal('tenantId', tenantId), ...terms.map(term => Query.contains('candidateName', term)),
    Query.orderDesc('$createdAt'), Query.select(['$id', 'candidateName', 'candidateEmail', 'cvFileId']),
  ])
  const cvs = docs.map(d => ({ kind: 'vivier' as const, id: d.$id, name: str(d.candidateName), email: str(d.candidateEmail), hasFile: str(d.cvFileId) !== '' }))
  return { cvs, partial }
}

/** Candidats de la base qui ont un CV (fichier ou profil saisi), les plus récents d'abord. */
async function candidates(terms: string[]): Promise<NamedCvs> {
  const { docs, partial } = await readNamed(COLLECTIONS.USERS, [
    Query.equal('role', 'candidate'),
    ...terms.map(term => Query.or([Query.contains('firstName', term), Query.contains('lastName', term)])),
    Query.or([Query.notEqual('cvFileId', ''), Query.isNotNull('cvProfileJson')]),
    Query.orderDesc('$createdAt'), Query.select(['$id', 'userId', 'email', 'firstName', 'lastName', 'optedOutOfOutreach', 'cvFileId']),
  ])
  const nameOf = (d: (typeof docs)[number]) => `${str(d.firstName)} ${str(d.lastName)}`
  const named = docs.filter(d => d.optedOutOfOutreach !== true && nameRank(nameOf(d), terms) !== null)
  // Un profil copié du vivier d'une organisation n'est jamais montré aux autres : son compte n'a pas de mot de passe.
  const registered = await registeredCandidateIds(createAdminClient().users, named)
  const cvs = named.filter(d => registered.has(d.$id))
    .map(d => ({ kind: 'candidate' as const, id: d.$id, name: nameOf(d), email: str(d.email), hasFile: str(d.cvFileId) !== '' }))
  return { cvs, partial }
}

/** CV au nom cherché que tout recruteur de cette organisation peut ouvrir. Lève si Appwrite est illisible. */
export async function findPeople(tenantId: string, terms: string[], limit: number): Promise<FoundPeople> {
  const [fromViviers, fromPool] = await Promise.all([vivierCvs(tenantId, terms), candidates(terms)])
  const found = foundPeople(matchingPeople([...fromViviers.cvs, ...fromPool.cvs], terms), limit, siteUrls())
  return { ...found, more: found.more || fromViviers.partial || fromPool.partial }
}
