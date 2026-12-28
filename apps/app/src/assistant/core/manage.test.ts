import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { changeGroup, deleteConversation, fileConversation, listConversations, openConversation, searchConversations } from './manage'
import { fakeHost, turnOf } from './fake-host'

const NOW = new Date('2026-12-28T10:00:00Z')

/** u1 : c1 (deux échanges) et c2 ; u2 : c3, dans un groupe qui porte le même nom que celui de u1. */
const twoUsers = () => fakeHost({ saved: [
  turnOf('u1', 'c1', 1, { question: 'Combien de CV Java ?' }), turnOf('u1', 'c1', 2),
  turnOf('u1', 'c2', 3, { question: 'Offres à Lyon', saved: true, group: 'Lyon' }),
  turnOf('u2', 'c3', 4, { question: 'secret Java', saved: true, group: 'Lyon' }),
] })

describe('mes discussions : droits', () => {
  it('chaque point d\'entrée refuse un visiteur sans droit, sans lire la base', async () => {
    const { host, calls } = fakeHost({ user: null, saved: [turnOf('u1', 'c1', 1)] })
    const results = await Promise.all([
      listConversations(host), openConversation(host, 'c1'), fileConversation(host, 'c1', { saved: true, group: null }, NOW),
      changeGroup(host, 'Lyon', 'Paris', NOW), changeGroup(host, 'Lyon', null, NOW), deleteConversation(host, 'c1'), searchConversations(host, 'java'),
    ])
    for (const r of results) assert.equal(r.ok === false && r.code, 'unauthorized')
    assert.equal(calls.store, 0)
  })

  it('la discussion d\'un autre est introuvable et reste intacte', async () => {
    const { host, saved } = twoUsers()
    const before = structuredClone(saved.filter(s => s.userId === 'u2'))
    const opened = await openConversation(host, 'c3')
    assert.equal(opened.ok === false && opened.code, 'not_found')
    const filed = await fileConversation(host, 'c3', { saved: false, group: null }, NOW)
    assert.equal(filed.ok === false && filed.code, 'not_found')
    await deleteConversation(host, 'c3')
    await changeGroup(host, 'Lyon', 'Paris', NOW)
    await changeGroup(host, 'Paris', null, NOW)
    assert.deepEqual(saved.filter(s => s.userId === 'u2'), before)
  })

  it('la liste et la recherche ne montrent que les discussions de l\'utilisateur', async () => {
    const list = await listConversations(twoUsers().host)
    assert.deepEqual(list.ok && list.conversations.map(c => c.id), ['c2', 'c1'])
    const found = await searchConversations(twoUsers().host, 'java')
    assert.deepEqual(found.ok && found.hits, [{ id: 'c1', excerpt: 'Combien de CV Java ?' }])
  })

  it('refuse une saisie invalide', async () => {
    const { host } = twoUsers()
    const results = await Promise.all([
      openConversation(host, '../x'), openConversation(host, null), deleteConversation(host, { $ne: '' }), fileConversation(host, 'c1', { saved: 'oui', group: null }, NOW),
      fileConversation(host, 'c1', null, NOW), fileConversation(host, 'c1', { saved: true, group: '  ' }, NOW), changeGroup(host, 'Lyon', '', NOW),
      changeGroup(host, undefined, null, NOW), changeGroup(host, 'Lyon', undefined, NOW), searchConversations(host, ' '), searchConversations(host, 'a'.repeat(101)), searchConversations(host, ['java']),
    ])
    for (const [i, r] of results.entries()) assert.equal(r.ok === false && r.code, 'invalid', `cas ${i}`)
  })
})

describe('mes discussions : rangement', () => {
  it('ouvre une discussion avec son rangement', async () => {
    const r = await openConversation(twoUsers().host, 'c2')
    assert.deepEqual(r, { ok: true, conversation: {
      conversationId: 'c2', messages: [{ role: 'user', content: 'Offres à Lyon' }, { role: 'assistant', content: 'r3' }], omitted: false, saved: true, group: 'Lyon',
    } })
  })

  it('enregistre tous les échanges, puis retire l\'enregistrement et le groupe', async () => {
    const { host, saved } = twoUsers()
    const r = await fileConversation(host, 'c1', { saved: true, group: 'lyon' }, NOW)
    assert.deepEqual(r.ok && r.conversations.find(c => c.id === 'c1')?.group, 'Lyon')
    assert.deepEqual(saved.filter(s => s.conversationId === 'c1').map(s => [s.saved, s.group]), [[true, 'Lyon'], [true, 'Lyon']])
    await fileConversation(host, 'c1', { saved: false, group: null }, NOW)
    assert.deepEqual(saved.filter(s => s.conversationId === 'c1').map(s => [s.saved, s.group]), [[false, null], [false, null]])
  })

  it('« Enregistrer » garde le groupe d\'une discussion déjà rangée (fenêtre pas à jour)', async () => {
    const r = await fileConversation(twoUsers().host, 'c2', { saved: true }, NOW)
    assert.deepEqual(r.ok && r.conversations.find(c => c.id === 'c2')?.group, 'Lyon')
    const out = await fileConversation(twoUsers().host, 'c2', { saved: true, group: null }, NOW)
    assert.deepEqual(out.ok && out.conversations.find(c => c.id === 'c2'), { id: 'c2', title: 'Offres à Lyon', lastAt: '2026-10-01T00:03:00.000Z', saved: true, group: null }, '« Sans groupe » l\'en sort')
  })

  it('renomme un groupe, le réunit à un groupe existant, et garde ses discussions quand il est supprimé', async () => {
    const { host } = twoUsers()
    await fileConversation(host, 'c1', { saved: true, group: 'Java' }, NOW)
    const renamed = await changeGroup(host, 'JAVA', 'java 21', NOW)
    assert.deepEqual(renamed.ok && renamed.conversations.map(c => c.group), ['Lyon', 'java 21'])
    const merged = await changeGroup(host, 'java 21', 'LYON', NOW)
    assert.deepEqual(merged.ok && merged.conversations.map(c => c.group), ['Lyon', 'Lyon'])
    const recased = await changeGroup(host, 'Lyon', 'LYON', NOW)
    assert.deepEqual(recased.ok && recased.conversations.map(c => c.group), ['LYON', 'LYON'], 'seule la casse change : la nouvelle écriture est prise')
    const removed = await changeGroup(host, 'Lyon', null, NOW)
    assert.deepEqual(removed.ok && removed.conversations.map(c => [c.saved, c.group]), [[true, null], [true, null]])
    const gone = await changeGroup(host, 'Lyon', null, NOW)
    assert.equal(gone.ok === false && gone.code, 'not_found')
  })

  it('supprime une discussion enregistrée ; la supprimer deux fois n\'est pas une erreur', async () => {
    const { host, saved } = twoUsers()
    for (let i = 0; i < 2; i++) {
      const r = await deleteConversation(host, 'c2')
      assert.deepEqual(r.ok && r.conversations.map(c => c.id), ['c1'])
    }
    assert.equal(saved.some(s => s.conversationId === 'c2'), false)
  })
})
