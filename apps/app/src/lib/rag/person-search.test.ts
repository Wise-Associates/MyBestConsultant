import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { PersonSearchBody, foundPeople, matchingPeople, nameRank, nameTerms, type NamedCv } from './person-search'

const URLS = { web: 'https://www.example.test', app: 'https://app.example.test' }
const cv = (id: string, name: string, fields: Partial<NamedCv> = {}): NamedCv => ({ kind: 'vivier', id, name, email: `${id}@example.test`, hasFile: true, ...fields })
const ids = (cvs: NamedCv[]) => cvs.map(c => c.id)

describe('PersonSearchBody', () => {
  const body = { nom: 'Marie Exemple', organisationId: 'org1', limite: 5 }

  it('accepte la demande de l\'assistant', () => {
    assert.equal(PersonSearchBody.safeParse(body).success, true)
  })

  it('refuse un nom sans mot à chercher, un identifiant qui n\'en est pas un, une clé inconnue', () => {
    for (const bad of [
      { ...body, nom: '' }, { ...body, nom: 'J.' }, { ...body, nom: '% _' }, { ...body, nom: 'a'.repeat(101) }, { ...body, nom: ['Marie'] },
      { ...body, organisationId: '' }, { ...body, organisationId: '../users' }, { nom: 'Marie', limite: 5 },
      { ...body, limite: 0 }, { ...body, limite: 11 }, { ...body, limite: 2.5 }, { ...body, role: 'admin' }, null,
    ]) assert.equal(PersonSearchBody.safeParse(bad).success, false, JSON.stringify(bad))
  })
})

describe('nameTerms', () => {
  it('garde les mots tels qu\'écrits, sans les initiales ni les doublons', () => {
    assert.deepEqual(nameTerms(' Hélène  de L\'Exemple '), ['Hélène', 'de', 'Exemple'])
    assert.deepEqual(nameTerms('J. Exemple-Exemple'), ['Exemple'])
    assert.deepEqual(nameTerms('He\u0301le\u0300ne'), ['Hélène'])
    assert.equal(nameTerms('un deux trois quatre cinq six').length, 5)
  })
})

describe('nameRank', () => {
  it('mots entiers, puis débuts de mots ; casse, accents et ordre ignorés', () => {
    assert.equal(nameRank('Hélène EXEMPLE', ['exemple', 'helene']), 0)
    assert.equal(nameRank('Marie-Claude Exemple', ['Marie']), 0)
    assert.equal(nameRank('Marion Exemple', ['Mari', 'Exemple']), 1)
  })

  it('des lettres au milieu d\'un mot, ou un mot absent, ne suffisent pas', () => {
    assert.equal(nameRank('Julie Exemple', ['Li']), null)
    assert.equal(nameRank('Marie Exemple', ['Marie', 'Autre']), null)
    assert.equal(nameRank('', ['Marie']), null)
  })
})

describe('matchingPeople', () => {
  it('noms entiers d\'abord, puis l\'ordre reçu ; les autres sont écartés', () => {
    const cvs = [cv('a', 'Marion Test'), cv('b', 'Marie Test'), cv('c', 'Rosemarie Test'), cv('d', 'Marie Autre')]
    assert.deepEqual(ids(matchingPeople(cvs, ['Marie'])), ['b', 'd'])
    assert.deepEqual(ids(matchingPeople(cvs, ['Mari'])), ['a', 'b', 'd'])
    assert.deepEqual(ids(matchingPeople([cv('a', 'Marion Test'), cv('b', 'Mari Test')], ['Mari'])), ['b', 'a'])
  })

  it('une personne importée deux fois compte une fois ; sans adresse, chaque CV compte', () => {
    const cvs = [
      cv('a', 'Marie Test', { email: 'Marie@example.test' }), cv('b', 'Marie Test', { kind: 'candidate', email: 'marie@example.test' }),
      cv('c', 'Marie Test', { email: '' }), cv('d', 'Marie Test', { email: '' }),
    ]
    assert.deepEqual(ids(matchingPeople(cvs, ['Marie'])), ['a', 'c', 'd'])
  })
})

describe('foundPeople', () => {
  it('rend des identifiants et des liens, jamais un nom ni une adresse e-mail', () => {
    const people = [cv('a', 'Marie Test'), cv('b', 'Marie Test', { kind: 'candidate', hasFile: false }), cv('c', 'Marie Test')]
    assert.deepEqual(foundPeople(people, 2, URLS), {
      documents: [{ id: 'a', kind: 'vivier', url: 'https://app.example.test/cv/vivier/a' }, { id: 'b', kind: 'candidate', url: null }],
      more: true,
    })
    assert.equal(foundPeople(people, 3, URLS).more, false)
  })
})
