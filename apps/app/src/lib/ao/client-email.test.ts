import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { titleWithoutReference } from './anonymize'
import { CLIENT_EMAIL_LIMITS, assembleBody, clientEmailDraft, clipText, clientRecipients, closingFor, greetingFor, ionosComposeUrl, offerReference, splitBody } from './client-email'

const sender = { name: 'Alex Martin', presentation: 'Cabinet Exemple est un cabinet de conseil spécialisé dans les secteurs Banque et Assurance.' }
const offer = { title: 'Directeur de projet / Responsable stream (DH040037)', description: '', subject: '' }

/** Lecture de l'adresse par App Suite 8.46 (url.js, puis compose/view.js) : valeur coupée au premier « = », décodée une fois, puis « mailto: » décodé. */
function readByIonos(url: string) {
  const pairs = (s: string) => Object.fromEntries((s || '').split('&').map(p => p.split('=')).map(([k, v]) => [decodeURIComponent(k), decodeURIComponent(v ?? '')]))
  const hash = pairs(url.split('#')[1])
  const [to, query] = hash.mailto.replace(/^mailto:/, '').split('?', 2)
  return { app: hash.app, to: decodeURIComponent(to), ...pairs(query) } as Record<string, string>
}

describe('e-mail proposé au client d’un AO', () => {
  it('reprend le texte convenu avec le contact, le besoin, sa référence, la présentation du cabinet et le recruteur', () => {
    const { subject, body } = clientEmailDraft(offer, 'Camille Exemple', sender)
    assert.equal(subject, 'Votre besoin Directeur de projet / Responsable stream (réf. DH040037)')
    assert.equal(body, `Bonjour Camille Exemple,

Je me rapproche de vous afin de solliciter un rendez-vous de qualification de votre besoin Directeur de projet / Responsable stream ayant comme référence DH040037.

Nous aimerions affiner notre compréhension concernant vos recherches afin de vous proposer des profils en adéquation avec votre besoin.

Auriez-vous quelques instants à nous accorder ?

${sender.presentation}

Je me tiens à disposition pour toutes demandes complémentaires.

Cordialement,
Alex Martin`)
  })

  it('reste correct sans référence, sans nom de personne et sans nom de recruteur', () => {
    const { subject, body } = clientEmailDraft({ title: 'Analyste KYC', description: 'Norme ISO 27001, démarrage 2026.', subject: 'Nouvelle mission' }, 'Service achats', { ...sender, name: '' })
    assert.equal(subject, 'Votre besoin Analyste KYC')
    assert.ok(body.startsWith('Bonjour,\n\n'))
    assert.ok(body.includes('de qualification de votre besoin Analyste KYC.\n'))
    assert.ok(body.endsWith('\n\nCordialement,'))
  })

  it('reste correct sans intitulé, et borne l’objet', () => {
    const { subject, body } = clientEmailDraft({ title: '(DH040037)', description: '', subject: '' }, '', sender)
    assert.equal(subject, 'Votre besoin (réf. DH040037)')
    assert.ok(body.includes('de votre besoin ayant comme référence DH040037.\n'))
    assert.equal(clientEmailDraft({ title: 'Poste '.repeat(60), description: '', subject: '' }, '', sender).subject.length, CLIENT_EMAIL_LIMITS.subject)
  })

  it('cherche la référence dans l’intitulé, puis la description, puis l’objet de l’e-mail', () => {
    assert.equal(offerReference({ title: 'Chef de projet - RFC00094023', description: 'Demande DH040037', subject: 'AO-0042' }), 'RFC00094023')
    assert.equal(offerReference({ title: 'Chef de projet', description: 'Demande DH040037 à pourvoir', subject: 'AO-0042' }), 'DH040037')
    assert.equal(offerReference({ title: 'Chef de projet', description: 'Java 17', subject: 'TR: AO-0042' }), 'AO-0042')
    assert.equal(offerReference({ title: 'Chef de projet', description: 'ISO27001, AX2012', subject: '' }), '')
  })

  it('retire la référence de l’intitulé sans toucher au reste', () => {
    for (const [title, expected] of [
      ['DH040037 - Directeur de projet', 'Directeur de projet'],
      ['Réf. DH040037 : Directeur de projet', 'Directeur de projet'],
      ['Banque Exemple - RFC00094023 - Analyste', 'Banque Exemple - Analyste'],
      ['Contact center manager (H/F) (DH038917)', 'Contact center manager (H/F)'],
      ['Développeur C++ / .NET', 'Développeur C++ / .NET'],
    ]) assert.equal(titleWithoutReference(title), expected)
  })
})

describe('appel, formule finale et destinataires de l’e-mail au client', () => {
  it('signe avec la signature de la boîte d’envoi, sinon le nom du recruteur', () => {
    assert.equal(closingFor({ name: 'Alex Martin', signature: 'Alex Martin\nDirecteur commercial · 01 23 45 67 89' }), 'Cordialement,\nAlex Martin\nDirecteur commercial · 01 23 45 67 89')
    assert.equal(closingFor({ name: 'Alex Martin', signature: '  ' }), 'Cordialement,\nAlex Martin')
    assert.ok(clientEmailDraft(offer, '', { ...sender, signature: 'Signature Exemple' }).body.endsWith('\n\nCordialement,\nSignature Exemple'))
  })

  it('nomme une personne, jamais une boîte de service', () => {
    assert.equal(greetingFor(' Camille Exemple '), 'Bonjour Camille Exemple,')
    assert.equal(greetingFor('Service achats'), 'Bonjour,')
    assert.equal(greetingFor(''), 'Bonjour,')
  })

  it('ne confie à l’IA que le corps, et garde l’appel et la formule finale, proposés ou retouchés', () => {
    const greeting = 'Bonjour Camille Exemple,'
    const closing = 'Cordialement,\nAlex Martin'
    const middle = 'Premier paragraphe.\n\nSecond paragraphe.'
    assert.deepEqual(splitBody(assembleBody(greeting, middle, closing), greeting, closing), { greeting, middle, closing })
    // Retouchés par le recruteur : gardés tels qu'il les a écrits.
    assert.deepEqual(splitBody(`Chère Camille,\n\n${middle}\n\nBien cordialement,\nAlex M.\n06 00 00 00 00`, greeting, closing),
      { greeting: 'Chère Camille,', middle, closing: 'Bien cordialement,\nAlex M.\n06 00 00 00 00' })
    // Retirés : rien n'est remis.
    assert.deepEqual(splitBody(middle, greeting, closing), { greeting: '', middle, closing: '' })
    // Un message qui n'est qu'un appel n'est pas vidé.
    assert.deepEqual(splitBody('Bonjour Camille,', greeting, closing), { greeting: '', middle: 'Bonjour Camille,', closing: '' })
  })

  it('ne perd pas une formule finale écrite à la main', () => {
    const middle = 'Je reviens vers vous au sujet de votre besoin.'
    for (const tail of ['Merci d’avance,\nHeri', 'Bonne journée,\nAlex Martin\n06 00 00 00 00', 'Best regards,\nAlex']) {
      assert.deepEqual(splitBody(`Hello Camille,\n\n${middle}\n\n${tail}`, 'Bonjour Camille Exemple,', 'Cordialement,\nAlex Martin'),
        { greeting: 'Hello Camille,', middle, closing: tail }, tail)
    }
  })

  it('garde le message entier dans sa borne, appel et formule finale compris, sans couper un emoji', () => {
    const body = assembleBody('Bonjour Camille Exemple,', 'x'.repeat(CLIENT_EMAIL_LIMITS.body), 'Cordialement,\nAlex Martin')
    assert.equal(body.length, CLIENT_EMAIL_LIMITS.body)
    assert.ok(body.endsWith('\n\nCordialement,\nAlex Martin'))
    assert.equal(clipText('ab\uD83D\uDE00', 3), 'ab')
    assert.equal(clipText('abc', 5), 'abc')
  })

  it('écrit aux adresses que la page montre : interlocuteur lu, sinon expéditeur, et contacts d’Apollo', () => {
    const row = { contact: { name: 'Camille Exemple', email: 'Camille.Exemple@example.com' }, senderAddress: 'achats@example.com', senderName: 'Achats', channel: 'email' }
    const apollo = [{ name: 'Dominique Exemple', email: 'dominique@example.com' }, { name: 'Doublon', email: 'camille.exemple@example.com' }, { name: 'Sans adresse', email: '' }]
    const recipients = clientRecipients(row, apollo)
    assert.deepEqual([...recipients.keys()], ['camille.exemple@example.com', 'dominique@example.com'])
    assert.deepEqual(recipients.get('camille.exemple@example.com'), { address: 'Camille.Exemple@example.com', name: 'Camille Exemple' })
    // Pas d'interlocuteur lu : l'expéditeur du message d'origine, comme la carte de la page.
    assert.deepEqual([...clientRecipients({ ...row, contact: null }, []).keys()], ['achats@example.com'])
  })

  it('n’écrit ni au scanner de la veille, ni à une adresse avec un destinataire caché', () => {
    assert.equal(clientRecipients({ contact: null, senderAddress: 'veille@wise-associates.fr', senderName: '', channel: 'scraping' }, []).size, 0)
    const tricky = clientRecipients({ contact: { name: 'X', email: 'a@example.com?bcc=b@example.com' }, senderAddress: '', senderName: '', channel: 'email' }, [{ name: 'Y', email: 'a@example.com%0Abcc' }])
    assert.equal(tricky.size, 0)
  })
})

describe('nouveau message prérempli d’IONOS', () => {
  it('rend à IONOS le destinataire, l’objet et le texte exacts, caractères réservés compris', () => {
    const email = { subject: 'Besoin « Java » = R&D ? 50 %', body: 'Bonjour,\n\nÉté & hiver = 100 % ?\n#1 + 2' }
    const { url, withBody } = ionosComposeUrl('camille.exemple+ao@example.com', email)
    assert.ok(url.startsWith('https://mailbusiness.ionos.fr/appsuite/#app=io.ox/mail&mailto=mailto%3A'))
    assert.equal(withBody, true)
    assert.deepEqual(readByIonos(url), { app: 'io.ox/mail', to: 'camille.exemple+ao@example.com', ...email })
  })

  it('prérempli le texte proposé, même pour un long intitulé', () => {
    const draft = clientEmailDraft({ ...offer, title: 'Directeur de programme transformation réglementaire et monétique, périmètre européen (DH040037)' }, 'Camille Exemple', { ...sender, presentation: 'Présentation accentuée du cabinet. '.repeat(11) })
    const { url, withBody } = ionosComposeUrl('camille.exemple@example.com', draft)
    assert.equal(withBody, true)
    assert.equal(readByIonos(url).body, draft.body)
  })

  it('texte trop long pour l’adresse : destinataire et objet seulement, et le dit', () => {
    const { url, withBody } = ionosComposeUrl('camille.exemple@example.com', { subject: 'Objet', body: 'é'.repeat(1_000) })
    assert.equal(withBody, false)
    assert.deepEqual(readByIonos(url), { app: 'io.ox/mail', to: 'camille.exemple@example.com', subject: 'Objet' })
  })

  it('neutralise une balise venue de l’AO, et ne lève pas sur un emoji coupé', () => {
    const { url } = ionosComposeUrl('a@example.com', { subject: 'Objet \uD83D', body: '<img src=x>' })
    assert.deepEqual(readByIonos(url), { app: 'io.ox/mail', to: 'a@example.com', subject: 'Objet ', body: '‹img src=x›' })
  })
})
