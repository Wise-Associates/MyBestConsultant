import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { inFlightLimit } from './in-flight'

describe('opérations simultanées par appelant', () => {
  it('refuse au-delà de la limite, sans gêner un autre appelant, et libère la place même après un échec', async () => {
    const run = inFlightLimit(2)
    let finish = () => {}
    const pending = new Promise<void>(resolve => { finish = resolve })
    const first = run('a', () => pending)
    const second = run('a', async () => { await pending; throw new Error('fichier abîmé') })
    assert.deepEqual(await run('a', async () => 'trop'), { busy: true })
    assert.deepEqual(await run('b', async () => 'autre'), { busy: false, value: 'autre' })
    finish()
    await first
    await assert.rejects(second, /fichier abîmé/)
    assert.deepEqual(await run('a', async () => 'libre'), { busy: false, value: 'libre' })
  })
})
