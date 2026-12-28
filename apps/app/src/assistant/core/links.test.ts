import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatLink, isSiteLink, splitLinks, stripLinks } from './links'

const ORIGINS = ['https://app.exemple.fr', 'https://www.exemple.fr']

describe('assistant : liens des réponses', () => {
  it('découpe le texte autour des liens du site, espaces gardés', () => {
    const text = `Un profil ${formatLink('CV 1', 'https://app.exemple.fr/cv/vivier/a1')} et ${formatLink('Offre 2', 'https://www.exemple.fr/jobs/j2')}.`
    assert.deepEqual(splitLinks(text, ORIGINS), [
      { text: 'Un profil ' }, { text: 'CV 1', href: 'https://app.exemple.fr/cv/vivier/a1' },
      { text: ' et ' }, { text: 'Offre 2', href: 'https://www.exemple.fr/jobs/j2' }, { text: '.' },
    ])
  })

  it('laisse en texte une adresse d\'un autre site, un autre protocole ou un texte sans lien', () => {
    for (const text of [
      '[CV 1](https://pirate.example/cv)', '[CV 1](https://app.exemple.fr.pirate.example/cv)', '[CV 1](https://app.exemple.fr@pirate.example/cv)',
      '[CV 1](javascript:alert(1))', '[CV 1](http://app.exemple.fr/cv)', '[CV 1](/cv/vivier/a1)', 'Bonjour [D1].', '<a href="https://app.exemple.fr">x</a>',
    ]) assert.deepEqual(splitLinks(text, ORIGINS), [{ text }], text)
    assert.deepEqual(splitLinks('[CV 1](https://app.exemple.fr/cv)', []), [{ text: '[CV 1](https://app.exemple.fr/cv)' }], 'sans origine déclarée, aucun lien')
    assert.deepEqual(splitLinks('', ORIGINS), [])
  })

  it('n\'accepte que les adresses complètes du site, sans identifiant ni caractère qui casserait le lien', () => {
    assert.equal(isSiteLink('https://app.exemple.fr/cv/vivier/a1', ORIGINS), true)
    for (const url of ['https://pirate.example/', 'https://u:p@app.exemple.fr/', 'https://app.exemple.fr/a)b', 'https://app.exemple.fr/a b', 'pas une adresse', '']) {
      assert.equal(isSiteLink(url, ORIGINS), false, url)
    }
  })

  it('ne garde que le libellé des liens dans l\'historique', () => {
    assert.equal(stripLinks('Un profil [CV 1](https://app.exemple.fr/cv/vivier/a1) senior, [CV 2](https://app.exemple.fr/cv/vivier/b2).'), 'Un profil CV 1 senior, CV 2.')
    assert.equal(stripLinks('Rien à retirer [D1].'), 'Rien à retirer [D1].')
  })

  it('reste rapide sur un long texte hostile', () => {
    const started = performance.now()
    for (const text of ['['.repeat(8000), ' ['.repeat(4000), '[a]('.repeat(2000), '[a](https://'.repeat(700), ' '.repeat(8000)]) { splitLinks(text, ORIGINS); stripLinks(text) }
    assert.ok(performance.now() - started < 500)
  })
})
