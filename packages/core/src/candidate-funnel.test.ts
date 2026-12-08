import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  customizedFunnel, failedStep, funnelForCandidate, isRetained, koStep, serializeFunnel, moveRefusalMessage, stepBlockingMove, stepColumn, validationRefusal, withKo, withoutKo, type FunnelStep,
} from './candidate-funnel'

const step = (id: string, type: FunnelStep['type'], extra: Partial<FunnelStep> = {}): FunnelStep =>
  ({ id, type, label: id, status: 'todo', ...extra })
const stages = [
  { slug: 'pending' }, { slug: 'screening', autoAction: 'screening' as const }, { slug: 'interview', autoAction: 'interview' as const },
  { slug: 'phone_interview' }, { slug: 'accepted' }, { slug: 'rejected' },
]

describe('compte rendu obligatoire pour quitter une étape du funnel', () => {
  const funnel = [step('scr', 'screening'), step('ia', 'ai_interview'), step('tel', 'phone'), step('emb', 'hired')]

  it('bloque tout départ de l’étape en cours sans compte rendu, refus compris', () => {
    for (const to of ['interview', 'phone_interview', 'accepted', 'rejected', 'pending']) {
      assert.equal(stepBlockingMove(funnel, stages, 'screening', to)?.id, 'scr', to)
    }
  })

  it('laisse rejoindre la colonne de l’étape en cours (arrivée en Screening)', () => {
    assert.equal(stepBlockingMove(funnel, stages, 'pending', 'screening'), null)
  })

  it('laisse partir une fois le compte rendu rédigé', () => {
    const written = [step('scr', 'screening', { report: 'Profil solide sur la recette.' }), ...funnel.slice(1)]
    assert.equal(stepBlockingMove(written, stages, 'screening', 'interview'), null)
    assert.equal(stepBlockingMove(written, stages, 'screening', 'rejected'), null)
  })

  it('ne compte pas un compte rendu fait d’espaces', () => {
    const blank = [step('scr', 'screening', { report: '   ' }), ...funnel.slice(1)]
    assert.equal(stepBlockingMove(blank, stages, 'screening', 'interview')?.id, 'scr')
  })

  it('juge l’étape en cours, pas les étapes validées avant elle', () => {
    const later = [step('scr', 'screening', { status: 'validated', report: 'ok', result: 'positive' }), step('ia', 'ai_interview'), ...funnel.slice(2)]
    assert.equal(stepBlockingMove(later, stages, 'interview', 'phone_interview')?.id, 'ia')
  })

  it('laisse rejoindre la colonne d’une étape suivante du même type, une fois la première validée', () => {
    const twoCalls = [step('tel1', 'phone', { status: 'validated', result: 'positive', report: 'ok' }), step('tel2', 'phone'), step('emb', 'hired')]
    assert.equal(stepBlockingMove(twoCalls, stages, 'phone_interview', 'phone_interview'), null)
    assert.equal(stepBlockingMove(twoCalls, stages, 'phone_interview', 'accepted')?.id, 'tel2')
  })

  it('laisse libre un parcours terminé et un candidat qui ne bouge pas', () => {
    const done = funnel.map(s => ({ ...s, status: 'validated' as const }))
    assert.equal(stepBlockingMove(done, stages, 'accepted', 'rejected'), null)
    assert.equal(stepBlockingMove(funnel, stages, 'screening', 'screening'), null)
  })
})

describe('avis défavorable : le candidat n’avance pas', () => {
  const tel = (result: FunnelStep['result'], report = 'Anglais insuffisant.') =>
    [step('scr', 'screening', { status: 'validated', result: 'positive', report: 'ok' }), step('tel', 'phone', { result, report }), step('emb', 'hired')]

  it('refuse la validation et renvoie vers « KO » ; un avis réservé laisse avancer', () => {
    assert.match(validationRefusal(tel('negative')[1]) ?? '', /défavorable.*« KO »/)
    assert.equal(validationRefusal(tel('neutral')[1]), null)
    assert.equal(validationRefusal(tel('positive')[1]), null)
    assert.match(validationRefusal(tel(undefined)[1]) ?? '', /Choisissez un résultat/)
    assert.match(validationRefusal(tel('positive', ' ')[1]) ?? '', /compte rendu/)
  })

  it('refuse aussi le déplacement de la carte vers la suite, avec la bonne raison', () => {
    const blocking = stepBlockingMove(tel('negative'), stages, 'phone_interview', 'accepted')
    assert.equal(blocking?.id, 'tel')
    assert.match(moveRefusalMessage(blocking!), /défavorable/)
    assert.match(moveRefusalMessage(tel('negative', '')[1]), /Rédigez d’abord le compte rendu/)
    assert.equal(stepBlockingMove(tel('negative').slice(0, 2), stages, 'phone_interview', 'accepted')?.id, 'tel', 'funnel sans étape « Embauché »')
    assert.equal(stepBlockingMove(tel('neutral'), stages, 'phone_interview', 'accepted'), null)
  })

  it('laisse sortir le candidat, ou revenir en arrière', () => {
    assert.equal(stepBlockingMove(tel('negative'), stages, 'phone_interview', 'rejected'), null)
    assert.equal(stepBlockingMove(tel('negative'), stages, 'phone_interview', 'screening'), null)
  })
})

describe('colonne d’une étape', () => {
  it('suit la colonne de screening ou d’entretien IA du pipeline, même renommée', () => {
    const custom = [{ slug: 'tri_cv', autoAction: 'screening' as const }, { slug: 'visio_ia', autoAction: 'interview' as const }]
    assert.equal(stepColumn(step('a', 'screening'), custom), 'tri_cv')
    assert.equal(stepColumn(step('b', 'ai_interview'), custom), 'visio_ia')
    assert.equal(stepColumn(step('c', 'phone'), custom), 'phone_interview')
    assert.equal(stepColumn(step('d', 'screening'), []), 'screening')
  })
})

describe('funnel personnalisé reçu du navigateur', () => {
  const saved = [
    step('scr', 'screening', { status: 'validated', result: 'positive', report: 'Vrai compte rendu', validatedBy: 'Camille' }),
    step('tel', 'phone', { status: 'skipped' }), step('vis', 'video'), step('emb', 'hired'),
  ]

  it('garde une étape validée telle qu’enregistrée, même modifiée par le navigateur', () => {
    const forged = [{ ...saved[0], report: 'Compte rendu réécrit', validatedBy: 'Directrice' }, ...saved.slice(1)]
    assert.deepEqual(customizedFunnel(forged, { steps: saved, saved: true }, 'video_interview')[0], saved[0])
  })

  it('refuse de valider ou de passer une étape depuis le navigateur', () => {
    const forged = [saved[0], saved[1],
      { ...saved[2], status: 'validated' as const, result: 'positive' as const, report: 'Inventé', validatedBy: 'Marie', validatedAt: '2026-11-10' },
      { ...saved[3], status: 'skipped' as const }]
    const r = customizedFunnel(forged, { steps: saved, saved: true }, 'video_interview')
    assert.deepEqual(r.map(s => s.status), ['validated', 'skipped', 'todo', 'todo'])
    assert.equal(r[2].validatedBy, undefined)
  })

  it('recalcule les étapes passées d’un funnel jamais enregistré d’après la colonne', () => {
    const fresh = [step('a', 'screening', { status: 'skipped' }), step('b', 'phone', { status: 'skipped' }), step('c', 'video')]
    const r = customizedFunnel(fresh, { steps: [], saved: false }, 'phone_interview')
    assert.deepEqual(r.map(s => s.status), ['skipped', 'todo', 'todo'])
  })
})

describe('funnel d’un candidat jamais enregistré', () => {
  it('donne les mêmes étapes à chaque lecture (la page et le serveur retrouvent la même)', () => {
    const page = funnelForCandidate(undefined, 'video_interview')
    const server = funnelForCandidate('', 'video_interview')
    assert.equal(page.saved, false)
    assert.deepEqual(server.steps, page.steps)
    assert.deepEqual(page.steps.map(s => s.id), ['dft0', 'dft1', 'dft2', 'dft3', 'dft4', 'dft5'])
    // Aligné sur la colonne : les étapes d'avant sont passées, la visio est l'étape en cours.
    assert.deepEqual(page.steps.map(s => s.status), ['skipped', 'skipped', 'skipped', 'todo', 'todo', 'todo'])
  })
})

describe('échec (KO) à une étape', () => {
  const funnel = [
    step('scr', 'screening', { status: 'validated', result: 'positive', report: 'Bon profil.' }),
    step('tel', 'phone'), step('visio', 'video'), step('emb', 'hired'),
  ]

  it('note l’échec sur l’étape en cours, avec son compte rendu, sans toucher aux autres', () => {
    const ko = withKo(funnel, '  Prétentions trop hautes.  ')
    assert.equal(failedStep(ko)?.id, 'tel')
    assert.equal(ko[1].report, 'Prétentions trop hautes.')
    assert.equal(ko[1].reportBy, 'manual')
    assert.notEqual(ko[1].status, 'validated', 'l’échec n’est pas une validation : il n’entre pas dans la fiche du client')
    assert.deepEqual([ko[0], ko[2], ko[3]], [funnel[0], funnel[2], funnel[3]])
  })

  it('garde l’origine d’un compte rendu de l’IA repris tel quel', () => {
    const written = funnel.map(s => (s.id === 'tel' ? { ...s, report: 'Synthèse.', reportBy: 'ai' as const } : s))
    assert.equal(withKo(written, 'Synthèse.')[1].reportBy, 'ai')
    assert.equal(withKo(written, 'Synthèse corrigée.')[1].reportBy, 'manual')
  })

  it('rouvre la dernière étape d’un parcours terminé (embauche qui n’aboutit pas)', () => {
    const done = funnel.map(s => ({ ...s, status: 'validated' as const, validatedAt: '2026-12-01', validatedBy: 'A B' }))
    assert.equal(koStep(done)?.id, 'emb')
    const ko = withKo(done, 'Désistement.')
    assert.equal(failedStep(ko)?.id, 'emb')
    assert.equal(ko[3].validatedAt, undefined)
    assert.equal(ko[2].status, 'validated')
  })

  it('remet le candidat à l’étape où il a échoué, résultat et compte rendu à refaire', () => {
    const back = withoutKo(withKo(funnel, 'Prétentions trop hautes.'))
    assert.equal(koStep(back)?.id, 'tel')
    assert.equal(failedStep(back), undefined)
    assert.equal(back[1].report, undefined)
    assert.equal(stepBlockingMove(back, stages, 'phone_interview', 'accepted')?.id, 'tel')
    assert.equal(stepBlockingMove(back, stages, 'rejected', stepColumn(back[1], stages)), null)
  })

  it('survit à l’enregistrement en base, et ne s’invente pas pour un candidat refusé avant cette règle', () => {
    const stored = funnelForCandidate(serializeFunnel(withKo(funnel, 'Non.')), 'rejected').steps
    assert.deepEqual([failedStep(stored)?.type, failedStep(stored)?.report], ['phone', 'Non.'])
    assert.equal(failedStep(funnelForCandidate(null, 'rejected').steps), undefined)
  })
})

describe('candidat retenu', () => {
  it('l’est dans « Embauchés », ou quand il ne reste que l’embauche', () => {
    const toHire = [step('tel', 'phone', { status: 'validated' }), step('emb', 'hired')]
    assert.equal(isRetained([step('tel', 'phone'), step('emb', 'hired')], 'accepted', 'accepted'), true)
    assert.equal(isRetained(toHire, 'phone_interview', 'accepted'), true)
    assert.equal(isRetained([toHire[0]], 'phone_interview', 'accepted'), true)
  })

  it('ne l’est pas tant qu’un entretien reste à passer', () => {
    assert.equal(isRetained([step('tel', 'phone'), step('emb', 'hired')], 'phone_interview', 'accepted'), false)
  })
})
