import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_CANDIDATES, PREFILTER_KEEP, recentTarget } from './prefilter'

describe('base candidats : complément par les candidats les plus récents', () => {
  it('aucun quand l\'index a choisi, que le moteur de matching ait répondu ou non', () => {
    assert.equal(recentTarget({ indexed: true }, false), 0)
    assert.equal(recentTarget({ indexed: true }, true), 0)
  })

  it('index sans CV pour l\'offre : jusqu\'au nombre gardé par le préfiltre', () => {
    assert.equal(recentTarget({ indexed: false }, false), PREFILTER_KEEP)
    assert.equal(recentTarget({ indexed: false }, true), PREFILTER_KEEP)
  })

  it('sans index : le moteur ne dispense pas de compléter (il peut ne donner que des CV de vivier, ou déjà notés)', () => {
    assert.equal(recentTarget(null, false), MAX_CANDIDATES)
    assert.equal(recentTarget(null, true), PREFILTER_KEEP)
  })
})
