import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  FEATURES, FULL_ENTITLEMENTS, PAID_PLAN_ENTITLEMENTS, UNPAID_ENTITLEMENTS, accessClosure, activeJobsDenial, entitlementsOf as entitlementsAt, featureDenial,
  lowerOf, planEntitlements, planLabel, trialEndsAt, usersDenial, type AccessClock, type Entitlements, type TenantPlan,
} from './plans'

const custom = (patch: Partial<Entitlements>): Entitlements => ({ ...FULL_ENTITLEMENTS, ...patch })

/** Fin de l'essai pas encore appliquée (variable absente) : droits d'une formule sans tenir compte de sa date. */
const NOT_ENFORCED: AccessClock = { now: new Date('2027-01-10T10:00:00.000Z'), trialEnforcedSince: null }
const entitlementsOf = (tenant: Omit<TenantPlan, 'trialMonths'>, terms?: Entitlements | null) => entitlementsAt({ ...tenant, trialMonths: null }, terms, NOT_ENFORCED)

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

  it('ferme les fonctions payantes d\'une formule résiliée ou impayée (décision du 2026-12-30)', () => {
    for (const subscriptionStatus of ['past_due', 'cancelled', 'canceled', 'suspended', 'refunded', 'inconnu']) {
      for (const plan of ['essentiel', 'pro', 'gold', 'max', 'custom', 'free']) {
        const e = entitlementsOf({ plan, subscriptionStatus })
        const label = `${plan} ${subscriptionStatus}`
        assert.equal(e.maxActiveJobs, 0, label)
        assert.ok(FEATURES.every(f => !e.features[f]), label)
        // Les comptes et les entretiens déjà envoyés (quota d'IA de la salle) restent.
        assert.equal(e.maxUsers, 15, label)
        assert.equal(e.dailyQuotas.interviewAi, 500, label)
        assert.ok(e.closure, label)
      }
    }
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
    assert.equal(unpaid.maxActiveJobs, 0)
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

describe('fin de l\'essai gratuit (décision du 2026-12-30)', () => {
  const since = new Date('2027-01-15T00:00:00.000Z')
  const at = (iso: string): AccessClock => ({ now: new Date(iso), trialEnforcedSince: since })
  const trial = (createdAt: string, trialMonths: number | null = null) => ({ plan: 'free', subscriptionStatus: 'active', $createdAt: createdAt, trialMonths })

  it('dure 6 mois à partir de l\'inscription, dernier jour du mois compris', () => {
    assert.equal(trialEndsAt('2027-03-10T08:00:00.000Z', since, null)?.toISOString(), '2027-09-10T08:00:00.000Z')
    assert.equal(trialEndsAt('2027-08-31T08:00:00.000Z', since, null)?.toISOString(), '2028-02-29T08:00:00.000Z')
  })

  it('laisse 30 jours après la mise en production aux organisations déjà au-delà de 6 mois', () => {
    assert.equal(trialEndsAt('2026-01-01T00:00:00.000Z', since, null)?.toISOString(), '2027-02-14T00:00:00.000Z')
    // Date de création illisible : jamais fermée avant ce délai.
    assert.equal(trialEndsAt(undefined, since, null)?.toISOString(), '2027-02-14T00:00:00.000Z')
    assert.equal(accessClosure(trial('2026-01-01T00:00:00.000Z'), at('2027-02-13T23:59:59.000Z')), null)
    assert.equal(accessClosure(trial('2026-01-01T00:00:00.000Z'), at('2027-02-14T00:00:00.000Z')), 'trial_ended')
  })

  it('n\'est pas appliquée sans date de mise en production', () => {
    assert.equal(trialEndsAt('2020-01-01T00:00:00.000Z', null, 1), null)
    assert.equal(accessClosure(trial('2020-01-01T00:00:00.000Z'), NOT_ENFORCED), null)
  })

  it('suit la durée choisie par l\'admin, plus courte ou plus longue', () => {
    const created = '2027-03-10T08:00:00.000Z'
    assert.equal(trialEndsAt(created, since, 1)?.toISOString(), '2027-04-10T08:00:00.000Z')
    assert.equal(trialEndsAt(created, since, 12)?.toISOString(), '2028-03-10T08:00:00.000Z')
    const clock = at('2027-10-01T00:00:00.000Z')
    assert.equal(accessClosure(trial(created), clock), 'trial_ended')
    assert.equal(accessClosure(trial(created, 12), clock), null)
    assert.equal(entitlementsAt(trial(created, 1), null, at('2027-04-11T00:00:00.000Z')).closure, 'trial_ended')
  })

  it('garde les 30 jours après la mise en production, même pour une durée choisie par l\'admin', () => {
    // Prolongée à 8 mois, une organisation de 12 mois ne se ferme pas plus tôt que sans réglage.
    for (const months of [null, 1, 8]) assert.equal(trialEndsAt('2026-01-01T00:00:00.000Z', since, months)?.toISOString(), '2027-02-14T00:00:00.000Z', String(months))
  })

  it('ferme les fonctions payantes de l\'essai terminé, et dit quoi faire', () => {
    const ended = entitlementsAt(trial('2026-01-01T00:00:00.000Z'), null, at('2027-06-01T00:00:00.000Z'))
    assert.equal(ended.closure, 'trial_ended')
    assert.equal(ended.maxActiveJobs, 0)
    assert.match(featureDenial(ended, 'mbcSearch') ?? '', /essai gratuit est terminé.*Abonnement/)
    assert.match(activeJobsDenial(ended, 7) ?? '', /essai gratuit est terminé.*Abonnement/)
  })

  it('ne ferme jamais une formule payée en cours, même ancienne', () => {
    for (const plan of ['essentiel', 'pro', 'custom', 'gold', 'max']) {
      for (const subscriptionStatus of ['active', 'trialing']) {
        const tenant = { plan, subscriptionStatus, $createdAt: '2020-01-01T00:00:00.000Z', trialMonths: 1 }
        assert.equal(accessClosure(tenant, at('2030-01-01T00:00:00.000Z')), null, plan)
      }
    }
  })

  it('distingue l\'abonnement impayé, la suspension par l\'équipe et l\'essai terminé', () => {
    const clock = at('2030-01-01T00:00:00.000Z')
    const of = (subscriptionStatus: string | null, plan = 'pro') => accessClosure({ plan, subscriptionStatus, $createdAt: '2026-01-01T00:00:00.000Z', trialMonths: null }, clock)
    assert.equal(of('past_due'), 'unpaid')
    assert.equal(of('cancelled'), 'unpaid')
    assert.equal(of('suspended'), 'suspended')
    assert.equal(of('refunded'), 'suspended')
    // Jamais abonnée (organisation créée sans statut) : suit l'essai.
    assert.equal(of(null, 'free'), 'trial_ended')
    assert.match(featureDenial(entitlementsAt({ plan: 'pro', subscriptionStatus: 'past_due', trialMonths: null }, null, clock), 'aiInterviews') ?? '', /plus en cours.*Abonnement/)
    assert.match(featureDenial(entitlementsAt({ plan: 'pro', subscriptionStatus: 'suspended', trialMonths: null }, null, clock), 'aiInterviews') ?? '', /suspendu.*contactez-nous/)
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
