import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  AVATAR_IDS, DEFAULT_AVATAR_ID, INTERVIEW_AVATARS, avatarGoogleVoice, avatarRole, avatarSampleLine, isAvatarId, openAiVoiceFor,
  resolveAvatar, speechAvatar,
} from './interview-avatars'
import { DEFAULT_GOOGLE_VOICE } from './interview-voice-rules'

describe('avatars de l\'entretien vocal (ADR 0075)', () => {
  it('a un catalogue fermé, Alex en tête et par défaut', () => {
    assert.deepEqual([...AVATAR_IDS], ['alex', 'claire', 'thomas', 'lea', 'nadia'])
    assert.equal(DEFAULT_AVATAR_ID, 'alex')
    assert.deepEqual(INTERVIEW_AVATARS.map(a => a.id), [...AVATAR_IDS])
    for (const a of INTERVIEW_AVATARS) {
      assert.ok(a.portrait.startsWith('/'), `${a.id} : portrait servi par le site`)
      if (a.id !== 'alex') assert.match(a.googleVoice ?? '', /^fr-FR-Chirp3-HD-[A-Z][a-z]+$/)
    }
    assert.equal(resolveAvatar('alex').portrait, '/alex-recruiter.png', 'Alex garde sa photo')
  })

  it('retombe sur Alex pour un identifiant vide, inconnu ou d\'un autre type (invitations déjà envoyées)', () => {
    for (const id of [undefined, null, '', 'ALEX', 'bob', 42, {}, '../claire']) assert.equal(resolveAvatar(id).id, 'alex')
    assert.equal(resolveAvatar('claire').id, 'claire')
    assert.equal(isAvatarId('nadia'), true)
    assert.equal(isAvatarId('nadia '), false)
  })

  it('ne laisse la demande que redescendre vers Alex, jamais choisir une autre voix', () => {
    assert.equal(speechAvatar('claire', undefined).id, 'claire')
    assert.equal(speechAvatar('claire', 'alex').id, 'alex')
    assert.equal(speechAvatar('alex', undefined).id, 'alex')
    assert.equal(speechAvatar(undefined, undefined).id, 'alex')
  })

  it('donne à Alex la voix réglée, aux autres la leur', () => {
    const alex = resolveAvatar('alex')
    assert.equal(avatarGoogleVoice(alex, {}), DEFAULT_GOOGLE_VOICE)
    assert.equal(avatarGoogleVoice(alex, { GOOGLE_TTS_VOICE: ' fr-FR-Chirp3-HD-Puck ' }), 'fr-FR-Chirp3-HD-Puck')
    assert.equal(avatarGoogleVoice(resolveAvatar('claire'), { GOOGLE_TTS_VOICE: 'fr-FR-Chirp3-HD-Puck' }), 'fr-FR-Chirp3-HD-Aoede')
  })

  it('prend une voix d\'OpenAI du même genre en relais', () => {
    assert.equal(openAiVoiceFor('male'), 'onyx')
    assert.equal(openAiVoiceFor('female'), 'nova')
    for (const a of INTERVIEW_AVATARS) assert.equal(openAiVoiceFor(a.gender), a.gender === 'female' ? 'nova' : 'onyx')
  })

  it('accorde le rôle et la phrase d\'exemple au genre de l\'avatar', () => {
    assert.equal(avatarRole(resolveAvatar('alex')), 'Recruteur IA')
    assert.equal(avatarRole(resolveAvatar('lea')), 'Recruteuse IA')
    assert.match(avatarSampleLine(resolveAvatar('lea')), /^Bonjour, je suis Léa, votre recruteuse/)
    assert.match(avatarSampleLine(resolveAvatar('thomas')), /^Bonjour, je suis Thomas, votre recruteur/)
  })
})
