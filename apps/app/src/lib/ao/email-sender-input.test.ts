import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { SENDER_PRESETS, depositCopy, parseSenderInput, pickSentFolder, presetOf, senderPasswordProblem, senderSecretContext, serverKeepsSentCopy, smtpFailureMessage } from './email-sender-input'

/** Serveurs d'une messagerie proposée, sans son libellé. */
const servers = (p: keyof typeof SENDER_PRESETS) => ({ smtpHost: SENDER_PRESETS[p].smtpHost, smtpPort: SENDER_PRESETS[p].smtpPort, imapHost: SENDER_PRESETS[p].imapHost })
const ionos = servers('ionos')
const input = { address: 'alex.martin@cabinet-exemple.fr', password: 'secret', ...ionos }

describe('réglages de la boîte d’envoi d’un recruteur', () => {
  it('normalise la saisie ; identifiant vide : l’adresse', () => {
    const parsed = parseSenderInput({ ...input, address: ' alex.martin@cabinet-exemple.fr ', smtpHost: ' SMTP.ionos.fr ', smtpPort: '587', signature: '  Alex Martin\r\n\r\n\r\n\r\n01 23 45 67 89\u0007 ' })
    assert.deepEqual(parsed, {
      success: true,
      data: { address: 'alex.martin@cabinet-exemple.fr', username: 'alex.martin@cabinet-exemple.fr', password: 'secret', smtpHost: 'smtp.ionos.fr', smtpPort: 587, imapHost: 'imap.ionos.fr', signature: 'Alex Martin\n\n01 23 45 67 89' },
    })
  })

  it('refuse une adresse invalide, un serveur qui n’est pas un nom d’hôte, un port autre que 465 ou 587, une signature trop longue', () => {
    for (const raw of [
      { ...input, address: 'Alex <alex@cabinet-exemple.fr>' },
      { ...input, smtpPort: 25 },
      { ...input, smtpPort: 'abc' },
      { ...input, smtpHost: '' },
      // Noms d'hôte vérifiés dès la saisie, avant toute place de test : chacun ouvrirait sinon sa limite « par boîte visée ».
      { ...input, imapHost: 'aaa' },
      { ...input, smtpHost: '212.227.17.1' },
      { ...input, smtpHost: 'smtp.ionos.fr:465' },
      { ...input, signature: 'x'.repeat(1_001) },
    ]) assert.equal(parseSenderInput(raw).success, false, JSON.stringify(raw).slice(0, 80))
  })

  it('exige le mot de passe à la création et quand un serveur ou l’identifiant changent', () => {
    const stored = { smtpHost: 'smtp.ionos.fr', imapHost: 'imap.ionos.fr', username: 'alex@example.com' }
    assert.equal(senderPasswordProblem(null, { ...stored, password: 'x' }), null)
    assert.match(senderPasswordProblem(null, { ...stored, password: '' }) ?? '', /mot de passe/)
    assert.equal(senderPasswordProblem(stored, { ...stored, password: '' }), null)
    for (const change of [{ smtpHost: 'smtp.autre.fr' }, { imapHost: 'imap.autre.fr' }, { username: 'autre@example.com' }]) {
      assert.match(senderPasswordProblem(stored, { ...stored, ...change, password: '' }) ?? '', /ressaisissez/)
    }
  })

  it('lie le mot de passe chiffré au compte, aux deux serveurs et à l’identifiant', () => {
    const b = { smtpHost: 'smtp.ionos.fr', imapHost: 'imap.ionos.fr', username: 'alex@example.com' }
    assert.notEqual(senderSecretContext('u1', b), senderSecretContext('u2', b))
    assert.notEqual(senderSecretContext('u1', b), senderSecretContext('u1', { ...b, imapHost: 'imap.autre.fr' }))
  })
})

describe('messageries proposées', () => {
  const stored = { address: 'alex@example.com', username: 'alex@example.com', ...ionos }

  it('reconnaît IONOS et Gmail à leurs serveurs, identifiant = adresse', () => {
    assert.equal(presetOf(stored), 'ionos')
    assert.equal(presetOf({ ...stored, username: 'ALEX@example.com' }), 'ionos')
    assert.equal(presetOf({ ...stored, ...servers('gmail') }), 'gmail')
  })

  it('« autre » dès qu’un serveur, le port ou l’identifiant diffèrent', () => {
    for (const change of [{ smtpPort: 587 }, { imapHost: 'imap.autre.fr' }, { smtpHost: 'smtp.autre.fr' }, { username: 'compte-technique' }]) {
      assert.equal(presetOf({ ...stored, ...change }), 'custom', JSON.stringify(change))
    }
  })

  it('Gmail range lui-même la copie des messages envoyés, IONOS non', () => {
    assert.equal(serverKeepsSentCopy('smtp.gmail.com'), true)
    assert.equal(serverKeepsSentCopy(' SMTP.googlemail.com '), true)
    assert.equal(serverKeepsSentCopy('smtp.ionos.fr'), false)
  })

  it('accepte les serveurs de Gmail tels que proposés', () => {
    assert.equal(parseSenderInput({ ...input, ...servers('gmail'), address: 'alex@gmail.com' }).success, true)
  })
})

describe('dossier des messages envoyés', () => {
  it('prend celui que le serveur marque \\Sent, sinon un nom usuel', () => {
    assert.equal(pickSentFolder([{ path: 'INBOX', name: 'INBOX' }, { path: 'Sent', name: 'Sent' }, { path: 'Gesendete Objekte', name: 'Gesendete Objekte', specialUse: '\\Sent' }]), 'Gesendete Objekte')
    assert.equal(pickSentFolder([{ path: 'INBOX', name: 'INBOX' }, { path: 'INBOX/Éléments envoyés', name: 'Éléments envoyés' }]), 'INBOX/Éléments envoyés')
    assert.equal(pickSentFolder([{ path: 'INBOX', name: 'INBOX' }, { path: 'Archives', name: 'Archives' }]), null)
  })
})

describe('échec d’envoi en message pour le recruteur', () => {
  it('traduit les erreurs de nodemailer sans recopier la réponse du serveur', () => {
    assert.match(smtpFailureMessage({ code: 'EAUTH', response: '535 alex@example.com refused' }), /mot de passe refusé/)
    assert.match(smtpFailureMessage({ code: 'EENVELOPE' }), /Adresse refusée/)
    assert.match(smtpFailureMessage({ code: 'ETIMEDOUT' }), /injoignable/)
    assert.match(smtpFailureMessage({ code: 'CERT_HAS_EXPIRED' }), /sécurisée/)
    assert.match(smtpFailureMessage({ responseCode: 554 }), /refusé le message/)
    for (const err of [new Error('550 <camille@example.com>: Recipient rejected'), null, 'texte']) assert.doesNotMatch(smtpFailureMessage(err), /@/)
  })
})

describe('copie de l’e-mail envoyé dans « Envoyés »', () => {
  /** Boîte fictive : dossiers qui acceptent un dépôt, dossier que le serveur désigne aujourd'hui. */
  const mailbox = (accepting: string[], current: string | null) => {
    const deposited: string[] = []
    return {
      deposited,
      append: async (path: string) => {
        if (!accepting.includes(path)) throw Object.assign(new Error('NO'), { serverResponseCode: path === 'Ancien' ? 'NONEXISTENT' : undefined })
        deposited.push(path)
      },
      findSent: async () => current,
    }
  }

  it('dépose dans le dossier enregistré', async () => {
    const box = mailbox(['Sent'], 'Sent')
    assert.equal(await depositCopy('Sent', box.append, box.findSent), 'Sent')
    assert.deepEqual(box.deposited, ['Sent'])
  })

  it('dossier enregistré disparu ou refusé : dépose dans celui que la boîte désigne maintenant', async () => {
    for (const stored of ['Ancien', 'Refusé sans raison']) {
      const box = mailbox(['Envoyés'], 'Envoyés')
      assert.equal(await depositCopy(stored, box.append, box.findSent), 'Envoyés')
      assert.deepEqual(box.deposited, ['Envoyés'])
    }
  })

  it('remonte le refus quand le dossier désigné est le même, ou qu’il n’y en a plus', async () => {
    await assert.rejects(depositCopy('Sent', mailbox([], 'Sent').append, async () => 'Sent'), /NO/)
    await assert.rejects(depositCopy('Sent', mailbox([], null).append, async () => null), /NO/)
  })

  it('sans dossier enregistré : celui de la boîte, ou aucun', async () => {
    const box = mailbox(['Sent Items'], 'Sent Items')
    assert.equal(await depositCopy('', box.append, box.findSent), 'Sent Items')
    const none = mailbox([], null)
    assert.equal(await depositCopy('', none.append, none.findSent), null)
    assert.deepEqual(none.deposited, [])
  })
})
