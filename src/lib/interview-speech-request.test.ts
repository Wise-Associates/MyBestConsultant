import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseSpeechLine, parseSpeechRequest } from './interview-speech-request'

describe('demande de voix de l\'entretien vocal (ADR 0052)', () => {
  it('accepte une question par son rang, la fin et la relance, sans texte libre', () => {
    assert.deepEqual(parseSpeechLine({ kind: 'question', index: 3 }), { kind: 'question', index: 3 })
    assert.deepEqual(parseSpeechLine({ kind: 'closing' }), { kind: 'closing' })
    assert.deepEqual(parseSpeechLine({ kind: 'reprompt', text: 'ignoré' }), { kind: 'reprompt' })
    assert.deepEqual(parseSpeechLine({ kind: 'question', index: 0, text: 'texte choisi par le navigateur' }), { kind: 'question', index: 0 })
  })

  it('refuse un rang de question invalide', () => {
    assert.equal(parseSpeechLine({ kind: 'question', index: -1 }), null)
    assert.equal(parseSpeechLine({ kind: 'question', index: 1.5 }), null)
    assert.equal(parseSpeechLine({ kind: 'question', index: '2' }), null)
    assert.equal(parseSpeechLine({ kind: 'question', index: 100 }), null)
  })

  it('n\'accepte aucun texte libre (ADR 0053 : plus de réponse de l\'IA pendant l\'entretien)', () => {
    assert.equal(parseSpeechLine({ kind: 'reply', text: 'Bonne question.' }), null)
  })

  it('refuse toute autre forme', () => {
    for (const body of [null, 'texte', 42, {}, { kind: 'autre' }, { text: 'Bonjour' }, []]) assert.equal(parseSpeechLine(body), null)
  })
})

describe('passage à Alex dans la demande de voix (ADR 0075)', () => {
  it('accepte une demande sans voix, ou avec Alex seulement', () => {
    assert.deepEqual(parseSpeechRequest({ kind: 'closing' }), { line: { kind: 'closing' } })
    assert.deepEqual(parseSpeechRequest({ kind: 'question', index: 0, voice: 'alex' }), { line: { kind: 'question', index: 0 }, voice: 'alex' })
  })

  it('refuse toute autre voix : la demande ne choisit jamais la voix d\'un avatar', () => {
    for (const voice of ['claire', 'fr-FR-Chirp3-HD-Aoede', 'Alex', '', null, 1]) {
      assert.equal(parseSpeechRequest({ kind: 'closing', voice }), null)
    }
    assert.equal(parseSpeechRequest({ kind: 'reply', voice: 'alex' }), null)
  })
})
