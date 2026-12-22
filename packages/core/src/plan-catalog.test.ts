import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { COMPARISON_COLUMNS, COMPARISON_ROWS, PAID_PLAN_CARDS, PLAN_CARDS, PRICING_FAQ, checkoutLabel } from './plan-catalog'
import { FEATURES, PLAN_PRICE_CENTS } from './plans'

describe('formules présentées', () => {
  it('affiche les prix que Stripe facture', () => {
    for (const card of PAID_PLAN_CARDS) assert.equal(card.priceLabel, `${PLAN_PRICE_CENTS[card.id] / 100} €`)
    assert.equal(checkoutLabel('pro'), 'Pro — 199 €/mois')
    assert.equal(COMPARISON_COLUMNS[1].sub, `${PLAN_PRICE_CENTS.essentiel / 100} € / mois`)
  })

  it('présente l\'essai puis les formules payées', () => {
    assert.deepEqual(PLAN_CARDS.map(c => c.id), ['essai', 'essentiel', 'pro'])
    assert.deepEqual(PAID_PLAN_CARDS.map(c => c.id), ['essentiel', 'pro'])
  })

  it('promet dans le tableau et sur les cartes les droits que le serveur applique (plans.ts)', () => {
    const cells = (label: string) => COMPARISON_ROWS.find(r => r.label === label)?.cells
    assert.deepEqual(cells('Annonces actives simultanément'), ['Sans limite', '3', '5', 'Selon vos besoins'])
    assert.deepEqual(cells('Utilisateurs'), ['15', '15', '15', 'Selon vos besoins'])
    assert.deepEqual(cells('Screening CV par IA'), [true, true, true, 'Au choix'])
    assert.deepEqual(cells('Entretien virtuel par IA'), [true, false, true, 'Au choix'])
    assert.deepEqual(cells('Sélection automatique des meilleurs profils'), [true, false, true, 'Au choix'])
    assert.deepEqual(cells('Téléphone des profils MBC Search'), [false, true, true, 'Au choix'])
    for (const label of ['MBC Search, recherche de profils', 'Suivi de vos appels d’offres reçus par e-mail', 'Export des CV au format cabinet']) {
      assert.deepEqual(cells(label), [true, true, true, 'Au choix'], label)
    }
    // Une ligne « Au choix » par fonction réservée : une fonction ajoutée à plans.ts sans ligne fait échouer ce test.
    assert.equal(COMPARISON_ROWS.filter(r => r.cells[3] === 'Au choix').length, FEATURES.length)
    const [essentiel, pro] = PAID_PLAN_CARDS
    assert.ok(essentiel.features.includes('Jusqu’à 3 annonces actives simultanément'))
    assert.ok(pro.features.includes('Jusqu’à 5 annonces actives simultanément'))
  })

  it('remplit chaque case du tableau de comparaison, sans texte à compléter', () => {
    for (const row of COMPARISON_ROWS) {
      assert.equal(row.cells.length, COMPARISON_COLUMNS.length, row.label)
      for (const cell of row.cells) if (typeof cell === 'string') assert.doesNotMatch(cell, /\[|à confirmer/i, row.label)
    }
    for (const { answer } of PRICING_FAQ) assert.doesNotMatch(answer, /\[|à rédiger/i)
  })
})
