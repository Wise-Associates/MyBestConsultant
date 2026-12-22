import { createHmac } from 'node:crypto'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { UNREADABLE } from './rules'
import { hasValidSignature, isNewerDelivery, readNotification } from './whatsapp-webhook'

const body = (value: Record<string, unknown>) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '100' }, ...value } }] }] })
const message = (patch: Record<string, unknown>) => ({ id: 'wamid.1', from: '33612345678', timestamp: '1798000000', type: 'text', text: { body: ' Bonjour ' }, ...patch })

describe('notifications WhatsApp', () => {
  it('n\'accepte que la signature du corps exact, et rien sans secret', () => {
    const sign = (raw: string, secret: string) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
    assert.equal(hasValidSignature('{"é":1}', sign('{"é":1}', 'secret'), 'secret'), true)
    assert.equal(hasValidSignature('{"é":2}', sign('{"é":1}', 'secret'), 'secret'), false)
    assert.equal(hasValidSignature('{}', sign('{}', 'autre'), 'secret'), false)
    assert.equal(hasValidSignature('{}', sign('{}', ''), ''), false)
    for (const h of [null, '', 'sha256=', 'sha256=é']) assert.equal(hasValidSignature('{}', h, 'secret'), false)
  })
  it('lit un message et les accusés', () => {
    const r = readNotification(body({ messages: [message({})], statuses: [{ id: 'wamid.0', status: 'failed', errors: [{ code: 131026 }] }] }), '100')
    assert.deepEqual(r.messages.map(m => [m.waId, m.from, m.text]), [['wamid.1', '+33612345678', 'Bonjour']])
    assert.deepEqual(r.deliveries, [{ waId: 'wamid.0', delivery: 'failed', errorCode: 131026 }])
    assert.equal(r.skipped, 0)
  })
  it('garde l\'identifiant du message cité', () => {
    assert.equal(readNotification(body({ messages: [message({ context: { id: 'wamid.0' } })] }), '100').messages[0].quoted, 'wamid.0')
  })
  it('garde un vocal comme illisible, ignore une réaction et les autres numéros', () => {
    assert.equal(readNotification(body({ messages: [message({ type: 'audio', text: undefined })] }), '100').messages[0].text, UNREADABLE)
    assert.equal(readNotification(body({ messages: [message({ type: 'reaction', text: undefined })] }), '100').messages.length, 0)
    assert.equal(readNotification(body({ messages: [message({})] }), '999').messages.length, 0)
  })
  it('compte les formes inconnues sans perdre les autres messages', () => {
    const r = readNotification(body({ messages: [message({ from: '../x' }), message({})] }), '100')
    assert.deepEqual([r.messages.length, r.skipped], [1, 1])
    assert.equal(readNotification({ object: 'page' }, '100').skipped, 1)
  })
  it('n\'efface pas un accusé par un plus ancien', () => {
    assert.equal(isNewerDelivery('sent', 'read'), true)
    assert.equal(isNewerDelivery('read', 'delivered'), false)
    assert.equal(isNewerDelivery('', 'sent'), true)
  })
})
