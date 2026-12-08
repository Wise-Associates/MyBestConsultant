import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isOAuthProvider, oauthStateMatches } from './oauth-state'

describe('oauthStateMatches : retour OAuth lancé depuis ce navigateur', () => {
  it('même valeur : accepté', () => {
    assert.equal(oauthStateMatches('abc123', 'abc123'), true)
  })

  it('cookie absent (lien préparé par un tiers), valeur absente ou différente : refusé', () => {
    assert.equal(oauthStateMatches('abc123', undefined), false)
    assert.equal(oauthStateMatches(null, 'abc123'), false)
    assert.equal(oauthStateMatches('abc124', 'abc123'), false)
    assert.equal(oauthStateMatches('abc', 'abc123'), false)
    assert.equal(oauthStateMatches('', ''), false)
  })
})

describe('isOAuthProvider', () => {
  it('Google et LinkedIn seulement', () => {
    assert.equal(isOAuthProvider('google'), true)
    assert.equal(isOAuthProvider('linkedin'), true)
    assert.equal(isOAuthProvider('github'), false)
    assert.equal(isOAuthProvider(null), false)
  })
})
