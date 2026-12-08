import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AppwriteException } from 'node-appwrite'
import { translateAuthError } from './auth-errors'

// Réponses telles que les rend Appwrite 1.7.4.
const smtpDisabled = () => new AppwriteException('SMTP Disabled', 503, 'general_smtp_disabled')

describe('translateAuthError : envoi des emails (vérification, mot de passe oublié)', () => {
  it('serveur sans SMTP : le message le dit en français, sans le texte d’Appwrite', () => {
    for (const context of ['verify', 'forgot'] as const) {
      const message = translateAuthError(smtpDisabled(), context)
      assert.match(message, /^L’envoi d’emails est indisponible sur la plateforme/)
      assert.doesNotMatch(message, /SMTP/)
    }
  })

  it('vérification : une erreur de configuration (adresse de retour refusée) donne le message par défaut, pas « informations saisies »', () => {
    const err = new AppwriteException('Invalid `url` param: URL host must be one of: localhost', 400, 'general_argument_invalid')
    assert.equal(translateAuthError(err, 'verify'), 'L’email n’a pas pu être envoyé. Réessayez dans un instant ; si le problème continue, contactez le support.')
  })

  it('vérification : trop de demandes', () => {
    const err = new AppwriteException('Rate limit for the current endpoint has been exceeded.', 429, 'general_rate_limit_exceeded')
    assert.equal(translateAuthError(err, 'verify'), 'Trop de tentatives. Patientez quelques minutes avant de réessayer.')
  })
})

describe('translateAuthError : changement du mot de passe depuis l’espace connecté', () => {
  it('mot de passe actuel faux : le message parle du mot de passe actuel, pas de l’email', () => {
    const err = new AppwriteException('Invalid credentials. Please check the email and password.', 401, 'user_invalid_credentials')
    assert.equal(translateAuthError(err, 'password'), 'Mot de passe actuel incorrect.')
    assert.equal(translateAuthError(err, 'login'), 'Email ou mot de passe incorrect.')
  })

  it('session expirée entre l’affichage et l’envoi', () => {
    const err = new AppwriteException('User (role: guests) missing scopes (["account"])', 401, 'general_unauthorized_scope')
    assert.equal(translateAuthError(err, 'password'), 'Session expirée : rechargez la page et reconnectez-vous.')
  })

  it('trop d’essais du mot de passe actuel', () => {
    const err = new AppwriteException('Rate limit for the current endpoint has been exceeded.', 429, 'general_rate_limit_exceeded')
    assert.equal(translateAuthError(err, 'password'), 'Trop de tentatives. Patientez quelques minutes avant de réessayer.')
  })

  it('nouveau mot de passe refusé par les règles du projet', () => {
    const recent = new AppwriteException('The password you are trying to use is similar to your previous password.', 400, 'user_password_recently_used')
    assert.equal(translateAuthError(recent, 'password'), 'Vous avez déjà utilisé ce mot de passe récemment : choisissez-en un autre.')
    const personal = new AppwriteException('The password you are trying to use contains references to your name, email, phone or userID.', 400, 'user_password_personal_data')
    assert.equal(translateAuthError(personal, 'password'), 'Le mot de passe ne doit contenir ni votre nom, ni votre adresse email, ni votre téléphone.')
    const weak = new AppwriteException('Invalid `password` param: Password must be between 8 and 256 characters long, and should not be one of the commonly used password.', 400, 'general_argument_invalid')
    assert.match(translateAuthError(weak, 'password'), /^Ce mot de passe n’est pas accepté/)
  })

  it('service indisponible : jamais le texte brut d’Appwrite', () => {
    const err = new AppwriteException('fetch failed', 0, '')
    assert.equal(translateAuthError(err, 'password'), 'Le service est momentanément indisponible. Réessayez dans un instant.')
  })
})
