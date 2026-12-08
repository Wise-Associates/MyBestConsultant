import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseRecruiterOrganisation, parseSiret, roleHasOrganisation } from './signup-organisation'

describe('roleHasOrganisation', () => {
  it('ne donne une organisation qu\'au recruteur', () => {
    assert.equal(roleHasOrganisation('recruiter'), true)
    for (const role of ['candidate', 'hunter', 'hunter_profile', 'admin', '', 'Recruiter']) assert.equal(roleHasOrganisation(role), false, role)
  })
})

describe('parseSiret', () => {
  it('accepte un SIRET valide, écrit avec ou sans espaces, points ou tirets', () => {
    assert.deepEqual(parseSiret('73282932000074'), { siret: '73282932000074' })
    assert.deepEqual(parseSiret('732 829 320 00074'), { siret: '73282932000074' })
    assert.deepEqual(parseSiret(' 404.833.048-00022 '), { siret: '40483304800022' })
  })

  it('laisse le SIRET facultatif', () => {
    assert.deepEqual(parseSiret(''), { siret: '' })
    assert.deepEqual(parseSiret('   '), { siret: '' })
  })

  it('refuse une longueur fausse, des lettres, une clé de contrôle fausse, un SIREN faux et que des zéros', () => {
    for (const bad of ['7328293200007', '732829320000745', '7328293200007A', '73282932000075', '12345678901234', '12345678000006', '00000000000000']) {
      assert.ok('error' in parseSiret(bad), bad)
    }
  })

  it('contrôle les établissements de La Poste par la somme de leurs chiffres, et son siège par la clé de Luhn', () => {
    assert.deepEqual(parseSiret('35600000049837'), { siret: '35600000049837' })
    assert.deepEqual(parseSiret('35600000052135'), { siret: '35600000052135' })
    assert.ok('error' in parseSiret('35600000000014'), 'clé de Luhn juste mais somme des chiffres non multiple de 5')
    assert.deepEqual(parseSiret('35600000000048'), { siret: '35600000000048' })
  })
})

describe('parseRecruiterOrganisation', () => {
  it('exige un nom d\'organisation, espaces retirés', () => {
    assert.deepEqual(parseRecruiterOrganisation({ companyName: '  Wise   Associates ', siret: '' }), { name: 'Wise Associates', siret: '' })
    for (const empty of [undefined, '', '   ', 'A', '\u200B\u200B']) {
      assert.ok('error' in parseRecruiterOrganisation({ companyName: empty, siret: '' }), String(empty))
    }
  })

  it('refuse un nom trop long pour l\'organisation', () => {
    assert.ok('error' in parseRecruiterOrganisation({ companyName: 'x'.repeat(201), siret: '' }))
    assert.equal((parseRecruiterOrganisation({ companyName: 'x'.repeat(200), siret: '' }) as { name: string }).name.length, 200)
  })

  it('rend le SIRET lu, ou l\'erreur du SIRET', () => {
    assert.deepEqual(parseRecruiterOrganisation({ companyName: 'Wise Associates', siret: '732 829 320 00074' }), { name: 'Wise Associates', siret: '73282932000074' })
    assert.ok('error' in parseRecruiterOrganisation({ companyName: 'Wise Associates', siret: '123' }))
  })
})
