import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { companyOfOrganisation, isPersonName, planJobCompany } from './job-company'

// Noms fictifs.
const recruiter = { firstName: 'Camille', lastName: 'DURANT' }
const colleague = { firstName: 'Élise', lastName: 'Martin-Roy' }

describe('companyOfOrganisation', () => {
  it('garde le nom de l\'organisation, espaces réduits', () => {
    assert.equal(companyOfOrganisation('  Exemple   Conseil '), 'Exemple Conseil')
  })
  it('vide pour un nom absent, non textuel ou d\'un seul caractère', () => {
    assert.equal(companyOfOrganisation(undefined), '')
    assert.equal(companyOfOrganisation(42), '')
    assert.equal(companyOfOrganisation(' x '), '')
  })
  it('coupé à la longueur de tenants.name', () => {
    assert.equal(companyOfOrganisation('a'.repeat(250)).length, 200)
  })
})

describe('isPersonName', () => {
  it('reconnaît le nom d\'une personne sans casse ni accents, dans les deux ordres', () => {
    assert.equal(isPersonName('Camille DURANT', [recruiter]), true)
    assert.equal(isPersonName('camille  durant', [recruiter]), true)
    assert.equal(isPersonName('DURANT Camille', [recruiter]), true)
    assert.equal(isPersonName('Elise Martin Roy', [recruiter, colleague]), true)
  })
  it('une vraie entreprise, un nom partiel ou une personne sans nom complet ne comptent pas', () => {
    assert.equal(isPersonName('Exemple Conseil', [recruiter]), false)
    assert.equal(isPersonName('Durant', [recruiter]), false)
    assert.equal(isPersonName('Camille DURANT Conseil', [recruiter]), false)
    assert.equal(isPersonName('Camille', [{ firstName: 'Camille' }]), false)
    assert.equal(isPersonName('', [recruiter]), false)
  })
})

describe('planJobCompany', () => {
  it('remplace le nom du recruteur par celui de l\'organisation', () => {
    assert.deepEqual(planJobCompany({ id: 'job1', companyName: 'Camille DURANT' }, [recruiter], 'Exemple Conseil'),
      { note: 'fix', companyName: 'Exemple Conseil' })
  })
  it('organisation sans nom utilisable : plus d\'entreprise affichée plutôt qu\'une personne', () => {
    assert.deepEqual(planJobCompany({ id: 'job1', companyName: 'Camille DURANT' }, [recruiter], ''),
      { note: 'fix', companyName: null })
  })
  it('ne touche ni une vraie entreprise, ni une offre sans entreprise', () => {
    assert.deepEqual(planJobCompany({ id: 'job1', companyName: 'Banque Exemple' }, [recruiter], 'Exemple Conseil'), { note: 'kept' })
    assert.deepEqual(planJobCompany({ id: 'job1', companyName: null }, [recruiter], 'Exemple Conseil'), { note: 'kept' })
  })
  it('ne touche jamais une offre publiée depuis un appel d\'offres', () => {
    assert.deepEqual(planJobCompany({ id: 'ao123', companyName: 'Camille DURANT' }, [recruiter], 'Exemple Conseil'), { note: 'tender' })
  })
})
