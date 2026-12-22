import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  FEATURES, FULL_ENTITLEMENTS, PAID_PLAN_ENTITLEMENTS, UNPAID_ENTITLEMENTS, activeJobsDenial, entitlementsOf, featureDenial, lowerOf, planEntitlements,
  planLabel, usersDenial, type Entitlements,
} from './plans'

const custom = (patch: Partial<Entitlements>): Entitlements => ({ ...FULL_ENTITLEMENTS, ...patch })

describe('formules et droits des organisations', () => {
  it('donne à Essentiel et Pro les droits promis par la page des formules', () => {
    for (const subscriptionStatus of ['active', 'trialing']) {
      const essentiel = entitlementsOf({ plan: 'essentiel', subscriptionStatus })
      assert.equal(essentiel.maxActiveJobs, 3)
      assert.equal(essentiel.features.aiScreening, true)
      assert.equal(essentiel.features.aiInterviews, false)
      assert.equal(essentiel.features.autoSelection, false)
      // MBC Search, appels d'offres, export des CV et téléphones : compris dans les deux formules (décision du 2026-12-22).
      for (const f of ['mbcSearch', 'mbcPhone', 'aoSourcing', 'cvExport'] as const) assert.equal(essentiel.features[f], true, f)
      const pro = entitlementsOf({ plan: 'pro', subscriptionStatus })
      assert.equal(pro.maxActiveJobs, 5)
      assert.ok(FEATURES.every(f => pro.features[f]))
      for (const e of [essentiel, pro]) {
        assert.equal(e.maxUsers, 15)
        assert.deepEqual(e.dailyQuotas, FULL_ENTITLEMENTS.dailyQuotas)
      }
    }
  })

  it('garde tous les droits aux anciennes formules de l\'admin et à la plateforme', () => {
    for (const plan of ['gold', 'max', 'custom']) assert.deepEqual(entitlementsOf({ plan, subscriptionStatus: 'active' }), FULL_ENTITLEMENTS, plan)
    assert.equal(FULL_ENTITLEMENTS.maxUsers, 15)
    assert.equal(FULL_ENTITLEMENTS.maxActiveJobs, null)
    assert.ok(FEATURES.every(f => FULL_ENTITLEMENTS.features[f]))
    assert.deepEqual(FULL_ENTITLEMENTS.dailyQuotas, {
      mbcSearch: 300, mbcReveal: 100, mbcPhone: 20, cvExport: 20, aoSourcing: 20, aoRewrite: 30, aoRetry: 30, vivierMatching: 200, interviewAi: 500,
      // Nouveau le 2026-12-08 (ADR 0067) : les imports dans les viviers n'avaient pas de limite.
      vivierImport: 300,
    })
  })

  it('laisse à l\'essai (formule gratuite) tous les droits sans limite d\'offres, sauf le téléphone de MBC Search', () => {
    for (const tenant of [
      { plan: 'free', subscriptionStatus: 'active' }, { plan: 'free', subscriptionStatus: 'trialing' }, { plan: 'free' },
      { plan: '', subscriptionStatus: 'active' }, { plan: undefined }, { plan: null, subscriptionStatus: 'active' }, { plan: '__proto__', subscriptionStatus: 'active' },
    ]) {
      assert.deepEqual(entitlementsOf(tenant), UNPAID_ENTITLEMENTS, JSON.stringify(tenant))
    }
    assert.equal(UNPAID_ENTITLEMENTS.maxActiveJobs, null)
    assert.equal(UNPAID_ENTITLEMENTS.features.mbcPhone, false)
    assert.deepEqual({ ...UNPAID_ENTITLEMENTS, features: { ...UNPAID_ENTITLEMENTS.features, mbcPhone: true } }, FULL_ENTITLEMENTS)
    assert.match(featureDenial(UNPAID_ENTITLEMENTS, 'mbcPhone') ?? '', /téléphone.*pas compris dans la formule/)
    // Offre sur mesure : le téléphone seulement si l'offre le comprend et qu'elle est payée.
    const withPhone = custom({})
    assert.equal(entitlementsOf({ plan: 'custom', subscriptionStatus: 'active' }, withPhone).features.mbcPhone, true)
    assert.equal(entitlementsOf({ plan: 'custom', subscriptionStatus: 'past_due' }, withPhone).features.mbcPhone, false)
  })

  it('ne rend pas les droits de l\'essai à une formule Essentiel ou Pro qui n\'est plus payée', () => {
    for (const subscriptionStatus of ['past_due', 'cancelled', 'canceled', 'suspended', 'refunded', undefined]) {
      const essentiel = entitlementsOf({ plan: 'essentiel', subscriptionStatus })
      assert.equal(essentiel.maxActiveJobs, 3, String(subscriptionStatus))
      assert.equal(essentiel.features.aiInterviews, false, String(subscriptionStatus))
      assert.equal(essentiel.features.mbcPhone, false, String(subscriptionStatus))
      const pro = entitlementsOf({ plan: 'pro', subscriptionStatus })
      assert.equal(pro.maxActiveJobs, 5, String(subscriptionStatus))
      assert.equal(pro.features.mbcPhone, false, String(subscriptionStatus))
    }
    // Anciennes formules et « custom » sans offre, impayées : l'essai, comme avant.
    assert.deepEqual(entitlementsOf({ plan: 'gold', subscriptionStatus: 'past_due' }), UNPAID_ENTITLEMENTS)
  })

  it('lit les droits d\'une formule par son nom', () => {
    assert.equal(planEntitlements('essentiel'), PAID_PLAN_ENTITLEMENTS.essentiel)
    assert.equal(planEntitlements('pro'), PAID_PLAN_ENTITLEMENTS.pro)
    assert.equal(planEntitlements('max'), FULL_ENTITLEMENTS)
    assert.equal(planEntitlements('free'), UNPAID_ENTITLEMENTS)
    assert.equal(planEntitlements('constructor'), UNPAID_ENTITLEMENTS)
  })

  it('applique les conditions d\'une offre sur mesure payée à la seule formule « custom »', () => {
    const terms = custom({ maxUsers: 40, maxActiveJobs: 12 })
    assert.equal(entitlementsOf({ plan: 'custom', subscriptionStatus: 'active' }, terms), terms)
    assert.deepEqual(entitlementsOf({ plan: 'pro', subscriptionStatus: 'active' }, terms), PAID_PLAN_ENTITLEMENTS.pro)
    // Formule « custom » sans conditions lues (offre retirée, ou réglée avec l'équipe) : tous les droits, comme avant.
    assert.deepEqual(entitlementsOf({ plan: 'custom', subscriptionStatus: 'active' }, null), FULL_ENTITLEMENTS)
  })

  it('ne laisse aux offres impayées que les plus bas de l\'offre et des droits standard', () => {
    const generous = custom({ maxUsers: 100, dailyQuotas: { ...FULL_ENTITLEMENTS.dailyQuotas, interviewAi: 5000 } })
    for (const status of ['past_due', 'cancelled', 'suspended', undefined]) {
      const e = entitlementsOf({ plan: 'custom', subscriptionStatus: status }, generous)
      assert.equal(e.maxUsers, 15, String(status))
      assert.equal(e.dailyQuotas.interviewAi, 500, String(status))
    }
    // Une offre qui retire des droits ne les regagne pas en n'étant pas payée.
    const narrow = custom({ maxActiveJobs: 3, features: { ...FULL_ENTITLEMENTS.features, aiInterviews: false } })
    const unpaid = entitlementsOf({ plan: 'custom', subscriptionStatus: 'past_due' }, narrow)
    assert.equal(unpaid.maxActiveJobs, 3)
    assert.equal(unpaid.features.aiInterviews, false)
    assert.deepEqual(lowerOf(FULL_ENTITLEMENTS, FULL_ENTITLEMENTS), FULL_ENTITLEMENTS)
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
  it('refuse une fonction que la formule ne comprend pas, et dit où changer de formule', () => {
    assert.equal(featureDenial(FULL_ENTITLEMENTS, 'mbcSearch'), null)
    const essentiel = PAID_PLAN_ENTITLEMENTS.essentiel
    assert.match(featureDenial(essentiel, 'aiInterviews') ?? '', /entretiens virtuels par IA ne sont pas compris dans la formule .* Abonnement/)
    assert.match(featureDenial(essentiel, 'autoSelection') ?? '', /sélection automatique .* pas comprise/)
    assert.equal(featureDenial(essentiel, 'aiScreening'), null)
    assert.equal(featureDenial(essentiel, 'cvExport'), null)
  })

  it('limite les offres actives seulement quand la formule en fixe un nombre', () => {
    assert.equal(activeJobsDenial(FULL_ENTITLEMENTS, 500), null)
    const three = custom({ maxActiveJobs: 3 })
    assert.equal(activeJobsDenial(three, 2), null)
    assert.match(activeJobsDenial(three, 3) ?? '', /3 offres actives/)
    assert.match(activeJobsDenial(custom({ maxActiveJobs: 1 }), 1) ?? '', /1 offre active /)
  })

  it('compte toutes les offres d\'un import dans la limite', () => {
    const ten = custom({ maxActiveJobs: 10 })
    assert.equal(activeJobsDenial(ten, 4, 6), null)
    assert.match(activeJobsDenial(ten, 4, 7) ?? '', /vous en avez 4 .* importez-en 6 au plus/)
    assert.equal(activeJobsDenial(FULL_ENTITLEMENTS, 400, 50), null)
  })

  it('limite les utilisateurs, invitations en attente et comptes désactivés compris', () => {
    assert.equal(usersDenial(FULL_ENTITLEMENTS, 14), null)
    assert.match(usersDenial(FULL_ENTITLEMENTS, 15) ?? '', /15 utilisateurs/)
    assert.equal(usersDenial(custom({ maxUsers: 40 }), 15), null)
  })
})
