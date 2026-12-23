import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RAG_LOOKUP_MAX, parseRagIds, ragLookupRefusal } from './rag-id-lookup'

describe('parseRagIds', () => {
  const a = '6a1b2c3d4e5f60718293'
  const b = 'Profil_Importe-1'

  it('accepte une liste collée (lignes, espaces, virgules), sans doublon, dans l\'ordre, casse gardée', () => {
    assert.deepEqual(parseRagIds(`${a}\n ${b}, ${a};`), { ok: true, ids: [a, b] })
  })

  it('refuse une saisie vide', () => {
    assert.equal(parseRagIds('  \n ').ok, false)
  })

  it('refuse toute la liste si un identifiant est mal formé, et le cite', () => {
    for (const bad of ['../users', 'a/b', 'x'.repeat(37), 'id?x=1']) {
      const r = parseRagIds(`${a} ${bad}`)
      assert.equal(r.ok, false, bad)
      assert.ok(!r.ok && r.error.includes(bad), bad)
    }
  })

  it(`refuse plus de ${RAG_LOOKUP_MAX} identifiants`, () => {
    const many = Array.from({ length: RAG_LOOKUP_MAX + 1 }, (_, i) => `6a1b2c3d4e5f607182${i.toString(16).padStart(2, '0')}`)
    assert.equal(parseRagIds(many.join(' ')).ok, false)
    assert.equal(parseRagIds(many.slice(0, RAG_LOOKUP_MAX).join(' ')).ok, true)
  })
})

describe('ragLookupRefusal', () => {
  it('refuse un visiteur, un candidat, un recruteur (quelle que soit son organisation) et un chasseur', () => {
    for (const user of [null, { role: 'candidate' }, { role: 'recruiter' }, { role: 'hunter' }]) {
      assert.equal(ragLookupRefusal(user), 'Non autorisé')
    }
  })

  it('accepte l\'admin', () => {
    assert.equal(ragLookupRefusal({ role: 'admin' }), null)
  })
})
