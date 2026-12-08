import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { canChangeVivierCv, effectiveImporter, importerOptions, vivierOwnerLabel } from './vivier-access'

const names = { p1: 'Camille Martin', p2: 'Alex Bernard', p3: '  ' }

describe('canChangeVivierCv : supprimer ou relancer l’analyse d’un CV partagé', () => {
  it('celui qui a importé le CV peut le changer', () => {
    assert.equal(canChangeVivierCv({ profileId: 'p1', managesOrganisation: false }, { recruiterId: 'p1' }), true)
  })

  it('un collègue membre ne peut pas changer le CV d’un autre', () => {
    assert.equal(canChangeVivierCv({ profileId: 'p2', managesOrganisation: false }, { recruiterId: 'p1' }), false)
  })

  it('le propriétaire et les administrateurs de l’organisation peuvent changer tout CV', () => {
    assert.equal(canChangeVivierCv({ profileId: 'p2', managesOrganisation: true }, { recruiterId: 'p1' }), true)
  })

  it('CV sans importeur lisible : seuls le propriétaire et les administrateurs', () => {
    for (const recruiterId of ['', undefined, null, 42]) {
      assert.equal(canChangeVivierCv({ profileId: '', managesOrganisation: false }, { recruiterId }), false, String(recruiterId))
      assert.equal(canChangeVivierCv({ profileId: 'p2', managesOrganisation: true }, { recruiterId }), true, String(recruiterId))
    }
  })
})

describe('vivierOwnerLabel : vivier d’où vient un CV', () => {
  it('son propre CV : « Mon vivier »', () => {
    assert.equal(vivierOwnerLabel('p1', 'p1', names), 'Mon vivier')
  })

  it('CV d’un collègue : « Vivier de Prénom Nom »', () => {
    assert.equal(vivierOwnerLabel('p2', 'p1', names), 'Vivier de Alex Bernard')
  })

  it('compte supprimé ou sans nom : jamais un nom vide', () => {
    assert.equal(vivierOwnerLabel('p9', 'p1', names), 'Vivier d’un ancien recruteur')
    assert.equal(vivierOwnerLabel('p3', 'p1', names), 'Vivier d’un ancien recruteur')
    assert.equal(vivierOwnerLabel('', 'p1', names), 'Vivier d’un ancien recruteur')
  })

  it('noms illisibles : « Vivier d’un collègue », jamais « ancien recruteur » à tort', () => {
    assert.equal(vivierOwnerLabel('p2', 'p1', null), 'Vivier d’un collègue')
    assert.equal(vivierOwnerLabel('p1', 'p1', null), 'Mon vivier')
  })
})

describe('importerOptions : filtre « Importé par »', () => {
  const cvs = [{ recruiterId: 'p2' }, { recruiterId: 'p1' }, { recruiterId: 'p2' }, { recruiterId: 'p9' }]

  it('tous, puis moi, puis les collègues par ordre alphabétique, avec leur nombre de CV', () => {
    assert.deepEqual(importerOptions(cvs, 'p1', names), [
      { value: '', label: 'Tous', count: 4 },
      { value: 'p1', label: 'Moi', count: 1 },
      { value: 'p2', label: 'Alex Bernard', count: 2 },
      { value: 'p9', label: 'Ancien recruteur', count: 1 },
    ])
  })

  it('pas de choix « Moi » sans CV importé soi-même', () => {
    assert.deepEqual(importerOptions([{ recruiterId: 'p2' }], 'p1', names).map(o => o.value), ['', 'p2'])
  })

  it('noms illisibles : les collègues apparaissent comme « Un collègue »', () => {
    assert.deepEqual(importerOptions([{ recruiterId: 'p2' }], 'p1', null).map(o => o.label), ['Tous', 'Un collègue'])
  })
})

describe('effectiveImporter : le filtre « Importé par » ne reste jamais bloqué', () => {
  const options = importerOptions([{ recruiterId: 'p1' }, { recruiterId: 'p2' }], 'p1', names)

  it('choix présent parmi les options : appliqué', () => {
    assert.equal(effectiveImporter('p2', options), 'p2')
    assert.equal(effectiveImporter('', options), '')
  })

  it('choix disparu (ses CV supprimés depuis) : tous les CV', () => {
    assert.equal(effectiveImporter('p2', importerOptions([{ recruiterId: 'p1' }], 'p1', names)), '')
  })
})
