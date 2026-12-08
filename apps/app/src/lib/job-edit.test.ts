import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseJobEdit } from './job-edit'

// Offre telle que la fenêtre « Modifier » la renvoie : les valeurs lues dans Appwrite, modifiées ou non.
const edit = {
  title: 'Consultant – Expert DORA',
  companyName: 'Wise Associates',
  location: 'Paris / Île-de-France',
  contractType: 'freelance',
  remote: 'hybrid',
  salary: null,
  skills: ['DORA', 'Cybersécurité'],
  description: 'Contexte\nMission de mise en conformité DORA.',
}

describe('modification d\'une offre par un recruteur', () => {
  it('accepte une offre complète', () => {
    assert.ok('data' in parseJobEdit(edit))
  })

  it('accepte les champs facultatifs vides tels qu\'Appwrite les rend (null), comme « non précisé »', () => {
    // Avant le 2026-12-10 : refusé, avec un message sur le titre, la localisation et la description.
    const r = parseJobEdit({ ...edit, companyName: null, contractType: null, remote: null, salary: null })
    assert.ok('data' in r, 'error' in r ? r.error : '')
    assert.equal(r.data.contractType, null)
    assert.equal(r.data.remote, null)
  })

  it('accepte les champs facultatifs absents', () => {
    const required = { title: edit.title, location: edit.location, skills: edit.skills, description: edit.description }
    assert.ok('data' in parseJobEdit(required))
  })

  it('nomme le champ refusé au lieu d\'accuser le titre, la localisation et la description', () => {
    assert.deepEqual(parseJobEdit({ ...edit, remote: 'teletravail' }), { error: 'Vérifiez le télétravail.' })
    assert.deepEqual(parseJobEdit({ ...edit, skills: Array.from({ length: 11 }, (_, i) => `C${i}`) }), {
      error: 'Vérifiez les compétences (10 au plus, 100 caractères chacune).',
    })
  })

  it('refuse un titre, une localisation ou une description vides, et les nomme dans l\'ordre du formulaire', () => {
    assert.deepEqual(parseJobEdit({ ...edit, description: '  ', title: '' }), {
      error: 'Vérifiez le titre (obligatoire, 200 caractères au plus), la description (obligatoire).',
    })
    assert.deepEqual(parseJobEdit({ ...edit, location: ' ' }), {
      error: 'Vérifiez la localisation (obligatoire, 200 caractères au plus).',
    })
  })

  it('refuse une demande qui n\'est pas une offre', () => {
    assert.ok('error' in parseJobEdit(null))
    assert.ok('error' in parseJobEdit('offre'))
  })
})
