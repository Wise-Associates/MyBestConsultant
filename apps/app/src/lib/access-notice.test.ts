import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { accessNotice } from './access-notice'

const clock = (now: string, since: string | null = '2027-01-05') => ({ now: new Date(`${now}T12:00:00Z`), trialEnforcedSince: since ? new Date(`${since}T00:00:00Z`) : null })
const trial = { plan: 'free', subscriptionStatus: 'active', $createdAt: '2026-10-01T00:00:00Z', trialMonths: null }

describe('bandeau d\'accès de l\'espace recruteur', () => {
  it('ne montre rien quand la formule est en cours ou que l\'essai est loin de sa fin', () => {
    assert.equal(accessNotice({ plan: 'pro', subscriptionStatus: 'active', trialMonths: null }, 'owner', clock('2027-06-01')), null)
    assert.equal(accessNotice(trial, 'owner', clock('2027-01-15')), null)
    assert.equal(accessNotice(trial, 'owner', clock('2030-01-01', null)), null)
  })

  it('prévient dans les 30 jours avant la fin de l\'essai, avec sa date', () => {
    const notice = accessNotice(trial, 'owner', clock('2027-03-10'))
    assert.match(notice?.text ?? '', /se termine le .*2027/)
    assert.equal(notice?.tone, 'info')
    assert.equal(notice?.link?.href, '/recruiter/abonnement#formules')
  })

  it('annonce la fin de l\'essai à la date que donne la durée choisie par l\'admin', () => {
    assert.match(accessNotice({ ...trial, trialMonths: 5 }, 'owner', clock('2027-02-15'))?.text ?? '', /se termine le .*mars.*2027|se termine le .*03.2027/)
    assert.equal(accessNotice({ ...trial, trialMonths: 12 }, 'owner', clock('2027-04-02')), null)
  })

  it('dit que l\'essai est terminé, puis qui peut agir', () => {
    const owner = accessNotice(trial, 'admin', clock('2027-04-02'))
    assert.match(owner?.text ?? '', /essai gratuit est terminé/)
    assert.equal(owner?.link?.href, '/recruiter/abonnement#formules')
    const member = accessNotice(trial, 'member', clock('2027-04-02'))
    assert.equal(member?.link, null)
    assert.match(member?.text ?? '', /propriétaire ou un administrateur/)
  })

  it('mène le propriétaire à la facture d\'un paiement en retard ; elle lui est réservée', () => {
    const late = { plan: 'pro', subscriptionStatus: 'past_due', trialMonths: null }
    assert.equal(accessNotice(late, 'owner', clock('2027-06-01'))?.link?.href, '/recruiter/facturation#factures')
    const admin = accessNotice(late, 'admin', clock('2027-06-01'))
    assert.equal(admin?.link, null)
    assert.match(admin?.text ?? '', /propriétaire/)
  })

  it('distingue l\'abonnement résilié et l\'organisation suspendue', () => {
    assert.equal(accessNotice({ plan: 'pro', subscriptionStatus: 'cancelled', trialMonths: null }, 'owner', clock('2027-06-01'))?.link?.href, '/recruiter/abonnement#formules')
    const held = accessNotice({ plan: 'pro', subscriptionStatus: 'suspended', trialMonths: null }, 'owner', clock('2027-06-01'))
    assert.match(held?.text ?? '', /suspendu/)
    assert.equal(held?.link?.href, '/recruiter/support')
  })
})
