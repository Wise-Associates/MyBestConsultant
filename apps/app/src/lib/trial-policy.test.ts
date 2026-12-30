import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { accessClock, parseTrialEnforcedSince } from './trial-policy'

describe('date d\'application de la fin d\'essai', () => {
  afterEach(() => { delete process.env.TRIAL_END_ENFORCED_SINCE })

  it('lit une date réelle, et rien d\'autre', () => {
    assert.equal((parseTrialEnforcedSince(' 2027-01-15 ') as Date).toISOString(), '2027-01-15T00:00:00.000Z')
    assert.equal(parseTrialEnforcedSince(''), null)
    assert.equal(parseTrialEnforcedSince(undefined), null)
    for (const raw of ['15/01/2027', '2027-02-31', '2027-1-5', 'demain', '2027-01-15T10:00:00Z']) assert.equal(parseTrialEnforcedSince(raw), 'invalid', raw)
  })

  it('laisse les essais ouverts sans date ou avec une date illisible', () => {
    const now = new Date('2027-05-01T00:00:00.000Z')
    assert.deepEqual(accessClock(now), { now, trialEnforcedSince: null })
    process.env.TRIAL_END_ENFORCED_SINCE = 'bientôt'
    assert.deepEqual(accessClock(now), { now, trialEnforcedSince: null })
    process.env.TRIAL_END_ENFORCED_SINCE = '2027-01-15'
    assert.equal(accessClock(now).trialEnforcedSince?.toISOString(), '2027-01-15T00:00:00.000Z')
  })
})
