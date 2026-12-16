import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  FEATURES, STANDARD_ENTITLEMENTS, UNPAID_ENTITLEMENTS, activeJobsDenial, entitlementsOf, featureDenial, lowerOf, planLabel, usersDenial, type Entitlements,
} from './plans'

const custom = (patch: Partial<Entitlements>): Entitlements => ({ ...STANDARD_ENTITLEMENTS, ...patch })

describe('formules et droits des organisations', () => {
  it('donne aux formules standard payées les droits qu\'avaient toutes les organisations avant les offres sur mesure', () => {
    for (const plan of ['essentiel', 'pro', 'gold', 'max']) {
      for (const subscriptionStatus of ['active', 'trialing']) assert.deepEqual(entitlementsOf({ plan, subscriptionStatus }), STANDARD_ENTITLEMENTS)
    }
    assert.equal(STANDARD_ENTITLEMENTS.maxUsers, 15)
    assert.equal(STANDARD_ENTITLEMENTS.maxActiveJobs, null)
    assert.ok(FEATURES.every(f => STANDARD_ENTITLEMENTS.features[f]))
    assert.deepEqual(STANDARD_ENTITLEMENTS.dailyQuotas, {
      mbcSearch: 300, mbcReveal: 100, mbcPhone: 20, cvExport: 20, aoSourcing: 20, aoRewrite: 30, aoRetry: 30, vivierMatching: 200, interviewAi: 500,
      // Nouveau le 2026-12-08 (ADR 0067) : les imports dans les viviers n'avaient pas de limite.
      vivierImport: 300,
      // Nouveau le 2026-12-16 (ADR 0080) : recherche du client d'un AO chez Apollo.
      aoClient: 30,
    })
  })

  it('réserve le téléphone de MBC Search aux formules payées et en cours, et limite la recherche du client d\'un AO, sans rien retirer d\'autre', () => {
    for (const tenant of [
      { plan: 'free', subscriptionStatus: 'active' }, { plan: 'pro', subscriptionStatus: 'past_due' }, { plan: 'essentiel', subscriptionStatus: 'canceled' },
      { plan: '', subscriptionStatus: 'active' }, { plan: undefined }, { plan: null, subscriptionStatus: 'active' },
    ]) {
      assert.deepEqual(entitlementsOf(tenant), UNPAID_ENTITLEMENTS, JSON.stringify(tenant))
    }
    assert.equal(UNPAID_ENTITLEMENTS.features.mbcPhone, false)
    assert.equal(UNPAID_ENTITLEMENTS.dailyQuotas.aoClient, 5)
    assert.deepEqual({
      ...UNPAID_ENTITLEMENTS, features: { ...UNPAID_ENTITLEMENTS.features, mbcPhone: true },
      dailyQuotas: { ...UNPAID_ENTITLEMENTS.dailyQuotas, aoClient: STANDARD_ENTITLEMENTS.dailyQuotas.aoClient },
    }, STANDARD_ENTITLEMENTS)
    assert.match(featureDenial(UNPAID_ENTITLEMENTS, 'mbcPhone') ?? '', /téléphone.*pas compris dans la formule/)
    // Offre sur mesure : le téléphone seulement si l'offre le comprend et qu'elle est payée.
    const withPhone = custom({})
    assert.equal(entitlementsOf({ plan: 'custom', subscriptionStatus: 'active' }, withPhone).features.mbcPhone, true)
    assert.equal(entitlementsOf({ plan: 'custom', subscriptionStatus: 'past_due' }, withPhone).features.mbcPhone, false)
  })

  it('applique les conditions d\'une offre sur mesure payée à la seule formule « custom »', () => {
    const terms = custom({ maxUsers: 40, maxActiveJobs: 12 })
    assert.equal(entitlementsOf({ plan: 'custom', subscriptionStatus: 'active' }, terms), terms)
    assert.deepEqual(entitlementsOf({ plan: 'pro', subscriptionStatus: 'active' }, terms), STANDARD_ENTITLEMENTS)
    // Formule « custom » sans conditions lues (offre retirée) : droits standard, jamais rien de plus.
    assert.deepEqual(entitlementsOf({ plan: 'custom', subscriptionStatus: 'active' }, null), STANDARD_ENTITLEMENTS)
  })

  it('ne laisse aux offres impayées que les plus bas de l\'offre et des droits standard', () => {
    const generous = custom({ maxUsers: 100, dailyQuotas: { ...STANDARD_ENTITLEMENTS.dailyQuotas, interviewAi: 5000 } })
    for (const status of ['past_due', 'cancelled', 'suspended', undefined]) {
      const e = entitlementsOf({ plan: 'custom', subscriptionStatus: status }, generous)
      assert.equal(e.maxUsers, 15, String(status))
      assert.equal(e.dailyQuotas.interviewAi, 500, String(status))
    }
    // Une offre qui retire des droits ne les regagne pas en n'étant pas payée.
    const narrow = custom({ maxActiveJobs: 3, features: { ...STANDARD_ENTITLEMENTS.features, aiInterviews: false } })
    const unpaid = entitlementsOf({ plan: 'custom', subscriptionStatus: 'past_due' }, narrow)
    assert.equal(unpaid.maxActiveJobs, 3)
    assert.equal(unpaid.features.aiInterviews, false)
    assert.deepEqual(lowerOf(STANDARD_ENTITLEMENTS, STANDARD_ENTITLEMENTS), STANDARD_ENTITLEMENTS)
  })

  it('nomme les formules, anciennes formules de l\'admin comprises', () => {
    assert.equal(planLabel('free'), 'Gratuite')
    assert.equal(planLabel('essentiel'), 'Essentiel')
    assert.equal(planLabel('pro'), 'Pro')
    assert.equal(planLabel('custom'), 'Sur mesure')
    assert.equal(planLabel('gold'), 'Gold')
    assert.equal(planLabel('inconnue'), 'inconnue')
  })
})

describe('contrôles des droits', () => {
  it('refuse une fonction que la formule ne comprend pas', () => {
    assert.equal(featureDenial(STANDARD_ENTITLEMENTS, 'mbcSearch'), null)
    const off = custom({ features: { ...STANDARD_ENTITLEMENTS.features, aiInterviews: false } })
    assert.match(featureDenial(off, 'aiInterviews') ?? '', /entretiens IA.*pas compris dans la formule/)
    assert.equal(featureDenial(off, 'cvExport'), null)
  })

  it('limite les offres actives seulement quand la formule en fixe un nombre', () => {
    assert.equal(activeJobsDenial(STANDARD_ENTITLEMENTS, 500), null)
    const three = custom({ maxActiveJobs: 3 })
    assert.equal(activeJobsDenial(three, 2), null)
    assert.match(activeJobsDenial(three, 3) ?? '', /3 offres actives/)
    assert.match(activeJobsDenial(custom({ maxActiveJobs: 1 }), 1) ?? '', /1 offre active /)
  })

  it('compte toutes les offres d\'un import dans la limite', () => {
    const ten = custom({ maxActiveJobs: 10 })
    assert.equal(activeJobsDenial(ten, 4, 6), null)
    assert.match(activeJobsDenial(ten, 4, 7) ?? '', /vous en avez 4 .* importez-en 6 au plus/)
    assert.equal(activeJobsDenial(STANDARD_ENTITLEMENTS, 400, 50), null)
  })

  it('limite les utilisateurs, invitations en attente et comptes désactivés compris', () => {
    assert.equal(usersDenial(STANDARD_ENTITLEMENTS, 14), null)
    assert.match(usersDenial(STANDARD_ENTITLEMENTS, 15) ?? '', /15 utilisateurs/)
    assert.equal(usersDenial(custom({ maxUsers: 40 }), 15), null)
  })
})
