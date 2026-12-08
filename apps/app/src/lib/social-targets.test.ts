import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { planDelivery } from './social-targets'
import { CHANNEL_ENV } from './buffer'
import { ACCOUNT_ENV } from './zernio'

describe('planDelivery', () => {
  const targets = { linkedin: 'li1', facebook: 'fb1', instagram: 'ig1', x: 'x1' }
  const plan = (enabled: Parameters<typeof planDelivery>[0], t: Parameters<typeof planDelivery>[1], done: Parameters<typeof planDelivery>[2]) =>
    planDelivery(enabled, t, done, 'canal Buffer', CHANNEL_ENV)

  it('publie chaque réseau activé sur sa cible', () => {
    assert.deepEqual(plan({ linkedin: true, facebook: true, instagram: false, x: true }, targets, []), [
      { network: 'linkedin', target: 'li1' }, { network: 'facebook', target: 'fb1' }, { network: 'x', target: 'x1' },
    ])
  })

  it('saute un réseau activé sans cible, en nommant la variable à définir', () => {
    assert.deepEqual(plan({ linkedin: true, instagram: true }, { linkedin: 'li1' }, []), [
      { network: 'linkedin', target: 'li1' },
      { network: 'instagram', skipped: 'Non publié : canal Buffer non configuré (BUFFER_INSTAGRAM_CHANNEL_ID).' },
    ])
    assert.deepEqual(planDelivery({ x: true }, {}, [], 'compte Zernio', ACCOUNT_ENV), [
      { network: 'x', skipped: 'Non publié : compte Zernio non configuré (ZERNIO_X_ACCOUNT_ID).' },
    ])
  })

  it('ne republie pas un réseau déjà publié par un essai précédent', () => {
    assert.deepEqual(plan({ linkedin: true, facebook: true }, targets, ['linkedin']), [{ network: 'facebook', target: 'fb1' }])
    assert.deepEqual(plan({ linkedin: true }, targets, ['linkedin']), [])
  })

  it('ne publie rien sur un réseau désactivé, même avec une cible', () => {
    assert.deepEqual(plan({}, targets, []), [])
  })
})
