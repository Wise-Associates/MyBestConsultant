import { STEP_ORDER, STEP_TYPES, type FunnelStep } from '@mbc/core/candidate-funnel'
import { CLIENT_RESPONSE_LABEL, type ClientSubmission } from '@mbc/core/client-response'
import type { AnonymizationMode } from './cv-export/types'
import { formatDateFr } from '@mbc/core/format-date'
import { PERSON_SOURCE_LABEL, TOP_MATCH_SCORE, type FoundPeople, type PersonSource } from './found-people'
import { RECRUITMENT_STEPS, type RecruitmentProgress, type RecruitmentStepKey } from './recruitment-steps'
import { SOURCING_MIN_SCORE } from './sourcing-rules'

// Rapport final d'un recrutement (ADR 0078) : les cinq étapes en chiffres, de l'annonce au CV. Rien n'est enregistré pour
// lui : tout est relu dans l'offre, ses candidatures et les CV générés. Une donnée absente est dite absente, jamais estimée.
// Règles pures, heure injectée, testées dans recruitment-report.test.ts.

const DAY_MS = 86_400_000
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** « Nadia Benali » → « NB », pour la pastille d'un candidat. */
export const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'

/**
 * Date à laquelle un candidat a été retenu : embauche validée, réponse « Retenu » du client, arrivée dans « Embauchés »
 * (`movedAt`, historique du funnel), sinon son dernier entretien validé. undefined : aucune date enregistrée.
 */
export function retainedAt(steps: FunnelStep[], submission: ClientSubmission | null, movedAt?: string): string | undefined {
  const hired = steps.find(s => s.type === 'hired')?.validatedAt
  const validated = steps.flatMap(s => s.validatedAt ?? []).sort().at(-1)
  return hired ?? (submission?.response === 'retained' ? submission.respondedAt : undefined) ?? movedAt ?? validated
}

/**
 * Arrivée d'une recrue dans « Embauchés », d'après son historique (du plus récent au plus ancien) : sa dernière arrivée, si
 * elle en est sortie entre-temps (KO, puis remise dans le funnel).
 */
export function hiredMoveAt(events: { kind: string; stageSlug: string; $createdAt: string }[], accepted: string): string | undefined {
  const moves = events.filter(e => e.kind === 'stage_change')
  const left = moves.findIndex(e => e.stageSlug !== accepted)
  return (left < 0 ? moves : moves.slice(0, left)).at(-1)?.$createdAt
}

/** CV format cabinet d'un candidat, tel que les pages l'affichent ; dates écrites par le serveur. */
export interface CabinetCv {
  mode: AnonymizationMode
  fr: CabinetCvFile | null
  en: CabinetCvFile | null
}
export interface CabinetCvFile { on: string; stale: 'cv' | 'template' | null }
/** 'gone' : compte du candidat supprimé, ses CV avec lui ; 'off' : versions non enregistrées sur ce site. */
export type CabinetCvState = CabinetCv | null | 'unreadable' | 'gone' | 'off'

export const cvReady = (cv: CabinetCvState): cv is CabinetCv & { fr: CabinetCvFile; en: CabinetCvFile } =>
  cv !== null && typeof cv === 'object' && !!cv.fr && !!cv.en

/** À refaire : le candidat a remplacé son CV, ou le modèle Word a changé depuis. */
export const cvStale = (cv: CabinetCvState) => (cv !== null && typeof cv === 'object' ? cv.fr?.stale ?? cv.en?.stale ?? null : null)

/** « CV en français et en anglais, générés le 10 déc. 2026 (anonymisation standard) » ; ce qui manque est dit. */
export function cvLine(cv: CabinetCvState): string {
  if (cv === 'off') return 'CV format cabinet : versions non enregistrées sur ce site'
  if (cv === 'unreadable') return 'CV format cabinet illisible pour le moment'
  if (cv === 'gone') return 'Compte du candidat supprimé, son CV format cabinet avec lui'
  if (!cv) return 'CV format cabinet pas encore généré'
  const mode = cv.mode === 'standard' ? 'standard' : 'renforcée'
  if (!cvReady(cv)) return `CV format cabinet en ${cv.fr ? 'français' : 'anglais'} seulement (anonymisation ${mode})`
  const when = cv.fr.on === cv.en.on ? `le ${cv.fr.on}` : `le ${cv.fr.on} et le ${cv.en.on}`
  const stale = cvStale(cv)
  return `CV format cabinet en français et en anglais, générés ${when} (anonymisation ${mode})${stale === 'cv' ? ', avant le dernier CV du candidat' : stale === 'template' ? ', dans un ancien modèle' : ''}`
}

export interface ReportCandidate {
  name: string
  score?: number
  retained: boolean
  /** Recrue validée (« Embauchés »). */
  hired: boolean
  /** Sorti du funnel sur un échec : mis au vivier, ou gardé comme candidat. */
  out: 'vivier' | 'candidate' | null
  steps: FunnelStep[]
  retainedAt?: string
  submission: ClientSubmission | null
  cv: CabinetCvState
}

export interface ReportInput {
  publishedAt: string
  /** « En ligne », « Expirée »…, puis la diffusion : textes de « Mon annonce ». */
  offer: string[]
  /** null : matching illisible. */
  people: FoundPeople | null
  candidates: ReportCandidate[]
  progress: RecruitmentProgress
  now: Date
}

export interface RecruitmentReport {
  figures: { label: string; value: string; note: string }[]
  steps: { key: RecruitmentStepKey; title: string; state: 'done' | 'current' | 'todo'; date?: string; facts: string[] }[]
}

const SOURCES: PersonSource[] = ['vivier', 'mbcSearch', 'pool', 'application']
const days = (from: string, to: string) => plural(Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS)), 'jour', 'jours')

export function recruitmentReport({ publishedAt, offer, people, candidates, progress, now }: ReportInput): RecruitmentReport {
  // Recrue d'abord : plusieurs candidats peuvent être retenus, un seul embauché.
  const recruits = candidates.filter(c => c.hired)
  const retained = recruits.length > 0 ? recruits : candidates.filter(c => c.retained)
  const published = formatDateFr(publishedAt)
  const endAt = retained.flatMap(c => c.retainedAt ?? []).sort()[0]
  const end = endAt && formatDateFr(endAt)

  const duration = retained.length === 0 ? { value: days(publishedAt, now.toISOString()), note: `en cours depuis le ${published}` }
    : end ? { value: days(publishedAt, endAt), note: `du ${published} au ${end}` }
      : { value: '—', note: `annonce du ${published}, date de fin non enregistrée` }

  // Entretiens tenus, type par type, échecs compris (l'étape en cours, notée « faite »).
  const held = STEP_ORDER.filter(type => type !== 'hired').flatMap(type => {
    const count = candidates.reduce((n, c) => n + c.steps.filter(s => s.type === type && (s.status === 'validated' || s.status === 'done')).length, 0)
    return count > 0 ? [`${STEP_TYPES[type].label} : ${count}`] : []
  })
  const out = candidates.filter(c => c.out)
  const vivier = out.filter(c => c.out === 'vivier').length
  const several = retained.length > 1

  const facts: Record<RecruitmentStepKey, string[]> = {
    offre: offer,
    trouver: people ? [
      plural(people.total, 'personne trouvée', 'personnes trouvées')
        + (people.total > 0 ? ` (${SOURCES.filter(s => people.bySource[s] > 0).map(s => `${PERSON_SOURCE_LABEL[s]} : ${people.bySource[s]}`).join(' · ')})` : ''),
      `${plural(people.good, 'bon profil', 'bons profils')} (${SOURCING_MIN_SCORE} % de matching ou plus), dont ${people.top} à plus de ${TOP_MATCH_SCORE} %`,
    ] : ['Résultats du matching illisibles pour le moment'],
    analyser: [
      ...(people ? [`${plural(people.scored, 'personne notée', 'personnes notées')} par l’IA${people.bestScore === null ? '' : `, meilleur score ${people.bestScore} %`}`] : []),
      `${plural(candidates.length, 'personne', 'personnes')} dans le funnel, candidatures reçues comprises`,
    ],
    funnel: [
      held.length > 0 ? `Étapes passées : ${held.join(' · ')}` : 'Aucun entretien validé',
      ...(retained.length > 0 ? [`${several ? 'Retenus' : 'Retenu'} : ${retained.map(c => c.name).join(', ')}`] : ['Aucun candidat retenu pour l’instant']),
      ...(out.length > 0 ? [`${out.length} en échec (KO)${vivier > 0 ? `, dont ${vivier} au vivier` : ''}`] : []),
    ],
    cv: retained.length === 0 ? ['Le CV se prépare une fois un candidat retenu'] : retained.flatMap(c => {
      const who = several ? `${c.name} : ` : ''
      const sent = c.submission
      return [
        who + cvLine(c.cv),
        who + (sent ? `Envoyé au client le ${formatDateFr(sent.sentAt)}, réponse : ${CLIENT_RESPONSE_LABEL[sent.response].toLowerCase()}` : 'Pas encore envoyé au client'),
      ]
    }),
  }
  const dates: Partial<Record<RecruitmentStepKey, string>> = { offre: `Publiée le ${published}`, funnel: end && `Retenu le ${end}` }

  const [best] = retained
  return {
    figures: [
      { label: 'Durée', ...duration },
      { label: 'Personnes trouvées', value: people ? String(people.total) : '—', note: people ? `dont ${plural(people.bySource.application, 'candidature reçue', 'candidatures reçues')}` : 'matching illisible' },
      { label: 'Bons profils', value: people ? String(people.good) : '—', note: people ? `dont ${people.top} à plus de ${TOP_MATCH_SCORE} %` : 'matching illisible' },
      several ? { label: 'Candidats retenus', value: String(retained.length), note: retained.map(c => c.name).join(', ') }
        : { label: 'Candidat retenu', value: best?.name ?? '—', note: !best ? 'aucun pour l’instant' : best.score === undefined ? 'sans score' : `score ${best.score}/100` },
    ],
    steps: RECRUITMENT_STEPS.map((step, i) => ({
      key: step.key, title: step.label, date: dates[step.key], facts: facts[step.key],
      state: progress.finished || i < progress.reached ? 'done' : i === progress.reached ? 'current' : 'todo',
    })),
  }
}

/**
 * Bandeau du bas de l'étape « CV format cabinet » : ce qu'il reste à faire du candidat retenu, avec « Voir le rapport du
 * recrutement ». null : rien à annoncer (aucun CV prêt, aucune recrue). `sendable` : candidats retenus au CV prêt, pas
 * encore envoyés au client ; `stale` : l'un d'eux est à refaire.
 */
export function cvStepBanner(sendable: number, anyReady: boolean, progress: Pick<RecruitmentProgress, 'hired' | 'finished'>, stale = false): { title: string; text: string } | null {
  if (sendable > 0 && stale) return { title: 'CV à mettre à jour avant l’envoi', text: 'Un CV a été généré avant une modification : voyez ci-dessus. Le rapport récapitule les 5 étapes.' }
  if (sendable > 0) return { title: sendable > 1 ? 'Réponses prêtes à envoyer' : 'Réponse prête à envoyer', text: 'Le CV est prêt pour le client, en français et en anglais. Le rapport récapitule les 5 étapes.' }
  if (progress.finished) return { title: 'Recrutement terminé', text: 'Le rapport récapitule les 5 étapes, de l’annonce au CV.' }
  if (anyReady) return { title: 'Réponse envoyée au client', text: 'Enregistrez sa réponse ci-dessous. Le rapport récapitule les 5 étapes.' }
  if (progress.hired) return { title: 'Recrue trouvée', text: 'Il reste son CV à préparer. Le rapport récapitule déjà les 5 étapes.' }
  return null
}
