import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { STANDARD_ENTITLEMENTS, UNPAID_ENTITLEMENTS } from '@/lib/plans'
import { CLIENT_LOOKUP_DAILY_LIMITS, clientLookupDenial } from './access'

const allowed = { tenantId: 't1', subscriptionStatus: 'active', entitlements: STANDARD_ENTITLEMENTS, emailVerified: true }
const without = (feature: 'mbcSearch' | 'aoSourcing') => ({ ...STANDARD_ENTITLEMENTS, features: { ...STANDARD_ENTITLEMENTS.features, [feature]: false } })

describe('qui peut faire chercher le client d’un AO', () => {
  it('ouvre à un abonnement actif, essai compris', () => {
    assert.equal(clientLookupDenial(allowed), null)
    assert.equal(clientLookupDenial({ ...allowed, subscriptionStatus: 'trialing' }), null)
  })

  it('donne moins de recherches à la formule gratuite, qui ne peut pas vider seule le plafond commun', () => {
    assert.equal(clientLookupDenial({ ...allowed, entitlements: UNPAID_ENTITLEMENTS }), null)
    assert.ok(UNPAID_ENTITLEMENTS.dailyQuotas.aoClient < STANDARD_ENTITLEMENTS.dailyQuotas.aoClient)
    assert.ok(UNPAID_ENTITLEMENTS.dailyQuotas.aoClient * 20 <= CLIENT_LOOKUP_DAILY_LIMITS.allOrganisations)
  })

  it('refuse un abonnement inactif, une adresse non vérifiée, une formule sans AO ou sans MBC Search', () => {
    for (const subscriptionStatus of [null, undefined, 'canceled', 'suspended']) assert.match(clientLookupDenial({ ...allowed, subscriptionStatus }) ?? '', /abonnement/)
    assert.match(clientLookupDenial({ ...allowed, emailVerified: false }) ?? '', /adresse e-mail/)
    for (const feature of ['mbcSearch', 'aoSourcing'] as const) assert.match(clientLookupDenial({ ...allowed, entitlements: without(feature) }) ?? '', /formule/)
  })
})
