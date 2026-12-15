import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BACKGROUND_OPTIONS, FPS_RULES, backgroundOption, coverRect, feedFrame, parseBackgroundChoice, startFpsWatch, type FpsWatch } from './camera-background'

/** Images à `fps` par seconde de `from` à `to` (ms). */
function run(watch: FpsWatch, fps: number, from: number, to: number): { watch: FpsWatch; tooSlowAt: number | null } {
  let w = watch
  for (let t = from; t <= to; t += 1000 / fps) {
    const step = feedFrame(w, t)
    w = step.watch
    if (step.tooSlow) return { watch: w, tooSlowAt: t }
  }
  return { watch: w, tooSlowAt: null }
}

describe('fond de caméra de l\'entretien vocal (ADR 0075)', () => {
  it('propose les six fonds, « Aucun » en premier', () => {
    assert.deepEqual(BACKGROUND_OPTIONS.map(o => o.label), ['Aucun', 'Flou léger', 'Flou fort', 'Bureau', 'Salle de réunion', 'Couleur unie'])
    for (const o of BACKGROUND_OPTIONS) if (o.effect.kind === 'image') assert.match(o.effect.src, /^\/interview-backgrounds\/[a-z-]+\.svg$/)
  })

  it('reprend le choix gardé dans le navigateur, « Aucun » pour une valeur inconnue', () => {
    assert.equal(parseBackgroundChoice('blur-strong'), 'blur-strong')
    for (const v of [null, undefined, '', 'flou', 42, '{"id":"office"}']) assert.equal(parseBackgroundChoice(v), 'none')
    assert.equal(backgroundOption('office').label, 'Bureau')
  })

  it('garde le fond à 30 images par seconde', () => {
    assert.equal(run(startFpsWatch(0), 30, 0, 10_000).tooSlowAt, null)
  })

  it('retire le fond après 3 s d\'affilée sous 15 images par seconde, pas avant', () => {
    const { tooSlowAt } = run(startFpsWatch(0), 10, 0, 20_000)
    assert.ok(tooSlowAt !== null)
    assert.ok(tooSlowAt >= FPS_RULES.warmupMs + FPS_RULES.sustainedMs, `pas avant la mise en route et 3 s de lenteur (${tooSlowAt})`)
    assert.ok(tooSlowAt <= FPS_RULES.warmupMs + FPS_RULES.sustainedMs + 2 * FPS_RULES.windowMs)
  })

  it('ne retire pas le fond pour une lenteur passagère', () => {
    let { watch } = run(startFpsWatch(0), 30, 0, 3000)
    ;({ watch } = run(watch, 10, 3000, 4500))
    assert.equal(run(watch, 30, 4500, 12_000).tooSlowAt, null)
  })

  it('ignore la pause d\'un onglet en arrière-plan', () => {
    let { watch } = run(startFpsWatch(0), 30, 0, 3000)
    // Aucune image pendant 10 s, puis une par seconde quelques instants : la fenêtre trop longue n'est pas comptée.
    let step = feedFrame(watch, 13_000)
    assert.equal(step.tooSlow, false)
    watch = step.watch
    step = feedFrame(watch, 13_033)
    assert.equal(step.tooSlow, false)
  })

  it('couvre le cadre sans déformer l\'image de fond', () => {
    assert.deepEqual(coverRect(1280, 720, 640, 360), { sx: 0, sy: 0, sw: 1280, sh: 720 })
    const r = coverRect(1280, 720, 640, 480)
    assert.equal(r.sh, 720)
    assert.equal(r.sw, 960)
    assert.equal(r.sx, 160)
    assert.equal(r.sy, 0)
  })
})
