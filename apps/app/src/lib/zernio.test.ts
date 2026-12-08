import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createPostBody, errorMessage, idempotencyKey, isOrganizationUrn, publishOnZernio, readAccount, readCreateResponse, readPost } from './zernio'

const IMAGE = 'https://mybestconsultant.fr/api/social/poster/abc.png'

describe('createPostBody', () => {
  it('publie tout de suite le texte et l’affiche sur le compte du réseau', () => {
    assert.deepEqual(createPostBody({ network: 'instagram', accountId: 'acc-ig' }, 'Légende', IMAGE), {
      content: 'Légende', publishNow: true, mediaItems: [{ url: IMAGE, type: 'image' }],
      platforms: [{ platform: 'instagram', accountId: 'acc-ig' }],
    })
  })

  it('publie sur la page entreprise LinkedIn configurée, jamais sur le profil par défaut', () => {
    const body = createPostBody({ network: 'linkedin', accountId: 'acc-li', linkedinOrganizationUrn: 'urn:li:organization:123' }, 'Texte', IMAGE)
    assert.deepEqual(body.platforms, [{ platform: 'linkedin', accountId: 'acc-li', platformSpecificData: { organizationUrn: 'urn:li:organization:123' } }])
  })

  it('nomme X « twitter » et passe la page Facebook quand elle est donnée', () => {
    assert.equal(createPostBody({ network: 'x', accountId: 'acc-x' }, 'Tweet', IMAGE).platforms[0].platform, 'twitter')
    assert.deepEqual(createPostBody({ network: 'facebook', accountId: 'acc-fb', facebookPageId: 'p1' }, 'Texte', IMAGE).platforms[0],
      { platform: 'facebook', accountId: 'acc-fb', platformSpecificData: { pageId: 'p1' } })
    assert.equal('platformSpecificData' in createPostBody({ network: 'facebook', accountId: 'acc-fb' }, 'Texte', IMAGE).platforms[0], false)
  })
})

describe('isOrganizationUrn et idempotencyKey', () => {
  it('reconnaît une page entreprise LinkedIn', () => {
    assert.equal(isOrganizationUrn('urn:li:organization:111111111'), true)
    for (const v of ['', '111111111', 'urn:li:person:abc', 'urn:li:organization:']) assert.equal(isOrganizationUrn(v), false, v)
  })

  it('change de clé à chaque essai, pas d’un appel à l’autre du même essai', () => {
    assert.equal(idempotencyKey('pub1', 'linkedin', 1), 'pub1-linkedin-1')
    assert.notEqual(idempotencyKey('pub1', 'linkedin', 1), idempotencyKey('pub1', 'linkedin', 2))
    assert.ok(idempotencyKey('x'.repeat(300), 'x', 1).length <= 255)
  })
})

describe('readPost', () => {
  it('lit un post publié avec son adresse (exemple de la documentation)', () => {
    const body = { post: { _id: '65f1c0a9e2b5af0012ab34cd', status: 'published', platforms: [{ platform: 'facebook', status: 'published', platformPostUrl: 'https://www.facebook.com/p/1' }] } }
    assert.deepEqual(readPost('facebook', body), { state: 'published', url: 'https://www.facebook.com/p/1' })
  })

  it('lit l’adresse sous son autre nom, et ignore une adresse qui n’est pas en https', () => {
    assert.deepEqual(readPost('x', { post: { id: 'p', platforms: [{ platform: 'twitter', status: 'published', publishedUrl: 'https://x.com/s/1' }] } }), { state: 'published', url: 'https://x.com/s/1' })
    assert.deepEqual(readPost('linkedin', { post: { _id: 'p', platforms: [{ platform: 'linkedin', status: 'published', platformPostUrl: 'javascript:alert(1)' }] } }), { state: 'published', url: undefined })
  })

  it('renvoie la raison d’un échec, sous l’un ou l’autre nom', () => {
    assert.deepEqual(readPost('instagram', { post: { _id: 'p', status: 'failed', platforms: [{ platform: 'instagram', status: 'failed', errorMessage: 'Image trop grande' }] } }),
      { state: 'failed', error: 'Zernio : Image trop grande' })
    assert.deepEqual(readPost('instagram', { post: { _id: 'p', status: 'failed' }, platformResults: [{ platform: 'instagram', status: 'failed', error: 'Compte restreint' }] }),
      { state: 'failed', error: 'Zernio : Compte restreint' })
  })

  it('garde un post encore en cours pour le relire', () => {
    assert.deepEqual(readPost('instagram', { post: { _id: 'p9', platforms: [{ platform: 'instagram', status: 'processing' }] } }), { state: 'pending', postId: 'p9' })
  })

  it('ne prend jamais un état inconnu ou une réponse vide pour une publication', () => {
    for (const body of [null, {}, { post: { _id: 'p', status: 'bizarre' } }, { post: { status: 'publishing' } }]) {
      assert.equal(readPost('linkedin', body).state, 'failed', JSON.stringify(body))
    }
  })
})

describe('readCreateResponse', () => {
  it('lit un échec partiel (207) comme la réponse d’une création', () => {
    const body = { post: { _id: 'p', status: 'failed', platforms: [{ platform: 'twitter', status: 'failed', errorMessage: 'Too long' }] }, error: 'No platform published' }
    assert.deepEqual(readCreateResponse('x', 207, body), { state: 'failed', error: 'Zernio : Too long' })
  })

  it('reconnaît un contenu déjà envoyé dans les 24 h, avec le post existant', () => {
    assert.deepEqual(readCreateResponse('linkedin', 409, { error: 'Duplicate', details: { accountId: 'a', platform: 'linkedin', existingPostId: 'old1' } }), { state: 'duplicate', postId: 'old1' })
    assert.deepEqual(readCreateResponse('linkedin', 409, { error: 'Duplicate', existingPostId: 'old2' }), { state: 'duplicate', postId: 'old2' })
    assert.deepEqual(readCreateResponse('linkedin', 409, { error: 'Duplicate' }), { state: 'duplicate', postId: null })
  })

  it('distingue un envoi encore en cours (même clé) d’un doublon', () => {
    const r = readCreateResponse('linkedin', 409, { error: 'In progress', code: 'idempotency_conflict' })
    assert.equal(r.state, 'failed')
  })

  it('traduit les erreurs de clé, de solde, de compte et de quota', () => {
    assert.match(errorMessage('x', 401, { code: 'invalid_credentials' }), /ZERNIO_API_KEY/)
    assert.match(errorMessage('x', 402, { code: 'insufficient_balance' }), /Solde Zernio insuffisant pour publier sur X/)
    assert.match(errorMessage('instagram', 403, { code: 'ACCOUNT_DISCONNECTED' }), /Instagram déconnecté/)
    assert.match(errorMessage('facebook', 404, { code: 'account_not_found' }), /ZERNIO_FACEBOOK_ACCOUNT_ID/)
    assert.match(errorMessage('linkedin', 429, { error: 'Rate limit exceeded' }), /Limite de requêtes/)
    assert.equal(errorMessage('linkedin', 400, { error: 'x'.repeat(500) }).length <= 170, true)
    assert.equal(errorMessage('linkedin', 500, null), 'Zernio a répondu par une erreur (HTTP 500).')
  })
})

describe('publishOnZernio', () => {
  it('ne tente pas l’envoi quand il ne reste plus assez de temps avant l’échéance', async () => {
    const realFetch = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => { calls++; throw new Error('aucun appel attendu') }) as typeof fetch
    try {
      const now = Date.now()
      const r = await publishOnZernio('cle', { network: 'linkedin', accountId: 'a', linkedinOrganizationUrn: 'urn:li:organization:1' }, 'Texte', IMAGE, 'k',
        { finishBy: now + 5_000, pollUntil: now + 5_000 })
      assert.deepEqual(r, { ok: false, error: 'Plus assez de temps pour publier sur LinkedIn : relancez la publication.' })
      assert.equal(calls, 0)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('readAccount', () => {
  it('accepte un compte connecté du réseau attendu et renvoie son nom', () => {
    assert.deepEqual(readAccount('linkedin', 200, { account: { _id: 'a', platform: 'linkedin', displayName: 'MyBestConsultant', isActive: true } }), { ok: true, value: 'MyBestConsultant' })
    assert.deepEqual(readAccount('x', 200, { account: { _id: 'a', platform: 'twitter', username: 'mbc' } }), { ok: true, value: 'mbc' })
  })

  it('refuse un compte d’un autre réseau ou déconnecté', () => {
    const other = readAccount('instagram', 200, { account: { platform: 'facebook' } })
    assert.ok(!other.ok && /ZERNIO_INSTAGRAM_ACCOUNT_ID n’est pas un compte Instagram \(facebook\)/.test(other.error))
    const off = readAccount('facebook', 200, { account: { platform: 'facebook', isActive: false } })
    assert.ok(!off.ok && /déconnecté/.test(off.error))
  })

  it('remonte l’erreur de Zernio pour un compte introuvable', () => {
    const r = readAccount('facebook', 404, { code: 'account_not_found' })
    assert.deepEqual(r, { ok: false, error: 'Compte Zernio introuvable (ZERNIO_FACEBOOK_ACCOUNT_ID).' })
  })
})
