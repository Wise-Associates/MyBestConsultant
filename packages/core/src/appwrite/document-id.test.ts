import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isDocumentId } from './document-id'

describe('isDocumentId : identifiant collé dans l’adresse par le SDK Appwrite', () => {
  it('identifiants Appwrite acceptés', () => {
    for (const id of ['6a1b2c3d4e5f60718293', 'ao6a1b2c3d4e5f6', 'a.b_c-d']) assert.equal(isDocumentId(id), true, id)
  })

  it('chemin vers une autre collection refusé (revue de sécurité du 2026-12-08, viviers)', () => {
    for (const id of ['../../users/documents/abc', '..', '../x', 'a/b', 'abc?x=1', '#a', '', 'a'.repeat(37), null, 42]) {
      assert.equal(isDocumentId(id), false, JSON.stringify(id))
    }
  })
})
