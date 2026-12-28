import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseAnswer, withoutMarks, type AnswerBlock } from './rich-text'

const ORIGINS = ['https://app.exemple.fr']
const CV = 'https://app.exemple.fr/cv/vivier/a1'
const parse = (text: string) => parseAnswer(text, ORIGINS)
const text = (content: string): AnswerBlock => ({ kind: 'paragraph', parts: [{ text: content }] })

describe('assistant : mise en forme des réponses', () => {
  it('découpe paragraphes, titre, gras, liste et liens', () => {
    assert.deepEqual(parse(`## Profil\n**Product Owner Data** ([CV 1](${CV}))\n- Expérience : **11 ans**\n- Langues : français\n\nAutre ligne\nsuite ?`), [
      { kind: 'heading', parts: [{ text: 'Profil' }] },
      { kind: 'paragraph', parts: [{ text: 'Product Owner Data', bold: true }, { text: ' (' }, { text: 'CV 1', href: CV }, { text: ')' }] },
      { kind: 'list', ordered: false, start: 1, items: [{ parts: [{ text: 'Expérience : ' }, { text: '11 ans', bold: true }] }, { parts: [{ text: 'Langues : français' }] }] },
      text('Autre ligne\nsuite ?'),
    ])
  })

  it('garde le gras autour d\'un lien', () => {
    assert.deepEqual(parse(`**Voir [CV 1](${CV})** ici`), [
      { kind: 'paragraph', parts: [{ text: 'Voir ', bold: true }, { text: 'CV 1', href: CV, bold: true }, { text: ' ici' }] },
    ])
  })

  it('imbrique une liste en retrait et garde la suite d\'un élément avec lui', () => {
    assert.deepEqual(parse('1. Ouvrez\n   - Viviers\n   - CV Thèque\n2. Cliquez\n   puis validez'), [{
      kind: 'list', ordered: true, start: 1, items: [
        { parts: [{ text: 'Ouvrez' }], sub: { ordered: false, start: 1, items: [{ parts: [{ text: 'Viviers' }] }, { parts: [{ text: 'CV Thèque' }] }] } },
        { parts: [{ text: 'Cliquez' }, { text: '\n' }, { text: 'puis validez' }] },
      ],
    }])
  })

  it('garde à un seul niveau une liste tout entière en retrait', () => {
    const [, list, ...rest] = parse('Profils :\n  - A\n  - B\n    - B1\n  - C')
    assert.ok(list.kind === 'list' && rest.length === 0)
    assert.deepEqual(list.items.map(i => [i.parts[0].text, i.sub?.items.length ?? 0]), [['A', 0], ['B', 1], ['C', 0]])
  })

  it('continue une liste aérée, et garde le numéro après une explication', () => {
    const [list, ...rest] = parse('1. A\n\n2. B\n\n3. C')
    assert.ok(list.kind === 'list' && list.items.length === 3 && rest.length === 0)
    const [, , second] = parse('1. A\n\nExplication\n\n2. B')
    assert.ok(second.kind === 'list' && second.start === 2)
    assert.equal(parse('1. A\n\n1. Autre liste').length, 2)
  })

  it('laisse en texte ce qui n\'est pas une mise en forme connue', () => {
    for (const line of ['<b>gras</b> <img src=x onerror=alert(1)>', '| a | b |', '#hashtag', '-5 %', '2026. Une année', '[x](javascript:alert(1))', '[x](https://pirate.example/)']) {
      assert.deepEqual(parse(line), [text(line)], line)
    }
    assert.deepEqual(parse(''), [])
    assert.deepEqual(parse('A\n---\nB'), [text('A'), text('B')])
  })

  it('ne montre pas une marque de gras restée ouverte', () => {
    assert.deepEqual(parse('**Un** profil **sen…'), [{ kind: 'paragraph', parts: [{ text: 'Un', bold: true }, { text: ' profil ' }, { text: 'sen…' }] }])
  })

  it('ne forme aucun lien en retirant des marques', () => {
    for (const hostile of [`[Voir]**(${CV})`, `**[Voir]**(${CV})`, `[Voir]\n(${CV})`, `[Vo**ir]**(${CV})`]) {
      assert.ok(!JSON.stringify(parse(hostile)).includes('"href"'), hostile)
    }
  })

  it('donne du texte brut', () => {
    assert.equal(withoutMarks('## Étapes\n1. Ouvrez **Mes offres** #1'), 'Étapes\n1. Ouvrez Mes offres #1')
  })

  it('reste rapide sur un long texte hostile', () => {
    const started = performance.now()
    for (const long of ['**'.repeat(4000), '- '.repeat(4000), '-\n'.repeat(4000), '# '.repeat(4000), ' '.repeat(8000), '1. a\n'.repeat(1600), '**[a](https://'.repeat(570), '\t'.repeat(8000)]) parse(long)
    assert.ok(performance.now() - started < 500)
  })
})
