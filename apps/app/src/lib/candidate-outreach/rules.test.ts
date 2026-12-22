import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  FIRST_MESSAGE, OUTREACH_STATUSES, STATUS_LABEL, agentAnswers, canWriteFreely, contactNumber, contactRefusal, firstMessageText, firstMessageValues, isFirstUnanswered, isStopRequest,
  outreachTenants, pendingMessage, validMinScore, type ContactFacts,
} from './rules'

const NOW = new Date('2026-12-22T12:00:00Z')
const PERSON = { role: 'candidate', whatsapp: '+33612345678' }
const facts = (patch: Partial<ContactFacts> = {}): ContactFacts => ({ score: 82, outOfFunnel: false, person: PERSON, alreadyContacted: false, ...patch })

describe('agent de contact : qui peut être contacté', () => {
  it('accepte un candidat bien noté qui a donné son numéro WhatsApp', () => {
    assert.equal(contactRefusal(facts(), 75), null)
    assert.equal(contactRefusal(facts({ score: 75 }), 75), null, 'le seuil est compris')
  })
  it('refuse sans score, sous le seuil, hors du funnel ou déjà contacté, même en simulation', () => {
    for (const patch of [{ score: undefined }, { score: 74 }, { outOfFunnel: true }, { alreadyContacted: true }, { person: null }, { person: { ...PERSON, role: 'hunter_profile' } }]) {
      const refusal = contactRefusal(facts(patch), 75)
      assert.ok(refusal, JSON.stringify(patch))
      assert.equal(refusal.consent, false)
    }
  })
  it('refuse tout envoi réel sans accord du candidat ; un simple téléphone n\'en est pas un', () => {
    for (const person of [{ ...PERSON, optedOutOfOutreach: true }, { ...PERSON, openToWork: false }, { role: 'candidate', phone: '+33612345678' }, { ...PERSON, whatsapp: 'à demander' }]) {
      assert.equal(contactRefusal(facts({ person }), 75)?.consent, true, JSON.stringify(person))
    }
  })
  it('retire le 0 de trop d\'un numéro français, pour reconnaître la réponse du candidat', () => {
    assert.equal(contactNumber('+33 (0)6 12 34 56 78'), '+33612345678')
    assert.equal(contactNumber('06 12 34 56 78'), '+33612345678')
    for (const v of [undefined, null, '', 'inconnu', 12]) assert.equal(contactNumber(v), null)
  })
  it('borne le score minimum et ferme la fonction sans organisation déclarée', () => {
    assert.deepEqual([64, 65, 100, 101, 70.5, '75', NaN].map(validMinScore), [false, true, true, false, false, false, false])
    assert.deepEqual(outreachTenants(undefined), [])
    assert.deepEqual(outreachTenants(' a, ,b '), ['a', 'b'])
  })
})

describe('agent de contact : messages', () => {
  it('remplit le modèle sans retour à la ligne dans les valeurs ni variable restante', () => {
    const values = firstMessageValues({ firstName: ' Camille\n', agent: 'Alex', organisation: '', jobTitle: 'Chef de projet\n\nSAP $& {{1}}' })
    assert.deepEqual(values, ['Camille', 'Alex', 'MyBestConsultant', 'Chef de projet SAP $& {{1}}'])
    const text = firstMessageText(values)
    assert.ok(text.startsWith('Bonjour Camille, je suis Alex, l’assistant IA de MyBestConsultant.'))
    assert.ok(text.includes('« Chef de projet SAP $& {{1}} »'), 'une valeur n\'est jamais relue comme une variable')
    assert.match(FIRST_MESSAGE, /STOP/)
  })
  it('reconnaît une demande d\'arrêt sans IA, pas le mot « stop » dans une phrase', () => {
    for (const t of ['STOP', ' stop. ', 'Stop svp', 'Arrêter', 'Ne me contactez plus', 'Merci de ne plus me contacter', 'je souhaite ne plus être contacté', 'Désinscription']) assert.equal(isStopRequest(t), true, t)
    for (const t of ['', 'Je fais un stop à Lyon', 'Le contrat s\'arrête quand ?', 'Vous pouvez me contacter', 'non merci']) assert.equal(isStopRequest(t), false, t)
  })
  it('n\'écrit librement que 24 h après le dernier message du candidat', () => {
    assert.equal(canWriteFreely('2026-12-21T12:00:01Z', NOW), true)
    assert.equal(canWriteFreely('2026-12-21T12:00:00Z', NOW), false)
    for (const at of ['', null, undefined, 'hier']) assert.equal(canWriteFreely(at, NOW), false)
  })
  it('ne répond qu\'une fois au dernier message du candidat', () => {
    const m = (id: string, author: string, replyTo?: string) => ({ id, author, replyTo })
    assert.equal(pendingMessage([m('1', 'agent')]), null)
    assert.equal(pendingMessage([m('1', 'agent'), m('2', 'candidate')])?.id, '2')
    assert.equal(pendingMessage([m('2', 'candidate'), m('3', 'agent', '2')]), null)
    // Second message arrivé pendant la rédaction de la réponse au premier : il reste à traiter.
    assert.equal(pendingMessage([m('2', 'candidate'), m('4', 'candidate'), m('3', 'agent', '2')])?.id, '4')
  })
  it('ne prévient le recruteur qu\'au premier message resté sans réponse', () => {
    const by = (...authors: string[]) => authors.map(author => ({ author }))
    assert.equal(isFirstUnanswered(by('agent', 'candidate')), true)
    assert.equal(isFirstUnanswered(by('agent', 'candidate', 'candidate')), false)
    assert.equal(isFirstUnanswered(by('candidate', 'recruiter')), false)
    assert.equal(isFirstUnanswered([]), false)
  })
  it('se tait dès qu\'un recruteur est attendu ou que la conversation est fermée', () => {
    assert.deepEqual(OUTREACH_STATUSES.filter(agentAnswers), ['contacted', 'talking', 'interested'])
    for (const s of OUTREACH_STATUSES) assert.ok(STATUS_LABEL[s])
  })
})
