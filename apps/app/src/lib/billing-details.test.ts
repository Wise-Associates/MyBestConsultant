import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_BILLING_DETAILS, billingDetailsOf, hasBillingDetails, parseBillingDetails, prefilledDetails } from './billing-details'

// Entreprise fictive : SIREN 732829320 et sa clé de TVA (44), souvent cités en exemple dans la documentation publique.
const VALID = {
  name: ' Cabinet Exemple ', line1: '1 rue de la Paix', line2: '', postalCode: '75002', city: 'Paris',
  siret: '732 829 320 00074', vatNumber: 'fr 44 732829320', email: 'compta@exemple.fr',
}
const errorOf = (patch: Record<string, unknown>) => (parseBillingDetails({ ...VALID, ...patch }) as { error: string }).error

describe('coordonnées de facturation', () => {
  it('normalise le SIRET et le n° de TVA', () => {
    const parsed = parseBillingDetails(VALID)
    assert.ok('details' in parsed)
    assert.deepEqual(parsed.details, { ...VALID, name: 'Cabinet Exemple', siret: '73282932000074', vatNumber: 'FR44732829320' })
  })

  it('exige tout ce qu\'une facture doit montrer', () => {
    assert.match(errorOf({ name: ' ' }), /Nom/)
    assert.match(errorOf({ line1: '' }), /Adresse/)
    assert.match(errorOf({ postalCode: '1000' }), /5 chiffres/)
    assert.match(errorOf({ city: '' }), /Ville/)
    assert.match(errorOf({ email: 'compta' }), /e-mail/)
    assert.ok('error' in parseBillingDetails(null))
    assert.ok('error' in parseBillingDetails({ ...VALID, city: 42 }))
  })

  it('laisse le SIRET facultatif mais refuse un faux', () => {
    for (const siret of ['', '  ']) {
      const parsed = parseBillingDetails({ ...VALID, siret })
      assert.ok('details' in parsed)
      assert.equal(parsed.details.siret, '')
      assert.equal(parsed.details.vatNumber, 'FR44732829320')
    }
    assert.match(errorOf({ siret: '73282932000075' }), /SIRET invalide/)
    assert.match(errorOf({ siret: '732829320' }), /SIRET invalide/)
  })

  it('laisse le n° de TVA facultatif mais refuse un faux ou celui d\'une autre entreprise', () => {
    assert.ok('details' in parseBillingDetails({ ...VALID, vatNumber: '' }))
    assert.match(errorOf({ vatNumber: 'FR45732829320' }), /TVA invalide/)
    assert.match(errorOf({ vatNumber: 'DE123456789' }), /TVA invalide/)
    assert.match(errorOf({ siret: '35600000000048' }), /même entreprise/)
  })

  it('relit ce que Stripe a enregistré', () => {
    const details = billingDetailsOf({
      name: 'Cabinet Exemple', email: 'compta@exemple.fr', address: { line1: '1 rue de la Paix', line2: null, postal_code: '75002', city: 'Paris' },
      invoice_settings: { custom_fields: [{ name: 'SIRET', value: '73282932000074' }] }, tax_ids: { data: [{ type: 'eu_vat', value: 'FR44732829320' }] },
    })
    assert.equal(hasBillingDetails(details), true)
    assert.deepEqual(billingDetailsOf({}), EMPTY_BILLING_DETAILS)
    assert.equal(hasBillingDetails(billingDetailsOf({ name: 'Cabinet Exemple', email: 'compta@exemple.fr' })), false)
  })

  it('préremplit seulement les champs vides', () => {
    const filled = prefilledDetails({ ...EMPTY_BILLING_DETAILS, name: 'Déjà saisi' }, { name: 'Organisation', siret: '73282932000074' })
    assert.equal(filled.name, 'Déjà saisi')
    assert.equal(filled.siret, '73282932000074')
    assert.equal(filled.city, '')
  })

  it('ne remet pas un SIRET retiré de coordonnées suffisantes', () => {
    const saved = { ...VALID, siret: '', vatNumber: '' }
    assert.equal(hasBillingDetails(saved), true)
    assert.equal(prefilledDetails(saved, { siret: '73282932000074' }).siret, '')
  })
})
