import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { PLATFORM_TENANT_ID } from '@/lib/ao/tenancy'

// Lecture Appwrite de la recherche d'identifiants RAG (règles : rag-id-lookup.ts) : chaque identifiant est cherché parmi
// les profils (`users`) et les CV des viviers (`vivier_cvs`).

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

function describeVivierCv(cv: Models.Document, tenantNames: Map<string, string>): RagIdMatch {
  const tenantId = text(cv.tenantId)
  const isClient = tenantId !== '' && tenantId !== PLATFORM_TENANT_ID
  // Nom complet saisi d'un bloc dans le vivier : tout en « prénom », comme le CV l'écrit.
  return {
    ragId: cv.$id, source: 'vivier', firstName: text(cv.candidateName), lastName: '',
    organisation: tenantId === PLATFORM_TENANT_ID ? 'Plateforme' : tenantNames.get(tenantId) || tenantId,
    organisationHref: isClient ? `/admin/tenants/${encodeURIComponent(tenantId)}` : null,
    // Le CV d'un vivier n'est servi qu'aux recruteurs de son organisation (/api/vivier-cv) : pas de lien ici.
    cvHref: null,
  }
}

function describeProfile(user: Models.Document): RagIdMatch {
  const cvFileId = text(user.cvFileId)
  return {
    ragId: user.$id, source: text(user.hunterUserId) ? 'chasseur' : 'candidat',
    firstName: text(user.firstName), lastName: text(user.lastName), organisation: '', organisationHref: null,
    cvHref: cvFileId ? `/api/cv/${encodeURIComponent(cvFileId)}` : null,
  }
}

/** CV de chaque identifiant, dans l'ordre demandé. Lève si Appwrite est illisible (l'appelant affiche l'erreur). */
export async function lookupRagIds(ids: readonly string[]): Promise<RagIdResult[]> {
  const { databases } = createAdminClient()
  const [users, vivierCvs] = await Promise.all([
    listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', [...ids], [
      Query.select(['$id', 'role', 'firstName', 'lastName', 'cvFileId', 'hunterUserId']),
    ]),
    listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', [...ids], [Query.select(['$id', 'candidateName', 'tenantId'])]),
  ])
  const tenantIds = vivierCvs.map(cv => text(cv.tenantId)).filter(id => id && id !== PLATFORM_TENANT_ID)
  const tenants = tenantIds.length
    ? await listAllByValues(databases, DB_ID, COLLECTIONS.TENANTS, '$id', tenantIds, [Query.select(['$id', 'name'])]) : []
  const tenantNames = new Map(tenants.map(t => [t.$id, text(t.name)]))
  // Un compte de recruteur ou d'admin n'est pas un CV : introuvable.
  const profiles = users.filter(u => u.role === 'candidate' || text(u.hunterUserId))
  const byId = new Map<string, RagIdMatch>([
    ...profiles.map(u => [u.$id, describeProfile(u)] as const),
    ...vivierCvs.map(cv => [cv.$id, describeVivierCv(cv, tenantNames)] as const),
  ])
  return ids.map(id => byId.get(id) ?? { ragId: id, notFound: true as const })
}
