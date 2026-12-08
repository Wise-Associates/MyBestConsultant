import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseIdentitySecret, signIdentity, verifyIdentity, type Identity } from './identity-cookie'

const SECRET = 'a'.repeat(40)
const NOW = Date.UTC(2026, 11, 8, 12)
const identity: Identity = { userId: '6a1b2c3d4e5f60718293', sessionId: '6a1b2c3d4e5f6071ffff', role: 'candidate', expiresAt: NOW + 3_600_000 }

describe('cookie d’identité', () => {
  it('signé puis relu : même identité', () => {
    assert.deepEqual(verifyIdentity(signIdentity(identity, SECRET), SECRET, NOW), identity)
  })

  it('expiré, autre clé, absent : refusé', () => {
    const token = signIdentity(identity, SECRET)
    assert.equal(verifyIdentity(token, SECRET, identity.expiresAt), null)
    assert.equal(verifyIdentity(token, 'b'.repeat(40), NOW), null)
    assert.equal(verifyIdentity(undefined, SECRET, NOW), null)
  })

  it('contenu modifié (rôle, compte) : signature refusée', () => {
    const [, signature] = signIdentity(identity, SECRET).split('.')
    const forged = Buffer.from(JSON.stringify({ u: identity.userId, s: identity.sessionId, r: 'admin', e: identity.expiresAt })).toString('base64url')
    assert.equal(verifyIdentity(`${forged}.${signature}`, SECRET, NOW), null)
  })

  it('bien signé mais invalide (rôle inconnu, identifiant qui n’en est pas un) : refusé', () => {
    assert.equal(verifyIdentity(signIdentity({ ...identity, role: 'root' as Identity['role'] }, SECRET), SECRET, NOW), null)
    assert.equal(verifyIdentity(signIdentity({ ...identity, userId: '../../users/x' }, SECRET), SECRET, NOW), null)
    assert.equal(verifyIdentity(signIdentity({ ...identity, sessionId: '' }, SECRET), SECRET, NOW), null)
  })

  it('mal formé : refusé sans lever', () => {
    for (const token of ['', 'abc', 'a.b.c', '.', 'e30.', `${Buffer.from('pas du json').toString('base64url')}.x`]) {
      assert.equal(verifyIdentity(token, SECRET, NOW), null, token)
    }
  })
})

describe('parseIdentitySecret', () => {
  it('vide : désactivé ; trop courte : refusée', () => {
    assert.equal(parseIdentitySecret(undefined), undefined)
    assert.equal(parseIdentitySecret(' '), undefined)
    assert.throws(() => parseIdentitySecret('court'), /32 caractères/)
    assert.equal(parseIdentitySecret(SECRET), SECRET)
  })
})
