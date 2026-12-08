import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD_CHANGED_NOTICE, PasswordChangeSchema, firstIssue, profileInputSchema, rotateSessions } from './recruiter-profile'

const profile = (over: Partial<Record<'firstName' | 'lastName' | 'phone', unknown>> = {}) =>
  profileInputSchema().safeParse({ firstName: 'Camille', lastName: 'Martin', phone: '+33 6 12 34 56 78', ...over })

const password = (over: Partial<Record<'currentPassword' | 'newPassword' | 'confirmPassword', unknown>> = {}) =>
  PasswordChangeSchema.safeParse({ currentPassword: 'ancien-mdp-1', newPassword: 'nouveau-mdp-2', confirmPassword: 'nouveau-mdp-2', ...over })

const message = (r: { success: boolean; error?: Parameters<typeof firstIssue>[0] }) => (r.success || !r.error ? '' : firstIssue(r.error, ''))

describe('profileInputSchema : prénom, nom et téléphone du recruteur', () => {
  it('accepte un profil complet et retire les espaces autour', () => {
    const r = profileInputSchema().safeParse({ firstName: '  Camille ', lastName: ' Martin', phone: ' 01.23.45.67.89 ' })
    assert.ok(r.success)
    assert.deepEqual(r.data, { firstName: 'Camille', lastName: 'Martin', phone: '01.23.45.67.89' })
  })

  it('accepte les noms composés, accentués, avec apostrophe ou point', () => {
    for (const lastName of ['Le Gall-Durand', 'N’Diaye', "D'Artagnan", 'Müller', 'St. Clair', 'Øster']) {
      assert.ok(profile({ lastName }).success, lastName)
    }
  })

  it('téléphone facultatif : une chaîne vide est acceptée', () => {
    const r = profile({ phone: '   ' })
    assert.ok(r.success)
    assert.equal(r.data.phone, '')
  })

  it('refuse un prénom ou un nom vide', () => {
    assert.equal(message(profile({ firstName: '  ' })), 'Le prénom est requis.')
    assert.equal(message(profile({ lastName: '' })), 'Le nom est requis.')
  })

  it('refuse un nom au-delà de 100 caractères (taille de l’attribut Appwrite)', () => {
    assert.ok(profile({ lastName: 'a'.repeat(100) }).success)
    assert.match(message(profile({ lastName: 'a'.repeat(101) })), /limité à 100 caractères/)
  })

  it('refuse un nom avec balises, chiffres ou caractères de contrôle', () => {
    for (const firstName of ['<script>', 'Camille2', 'Ca\u0000mille', 'Camille\nMartin', 'a@b']) {
      assert.match(message(profile({ firstName })), /ne peut contenir que des lettres/, JSON.stringify(firstName))
    }
  })

  it('refuse un téléphone avec des lettres, trop court ou trop long', () => {
    for (const phone of ['06 12 AB 56 78', '12345', '+33 6 12 34 56 78 90 12 34', '+33 (0)6 12 34 56 78 ext 2']) {
      assert.match(message(profile({ phone })), /Numéro de téléphone invalide|limité à 30/, phone)
    }
  })

  it('accepte telles quelles les valeurs enregistrées que le recruteur ne change pas (inscription sans ces règles)', () => {
    const stored = { firstName: 'Jean_Marc', lastName: 'Dupont2', phone: '06 12 34 56 78 poste 12' }
    const r = profileInputSchema(stored).safeParse({ ...stored, phone: ' 06 12 34 56 78 poste 12 ' })
    assert.ok(r.success)
    assert.deepEqual(r.data, stored)
    // Seul le prénom change : le nom et le téléphone hérités ne bloquent pas l'enregistrement.
    assert.ok(profileInputSchema(stored).safeParse({ ...stored, firstName: 'Jean-Marc' }).success)
  })

  it('applique les règles à une valeur saisie, même proche de la valeur enregistrée', () => {
    const stored = { firstName: 'Jean_Marc', lastName: 'Dupont', phone: 'N/A' }
    assert.match(message(profileInputSchema(stored).safeParse({ ...stored, firstName: 'Jean_Marc2' })), /ne peut contenir que des lettres/)
    assert.match(message(profileInputSchema(stored).safeParse({ ...stored, phone: 'N/A 2' })), /Numéro de téléphone invalide/)
  })

  it('un prénom enregistré vide reste obligatoire', () => {
    const stored = { firstName: '', lastName: 'Dupont', phone: '' }
    assert.equal(message(profileInputSchema(stored).safeParse(stored)), 'Le prénom est requis.')
  })

  it('refuse un champ qui n’est pas une chaîne', () => {
    assert.equal(profile({ firstName: 42 }).success, false)
    assert.equal(profile({ phone: null }).success, false)
  })
})

describe('PasswordChangeSchema : changement du mot de passe', () => {
  it('accepte un nouveau mot de passe de 8 caractères confirmé', () => {
    assert.ok(password({ newPassword: '12345678', confirmPassword: '12345678' }).success)
  })

  it('exige le mot de passe actuel', () => {
    assert.equal(message(password({ currentPassword: '' })), 'Saisissez votre mot de passe actuel.')
  })

  it('refuse un nouveau mot de passe de moins de 8 caractères', () => {
    assert.match(message(password({ newPassword: '1234567', confirmPassword: '1234567' })), /8 caractères au moins/)
  })

  it('refuse un nouveau mot de passe au-delà de 256 caractères (borne d’Appwrite)', () => {
    const long = 'a'.repeat(257)
    assert.match(message(password({ newPassword: long, confirmPassword: long })), /limité à 256 caractères/)
  })

  it('refuse une confirmation différente', () => {
    const r = password({ confirmPassword: 'nouveau-mdp-3' })
    assert.equal(message(r), 'Les deux nouveaux mots de passe ne sont pas identiques.')
    assert.deepEqual(r.error?.issues[0]?.path, ['confirmPassword'])
  })

  it('refuse un nouveau mot de passe identique à l’actuel', () => {
    assert.equal(message(password({ currentPassword: 'meme-mdp-1', newPassword: 'meme-mdp-1', confirmPassword: 'meme-mdp-1' })),
      'Le nouveau mot de passe doit être différent de l’actuel.')
  })

  it('ne retire pas les espaces d’un mot de passe (ils en font partie)', () => {
    const r = password({ newPassword: ' avec espaces ', confirmPassword: ' avec espaces ' })
    assert.ok(r.success)
    assert.equal(r.data.newPassword, ' avec espaces ')
  })
})

describe('rotateSessions : sessions après un changement de mot de passe', () => {
  function run(fail: { close?: boolean; open?: boolean } = {}) {
    const calls: string[] = []
    const errors: string[] = []
    const result = rotateSessions({
      closeAllSessions: async () => { calls.push('close'); if (fail.close) throw new Error('close') },
      openSession: async () => { calls.push('open'); if (fail.open) throw new Error('open') },
      onError: step => { errors.push(step) },
    })
    return result.then(outcome => ({ outcome, calls, errors }))
  }

  it('ferme toutes les sessions (une volée comprise) avant d’en ouvrir une nouvelle', async () => {
    assert.deepEqual(await run(), { outcome: 'rotated', calls: ['close', 'open'], errors: [] })
  })

  it('fermeture impossible : aucune nouvelle session, l’échec est signalé', async () => {
    assert.deepEqual(await run({ close: true }), { outcome: 'sessions-kept', calls: ['close'], errors: ['close'] })
  })

  it('nouvelle session impossible après la fermeture : l’utilisateur doit se reconnecter', async () => {
    assert.deepEqual(await run({ open: true }), { outcome: 'signed-out', calls: ['close', 'open'], errors: ['open'] })
  })

  it('chaque issue a son message', () => {
    for (const outcome of ['rotated', 'sessions-kept', 'signed-out'] as const) assert.ok(PASSWORD_CHANGED_NOTICE[outcome].startsWith('Mot de passe modifié'))
  })
})
