import type { Job } from './types'

// Chiffres du tableau de bord recruteur (maquette « Tableau de bord recruteur — proposition », demande du 2026-11-02) :
// indicateurs du haut, tuiles « À traiter » et faits de chaque ligne de « Mes offres ». Règles pures, heure injectée,
// testées dans recruiter-dashboard.test.ts. La page leur passe toutes les offres et candidatures de l'organisation.

const DAY_MS = 86_400_000

/** Une offre en ligne qui expire dans ce nombre de jours ou moins « expire bientôt ». */
export const EXPIRING_SOON_DAYS = 7

/** En ligne ; expirée (encore active, mais sa date est passée : le cron la désactivera) ; archivée (désactivée). */
export type JobState = 'online' | 'expired' | 'archived'

export function jobState(job: Pick<Job, 'isActive' | 'expiresAt'>, now: Date): JobState {
  if (!job.isActive) return 'archived'
  return job.expiresAt && Date.parse(job.expiresAt) < now.getTime() ? 'expired' : 'online'
}

/** Jours restants (arrondis au jour supérieur) d'une offre en ligne qui expire bientôt ; null sinon. */
export function expiresInDays(job: Pick<Job, 'isActive' | 'expiresAt'>, now: Date): number | null {
  if (!job.expiresAt || jobState(job, now) !== 'online') return null
  const days = Math.max(1, Math.ceil((Date.parse(job.expiresAt) - now.getTime()) / DAY_MS))
  return days <= EXPIRING_SOON_DAYS ? days : null
}

/** Candidature telle que le tableau de bord la lit ; `status` déjà rattaché aux étapes du funnel (resolveStatus). */
export interface DashboardApp {
  status: string
  aiScore?: number | null
}

/**
 * Statuts qui comptent : `newStatus` = l'étape où arrive toute candidature (statut « pending » de createApplication,
 * rattaché au funnel) ; une candidature qui y est encore est « nouvelle », à traiter. `acceptedStatus` = embauché.
 * `outStatuses` = sortis du funnel sans être embauchés (refusés, vivier).
 */
export interface StatusKeys { newStatus: string; acceptedStatus: string; outStatuses: string[] }

export interface JobFacts {
  state: JobState
  expiresInDays: number | null
  applications: number
  newApplications: number
  /** Score IA moyen des candidatures notées, arrondi ; null sans aucune note. */
  avgScore: number | null
  /** Dernière diffusion sur les réseaux en échec, pour une offre en ligne (à relancer). */
  diffusionFailed: boolean
}

const average = (scores: number[]) => scores.length ? Math.round(scores.reduce((s, n) => s + n, 0) / scores.length) : null
const scoresOf = (apps: DashboardApp[]) => apps.map(a => a.aiScore).filter((s): s is number => typeof s === 'number')

export function jobFacts(
  job: Pick<Job, 'isActive' | 'expiresAt'>, apps: DashboardApp[], keys: StatusKeys,
  diffusionStatus: string | undefined, now: Date,
): JobFacts {
  const state = jobState(job, now)
  return {
    state,
    expiresInDays: expiresInDays(job, now),
    applications: apps.length,
    newApplications: apps.filter(a => a.status === keys.newStatus).length,
    avgScore: average(scoresOf(apps)),
    diffusionFailed: state === 'online' && diffusionStatus === 'failed',
  }
}

/** Candidature telle que les indicateurs la lisent : celle de la liste, avec son candidat et son envoi au client. */
export interface IndicatorApp extends DashboardApp {
  candidateId: string
  /** Déjà envoyée au client (client-response.ts). */
  sentToClient: boolean
  /** Retenu au bout de ses entretiens (isRetained, candidate-funnel.ts), et pas refusé par le client. */
  retained: boolean
}

export interface DashboardSummary {
  /** Offres en ligne. */
  openJobs: number
  funnel: {
    /** Personnes (une personne candidate à deux offres compte une fois). */
    people: number
    /** Offres en ligne qui ont au moins une personne dans leur funnel. */
    jobs: number
    /** Candidats retenus dont le CV format cabinet est prêt et pas encore envoyés au client ; null : CV non lus. */
    readyAnswers: number | null
  }
  applications: {
    total: number
    /** Embauchés que le client n'a pas refusés, toutes offres confondues, archivées comprises. */
    accepted: number
    /** Offres qui ont au moins une nouvelle candidature. */
    jobsWithNew: number
  }
}

/**
 * Indicateurs du haut (demande du 2026-12-15) : AO ouverts, personnes dans le funnel, réponses prêtes à envoyer et recrues
 * trouvées. Le funnel ne porte que sur les offres en ligne, sans les candidats sortis (embauchés, refusés, vivier). Une
 * réponse est prête pour un candidat retenu, embauchés compris : ses entretiens sont finis, il reste à l'envoyer au client.
 * `cvReady` : candidats dont le CV format cabinet est prêt, en français et en anglais (candidatesWithReadyCv) ; null s'ils n'ont pas pu
 * être lus (aucun chiffre inventé).
 */
export function summarize(
  jobs: Pick<Job, '$id' | 'isActive' | 'expiresAt'>[], appsByJob: Record<string, IndicatorApp[]>, keys: StatusKeys,
  cvReady: ReadonlySet<string> | null, now: Date,
): DashboardSummary {
  const out = new Set([keys.acceptedStatus, ...keys.outStatuses])
  const online = jobs.filter(job => jobState(job, now) === 'online')
  const funnels = online.map(job => (appsByJob[job.$id] ?? []).filter(a => !out.has(a.status)))
  const inFunnel = funnels.flat()
  const retained = online.flatMap(job => appsByJob[job.$id] ?? []).filter(a => a.retained && !keys.outStatuses.includes(a.status))
  const lists = Object.values(appsByJob)
  const apps = lists.flat()
  return {
    openJobs: online.length,
    funnel: {
      people: new Set(inFunnel.map(a => a.candidateId)).size,
      jobs: funnels.filter(list => list.length > 0).length,
      readyAnswers: cvReady && retained.filter(a => !a.sentToClient && cvReady.has(a.candidateId)).length,
    },
    applications: {
      total: apps.length,
      accepted: apps.filter(a => a.status === keys.acceptedStatus && a.retained).length,
      jobsWithNew: lists.filter(list => list.some(a => a.status === keys.newStatus)).length,
    },
  }
}
