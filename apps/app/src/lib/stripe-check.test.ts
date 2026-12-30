import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { WEBHOOK_EVENTS, checkStripe, keyMode, type StripeFacts } from './stripe-check'

const NOW = new Date('2027-01-05T09:00:00Z')
const ready: StripeFacts = {
  production: true, secretMode: 'live', publicMode: 'live', webhookSecretSet: true, appUrl: 'https://app.example.fr',
  webhooks: [{ url: 'https://app.example.fr/api/stripe/webhook', enabled: true, events: [...WEBHOOK_EVENTS] }],
  chargesEnabled: true, hasAccountTaxId: true, openSubscriptions: 3, subscriptionsWithoutVat: 0, trialEnforcedSince: new Date('2027-01-05T00:00:00Z'),
}
const problems = (patch: Partial<StripeFacts>) => checkStripe({ ...ready, ...patch }, NOW).filter(l => l.level === 'error').map(l => l.text)

describe('vérification de Stripe avant une mise en production', () => {
  it('ne trouve rien à redire à un réglage complet', () => {
    assert.deepEqual(problems({}), [])
    assert.ok(checkStripe(ready, NOW).every(l => l.level === 'ok'))
  })

  it('refuse une clé de test en production, et une clé réelle ailleurs', () => {
    assert.match(problems({ secretMode: 'test', publicMode: 'test' })[0], /clé de test/)
    assert.match(problems({ production: false })[0], /clé réelle/)
    assert.deepEqual(problems({ production: false, secretMode: 'test', publicMode: 'test' }), [])
  })

  it('refuse deux clés de modes différents, ou absentes', () => {
    assert.match(problems({ publicMode: 'test' }).join(), /même mode/)
    assert.match(problems({ secretMode: null }).join(), /STRIPE_SECRET_KEY/)
  })

  it('refuse un webhook absent, désactivé, à une autre adresse ou à qui il manque un évènement', () => {
    const [hook] = ready.webhooks
    assert.match(problems({ webhooks: [] }).join(), /Aucun webhook/)
    assert.match(problems({ webhooks: [{ ...hook, url: 'https://www.example.fr/api/stripe/webhook' }] }).join(), /Aucun webhook/)
    assert.match(problems({ webhooks: [{ ...hook, enabled: false }] }).join(), /désactivé/)
    assert.match(problems({ webhooks: [{ ...hook, events: ['invoice.payment_succeeded'] }] }).join(), /customer\.subscription\.deleted/)
    assert.deepEqual(problems({ webhooks: [{ ...hook, events: ['*'] }] }), [])
  })

  it('signale sans bloquer : n° de TVA du compte, abonnements sans TVA, fin d\'essai non appliquée', () => {
    const lines = checkStripe({ ...ready, hasAccountTaxId: false, subscriptionsWithoutVat: 2, trialEnforcedSince: null }, NOW)
    assert.equal(lines.filter(l => l.level === 'warn').length, 3)
    assert.equal(lines.filter(l => l.level === 'error').length, 0)
  })

  it('refuse une date de fin d\'essai illisible et signale une date passée depuis longtemps', () => {
    assert.match(problems({ trialEnforcedSince: 'invalid' }).join(), /TRIAL_END_ENFORCED_SINCE/)
    const old = checkStripe({ ...ready, trialEnforcedSince: new Date('2026-11-01T00:00:00Z') }, NOW)
    assert.match(old.find(l => l.level === 'warn')?.text ?? '', /délai de 30 jours/)
  })

  it('lit le mode d\'une clé sans jamais la rendre', () => {
    assert.equal(keyMode('sk_test_x'), 'test')
    assert.equal(keyMode('rk_live_x'), 'live')
    assert.equal(keyMode('pk_live_x'), 'live')
    assert.equal(keyMode(''), null)
    assert.equal(keyMode('autre'), null)
  })
})
