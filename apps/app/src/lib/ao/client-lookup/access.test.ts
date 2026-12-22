import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { STANDARD_ENTITLEMENTS, UNPAID_ENTITLEMENTS } from '@mbc/core/plans'
import { clientEmailDenial, clientLookupDenial } from './access'

const allowed = { tenantId: 't1', subscriptionStatus: 'active', entitlements: STANDARD_ENTITLEMENTS, emailVerified: true }
const without = (feature: 'mbcSearch' | 'aoSourcing') => ({ ...STANDARD_ENTITLEMENTS, features: { ...STANDARD_ENTITLEMENTS.features, [feature]: false } })

describe('qui peut faire chercher le client d’un AO', () => {
  it('ouvre à un abonnement actif, essai compris', () => {
    assert.equal(clientLookupDenial(allowed), null)
    assert.equal(clientLookupDenial({ ...allowed, subscriptionStatus: 'trialing' }), null)
  })

  it('ne dépend pas de la formule payée ou non : l’admin ouvre la fonction organisation par organisation', () => {
    assert.equal(clientLookupDenial({ ...allowed, entitlements: UNPAID_ENTITLEMENTS }), null)
  })

  it('refuse un abonnement inactif, une adresse non vérifiée, une formule sans AO ou sans MBC Search', () => {
    for (const subscriptionStatus of [null, undefined, 'canceled', 'suspended']) assert.match(clientLookupDenial({ ...allowed, subscriptionStatus }) ?? '', /abonnement/)
    assert.match(clientLookupDenial({ ...allowed, emailVerified: false }) ?? '', /adresse e-mail/)
    for (const feature of ['mbcSearch', 'aoSourcing'] as const) assert.match(clientLookupDenial({ ...allowed, entitlements: without(feature) }) ?? '', /formule/)
  })
})

describe('qui peut faire rédiger ou envoyer l’e-mail au client d’un AO', () => {
  it('ouvre à un abonnement actif ou en essai, sans exiger MBC Search', () => {
    assert.equal(clientEmailDenial(allowed), null)
    assert.equal(clientEmailDenial({ ...allowed, subscriptionStatus: 'trialing' }), null)
    assert.equal(clientEmailDenial({ ...allowed, entitlements: without('mbcSearch') }), null)
  })

  it('refuse un abonnement inactif, une adresse non vérifiée, une formule sans AO', () => {
    for (const subscriptionStatus of [null, 'canceled']) assert.match(clientEmailDenial({ ...allowed, subscriptionStatus }) ?? '', /abonnement/)
    assert.match(clientEmailDenial({ ...allowed, emailVerified: false }) ?? '', /adresse e-mail/)
    assert.match(clientEmailDenial({ ...allowed, entitlements: without('aoSourcing') }) ?? '', /formule/)
  })
})
