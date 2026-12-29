import 'server-only'
import { Query, type Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { COLLECTIONS, DB_ID } from '@mbc/core/appwrite/config'
import { listAllByValues } from '@mbc/core/appwrite/list-all'
import { siteUrls } from '@mbc/core/site-zone'
import type { AnswerCard } from '@/assistant/core/types'
import { classificationId, isCvClassificationsConfigured } from '@/lib/appwrite/cv-classifications'
import { classificationSourceKey, type CvClassification } from '@/lib/cv-classification'
import { readClassification } from '@/lib/rag/cv-rag'
import { citedCvs, cvCard, cvKey, type CvCardSource, type CvRef } from './cv-cards'

// Lecture des fiches des CV cités (règles : cv-cards.ts), à chaque affichage d'une réponse : un CV supprimé, un candidat qui
// refuse désormais d'être contacté ou un recruteur qui a changé d'organisation n'ont plus de fiche.

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Classification du CV actuel ; null si elle manque, est illisible ou décrit un fichier remplacé depuis. */
function currentClassification(row: Models.Document | undefined, fileId: string): CvClassification | null {
  return row && row.sourceKey === classificationSourceKey(fileId) ? readClassification(row.data) : null
}

async function loadCvs(refs: CvRef[], tenantId: string): Promise<Map<string, CvCardSource>> {
  const { databases } = createAdminClient()
  const idsOf = (kind: CvRef['kind']) => refs.filter(ref => ref.kind === kind).map(ref => ref.id)
  const [users, vivierCvs, rows] = await Promise.all([
    listAllByValues(databases, DB_ID, COLLECTIONS.USERS, '$id', idsOf('candidate'), [
      Query.select(['$id', 'role', 'optedOutOfOutreach', 'cvFileId', 'firstName', 'lastName']),
    ]),
    // L'organisation est aussi revérifiée par cvFileHref ; ici, un CV d'une autre n'est même pas lu.
    listAllByValues(databases, DB_ID, COLLECTIONS.VIVIER_CVS, '$id', tenantId ? idsOf('vivier') : [], [
      Query.equal('tenantId', tenantId), Query.select(['$id', 'tenantId', 'cvFileId', 'candidateName', 'fileName']),
    ]),
    isCvClassificationsConfigured()
      ? listAllByValues(databases, DB_ID, COLLECTIONS.CV_CLASSIFICATIONS, '$id', refs.map(ref => classificationId(ref.kind, ref.id)), [
        Query.select(['$id', 'sourceKey', 'data']),
      ])
      : [],
  ])
  const rowById = new Map(rows.map(row => [row.$id, row]))
  const classification = (kind: CvRef['kind'], id: string, fileId: string) => currentClassification(rowById.get(classificationId(kind, id)), fileId)

  const cvs = new Map<string, CvCardSource>()
  for (const user of users) {
    const fileId = str(user.cvFileId)
    cvs.set(cvKey({ kind: 'candidate', id: user.$id }), {
      link: { kind: 'candidate', role: str(user.role), optedOut: user.optedOutOfOutreach === true, fileId },
      name: `${str(user.firstName)} ${str(user.lastName)}`.trim(),
      classification: classification('candidate', user.$id, fileId),
    })
  }
  for (const cv of vivierCvs) {
    const fileId = str(cv.cvFileId)
    cvs.set(cvKey({ kind: 'vivier', id: cv.$id }), {
      link: { kind: 'vivier', tenantId: str(cv.tenantId), fileId },
      // Comme la fiche du CV : le nom du fichier tant que le profil n'est pas extrait.
      name: str(cv.candidateName) || str(cv.fileName),
      classification: classification('vivier', cv.$id, fileId),
    })
  }
  return cvs
}

/** Fiches des CV cités par chaque réponse, dans le même ordre ; réservées aux recruteurs. Lève si Appwrite est illisible. */
export async function loadCvCards(viewer: { role: string; tenantId?: string }, answers: string[]): Promise<AnswerCard[][]> {
  const urls = siteUrls()
  const cited = viewer.role === 'recruiter' ? citedCvs(answers, urls) : answers.map(() => [])
  const refs = cited.flat()
  if (refs.length === 0) return cited.map(() => [])
  const cvs = await loadCvs(refs, viewer.tenantId ?? '')
  return cited.map(answerRefs => answerRefs.flatMap(ref => {
    const cv = cvs.get(cvKey(ref))
    const card = cv && cvCard(ref, cv, viewer, urls)
    return card ? [card] : []
  }))
}
