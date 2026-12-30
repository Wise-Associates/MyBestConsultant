import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { confirmationMatches } from './confirmation'
import { isLiveStripeStatus, logoFileIdsIn, orgDeletionBlockers, statusAfterSuspension, ownershipTransferRefusal, userDeletionBlockers, type OrgDeletionFacts, type UserDeletionFacts } from './deletion-guards'

const ORG: OrgDeletionFacts = {
  tenantId: 'org1',
  suspended: true,
  liveSubscription: false,
  members: [
    { profileId: 'p1', authId: 'a1', name: 'Paule Owner', owner: true },
    { profileId: 'p2', authId: 'a2', name: 'Marc Membre', owner: false },
  ],
  operationsInProgress: [],
}

describe('orgDeletionBlockers', () => {
  it('autorise une organisation suspendue, sans abonnement en cours, tous ses comptes cochés', () => {
    assert.deepEqual(orgDeletionBlockers(ORG, ['p1', 'p2']), [])
  })

  it('refuse toujours l\'organisation de la plateforme', () => {
    assert.equal(orgDeletionBlockers({ ...ORG, tenantId: 'admin' }, ['p1', 'p2']).length, 1)
  })

  it('exige la suspension d\'abord, puis l\'arrêt de l\'abonnement Stripe', () => {
    assert.match(orgDeletionBlockers({ ...ORG, suspended: false }, ['p1', 'p2']).join(), /Suspendez/)
    assert.match(orgDeletionBlockers({ ...ORG, liveSubscription: true }, ['p1', 'p2']).join(), /abonnement Stripe/)
  })

  it('exige de cocher chaque compte rattaché, propriétaire compris, et seulement eux', () => {
    assert.match(orgDeletionBlockers(ORG, ['p2']).join(), /1 compte rattaché.*Paule Owner/)
    assert.match(orgDeletionBlockers(ORG, []).join(), /2 comptes rattachés/)
    assert.match(orgDeletionBlockers(ORG, ['p1', 'p2', 'pX']).join(), /n'est pas de cette organisation/)
  })

  it('attend la fin des opérations en cours', () => {
    assert.match(orgDeletionBlockers({ ...ORG, operationsInProgress: ['synchronisation des boîtes AO'] }, ['p1', 'p2']).join(), /synchronisation des boîtes AO/)
  })
})

const USER: UserDeletionFacts = { authId: 'a2', role: 'recruiter', active: false, isSelf: false, otherActiveAdmins: 1, ownedTenants: [] }

describe('userDeletionBlockers', () => {
  it('autorise un compte désactivé qui ne possède aucune organisation', () => {
    assert.deepEqual(userDeletionBlockers(USER), [])
  })

  it('refuse son propre compte, un compte actif et le dernier admin actif', () => {
    assert.match(userDeletionBlockers({ ...USER, isSelf: true }).join(), /votre propre compte/)
    assert.match(userDeletionBlockers({ ...USER, active: true }).join(), /Désactivez/)
    assert.match(userDeletionBlockers({ ...USER, role: 'admin', otherActiveAdmins: 0 }).join(), /dernier compte admin/)
    assert.deepEqual(userDeletionBlockers({ ...USER, role: 'admin', otherActiveAdmins: 2 }), [])
  })

  it('refuse le propriétaire d\'une organisation, sauf supprimé avec elle', () => {
    const owner = { ...USER, ownedTenants: [{ id: 'org1', name: 'Wise Associates' }] }
    assert.match(userDeletionBlockers(owner).join(), /Propriétaire de « Wise Associates »/)
    assert.deepEqual(userDeletionBlockers(owner, { withOrganisation: true }), [])
  })
})

describe('confirmationMatches', () => {
  it('compare le texte tapé au nom ou à l\'e-mail, espaces ignorés, casse comprise', () => {
    assert.equal(confirmationMatches('  Wise   Associates ', 'Wise Associates'), true)
    assert.equal(confirmationMatches('wise associates', 'Wise Associates'), false)
    assert.equal(confirmationMatches('', ''), false)
  })
})

describe('ownershipTransferRefusal', () => {
  const org = { id: 'org1', ownerAuthId: 'a1' }
  it('accepte un autre recruteur actif de la même organisation', () => {
    assert.equal(ownershipTransferRefusal({ role: 'recruiter', tenantId: 'org1', active: true, authId: 'a2' }, org), null)
  })
  it('refuse un compte absent, d\'un autre rôle ou d\'une autre organisation, déjà propriétaire ou désactivé', () => {
    assert.ok(ownershipTransferRefusal(null, org))
    assert.ok(ownershipTransferRefusal({ role: 'candidate', tenantId: 'org1', active: true, authId: 'a2' }, org))
    assert.ok(ownershipTransferRefusal({ role: 'recruiter', tenantId: 'org2', active: true, authId: 'a2' }, org))
    assert.ok(ownershipTransferRefusal({ role: 'recruiter', tenantId: 'org1', active: true, authId: 'a1' }, org))
    assert.ok(ownershipTransferRefusal({ role: 'recruiter', tenantId: 'org1', active: false, authId: 'a2' }, org))
  })
})

describe('statusAfterSuspension', () => {
  it('garde le statut d\'avant sans abonnement Stripe enregistré', () => {
    assert.equal(statusAfterSuspension('active', undefined), 'active')
    assert.equal(statusAfterSuspension('', undefined), '')
  })
  it('suit Stripe quand l\'abonnement a changé pendant la suspension', () => {
    assert.equal(statusAfterSuspension('active', 'canceled'), 'cancelled')
    assert.equal(statusAfterSuspension('active', null), 'cancelled')
    assert.equal(statusAfterSuspension('active', 'unpaid'), 'past_due')
    assert.equal(statusAfterSuspension('past_due', 'active'), 'active')
    assert.equal(statusAfterSuspension('active', 'trialing'), 'trialing')
  })
  it('garde un gel posé par l\'admin avant la suspension, et l\'état d\'avant pendant un premier paiement', () => {
    assert.equal(statusAfterSuspension('refunded', 'canceled'), 'refunded')
    assert.equal(statusAfterSuspension('suspended', 'active'), 'suspended')
    assert.equal(statusAfterSuspension('active', 'incomplete'), 'active')
  })
  it('ne transforme pas un essai en abonnement résilié après un premier paiement abandonné', () => {
    assert.equal(statusAfterSuspension('active', 'incomplete_expired'), 'active')
  })
})

describe('isLiveStripeStatus', () => {
  it('compte tout abonnement non terminé, impayé ou en pause compris', () => {
    for (const s of ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete']) assert.equal(isLiveStripeStatus(s), true, s)
    assert.equal(isLiveStripeStatus('canceled'), false)
    assert.equal(isLiveStripeStatus('incomplete_expired'), false)
  })
})

describe('logoFileIdsIn', () => {
  const url = (id: string) => `https://appwrite.example.test/v1/storage/buckets/logos/files/${id}/view?project=demo`
  it('relève les fichiers du bucket des logos, sans doublon', () => {
    const brand = JSON.stringify({ cover: url('cover1'), gallery: [url('img-2'), url('cover1')] })
    assert.deepEqual(logoFileIdsIn(`${url('logo_9')} ${brand}`, 'logos'), ['logo_9', 'cover1', 'img-2'])
  })
  it('ignore les autres buckets, les identifiants trop longs et un texte sans lien', () => {
    assert.deepEqual(logoFileIdsIn('https://x.test/v1/storage/buckets/cvs/files/abc/view', 'logos'), [])
    assert.deepEqual(logoFileIdsIn(url('a'.repeat(37)), 'logos'), [])
    assert.deepEqual(logoFileIdsIn('', 'logos'), [])
    assert.deepEqual(logoFileIdsIn(url('abc'), ''), [])
  })
  it('reste linéaire sur un texte hostile', () => {
    const hostile = '/storage/buckets/logos/files/'.repeat(5000) + 'a'.repeat(60000)
    const t = Date.now()
    logoFileIdsIn(hostile, 'logos')
    assert.ok(Date.now() - t < 500)
  })
})
