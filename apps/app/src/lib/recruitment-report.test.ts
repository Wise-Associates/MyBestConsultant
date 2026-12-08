import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { defaultFunnel, type FunnelStep } from '@mbc/core/candidate-funnel'
import type { ClientSubmission } from '@mbc/core/client-response'
import type { FoundPeople } from './found-people'
import { cvLine, cvReady, cvStepBanner, hiredMoveAt, recruitmentReport, retainedAt, type CabinetCv, type ReportCandidate, type ReportInput } from './recruitment-report'

const submission = (response: ClientSubmission['response'], respondedAt?: string): ClientSubmission =>
  ({ sentAt: '2026-12-10T09:00:00Z', sentBy: 'Recruteur Test', stepIds: [], response, respondedAt })
const validated = (...dates: string[]): FunnelStep[] =>
  defaultFunnel().map((s, i) => (dates[i] ? { ...s, status: 'validated' as const, report: 'ok', validatedAt: dates[i] } : s))
const cv: CabinetCv = { mode: 'standard', fr: { on: '10 déc. 2026', stale: null }, en: { on: '10 déc. 2026', stale: null } }
const candidate = (more: Partial<ReportCandidate> = {}): ReportCandidate =>
  ({ name: 'Candidat Fictif', retained: false, hired: false, out: null, steps: defaultFunnel(), submission: null, cv: null, ...more })
const people: FoundPeople = { total: 34, bySource: { vivier: 12, mbcSearch: 0, pool: 17, application: 5 }, top: 3, good: 12, scored: 30, bestScore: 96, best: [] }
const input = (more: Partial<ReportInput> = {}): ReportInput => ({
  publishedAt: '2026-11-24T09:00:00Z', offer: ['En ligne'], people, candidates: [],
  progress: { reached: 1, hired: false, finished: false, inFunnel: 0, atClient: 0 }, now: new Date('2026-12-15T09:00:00Z'), ...more,
})
const factsOf = (more: Partial<ReportInput>, key: string) => recruitmentReport(input(more)).steps.find(s => s.key === key)!.facts

describe('date à laquelle un candidat est retenu', () => {
  it('prend l\'embauche validée, puis la réponse du client, puis son arrivée dans « Embauchés »', () => {
    const steps = validated('2026-12-01', '2026-12-02', '2026-12-03')
    assert.equal(retainedAt(validated('a', 'b', 'c', 'd', 'e', '2026-12-09'), submission('retained', '2026-12-12'), '2026-12-11'), '2026-12-09')
    assert.equal(retainedAt(steps, submission('retained', '2026-12-12'), '2026-12-11'), '2026-12-12')
    assert.equal(retainedAt(steps, submission('interview', '2026-12-12'), '2026-12-11'), '2026-12-11')
  })

  it('à défaut, son dernier entretien validé ; sans aucune date, rien n\'est inventé', () => {
    assert.equal(retainedAt(validated('2026-12-01', '2026-12-05'), null), '2026-12-05')
    assert.equal(retainedAt(defaultFunnel(), null), undefined)
  })
})

describe('arrivée dans « Embauchés »', () => {
  const move = (stageSlug: string, $createdAt: string, kind = 'stage_change') => ({ kind, stageSlug, $createdAt })
  it('prend la première arrivée, les notes et déplacements sur place ignorés', () => {
    assert.equal(hiredMoveAt([move('accepted', '12', 'note'), move('accepted', '11'), move('accepted', '10'), move('visio', '05')], 'accepted'), '10')
    assert.equal(hiredMoveAt([], 'accepted'), undefined)
  })
  it('prend la dernière arrivée d\'une recrue passée par un échec', () => {
    assert.equal(hiredMoveAt([move('accepted', '10'), move('rejected', '05'), move('accepted', '01')], 'accepted'), '10')
  })
})

describe('CV format cabinet en deux langues', () => {
  it('n\'est prêt qu\'avec le français et l\'anglais', () => {
    assert.equal(cvReady(cv), true)
    assert.equal(cvReady({ ...cv, en: null }), false)
    assert.equal(cvReady(null), false)
    assert.equal(cvReady('unreadable'), false)
  })

  it('dit ce qui manque', () => {
    assert.match(cvLine(cv), /français et en anglais, générés le 10 déc\. 2026 \(anonymisation standard\)/)
    assert.match(cvLine({ ...cv, mode: 'renforcee', en: null }), /en français seulement \(anonymisation renforcée\)/)
    assert.match(cvLine({ ...cv, en: { on: '12 déc. 2026', stale: null } }), /le 10 déc\. 2026 et le 12 déc\. 2026/)
    assert.match(cvLine(null), /pas encore généré/)
    assert.match(cvLine('unreadable'), /illisible/)
    assert.match(cvLine('gone'), /Compte du candidat supprimé/)
    assert.match(cvLine({ ...cv, en: { on: '10 déc. 2026', stale: 'cv' } }), /avant le dernier CV du candidat$/)
  })
})

describe('rapport du recrutement', () => {
  it('compte la durée jusqu\'au candidat retenu', () => {
    const [duration, , , chosen] = recruitmentReport(input({ candidates: [candidate({ retained: true, hired: true, score: 94, retainedAt: '2026-12-09T15:00:00Z' })] })).figures
    assert.deepEqual(duration, { label: 'Durée', value: '15 jours', note: 'du 24 nov. 2026 au 9 déc. 2026' })
    assert.deepEqual(chosen, { label: 'Candidat retenu', value: 'Candidat Fictif', note: 'score 94/100' })
  })

  it('reste en cours sans candidat retenu, et n\'estime pas une date absente', () => {
    assert.deepEqual(recruitmentReport(input()).figures[0], { label: 'Durée', value: '21 jours', note: 'en cours depuis le 24 nov. 2026' })
    assert.equal(recruitmentReport(input()).figures[3].value, '—')
    assert.equal(recruitmentReport(input({ candidates: [candidate({ retained: true })] })).figures[0].value, '—')
  })

  it('présente la recrue plutôt que les autres candidats arrivés au bout', () => {
    const candidates = [candidate({ name: 'Autre', retained: true }), candidate({ name: 'Recrue', retained: true, hired: true })]
    assert.equal(recruitmentReport(input({ candidates })).figures[3].value, 'Recrue')
    const two = recruitmentReport(input({ candidates: candidates.map(c => ({ ...c, hired: false })) })).figures[3]
    assert.deepEqual(two, { label: 'Candidats retenus', value: '2', note: 'Autre, Recrue' })
  })

  it('détaille les personnes trouvées par source, sans les sources vides', () => {
    const [found, good] = factsOf({}, 'trouver')
    assert.equal(found, '34 personnes trouvées (Mon vivier : 12 · Base candidats : 17 · Candidatures reçues : 5)')
    assert.match(good, /^12 bons profils .* dont 3 à plus de 90 %$/)
    assert.match(factsOf({}, 'analyser')[0], /30 personnes notées par l’IA, meilleur score 96 %/)
  })

  it('dit le matching illisible, jamais zéro', () => {
    assert.deepEqual(factsOf({ people: null }, 'trouver'), ['Résultats du matching illisibles pour le moment'])
    assert.equal(recruitmentReport(input({ people: null })).figures[1].value, '—')
  })

  it('compte les entretiens passés et les échecs', () => {
    const ko = defaultFunnel().map((s, i) => (i === 0 ? { ...s, status: 'validated' as const } : i === 1 ? { ...s, status: 'done' as const, result: 'negative' as const } : s))
    const facts = factsOf({ candidates: [candidate({ steps: validated('a', 'b', 'c') }), candidate({ out: 'vivier', steps: ko }), candidate({ out: 'candidate' })] }, 'funnel')
    assert.deepEqual(facts, ['Étapes passées : Screening : 2 · Entretien IA : 2 · Entretien téléphonique : 1', 'Aucun candidat retenu pour l’instant', '2 en échec (KO), dont 1 au vivier'])
  })

  it('résume le CV et la réponse du client', () => {
    const facts = factsOf({ candidates: [candidate({ retained: true, cv, submission: submission('retained') })] }, 'cv')
    assert.match(facts[0], /^CV format cabinet en français et en anglais/)
    assert.equal(facts[1], 'Envoyé au client le 10 déc. 2026, réponse : retenu')
    assert.equal(factsOf({ candidates: [candidate({ retained: true })] }, 'cv')[1], 'Pas encore envoyé au client')
  })

  it('marque les étapes faites, en cours et à venir', () => {
    assert.deepEqual(recruitmentReport(input()).steps.map(s => s.state), ['done', 'current', 'todo', 'todo', 'todo'])
    const finished = recruitmentReport(input({ progress: { reached: 4, hired: true, finished: true, inFunnel: 0, atClient: 0 } }))
    assert.ok(finished.steps.every(s => s.state === 'done'))
  })
})

describe('bandeau de l\'étape CV format cabinet', () => {
  it('annonce la réponse à envoyer, puis le recrutement terminé', () => {
    assert.equal(cvStepBanner(1, true, { hired: true, finished: true })?.title, 'Réponse prête à envoyer')
    assert.equal(cvStepBanner(1, true, { hired: true, finished: true }, true)?.title, 'CV à mettre à jour avant l’envoi')
    assert.equal(cvStepBanner(0, true, { hired: true, finished: true })?.title, 'Recrutement terminé')
    assert.equal(cvStepBanner(0, true, { hired: false, finished: false })?.title, 'Réponse envoyée au client')
    assert.equal(cvStepBanner(0, false, { hired: true, finished: false })?.title, 'Recrue trouvée')
    assert.equal(cvStepBanner(0, false, { hired: false, finished: false }), null)
  })
})
