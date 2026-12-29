import 'server-only'
import { after } from 'next/server'
import type { Models } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS, BUCKETS } from '@mbc/core/appwrite/config'
import { getOpenJobsOfTenant } from '@mbc/core/appwrite/jobs'
import { signalMatching } from '@mbc/core/matching-signal'
import { assertVivierOfferMatchesReady, saveVivierOfferScores } from '@/lib/appwrite/vivier-offer-matches'
import { classifySourceInBackground } from '@/lib/cv-classify'
import type { CvProfile } from '@/lib/cv-profile-extract'
import { saveScoreEvidence } from '@/lib/score-evidence-store'
import { takeVivierMatchingSlot } from '@/lib/vivier-matching-quota'
import { VIVIER_MATCHING_REFUSAL, matchingOffers, offersToCompare, parseOfferScores, type ProfileToScore } from '@/lib/vivier-matching'

// Création du profil d'un CV du vivier, puis Matching IA : lecture du CV par l'IA (identité, compétences, expériences),
// comparaison à l'offre de son vivier ou aux offres ouvertes de l'organisation (vivier général), classification en
// arrière-plan. Appelée par la file des profils (vivier-profile-queue-store.ts, ADR 0067), par « Analyser à nouveau »
// et par l'ajout d'un profil de MBC Search (src/app/recruiter/vivier/actions.ts).

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Extraction du profil : null si le CV n'a pas pu être lu (fichier illisible, IA indisponible), raison journalisée ; le
 * CV reste importé et consultable. `knownEmail` : adresse du compte d'un candidat mis au vivier (ADR 0077), gardée plutôt
 * que celle du CV, absente ou différente : « Ajouter dans le funnel » retrouve la personne par elle.
 */
export async function buildVivierProfile(docId: string, fileId: string, tenantId: string, knownEmail = ''): Promise<CvProfile | null> {
  try {
    const { databases } = createAdminClient()
    const { extractCvProfile } = await import('@/lib/cv-profile-extract')
    const profile = await extractCvProfile(fileId, BUCKETS.VIVIER_CVS, tenantId)
    if (!profile) return null
    await databases.updateDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId, {
      cvProfileJson: JSON.stringify(profile),
      candidateName: profile.candidateName ?? '',
      candidateEmail: knownEmail || (profile.candidateEmail ?? ''),
      candidatePhone: profile.candidatePhone ?? '',
    })
    // « Analyser à nouveau » : le CV est déjà classé, sa classification ne sera pas réenregistrée (ni signalée).
    signalMatching('cvs', docId, 'saved')
    return profile
  } catch (err) {
    console.error('[vivier] profil du CV non créé', docId, errorText(err))
    return null
  }
}

/** Place du quota pour comparer un CV (vivier-matching-quota.ts) ; refus : message de la page du vivier. */
async function matchingSlot(tenantId: string, emailVerified: boolean | null): Promise<string | null> {
  const refused = await takeVivierMatchingSlot(tenantId, emailVerified)
  if (!refused) return null
  if (refused.kind === 'organisation') return VIVIER_MATCHING_REFUSAL.organisation(refused.limit)
  return VIVIER_MATCHING_REFUSAL[refused.kind]
}

/**
 * Vivier général : compare le CV aux offres ouvertes qu'il n'a pas encore rencontrées et enregistre les scores.
 * null : comparé, ou aucune offre nouvelle ; sinon la raison, affichée au recruteur. `emailVerified` : adresse vérifiée
 * du recruteur pour qui la comparaison est faite (celui qui importe, ou qui la demande).
 */
export async function compareVivierCvWithNewOffers(tenantId: string, emailVerified: boolean | null, docId: string, profile: ProfileToScore): Promise<string | null> {
  const { databases } = createAdminClient()
  const [offers, doc] = await Promise.all([getOpenJobsOfTenant(tenantId), databases.getDocument(DB_ID, COLLECTIONS.VIVIER_CVS, docId)])
  const toCompare = offersToCompare(parseOfferScores(doc.offerMatchesJson as string | null), offers)
  if (toCompare.length === 0) return null

  await assertVivierOfferMatchesReady()
  const refusal = await matchingSlot(tenantId, emailVerified)
  if (refusal) return refusal
  // Le texte du CV, comme toute notation (ADR 0029) ; le profil extrait seulement sans texte à lire.
  const { scoreCvAgainstOffers, vivierCvText } = await import('@/lib/matching-core')
  const cvText = await vivierCvText(doc.cvFileId as string | undefined, profile)
  const { scores, evidence, failed } = await scoreCvAgainstOffers(cvText, toCompare.map(j => ({
    $id: j.$id, title: j.title ?? '', skills: j.skills, location: j.location ?? '', description: j.description ?? '',
  })), tenantId)

  // Scores du CV et correspondances lues par le Matching IA des offres (ADR 0026), CV relu juste avant l'écriture.
  const openIds = new Set(offers.map(o => o.$id))
  const merged = await saveVivierOfferScores(tenantId, docId, scores, openIds)
  // Passages du CV (ADR 0085) des seules offres auxquelles il correspond : un import compare chaque CV à 100 offres au plus,
  // et un document par offre écartée multiplierait les écritures pour des scores que presque personne n'ouvre.
  const corresponding = new Set(matchingOffers(scores, openIds).map(s => s.jobId))
  await saveScoreEvidence(evidence.filter(e => corresponding.has(e.jobId)).map(e => ({ ...e, candidate: `v:${docId}`, cvFileId: String(doc.cvFileId ?? '') })))
  if (!failed) return null
  return matchingOffers(merged, openIds).length > 0 ? VIVIER_MATCHING_REFUSAL.partial : VIVIER_MATCHING_REFUSAL.failed
}

/**
 * Matching IA du CV, sans jamais faire échouer la création du profil : sur l'offre de son vivier, ou sur les offres
 * ouvertes (vivier général : raison d'un refus ou d'un échec, le CV restant à comparer par « Synchroniser »).
 */
export async function matchVivierProfile(tenantId: string, emailVerified: boolean | null, jobId: string | null, docId: string, profile: CvProfile): Promise<string | null> {
  if (jobId !== null) {
    const { matchVivierCvAgainstJob } = await import('@/lib/matching-core')
    await matchVivierCvAgainstJob(jobId, docId, profile).catch(err => console.error('[vivier] matching du CV sur son offre en échec', docId, errorText(err)))
    return null
  }
  try {
    return await compareVivierCvWithNewOffers(tenantId, emailVerified, docId, profile)
  } catch (err) {
    console.error('[vivier] comparaison aux offres après l\'analyse du CV en échec', docId, errorText(err))
    return VIVIER_MATCHING_REFUSAL.failed
  }
}

/**
 * Profil d'un CV enregistré : extraction, Matching IA, puis classification (ADR 0044). `ok` : profil créé ; `notice` :
 * raison pour laquelle le CV n'a pas été comparé aux offres. `classify` : « after » depuis une requête (la réponse
 * n'attend pas), « await » depuis la file, qui tourne déjà en arrière-plan (un `after` dans un `after` n'est pas garanti).
 */
export async function createVivierCvProfile(
  doc: Models.Document, emailVerified: boolean | null, classify: 'after' | 'await',
): Promise<{ ok: boolean; notice: string | null }> {
  const tenantId = String(doc.tenantId ?? '')
  const jobId = (doc.jobId as string | null) || null
  const profile = await buildVivierProfile(doc.$id, String(doc.cvFileId ?? ''), tenantId, String(doc.candidateEmail ?? ''))
  if (!profile) return { ok: false, notice: null }
  const notice = await matchVivierProfile(tenantId, emailVerified, jobId, doc.$id, profile)
  if (classify === 'after') after(() => classifySourceInBackground('vivier', doc.$id))
  else await classifySourceInBackground('vivier', doc.$id) // ne lève jamais : un échec est journalisé
  return { ok: true, notice }
}
