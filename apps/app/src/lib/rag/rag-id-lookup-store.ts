import 'server-only'
import { AppwriteException, Query } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'
import { matchRagIds } from './rag-id-lookup'

// Lecture Appwrite de la recherche d'identifiants RAG (règles : rag-id-lookup.ts). Aucune table de correspondance
// enregistrée : il faudrait un attribut de plus sur cv_classifications, et une copie de plus à tenir à jour. Les
// classifications sont relues par pages de 100, identifiants seuls, et la lecture s'arrête dès que tous les identifiants
// demandés sont trouvés (quelques centaines à quelques milliers de calculs HMAC : négligeable).

const PAGE = 100

export interface RagIdMatch {
  ragId: string
  source: 'candidat' | 'chasseur' | 'vivier'
  firstName: string
  lastName: string
  /** Organisation du CV du vivier (nom, sinon identifiant) ; vide pour la base candidats. */
  organisation: string
  /** Fiche de l'organisation dans l'admin ; null pour la plateforme et la base candidats. */
  organisationHref: string | null
  /** Fichier du CV (route servie à l'admin) ; null s'il n'y en a pas. */
  cvHref: string | null
}

export type RagIdResult = RagIdMatch | { ragId: string; notFound: true }

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Classification de chaque identifiant RAG demandé ; un identifiant absent n'a pas de classification (CV supprimé, autre clé). */
async function classificationsOf(ids: readonly string[], secret: string): Promise<Map<string, string>> {
  const { databases } = createAdminClient()
  const wanted = new Set(ids)
  const found = new Map<string, string>()
  let cursor: string | null = null
  for (;;) {
    const queries = [Query.select(['$id']), Query.orderAsc('$id'), Query.limit(PAGE)]
    if (cursor) queries.push(Query.cursorAfter(cursor))
    const page = await databases.listDocuments(DB_ID, COLLECTIONS.CV_CLASSIFICATIONS, queries)
    matchRagIds(page.documents.map(d => d.$id), wanted, secret, found)
    if (found.size === wanted.size || page.documents.length < PAGE) return found
    cursor = page.documents[page.documents.length - 1].$id
  }
}

async function getOrNull(collection: string, id: string, fields: string[]) {
  try {
    return await createAdminClient().databases.getDocument(DB_ID, collection, id, [Query.select(fields)])
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 404) return null
    throw err
  }
}

async function describe(ragId: string, classificationId: string): Promise<RagIdResult> {
  const cl = await getOrNull(COLLECTIONS.CV_CLASSIFICATIONS, classificationId, ['$id', 'kind', 'sourceId'])
  const sourceId = text(cl?.sourceId)
  if (!cl || !sourceId) return { ragId, notFound: true }

  if (cl.kind === 'vivier') {
    const cv = await getOrNull(COLLECTIONS.VIVIER_CVS, sourceId, ['$id', 'candidateName', 'tenantId'])
    if (!cv) return { ragId, notFound: true }
    const tenantId = text(cv.tenantId)
    const tenant = tenantId && tenantId !== PLATFORM_TENANT_ID ? await getOrNull(COLLECTIONS.TENANTS, tenantId, ['$id', 'name']) : null
    // Nom complet saisi d'un bloc dans le vivier : tout en « prénom », comme le CV l'écrit.
    return {
      ragId, source: 'vivier', firstName: text(cv.candidateName), lastName: '',
      organisation: tenantId === PLATFORM_TENANT_ID ? 'Plateforme' : text(tenant?.name) || tenantId,
      organisationHref: tenantId && tenantId !== PLATFORM_TENANT_ID ? `/admin/tenants/${encodeURIComponent(tenantId)}` : null,
      // Le CV d'un vivier n'est servi qu'aux recruteurs de son organisation (/api/vivier-cv) : pas de lien ici.
      cvHref: null,
    }
  }

  const user = await getOrNull(COLLECTIONS.USERS, sourceId, ['$id', 'firstName', 'lastName', 'cvFileId', 'hunterUserId'])
  if (!user) return { ragId, notFound: true }
  const cvFileId = text(user.cvFileId)
  return {
    ragId, source: text(user.hunterUserId) ? 'chasseur' : 'candidat',
    firstName: text(user.firstName), lastName: text(user.lastName), organisation: '', organisationHref: null,
    cvHref: cvFileId ? `/api/cv/${encodeURIComponent(cvFileId)}` : null,
  }
}

/** CV de chaque identifiant, dans l'ordre demandé. Lève si Appwrite est illisible (l'appelant affiche l'erreur). */
export async function lookupRagIds(ids: readonly string[], secret: string): Promise<RagIdResult[]> {
  const found = await classificationsOf(ids, secret)
  return Promise.all(ids.map(id => {
    const classificationId = found.get(id)
    return classificationId ? describe(id, classificationId) : { ragId: id, notFound: true as const }
  }))
}
