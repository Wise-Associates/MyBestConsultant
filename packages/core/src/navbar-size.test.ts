import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { NAVBAR_BASE_HEIGHT, navbarSize } from './navbar-size'

describe('navbarSize : logo et barre du site d’après /admin/header', () => {
  it('logo de 44 px : la barre garde ses 68 px d’avant le réglage', () => {
    assert.deepEqual(navbarSize(44), { logo: 44, bar: 68, mobileLogo: 44 })
  })

  it('petit logo : la barre ne descend pas sous 68 px', () => {
    assert.deepEqual(navbarSize(20), { logo: 20, bar: NAVBAR_BASE_HEIGHT, mobileLogo: 20 })
    assert.equal(navbarSize(36).bar, 68)
  })

  it('grand logo : la barre grandit avec lui (12 px au-dessus et au-dessous)', () => {
    assert.deepEqual(navbarSize(120), { logo: 120, bar: 144, mobileLogo: 44 })
    assert.deepEqual(navbarSize(200), { logo: 200, bar: 224, mobileLogo: 44 })
  })

  it('sur téléphone, le logo reste à 44 px au plus', () => {
    assert.equal(navbarSize(80).mobileLogo, 44)
    assert.equal(navbarSize(30).mobileLogo, 30)
  })

  it('valeur enregistrée hors bornes : ramenée entre 20 et 200 px', () => {
    assert.equal(navbarSize(500).logo, 200)
    assert.equal(navbarSize(5).logo, 20)
    assert.equal(navbarSize(-40).logo, 20)
    assert.equal(navbarSize(87.6).logo, 88)
  })

  it('valeur illisible : logo de 44 px, comme avant le réglage', () => {
    for (const value of [undefined, null, '120', Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      assert.deepEqual(navbarSize(value), { logo: 44, bar: 68, mobileLogo: 44 }, String(value))
    }
  })
})
