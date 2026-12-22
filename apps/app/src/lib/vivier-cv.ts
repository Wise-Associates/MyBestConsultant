import type { CvExperience, CvEducation, CvLanguage, CvProfile } from '@/lib/cv-profile-extract'
import { parseOfferScores, type OfferScore } from '@/lib/vivier-matching'
import { parseProfileStatus, type ProfileStatus } from '@/lib/vivier-profile-queue'

// CV d'un vivier tel que le voit la page (carte, fiche) : lu dans un document vivier_cvs. Partagé par les actions des
// viviers et par la lecture paginée de la page (vivier-page-store.ts).

export interface VivierCv {
  $id: string
  /** null : vivier général (CV importé sans choisir d'offre, comparé aux offres ouvertes de l'organisation). */
  jobId: string | null
  recruiterId: string
  cvFileId: string
  fileName: string
  candidateName: string
  candidateEmail: string
  candidatePhone: string
  /** Intitulé le plus récent trouvé sur le CV (dernière expérience). */
  title: string
  skills: string[]
  experienceSummary: string
  experiences: CvExperience[]
  education: CvEducation[]
  languages: CvLanguage[]
  yearsOfExperience: number | null
  /** Score du Matching IA par rapport à l'offre (null tant qu'il n'est pas calculé). */
  matchScore: number | null
  matchReason: string
  /** Vivier général : scores du CV pour les offres déjà comparées ([] pour le vivier d'une offre). */
  offerScores: OfferScore[]
  /** false = le profil n'a pas pu être créé à partir du CV (fichier illisible, IA indisponible) : bouton « Analyser à nouveau ». */
  profileReady: boolean
  /** File de création des profils (ADR 0067) : en file, en cours, échec ; null hors de la file. */
  profileStatus: ProfileStatus | null
  createdAt: string
}

// Nom d'affichage de secours : le nom du fichier sans extension (« CV_Jean_Dupont.pdf » → « CV Jean Dupont »).
const nameFromFile = (fileName: string) => fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()

export function docToVivierCv(d: Record<string, unknown> & { $id: string; $createdAt: string }): VivierCv {
  let profile: Partial<CvProfile> = {}
  try { profile = d.cvProfileJson ? JSON.parse(d.cvProfileJson as string) : {} } catch { /* profil illisible : traité comme absent */ }
  const name = ((d.candidateName as string) || profile.candidateName || '').trim()
  const skills = profile.skills ?? []
  return {
    $id: d.$id,
    jobId: (d.jobId as string | null) ?? null,
    recruiterId: d.recruiterId as string,
    cvFileId: d.cvFileId as string,
    fileName: (d.fileName as string) ?? '',
    candidateName: name || nameFromFile((d.fileName as string) ?? ''),
    candidateEmail: ((d.candidateEmail as string) || profile.candidateEmail) ?? '',
    candidatePhone: ((d.candidatePhone as string) || profile.candidatePhone) ?? '',
    title: profile.experiences?.[0]?.title ?? '',
    skills,
    experienceSummary: profile.experienceSummary ?? '',
    experiences: profile.experiences ?? [],
    education: profile.education ?? [],
    languages: profile.languages ?? [],
    yearsOfExperience: profile.yearsOfExperience ?? null,
    matchScore: typeof d.matchScore === 'number' ? d.matchScore : null,
    matchReason: (d.matchReason as string) ?? '',
    offerScores: parseOfferScores(d.offerMatchesJson as string | null),
    profileReady: !!(name || skills.length || profile.experienceSummary),
    profileStatus: parseProfileStatus(d.profileStatus),
    createdAt: d.$createdAt,
  }
}

