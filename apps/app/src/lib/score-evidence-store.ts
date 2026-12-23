import 'server-only'
import { createHash } from 'node:crypto'
import { AppwriteException, Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { listAllByValues, listAllDocuments } from '@mbc/core/appwrite/list-all'
import { mapLimit } from './concurrency'
import { loadJudgements } from './criteria-judgements-store'
import { judgementKey } from './criteria-view'
import { ScoreEvidenceSchema, replacedEvidence, type ScoreEvidence } from './cv-evidence'

// Passages du CV qui expliquent les scores (ADR 0085). Collection `score_evidence`, un document par offre, candidat (clé
// candidateWeightsKey : `p:` base candidats, `v:` CV d'un vivier, `a:` candidature) et notation (`basis` :
// evidenceBasis), d'identifiant déduit des trois : une nouvelle notation remplace les passages de la précédente. Gardés
// aussi longtemps que le score (décision de l'utilisateur du 2026-12-22), donc supprimés avec l'offre, le compte du
// candidat, le CV du vivier et la candidature : tout nouveau chemin de suppression de l'un d'eux les supprime aussi.
// Extraits de CV aux coordonnées masquées. Serveur seulement, aucune permission client ; l'accès est contrôlé par
// l'appelant (matching-access.ts).

export const isScoreEvidenceConfigured = () => !!COLLECTIONS.SCORE_EVIDENCE

/** Écritures et suppressions simultanées. */
const CONCURRENCY = 5

const evidenceDocId = (jobId: string, candidate: string, basis: string) =>
  `se${createHash('sha256').update(`${jobId}:${candidate}:${basis}`).digest('hex').slice(0, 34)}`

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const hasCode = (err: unknown, code: number) => err instanceof AppwriteException && err.code === code

export interface EvidenceEntry {
  jobId: string
  /** Clé candidateWeightsKey. */
  candidate: string
  /** Fichier du CV noté ('' sans fichier) : dit ensuite si le candidat l'a remplacé depuis. */
  cvFileId: string
  evidence: ScoreEvidence
}

/** Entrées dont l'offre ou le candidat n'existe plus. */
async function orphans(entries: EvidenceEntry[]): Promise<EvidenceEntry[]> {
  const { databases } = createAdminClient()
  const read = (collection: string, ids: string[], fields = ['$id']) => listAllByValues(databases, DB_ID, collection, '$id', ids, [Query.select(fields)])
  const idsOf = (prefix: string) => entries.filter(e => e.candidate.startsWith(prefix)).map(e => e.candidate.slice(2))
  const [jobs, vivierCvs, applications] = await Promise.all([
    read(COLLECTIONS.JOBS, entries.map(e => e.jobId)),
    read(COLLECTIONS.VIVIER_CVS, idsOf('v:')),
    read(COLLECTIONS.APPLICATIONS, idsOf('a:'), ['$id', 'candidateId']),
  ])
  // Une candidature reste après la suppression du compte de son candidat (account-deletion.ts) : sa fiche fait foi.
  const people = new Set((await read(COLLECTIONS.USERS, [...idsOf('p:'), ...applications.map(a => String(a.candidateId))])).map(u => u.$id))
  const jobIds = new Set(jobs.map(j => j.$id))
  const candidates = new Set([
    ...[...people].map(id => `p:${id}`), ...vivierCvs.map(v => `v:${v.$id}`),
    ...applications.filter(a => people.has(String(a.candidateId))).map(a => `a:${a.$id}`),
  ])
  return entries.filter(e => !jobIds.has(e.jobId) || !candidates.has(e.candidate))
}

/**
 * Enregistre les passages de notations qui viennent d'être enregistrées. Ne lève jamais : un score reste valable sans ses
 * passages (journalisé ; l'écran dit qu'il n'y en a pas et propose de relancer la notation).
 */
export async function saveScoreEvidence(entries: EvidenceEntry[]): Promise<void> {
  if (!isScoreEvidenceConfigured() || entries.length === 0) return
  const { databases } = createAdminClient()
  let failed = 0
  await mapLimit(entries, CONCURRENCY, async ({ jobId, candidate, cvFileId, evidence }) => {
    const id = evidenceDocId(jobId, candidate, evidence.basis)
    const data = { jobId, candidate, basis: evidence.basis, cvFileId, evidence: JSON.stringify(evidence) }
    try {
      await databases.createDocument(DB_ID, COLLECTIONS.SCORE_EVIDENCE, id, data).catch(err => {
        if (!hasCode(err, 409)) throw err
        return databases.updateDocument(DB_ID, COLLECTIONS.SCORE_EVIDENCE, id, data)
      })
    } catch (err) {
      failed++
      console.error('[passages] passages d’un score non enregistrés', jobId, candidate, message(err))
    }
  })
  if (failed > 0) console.error('[passages] scores sans leurs passages', { échecs: failed, total: entries.length })
  // Offre, compte ou CV supprimé pendant la notation (plusieurs minutes) : ses passages, écrits après sa suppression, ne
  // sont pas gardés (données personnelles).
  try {
    const gone = await orphans(entries)
    await mapLimit(gone, CONCURRENCY, e => deleteWhere([Query.equal('jobId', e.jobId), Query.equal('candidate', e.candidate)]))
  } catch (err) {
    console.error('[passages] offres et candidats non revérifiés après l’enregistrement, passages d’un candidat supprimé peut-être restés', message(err))
  }
}

/** Passages d'un candidat pour une offre et une notation ; null si aucun, ou si l'enregistrement est illisible (journalisé). Une panne est levée. */
export async function loadScoreEvidence(jobId: string, candidate: string, basis: string): Promise<{ evidence: ScoreEvidence; cvFileId: string } | null> {
  if (!isScoreEvidenceConfigured()) return null
  let stored: Models.Document
  try {
    stored = await createAdminClient().databases.getDocument(DB_ID, COLLECTIONS.SCORE_EVIDENCE, evidenceDocId(jobId, candidate, basis))
  } catch (err) {
    // Collection absente (variable définie trop tôt) : une panne, pas un score sans passages.
    if ((err as { type?: string } | null)?.type === 'document_not_found') return null
    throw err
  }
  let json: unknown = null
  try {
    json = JSON.parse(String(stored.evidence))
  } catch {
    // Traité comme un enregistrement au mauvais format, juste en dessous.
  }
  const parsed = ScoreEvidenceSchema.safeParse(json)
  if (!parsed.success) {
    console.error('[passages] passages enregistrés illisibles', jobId, candidate, basis)
    return null
  }
  return { evidence: parsed.data, cvFileId: typeof stored.cvFileId === 'string' ? stored.cvFileId : '' }
}

/** Supprime les documents qui répondent à `queries`. Lève en cas d'échec. */
async function deleteWhere(queries: string[]): Promise<void> {
  const { databases } = createAdminClient()
  const docs = await listAllDocuments(databases, DB_ID, COLLECTIONS.SCORE_EVIDENCE, [...queries, Query.select(['$id'])])
  await mapLimit(docs, CONCURRENCY, d => databases.deleteDocument(DB_ID, COLLECTIONS.SCORE_EVIDENCE, d.$id).catch(err => {
    if (!hasCode(err, 404)) throw err
  }))
}

/**
 * Passages d'une offre, avant sa suppression. Lève en cas d'échec : l'offre est gardée et la suppression se recommence,
 * sinon des extraits de CV resteraient sans rien pour les retrouver.
 */
export async function deleteEvidenceOfJob(jobId: string): Promise<void> {
  if (isScoreEvidenceConfigured()) await deleteWhere([Query.equal('jobId', jobId)])
}

/** Passages de candidats (clés candidateWeightsKey), avant la suppression du compte, du CV ou de la candidature. Lève en cas d'échec. */
export async function deleteEvidenceOfCandidates(candidates: string[]): Promise<void> {
  if (!isScoreEvidenceConfigured()) return
  // 100 valeurs au plus par requête (Appwrite).
  for (let i = 0; i < candidates.length; i += 100) await deleteWhere([Query.equal('candidate', candidates.slice(i, i + 100))])
}

/**
 * Second passage, une fois l'offre, le CV ou la candidature supprimé : une notation en cours a pu enregistrer ses passages
 * pendant le premier, et trouver encore là ce qui allait être supprimé. Ne lève jamais : journalisé.
 */
export async function sweepEvidence(deleted: { jobId: string } | { candidate: string }): Promise<void> {
  if (!isScoreEvidenceConfigured()) return
  const [field, id] = 'jobId' in deleted ? ['jobId', deleted.jobId] : ['candidate', deleted.candidate]
  await deleteWhere([Query.equal(field, id)]).catch(err =>
    console.error('[passages] second passage en échec, extraits de CV à supprimer à la main', field, id, message(err)))
}

/** Scores retirés d'une offre (candidat qui n'est plus à noter, offre fermée) : leurs passages aussi. Ne lève jamais : journalisé. */
export async function dropScoreEvidence(pairs: { jobId: string; candidate: string }[]): Promise<void> {
  if (!isScoreEvidenceConfigured()) return
  await mapLimit(pairs, CONCURRENCY, p => deleteWhere([Query.equal('jobId', p.jobId), Query.equal('candidate', p.candidate)]).catch(err =>
    console.error('[passages] passages d’un score retiré non supprimés', p.jobId, p.candidate, message(err))))
}

/**
 * Candidats renotés après un changement des libellés de l'offre : leurs passages d'avant sont supprimés (replacedEvidence).
 * `current` : notation actuelle de l'offre. Appelé après la renotation, jamais avant : IA indisponible ou candidat pas
 * encore renoté, son score d'avant reste affiché avec ses passages. Ne lève jamais : journalisé.
 */
export async function dropReplacedEvidence(jobId: string, current: string): Promise<void> {
  if (!isScoreEvidenceConfigured()) return
  const { databases } = createAdminClient()
  try {
    const docs = (await listAllDocuments(databases, DB_ID, COLLECTIONS.SCORE_EVIDENCE, [
      Query.equal('jobId', jobId), Query.select(['$id', 'candidate', 'basis']),
    ])).map(d => ({ id: d.$id, candidate: String(d.candidate), basis: String(d.basis) }))
    // Jugements lus après les passages : un jugement est toujours enregistré avant les siens (judgeOnCriteria).
    const judgements = await loadJudgements(jobId, [...new Set(docs.map(d => d.basis))].filter(b => b !== current && b !== 'matching' && b !== 'final'))
    const replaced = replacedEvidence(docs, current, (basis, candidate) => judgements.has(judgementKey(basis, candidate)))
    await mapLimit(replaced, CONCURRENCY, d =>
      databases.deleteDocument(DB_ID, COLLECTIONS.SCORE_EVIDENCE, d.id).catch(err => { if (!hasCode(err, 404)) throw err }))
  } catch (err) {
    console.error('[passages] passages de l’ancienne notation non supprimés', jobId, message(err))
  }
}
