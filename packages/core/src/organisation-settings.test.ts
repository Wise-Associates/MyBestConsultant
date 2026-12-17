import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { REWRITE_LIMIT_MAX, organisationSettingsOf, rewriteQuota, settingChangeSchema } from './organisation-settings'

describe('réglages d’une organisation par l’admin', () => {
  it('n’ouvre un service à nos frais que si l’admin l’a ouvert', () => {
    for (const key of ['aoClientLookup', 'posterPhotosUnlimited'] as const) {
      assert.equal(organisationSettingsOf({ [key]: true })[key], true)
      for (const value of [undefined, null, false, 'true', 1]) assert.equal(organisationSettingsOf({ [key]: value })[key], false)
    }
  })

  it('garde les réglages indépendants : en ouvrir un n’en change aucun autre', () => {
    const closed = { aoClientLookup: false, posterPhotosUnlimited: false, aoRewritePerDay: null }
    assert.deepEqual(organisationSettingsOf({}), closed)
    for (const one of [{ aoClientLookup: true }, { posterPhotosUnlimited: true }, { aoRewritePerDay: 1_000 }]) assert.deepEqual(organisationSettingsOf(one), { ...closed, ...one })
  })

  it('lit le nombre de rédactions, et revient à la formule sans réglage ou avec une valeur invalide', () => {
    for (const n of [0, 100, REWRITE_LIMIT_MAX]) assert.equal(organisationSettingsOf({ aoRewritePerDay: n }).aoRewritePerDay, n)
    for (const aoRewritePerDay of [undefined, null, -1, 1.5, '100', REWRITE_LIMIT_MAX + 1]) assert.equal(organisationSettingsOf({ aoRewritePerDay }).aoRewritePerDay, null)
  })

  it('remplace le nombre de la formule, 0 compris, hors du plafond commun', () => {
    assert.deepEqual(rewriteQuota(null, 30), { limit: 30, shared: true })
    assert.deepEqual(rewriteQuota(100, 30), { limit: 100, shared: false })
    assert.deepEqual(rewriteQuota(0, 30), { limit: 0, shared: false })
  })

  it('n’accepte du navigateur qu’un réglage connu et valide', () => {
    for (const ok of [{ aoClientLookup: true }, { posterPhotosUnlimited: true }, { aoRewritePerDay: 100 }, { aoRewritePerDay: null }]) assert.deepEqual(settingChangeSchema.parse(ok), ok)
    for (const bad of [null, {}, { aoClientLookup: 'oui' }, { posterPhotosUnlimited: 1 }, { aoClientLookup: true, posterPhotosUnlimited: true }, { aoRewritePerDay: -1 }, { aoRewritePerDay: 2.5 }, { aoRewritePerDay: REWRITE_LIMIT_MAX + 1 }, { suspendedAt: null }, { aoClientLookup: true, siret: '1' }]) {
      assert.equal(settingChangeSchema.safeParse(bad).success, false, JSON.stringify(bad))
    }
  })
})
