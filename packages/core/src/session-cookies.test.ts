import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { verifyIdentity } from './identity-cookie'
import { parseCookieDomain, sessionCookieDeletions, sessionCookieWrites } from './session-cookies'

const HOSTS = ['www.example.test', 'app.example.test']
const SECRET = 's'.repeat(40)
const NOW = Date.UTC(2026, 11, 8, 12)
const SESSION = { secret: 'secret-appwrite', userId: '6a1b2c3d4e5f60718293', $id: '6a1b2c3d4e5f6071ffff' }

describe('parseCookieDomain : domaine commun aux deux applications', () => {
  it('vide : nom d’hôte seul', () => {
    assert.equal(parseCookieDomain(undefined, HOSTS), undefined)
    assert.equal(parseCookieDomain('  ', HOSTS), undefined)
  })

  it('point initial facultatif, minuscules', () => {
    assert.equal(parseCookieDomain('.Example.test', HOSTS), 'example.test')
    assert.equal(parseCookieDomain('example.test', HOSTS), 'example.test')
  })

  it('domaine mal écrit ou qui ne couvre pas un des noms d’hôte : refus', () => {
    assert.throws(() => parseCookieDomain('test', HOSTS), /invalide/)
    assert.throws(() => parseCookieDomain('exa mple.test', HOSTS), /invalide/)
    assert.throws(() => parseCookieDomain('.autre.test', HOSTS), /ne couvre pas www\.example\.test/)
    assert.throws(() => parseCookieDomain('ample.test', HOSTS), /ne couvre pas/, 'un suffixe de texte n’est pas un domaine parent')
  })
})

describe('sessionCookieWrites', () => {
  it('session et rôle au nom d’hôte seul, même avec un domaine commun : le secret ne quitte jamais app', () => {
    const writes = sessionCookieWrites(SESSION, 'recruiter', { secure: true, identitySecret: SECRET, identityDomain: 'example.test' }, NOW)
    const byName = Object.fromEntries(writes.map(w => [w.name, w]))
    assert.equal(byName['mbc-session'].value, 'secret-appwrite')
    assert.equal(byName['mbc-session'].options.domain, undefined)
    assert.equal(byName['mbc-role'].options.domain, undefined)
    assert.equal(byName['mbc-session'].options.httpOnly, true)
    assert.equal(byName['mbc-role'].options.httpOnly, false)
  })

  it('cookie d’identité sur le domaine commun : signé, sans le secret de session', () => {
    const writes = sessionCookieWrites(SESSION, 'recruiter', { secure: true, identitySecret: SECRET, identityDomain: 'example.test' }, NOW)
    const identity = writes.find(w => w.name === 'mbc-identity')
    assert.ok(identity)
    assert.equal(identity.options.domain, 'example.test')
    assert.equal(identity.options.httpOnly, true)
    assert.ok(!identity.value.includes('secret-appwrite'))
    assert.deepEqual(verifyIdentity(identity.value, SECRET, NOW), { userId: SESSION.userId, sessionId: SESSION.$id, role: 'recruiter', expiresAt: NOW + 30 * 24 * 3600 * 1000 })
    assert.ok(writes.every(w => w.options.secure && w.options.sameSite === 'lax' && w.options.path === '/' && w.options.maxAge > 0))
  })

  it('sans clé : pas de cookie d’identité (comme avant la séparation)', () => {
    const writes = sessionCookieWrites(SESSION, 'candidate', { secure: false }, NOW)
    assert.deepEqual(writes.map(w => w.name), ['mbc-session', 'mbc-role'])
  })
})

describe('sessionCookieDeletions', () => {
  it('chaque cookie effacé avec le domaine de son écriture, durée nulle', () => {
    const deletions = sessionCookieDeletions({ secure: true, identityDomain: 'example.test' })
    assert.deepEqual(deletions.map(d => [d.name, d.options.domain]), [['mbc-session', undefined], ['mbc-role', undefined], ['mbc-identity', 'example.test']])
    assert.ok(deletions.every(d => d.value === '' && d.options.maxAge === 0))
  })
})

describe('sessionCookieDeletions sans clé', () => {
  it('cookie d’identité effacé quand même (clé retirée d’app)', () => {
    assert.deepEqual(sessionCookieDeletions({ secure: true }).map(d => d.name), ['mbc-session', 'mbc-role', 'mbc-identity'])
  })
})
