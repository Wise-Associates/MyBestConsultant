import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { contactEmail, parseContactForm } from './contact-message'

const valid = { name: 'Camille Exemple', email: 'camille@exemple.test', subject: 'Question', message: 'Bonjour' }

describe('parseContactForm', () => {
  it('saisie valide, espaces retirés', () => {
    const r = parseContactForm({ ...valid, name: '  Camille Exemple ' })
    assert.ok(r.ok)
    assert.equal(r.data.name, 'Camille Exemple')
  })

  it('champ requis vide, adresse invalide, texte trop long : message', () => {
    assert.deepEqual(parseContactForm({ ...valid, message: ' ' }), { ok: false, error: 'Message requis' })
    assert.deepEqual(parseContactForm({ ...valid, email: 'pas-une-adresse' }), { ok: false, error: 'Adresse e-mail invalide' })
    assert.equal(parseContactForm({ ...valid, message: 'x'.repeat(5001) }).ok, false)
    assert.equal(parseContactForm({ name: 'A' }).ok, false)
  })
})

describe('contactEmail : saisie du visiteur échappée', () => {
  it('balises, liens et images neutralisés dans le corps et le titre', () => {
    const { html } = contactEmail({ ...valid, name: '<b>X</b>', subject: '<img src=x onerror=alert(1)>', message: '<a href="https://piege.test">clic</a>' })
    assert.ok(!html.includes('<img src=x'))
    assert.ok(!html.includes('<a href="https://piege.test"'))
    assert.ok(!html.includes('<b>X</b>'))
    assert.ok(html.includes('&lt;a href=&quot;https://piege.test&quot;&gt;clic&lt;/a&gt;'))
  })

  it('objet sur une ligne, sans caractère de contrôle', () => {
    const { subject } = contactEmail({ ...valid, subject: 'Ligne 1\r\nBcc: autre@exemple.test' })
    assert.ok(!/[\r\n]/.test(subject))
    assert.ok(subject.startsWith('[Contact] Ligne 1 Bcc'))
  })
})
