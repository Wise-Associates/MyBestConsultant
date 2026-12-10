import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { LAUNCHER_SIZE, clampOffset, isDrag, parseOffset } from './launcher-position'

const VIEWPORT = { width: 1440, height: 900 }

describe('bouton de l’assistant déplaçable', () => {
  it('garde le bouton entier à l’écran, à 8 px des bords au moins', () => {
    assert.deepEqual(clampOffset({ right: -50, bottom: -10 }, VIEWPORT), { right: 8, bottom: 8 })
    assert.deepEqual(clampOffset({ right: 5000, bottom: 5000 }, VIEWPORT), { right: 1440 - LAUNCHER_SIZE - 8, bottom: 900 - LAUNCHER_SIZE - 8 })
    assert.deepEqual(clampOffset({ right: 100.4, bottom: 200.6 }, VIEWPORT), { right: 100, bottom: 201 })
  })

  it('ne passe pas sous la barre fixe du haut du site', () => {
    assert.equal(clampOffset({ right: 24, bottom: 5000 }, VIEWPORT, 93).bottom, 900 - LAUNCHER_SIZE - 8 - 93)
  })

  it('reste dans une fenêtre plus petite que le bouton et ses marges', () => {
    assert.deepEqual(clampOffset({ right: 300, bottom: 300 }, { width: 40, height: 40 }, 93), { right: 8, bottom: 8 })
  })

  it('distingue un clic (petit mouvement) d’un glisser', () => {
    assert.equal(isDrag(3, 3), false)
    assert.equal(isDrag(4, 4), true)
    assert.equal(isDrag(0, -6), true)
  })

  it('relit une position enregistrée, rien si elle est absente ou abîmée', () => {
    assert.deepEqual(parseOffset('{"right":120,"bottom":40}'), { right: 120, bottom: 40 })
    for (const raw of [null, '', 'oops', '{"right":"12","bottom":4}', '{"right":null,"bottom":4}', '[]', '{"right":1e999,"bottom":4}']) {
      assert.equal(parseOffset(raw), null, String(raw))
    }
  })
})
