import 'server-only'
import { AppwriteException, Query } from 'node-appwrite'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { DB_ID, COLLECTIONS } from '@mbc/core/appwrite/config'
import { listAllDocuments } from '@mbc/core/appwrite/list-all'
import { deleteClassification } from '@/lib/appwrite/cv-classifications'
import { deleteJudgementsOfCandidate } from '@/lib/criteria-judgements-store'
import { deleteEvidenceOfCandidates, isScoreEvidenceConfigured } from '@/lib/score-evidence-store'
import { deleteSavedSearchesOf } from '@/lib/saved-searches-store'
import { deleteJobMatchesOfCandidate } from '@/lib/ai-matches-store'
import { deleteAlertsAboutCandidate } from '@/lib/recruiter-alerts-store'
import { deleteAssistantTurnsForUser, isAssistantStorageConfigured } from '@/lib/assistant/host'
import { deleteMbcSearchesForUser } from '@/lib/mbc-search/history-store'
import { deleteSavedPeopleForUser } from '@/lib/mbc-search/saved-store'
import { deleteVivierCopiesOfCandidate } from '@/lib/candidate-vivier-store'
import { deleteWeightsOfUser } from '@/lib/scoring-weights-store'
import { deleteEmailSender } from '@/lib/ao/email-sender'
import { cvExportErrorName, deleteCvExportsForCandidate, isCvExportStorageConfigured, isCvExportStorageMissing } from '@/lib/cv-export/store'
import { adminUserIdsOf, withRole } from '@/lib/team-roles'

// Suppression d'un compte et de ses données (déplacée de src/app/admin/users/actions.ts pour servir aussi à la
// suppression d'une organisation, ADR 0073). Les garde-fous (deletion-guards.ts) sont vérifiés par l'appelant.
// Règle : ce qui doit partir avec le compte (RGPD) est supprimé AVANT lui — un échec le garde, l'admin recommence ;
// un second passage après lui couvre ce qu'une opération en cours a pu écrire entre-temps.

/** Extraits du CV du candidat derrière ses scores (ADR 0085) : base candidats, et ses candidatures. */
async function deleteEvidenceOfAccount(profileId: string): Promise<void> {
  if (!isScoreEvidenceConfigured()) return
  const applications = await listAllDocuments(createAdminClient().databases, DB_ID, COLLECTIONS.APPLICATIONS, [
    Query.equal('candidateId', profileId), Query.select(['$id']),
  ])
  await deleteEvidenceOfCandidates([`p:${profileId}`, ...applications.map(a => `a:${a.$id}`)])
}

/**
 * Supprime le compte `authId`, sa fiche `profileId` et les données qui en dépendent. `tenantId` : organisation de la
 * fiche, dont la liste des administrateurs est nettoyée. Erreur rendue (rien de supprimé du compte) si une étape
 * d'avant la suppression du compte échoue. `leftovers` : ce qui n'a pas pu être supprimé après le compte (noms des
 * stockages, à supprimer à la main d'après les journaux du serveur) — la suppression n'est alors pas « terminée ».
 * Pas encore couverts (ADR 0073, phase 3) : fichier du CV du candidat, candidatures, profils créés par un chasseur.
 */
export async function deleteAccountCascade(authId: string, profileId: string | null, tenantId: string): Promise<{ error?: string; leftovers: string[] }> {
  const { users, databases } = createAdminClient()
  const leftovers: string[] = []
  // Conversations avec l'assistant IA (RGPD), avant le compte : si leur suppression échoue, le compte n'est pas
  // supprimé et l'admin peut recommencer.
  if (isAssistantStorageConfigured()) {
    try {
      await deleteAssistantTurnsForUser(authId)
    } catch (e) {
      console.error('[assistant] suppression des conversations en échec', e instanceof Error ? e.message : String(e))
      return { leftovers, error: 'Compte non supprimé : la suppression de ses conversations avec l’assistant IA a échoué. Réessayez.' }
    }
  }
  // Historique des recherches MBC Search d'un recruteur (RGPD), même règle : avant le compte.
  try {
    await deleteMbcSearchesForUser(authId)
  } catch (e) {
    console.error('[mbc-search] suppression de l\'historique en échec', e instanceof Error ? e.message : String(e))
    return { leftovers, error: 'Compte non supprimé : la suppression de son historique de recherches MBC Search a échoué. Réessayez.' }
  }
  // Personnes enregistrées dans MBC Search (profils de tiers gardés sans limite de durée : RGPD), même règle.
  try {
    await deleteSavedPeopleForUser(authId)
  } catch (e) {
    console.error('[mbc-search] suppression des personnes enregistrées en échec', e instanceof Error ? e.message : String(e))
    return { leftovers, error: 'Compte non supprimé : la suppression de ses personnes enregistrées dans MBC Search a échoué. Réessayez.' }
  }
  await deleteWeightsOfUser(authId) // poids du matching par offre (ne lève jamais)
  // Boîte d'envoi des e-mails aux clients des AO (mot de passe chiffré de sa messagerie), même règle : avant le compte.
  try {
    await deleteEmailSender(authId)
  } catch (e) {
    console.error('[ao-email] suppression de la boîte d’envoi en échec', e instanceof Error ? e.message : String(e))
    return { leftovers, error: 'Compte non supprimé : la suppression de sa boîte d’envoi (e-mails aux clients des AO) a échoué. Réessayez.' }
  }
  // Recherches enregistrées de la CV Thèque (ADR 0045), même règle : avant le compte.
  if (profileId) {
    try {
      await deleteSavedSearchesOf(profileId)
    } catch (e) {
      console.error('[recherches] suppression des recherches enregistrées en échec', e instanceof Error ? e.message : String(e))
      return { leftovers, error: 'Compte non supprimé : la suppression de ses recherches enregistrées a échoué. Réessayez.' }
    }
    // Correspondances d'un candidat avec les offres (job_matches : citent son CV ; ADR 0047) et alertes des recruteurs
    // qui le concernent (recruiter_alerts : son identifiant et son score), même règle.
    try {
      await deleteJobMatchesOfCandidate(profileId)
      await deleteAlertsAboutCandidate(profileId)
    } catch (e) {
      console.error('[correspondances IA] suppression des correspondances en échec', e instanceof Error ? e.message : String(e))
      return { leftovers, error: 'Compte non supprimé : la suppression de ses correspondances avec les offres ou des alertes qui le concernent a échoué. Réessayez.' }
    }
  }
  // Extraits de son CV gardés avec ses scores (ADR 0085), même règle.
  if (profileId) {
    try {
      await deleteEvidenceOfAccount(profileId)
    } catch (e) {
      console.error('[passages] suppression des extraits du CV du candidat en échec', profileId, e instanceof Error ? e.message : String(e))
      return { leftovers, error: 'Compte non supprimé : la suppression des extraits de son CV gardés avec ses scores a échoué. Réessayez.' }
    }
  }
  // Copies de son CV mises dans les viviers des organisations après un échec dans leur funnel (ADR 0077), même règle.
  if (profileId) {
    try {
      await deleteVivierCopiesOfCandidate(profileId)
    } catch (e) {
      console.error('[vivier] suppression des copies du CV du candidat en échec', profileId, e instanceof Error ? e.message : String(e))
      return { leftovers, error: 'Compte non supprimé : la suppression de son CV dans les viviers a échoué. Réessayez.' }
    }
  }
  // CV au format ESN enregistrés pour ce candidat (RGPD), même règle : avant le compte.
  const hasCvExports = isCvExportStorageConfigured()
  if (profileId && hasCvExports) {
    try {
      await deleteCvExportsForCandidate(profileId)
    } catch (e) {
      console.error('[cv-export] suppression des exports en échec', profileId, cvExportErrorName(e))
      return {
        leftovers,
        error: isCvExportStorageMissing(e)
          ? 'Compte non supprimé : stockage des CV format cabinet introuvable. Vérifiez APPWRITE_COLLECTION_CV_EXPORTS et APPWRITE_STORAGE_CV_EXPORTS (npm run cv-export:setup).'
          : 'Compte non supprimé : la suppression de ses CV format cabinet a échoué. Réessayez.',
      }
    }
  }
  // Retiré des administrateurs de son organisation (tenants.adminUserIds), avant le compte, même règle.
  if (tenantId) {
    try {
      const tenant = await databases.getDocument(DB_ID, COLLECTIONS.TENANTS, tenantId)
      const admins = adminUserIdsOf(tenant)
      if (admins?.includes(authId)) await databases.updateDocument(DB_ID, COLLECTIONS.TENANTS, tenantId, { adminUserIds: withRole(admins, authId, 'member') })
    } catch (e) {
      if (!(e instanceof AppwriteException && e.code === 404)) {
        console.error('[comptes] retrait des administrateurs de l\'organisation en échec', tenantId, e instanceof Error ? e.message : String(e))
        return { leftovers, error: 'Compte non supprimé : son retrait des administrateurs de l’organisation a échoué. Réessayez.' }
      }
    }
  }
  // Compte déjà supprimé (reprise d'une suppression interrompue après lui) : on continue le nettoyage.
  await users.delete(authId).catch((e: unknown) => { if (!(e instanceof AppwriteException && e.code === 404)) throw e })
  // Second passage, sessions désormais révoquées : un message envoyé pendant la suppression a pu être enregistré.
  // Un échec ici est journalisé : la purge quotidienne supprimera ce reste après 30 jours, mais 12 mois seulement dans une
  // discussion enregistrée (ADR 0088) ; à supprimer alors à la main (documents assistant_turns de ce compte).
  if (isAssistantStorageConfigured()) {
    await deleteAssistantTurnsForUser(authId).catch(e => { leftovers.push('assistant'); console.error('[assistant] second passage de suppression en échec, à supprimer à la main', e instanceof Error ? e.message : String(e)) })
  }
  // Même raison pour une personne enregistrée dans MBC Search pendant la suppression (gardée sans limite de durée :
  // un échec ici laisse des documents mbc_saved_people de ce compte, à supprimer à la main).
  // Même raison pour une boîte d'envoi enregistrée pendant la suppression (document ao_email_senders de ce compte, à supprimer à la main).
  await deleteEmailSender(authId).catch(e => { leftovers.push('ao_email_senders'); console.error('[ao-email] second passage de suppression en échec, à supprimer à la main', e instanceof Error ? e.message : String(e)) })
  await deleteSavedPeopleForUser(authId).catch(e => { leftovers.push('mbc_saved_people'); console.error('[mbc-search] second passage de suppression des personnes enregistrées en échec, à supprimer à la main', e instanceof Error ? e.message : String(e)) })
  // Même raison pour une recherche enregistrée pendant la suppression (un échec laisse des documents saved_searches de ce
  // profil, à supprimer à la main ; sans auteur, elle n'envoie plus rien).
  if (profileId) {
    await deleteSavedSearchesOf(profileId).catch(e => { leftovers.push('saved_searches'); console.error('[recherches] second passage de suppression en échec, à supprimer à la main', e instanceof Error ? e.message : String(e)) })
  }
  if (profileId) {
    try {
      await databases.deleteDocument(DB_ID, COLLECTIONS.USERS, profileId)
    } catch (e) {
      // Fiche déjà supprimée : rien à faire. Autre erreur : le compte est déjà supprimé, on continue le nettoyage.
      if (!(e instanceof AppwriteException && e.code === 404)) {
        leftovers.push('fiche')
        console.error('[comptes] fiche non supprimée, à supprimer à la main', profileId, e instanceof Error ? e.message : String(e))
      }
    }
    await deleteClassification('candidate', profileId) // classification du CV (ADR 0044) ; ne lève jamais
    await deleteJudgementsOfCandidate(`p:${profileId}`) // jugements sur des critères propres (ADR 0061) ; ne lève jamais
    // Second passage après la fiche : une analyse du candidat en cours (correspondances IA, ADR 0047) relit la fiche
    // après ses écritures et retire ses associations si elle a disparu ; ce passage couvre ce qu'elle a pu écrire avant.
    await deleteJobMatchesOfCandidate(profileId).catch(e => { leftovers.push('job_matches'); console.error('[correspondances IA] second passage de suppression en échec, lignes job_matches de ce candidat à supprimer à la main', e instanceof Error ? e.message : String(e)) })
    await deleteEvidenceOfAccount(profileId).catch(e => { leftovers.push('score_evidence'); console.error('[passages] second passage de suppression en échec, extraits du CV de ce candidat (score_evidence) à supprimer à la main', profileId, e instanceof Error ? e.message : String(e)) })
    await deleteAlertsAboutCandidate(profileId).catch(e => { leftovers.push('recruiter_alerts'); console.error('[alertes] second passage de suppression en échec, alertes de ce candidat à supprimer à la main', e instanceof Error ? e.message : String(e)) })
    await deleteVivierCopiesOfCandidate(profileId).catch(e => { leftovers.push('vivier_cvs'); console.error('[vivier] second passage de suppression en échec, fichiers « candidat-<profileId> » du bucket et leurs CV à supprimer à la main', profileId, e instanceof Error ? e.message : String(e)) })
    // Second passage : un export terminé pendant la suppression a pu être enregistré entre-temps (saveCvExports
    // revérifie l'existence du candidat après avoir écrit). Un échec ici est journalisé : fichiers
    // « <profileId>_*.docx » du bucket et documents de ce candidat dans cv_exports, à supprimer à la main.
    if (hasCvExports) {
      await deleteCvExportsForCandidate(profileId).catch(e => { leftovers.push('cv_exports'); console.error('[cv-export] second passage de suppression en échec, à supprimer à la main', profileId, cvExportErrorName(e)) })
    }
  }
  return { leftovers }
}
