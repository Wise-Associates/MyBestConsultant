import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_PROFILE_ATTEMPTS, PROCESSING_STALE_MS, START_MARGIN_MS, afterAttempt, canStartAnother, claimDecision, claimPatch,
  VIVIER_IMPORT_DAILY_LIMITS, isAwaitingProfile, mergePolledCvs, parseAttempts, parseProfileStatus, pollTargets, profileStage,
  vivierImportRefusalText, type QueuedCv,
} from './vivier-profile-queue'
import { STANDARD_DAILY_QUOTAS } from '@mbc/core/plans'

const now = new Date('2026-12-08T10:00:00.000Z')
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

describe('claimPatch et afterAttempt : un essai est compté dès que le CV est pris', () => {
  it('prendre un CV le passe « en cours » et compte l’essai tout de suite', () => {
    assert.deepEqual(claimPatch(0), { profileStatus: 'processing', profileAttempts: 1 })
    assert.deepEqual(claimPatch(1), { profileStatus: 'processing', profileAttempts: 2 })
  })

  it('profil créé : le CV sort de la file', () => {
    assert.deepEqual(afterAttempt(true, 1), { profileStatus: null })
    assert.deepEqual(afterAttempt(true, MAX_PROFILE_ATTEMPTS), { profileStatus: null })
  })

  it('premier échec : le CV revient en file pour un second essai', () => {
    assert.deepEqual(afterAttempt(false, 1), { profileStatus: 'pending' })
  })

  it(`échec au ${MAX_PROFILE_ATTEMPTS}e essai : « Échec », plus de nouvel essai automatique`, () => {
    assert.deepEqual(afterAttempt(false, MAX_PROFILE_ATTEMPTS), { profileStatus: 'failed' })
    assert.deepEqual(afterAttempt(false, 7), { profileStatus: 'failed' })
  })
})

describe('claimDecision : un passage prend-il ce CV ?', () => {
  it('en file, essais restants : pris', () => {
    assert.equal(claimDecision('pending', 0, ago(0), now), 'claim')
    assert.equal(claimDecision('pending', MAX_PROFILE_ATTEMPTS - 1, ago(0), now), 'claim')
  })

  it('en cours depuis peu : laissé (un autre passage le traite)', () => {
    assert.equal(claimDecision('processing', 1, ago(PROCESSING_STALE_MS - 1), now), 'skip')
  })

  it('en cours abandonné (passage arrêté, déploiement) : repris s’il lui reste un essai', () => {
    assert.equal(claimDecision('processing', 1, ago(PROCESSING_STALE_MS), now), 'claim')
    assert.equal(claimDecision('processing', 1, 'date illisible', now), 'claim')
  })

  it('CV qui fait tomber le passage à chaque essai : « Échec » une fois ses essais comptés, jamais repris sans fin', () => {
    assert.equal(claimDecision('processing', MAX_PROFILE_ATTEMPTS, ago(PROCESSING_STALE_MS), now), 'give-up')
    assert.equal(claimDecision('pending', MAX_PROFILE_ATTEMPTS, ago(0), now), 'give-up')
  })

  it('échec ou hors de la file : jamais', () => {
    assert.equal(claimDecision('failed', 0, ago(PROCESSING_STALE_MS * 10), now), 'skip')
    assert.equal(claimDecision(null, 0, ago(0), now), 'skip')
  })
})

describe('canStartAnother : temps restant du passage', () => {
  it(`commence un CV tant qu'il reste au moins ${START_MARGIN_MS / 1000} s`, () => {
    assert.equal(canStartAnother(now, now.getTime() + START_MARGIN_MS), true)
    assert.equal(canStartAnother(now, now.getTime() + START_MARGIN_MS - 1), false)
    assert.equal(canStartAnother(now, now.getTime() - 1), false)
  })
})

describe('lecture des attributs enregistrés', () => {
  it('état : seulement les valeurs connues', () => {
    assert.equal(parseProfileStatus('pending'), 'pending')
    assert.equal(parseProfileStatus('processing'), 'processing')
    assert.equal(parseProfileStatus('failed'), 'failed')
    for (const v of [null, undefined, '', 'done', 3]) assert.equal(parseProfileStatus(v), null, String(v))
  })

  it('essais : entier positif, sinon aucun', () => {
    assert.equal(parseAttempts(1), 1)
    for (const v of [null, undefined, -1, 1.5, '2']) assert.equal(parseAttempts(v), 0, String(v))
  })
})

describe('profileStage : étape affichée sur la carte', () => {
  it('en file, en cours, échec', () => {
    assert.equal(profileStage('pending', false), 'waiting')
    assert.equal(profileStage('processing', false), 'working')
    assert.equal(profileStage('failed', false), 'failed')
  })

  it('hors de la file : prêt si le profil a des données, sinon échec (CV importé avant la file)', () => {
    assert.equal(profileStage(null, true), 'ready')
    assert.equal(profileStage(null, false), 'failed')
  })

  it('la page attend seulement les CV en file ou en cours', () => {
    assert.deepEqual((['waiting', 'working', 'failed', 'ready'] as const).map(isAwaitingProfile), [true, true, false, false])
  })
})

describe('pollTargets : CV relus par la page', () => {
  const cv = (id: string, minute: number, profileStatus: QueuedCv['profileStatus'], profileReady = false): QueuedCv =>
    ({ $id: id, profileStatus, profileReady, createdAt: `2026-12-08T10:${String(minute).padStart(2, '0')}:00.000Z` })

  it('seulement ceux qui attendent leur profil, les plus anciens d’abord (ordre de la file)', () => {
    // Liste de la page : les plus récents d'abord.
    const cvs = [cv('c4', 4, 'pending'), cv('c3', 3, null, true), cv('c2', 2, 'processing'), cv('c1', 1, 'failed'), cv('c0', 0, 'pending')]
    assert.deepEqual(pollTargets(cvs), ['c0', 'c2', 'c4'])
  })

  it('au-delà du maximum : les plus anciens, que la file traite en premier', () => {
    const cvs = Array.from({ length: 150 }, (_, i) => cv(`c${i}`, 0, 'pending')).map((c, i) => ({ ...c, createdAt: new Date(Date.UTC(2026, 11, 8, 10, 0, 150 - i)).toISOString() }))
    const targets = pollTargets(cvs, 100)
    assert.equal(targets.length, 100)
    assert.equal(targets[0], 'c149') // le plus ancien
    assert.ok(!targets.includes('c0')) // le plus récent attend son tour
  })
})

describe('mergePolledCvs : liste de la page après une relecture', () => {
  it('remplace les CV relus, garde les autres', () => {
    const merged = mergePolledCvs([{ $id: 'a', v: 1 }, { $id: 'b', v: 1 }], [{ $id: 'a', v: 2 }], ['a'])
    assert.deepEqual(merged, [{ $id: 'a', v: 2 }, { $id: 'b', v: 1 }])
  })

  it('CV demandé mais absent de la réponse (supprimé ailleurs) : retiré, la page cesse de l’attendre', () => {
    const merged = mergePolledCvs([{ $id: 'a', v: 1 }, { $id: 'b', v: 1 }], [{ $id: 'a', v: 2 }], ['a', 'b'])
    assert.deepEqual(merged, [{ $id: 'a', v: 2 }])
  })
})

describe('quota des CV importés dans les viviers', () => {
  it('par organisation : le quota de la formule standard ; plafond plus large pour toutes', () => {
    assert.equal(VIVIER_IMPORT_DAILY_LIMITS.perOrganisation, STANDARD_DAILY_QUOTAS.vivierImport)
    assert.ok(VIVIER_IMPORT_DAILY_LIMITS.allOrganisations > VIVIER_IMPORT_DAILY_LIMITS.perOrganisation)
  })

  it('chaque refus a son message, en français, sans détail technique', () => {
    assert.match(vivierImportRefusalText({ kind: 'unverified' }), /Vérifiez votre adresse e-mail/)
    assert.equal(vivierImportRefusalText({ kind: 'organisation', limit: 300 }), 'Limite de 300 CV importés par jour atteinte pour votre organisation : réessayez demain.')
    assert.match(vivierImportRefusalText({ kind: 'platform' }), /plateforme/)
  })
})
