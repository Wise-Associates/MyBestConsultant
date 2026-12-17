import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ragDocumentId } from './cv-rag'
import { RAG_LOOKUP_MAX, matchRagIds, parseRagIds, ragLookupRefusal } from './rag-id-lookup'

const SECRET = 'clé-de-test-des-identifiants-rag-assez-longue'
const cl = (c: string) => 'cl' + c.repeat(34)

describe('parseRagIds', () => {
  const a = ragDocumentId(cl('a'), SECRET)
  const b = ragDocumentId(cl('b'), SECRET)

  it('accepte une liste collée (lignes, espaces, virgules), sans doublon, dans l\'ordre', () => {
    assert.deepEqual(parseRagIds(`${a}\n ${b.toUpperCase()}, ${a};`), { ok: true, ids: [a, b] })
  })

  it('refuse une saisie vide', () => {
    assert.equal(parseRagIds('  \n ').ok, false)
  })

  it('refuse toute la liste si un identifiant est mal formé, et le cite', () => {
    const r = parseRagIds(`${a} cv123 ${'cl' + 'a'.repeat(34)}`)
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.error, /cv123/)
  })

  it(`refuse plus de ${RAG_LOOKUP_MAX} identifiants`, () => {
    const many = Array.from({ length: RAG_LOOKUP_MAX + 1 }, (_, i) => ragDocumentId(`cl${i.toString(16).padStart(34, '0')}`, SECRET))
    assert.equal(parseRagIds(many.join(' ')).ok, false)
    assert.equal(parseRagIds(many.slice(0, RAG_LOOKUP_MAX).join(' ')).ok, true)
  })
})

describe('matchRagIds', () => {
  it('relie chaque identifiant demandé à sa classification, avec la même clé que l\'API', () => {
    const wanted = new Set([ragDocumentId(cl('b'), SECRET), ragDocumentId(cl('d'), SECRET)])
    const found = new Map<string, string>()
    matchRagIds([cl('a'), cl('b')], wanted, SECRET, found)
    matchRagIds([cl('c'), cl('d')], wanted, SECRET, found)
    assert.deepEqual([...found.values()], [cl('b'), cl('d')])
  })

  it('ne trouve rien avec une autre clé', () => {
    const found = new Map<string, string>()
    matchRagIds([cl('a')], new Set([ragDocumentId(cl('a'), SECRET)]), 'une-autre-clé-tout-aussi-longue-que-la-première', found)
    assert.equal(found.size, 0)
  })
})

describe('ragLookupRefusal', () => {
  it('refuse un visiteur, un candidat, un recruteur (quelle que soit son organisation) et un chasseur', () => {
    for (const user of [null, { role: 'candidate' }, { role: 'recruiter' }, { role: 'hunter' }]) {
      assert.equal(ragLookupRefusal(user, SECRET), 'Non autorisé')
    }
  })

  it('refuse l\'admin si RAG_ID_KEY manque ou est trop courte', () => {
    assert.match(ragLookupRefusal({ role: 'admin' }, undefined) ?? '', /RAG_ID_KEY/)
    assert.match(ragLookupRefusal({ role: 'admin' }, 'courte') ?? '', /RAG_ID_KEY/)
  })

  it('accepte l\'admin avec la clé', () => {
    assert.equal(ragLookupRefusal({ role: 'admin' }, SECRET), null)
  })
})
