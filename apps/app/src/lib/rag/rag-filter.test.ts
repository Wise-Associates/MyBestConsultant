import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AoOffer } from '../ao/types'
import { CV_RAG_FIELDS, buildCvRagDocument, type RagSource } from './cv-rag'
import { AO_RAG_FIELDS, JOB_RAG_FIELDS, buildAoRagDocument, buildJobRagDocument } from './offer-rag'
import { RAG_FILTER_BATCHES, matchesRagFilters, parseRagFilters, readMatchingPage, type RagFields } from './rag-filter'

const cvSource = (over: Partial<NonNullable<RagSource['source']>> = {}): RagSource => ({
  id: 'cl' + 'a'.repeat(34),
  sourceId: '6a1b2c3d4e5f60718293',
  kind: 'vivier',
  model: 'gpt-4o-mini',
  storedSourceKey: 'f:file1',
  updatedAt: '2026-12-01T09:30:00.000+00:00',
  classification: {
    version: 1, roles: ['Chef de projet', 'Product Owner'], jobFamily: 'pilotage_projet', yearsOfExperience: 10, seniority: 'senior',
    skills: ['Jira', 'Power BI', 'Java', 'C++', 'Python'], sectors: ['banque', 'assurance'], clients: ['Société Exemple'],
    languages: [{ name: 'Anglais', level: 'courant' }, { name: 'Espagnol', level: 'notions' }], city: 'Orléans', country: 'France',
    dailyRate: null, availability: 'immédiate', educationLevel: 'bac+5', certifications: [], summary: 'Pilote des programmes agiles.',
  },
  source: {
    registered: true, hasFile: true, tenantId: 'org1', optedOut: false, openToWork: null, currentSourceKey: 'f:file1', names: ['Camille Martinez'],
    profileJson: JSON.stringify({ experiences: [
      { title: 'Chef de projet', company: 'Banque Exemple', period: 'Depuis mars 2023', missions: ['Pilotage sous Jira et Python'] },
      { title: 'Développeuse', company: 'Assurance Modèle', period: '01/2019 - 12/2021', missions: ['Développement Java', 'Rapports Power BI'] },
      { title: 'Stagiaire', company: 'Banque Exemple', period: '2018 - 2018', missions: ['Scripts Java'] },
    ] }),
    ...over,
  },
})
const URLS = { web: 'https://www.example.test', app: 'https://app.example.test' }
const CV = buildCvRagDocument(cvSource(), { now: new Date('2026-12-09T10:00:00Z'), urls: URLS })

const AO = buildAoRagDocument({
  offer: {
    $id: '6a1b2c3d4e5f60718293a4b5', createdAt: '2026-11-20T08:00:00.000Z', fingerprint: 'f'.repeat(40), emailId: 'email1', status: 'to_review',
    jobId: null, sourceCount: 1, title: 'Chef de projet data', companyName: 'Banque Exemple', location: 'Paris', contractType: 'freelance',
    remote: 'hybrid', salary: 700, skills: ['Python'], description: '### Missions\n- Piloter la migration', duration: '12 mois', startDate: 'ASAP', experience: '8 ans',
  } as AoOffer,
  email: { receivedAt: '2026-11-20T07:59:00.000Z', deadline: '27/11/2026', citedClients: ['Groupe Exemple'] },
  details: { engagement: 'assistance', technologies: ['Snowflake'], channel: 'email', sourceUrl: 'https://www.exemple.fr/offres/123' },
  criteria: {
    version: 1, alternativeTitles: ['Data project manager'],
    criteria: [
      { id: 'a', name: 'Intitulé', weight: 60, labels: [{ label: 'Chef de projet data', weight: 100, required: true }] },
      { id: 'b', name: 'Compétences', weight: 40, labels: [{ label: 'Python', weight: 70, required: false }] },
    ],
  },
  organisationId: 'org1', senderNames: ['Jeanne Durand'], updatedAt: '2026-11-21T00:00:00.000Z',
}, URLS)

const JOB = buildJobRagDocument({
  $id: 'ao6a1b2c3d4e5f60718293a4b5', tenantId: 'admin', title: 'Chef de projet data', description: '### Missions\n- Piloter la migration',
  skills: ['Python'], location: 'Paris', contractType: 'freelance', remote: 'hybrid', salary: 700, companyName: 'Grand groupe bancaire',
  createdAt: '2026-11-22T00:00:00.000Z', updatedAt: '2026-11-23T00:00:00.000Z', expiresAt: '2027-01-22T00:00:00.000Z',
}, URLS)

/** Chemins de toutes les valeurs d'un document, listes traversées (« metadata.skills.key »). */
function leafPaths(node: unknown, path = ''): string[] {
  if (Array.isArray(node)) return node.length ? node.flatMap(item => leafPaths(item, path)) : [path]
  if (node && typeof node === 'object') return Object.entries(node).flatMap(([key, value]) => leafPaths(value, path ? `${path}.${key}` : key))
  return [path]
}

function filtersOf(query: string, fields: RagFields = CV_RAG_FIELDS) {
  const parsed = parseRagFilters(new URLSearchParams(query), fields)
  assert.ok('filters' in parsed, 'error' in parsed ? parsed.error : '')
  return parsed.filters
}
const errorOf = (query: string, fields: RagFields = CV_RAG_FIELDS) => {
  const parsed = parseRagFilters(new URLSearchParams(query), fields)
  return 'error' in parsed ? parsed.error : null
}
const cv = (query: string) => matchesRagFilters(CV, filtersOf(query))

describe('champs filtrables', () => {
  // Un champ ajouté à la réponse sans filtre, ou un filtre sur un champ qui n'existe plus, fait échouer ce test.
  for (const [route, doc, fields] of [['cvs', CV, CV_RAG_FIELDS], ['appels-offres', AO, AO_RAG_FIELDS], ['offres', JOB, JOB_RAG_FIELDS]] as const) {
    it(`/api/rag/${route} : chaque champ renvoyé a son filtre, et aucun autre`, () => {
      assert.deepEqual(Object.keys(fields).sort(), [...new Set(leafPaths(doc))].sort())
    })
  }
})

describe('matchesRagFilters', () => {
  it('garde tout sans filtre', () => {
    assert.equal(cv(''), true)
    assert.equal(cv('limite=10&curseur=abc'), true)
  })

  it('compare un texte sans la casse ni les accents, en entier ou en partie', () => {
    assert.equal(cv('metadata.city=orleans'), true)
    assert.equal(cv('metadata.city=orl'), false)
    assert.equal(cv('metadata.city__contains=ORL'), true)
    assert.equal(cv('metadata.roles=product owner'), true)
    assert.equal(cv('chunks.text__contains=programmes agiles'), true)
  })

  it('compare un identifiant à l\'identique : deux organisations ne se confondent pas par la casse', () => {
    assert.equal(cv('metadata.organisationId=org1'), true)
    assert.equal(cv('metadata.organisationId=ORG1'), false)
    assert.equal(cv('metadata.organisationId__ne=ORG1'), true)
    assert.equal(cv(`id=${CV.id}`), true)
    assert.equal(cv('chunks.id__contains=:experience:'), true)
  })

  it('reconnaît les écritures d\'une même compétence, sans confondre C et C++', () => {
    assert.equal(cv('metadata.skills.key=PowerBI'), true)
    assert.equal(cv('metadata.skills.label=power-bi'), true)
    assert.equal(cv('metadata.skills.key=C%2B%2B'), true)
    assert.equal(cv('metadata.skills.key=C'), false)
    assert.equal(cv('metadata.skills.key=JavaScript'), false)
  })

  it('demande tous les filtres, et l\'une des valeurs d\'un filtre répété', () => {
    assert.equal(cv('metadata.city=Orléans&metadata.seniority=senior'), true)
    assert.equal(cv('metadata.city=Orléans&metadata.seniority=junior'), false)
    assert.equal(cv('metadata.city=Paris&metadata.city=Orléans'), true)
  })

  it('__all : chaque valeur est dans la liste', () => {
    assert.equal(cv('metadata.skills.key__all=java&metadata.skills.key__all=jira'), true)
    assert.equal(cv('metadata.skills.key__all=java&metadata.skills.key__all=cobol'), false)
    assert.equal(cv('metadata.sectors.key__all=banque&metadata.sectors.key__all=assurance'), true)
  })

  it('applique au même élément les conditions d\'une même liste : 24 mois de Java, pas d\'une autre compétence', () => {
    assert.equal(cv('metadata.skills.key=java&metadata.skills.months__gte=24'), true)
    assert.equal(cv('metadata.skills.key=jira&metadata.skills.months__gte=24'), false)
    assert.equal(cv('metadata.languages.name=espagnol&metadata.languages.level=courant'), false)
    assert.equal(cv('chunks.metadata.company=banque exemple&chunks.metadata.skills=power bi'), false)
    assert.equal(cv('chunks.metadata.company=assurance modele&chunks.metadata.skills=power bi'), true)
  })

  it('__all : chaque valeur remplit aussi les autres conditions de sa liste', () => {
    assert.equal(cv('metadata.skills.key__all=java&metadata.skills.key__all=powerbi&metadata.skills.months__gte=24'), true)
    assert.equal(cv('metadata.skills.key__all=java&metadata.skills.key__all=jira&metadata.skills.months__gte=24'), false)
  })

  it('traverse deux listes imbriquées (critères d\'un AO et leurs libellés)', () => {
    const ao = (query: string) => matchesRagFilters(AO, filtersOf(query, AO_RAG_FIELDS))
    const label = 'metadata.criteria.criteria.labels'
    assert.equal(ao(`${label}.label=chef de projet data&${label}.required=true`), true)
    assert.equal(ao(`${label}.label=python&${label}.required=true`), false)
    assert.equal(ao(`metadata.criteria.criteria.name=competences&${label}.label=chef de projet data`), false)
    assert.equal(ao('status=to_review&deadlineDate__gte=2026-11-27&metadata.amount__lte=700'), true)
  })

  it('__ne : aucune valeur de la liste entière, même avec d\'autres conditions sur la liste', () => {
    assert.equal(cv('metadata.skills.key__ne=cobol'), true)
    assert.equal(cv('metadata.skills.key__ne=java'), false)
    assert.equal(cv('metadata.skills.key=jira&metadata.skills.key__ne=java'), false)
    assert.equal(cv('metadata.skills.key__ne=cobol&metadata.skills.key__ne=java'), false)
    assert.equal(cv('metadata.openToWork__ne=false'), true) // inconnu : n'est pas « faux »
  })

  it('compare les nombres ; une valeur inconnue ne remplit aucune comparaison', () => {
    assert.equal(cv('metadata.yearsOfExperience=10'), true)
    assert.equal(cv('metadata.yearsOfExperience__gt=10'), false)
    assert.equal(cv('metadata.yearsOfExperience__gte=5&metadata.yearsOfExperience__lt=10.5'), true)
    assert.equal(cv('metadata.dailyRate__lte=9999'), false)
  })

  it('__exists : renseigné ou non (null, texte vide, liste vide)', () => {
    assert.equal(cv('metadata.dailyRate__exists=false'), true)
    assert.equal(cv('metadata.certifications__exists=true'), false)
    assert.equal(cv('metadata.organisationId__exists=true'), true)
    assert.equal(cv('metadata.city__exists=false'), false)
    assert.equal(cv('metadata.skills.key=python&metadata.skills.ongoingSince__exists=true'), true)
  })

  it('compare les booléens', () => {
    assert.equal(cv('metadata.skills.key=python&metadata.skills.ongoing=true'), true)
    assert.equal(cv('metadata.skills.key=java&metadata.skills.ongoing=true'), false)
    assert.equal(cv('metadata.openToWork=true'), false)
  })

  it('compare les dates à la précision la moins fine des deux (année, mois, jour, heure)', () => {
    assert.equal(cv('metadata.skills.key=python&metadata.skills.ongoingSince__lte=2023'), true)
    assert.equal(cv('metadata.skills.key=python&metadata.skills.ongoingSince__lt=2023-03'), false)
    assert.equal(cv('chunks.metadata.title=stagiaire&chunks.metadata.start=2018-06'), true)
    assert.equal(cv('updatedAt=2026-12-01'), true)
    assert.equal(cv('updatedAt__gt=2026-12-01'), false)
    assert.equal(cv('updatedAt__gte=2026-12-01T09:30:00Z'), true)
    assert.equal(cv('updatedAt__gte=2026-12-01T10:31:00%2B01:00'), false)
  })

  it('reste rapide sur un texte hostile (longues suites d\'accents) et garde les accents ordinaires', () => {
    // 47 textes : une offre de 65 535 caractères. Sans protection, une offre prend environ 110 ms, une page 11 s.
    const hostile = { chunks: Array.from({ length: 47 }, () => ({ text: `a${'\u0301'.repeat(700)}${'\u0323'.repeat(700)}` })) }
    const filters = filtersOf('chunks.text__contains=java')
    const t0 = Date.now()
    for (let i = 0; i < 100; i++) assert.equal(matchesRagFilters(hostile, filters), false)
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`)
    assert.equal(matchesRagFilters({ metadata: { city: 'Orle\u0301ans' } }, filtersOf('metadata.city=Orléans')), true)
  })

  it('cherche dans le document déjà nettoyé : le nom retiré n\'est pas retrouvé', () => {
    const doc = buildCvRagDocument(cvSource({ names: ['Camille Pilote'] }), { now: new Date('2026-12-09T10:00:00Z'), urls: URLS })
    assert.equal(cv('chunks.text__contains=pilote'), true)
    assert.equal(matchesRagFilters(doc, filtersOf('chunks.text__contains=pilote')), false)
  })
})

describe('parseRagFilters', () => {
  it('refuse un champ inconnu au lieu de l\'ignorer, et donne les champs acceptés', () => {
    assert.match(errorOf('metadata.ville=Paris') ?? '', /« metadata\.ville ».*metadata\.city/)
    assert.ok(errorOf('metadata.skills=python')) // une liste d'objets n'est pas une valeur
    assert.ok(errorOf('constructor=x'))
    assert.ok(errorOf('curseur=abc&limite=10&page=2')) // paramètre étranger, ignoré avant les filtres
    assert.ok(errorOf('__proto__=x'))
    assert.ok(errorOf('metadata.yearsOfExperience=5', JOB_RAG_FIELDS))
  })

  it('refuse un opérateur inconnu ou qui ne convient pas au champ', () => {
    assert.match(errorOf('metadata.city__like=Paris') ?? '', /__contains/)
    assert.ok(errorOf('metadata.city__gte=Paris'))
    assert.ok(errorOf('metadata.yearsOfExperience__contains=5'))
    assert.ok(errorOf('metadata.city__constructor=x'))
  })

  it('refuse une valeur vide ou d\'un autre type', () => {
    for (const query of [
      'metadata.city=', 'metadata.yearsOfExperience=dix', 'metadata.yearsOfExperience=1e3', 'metadata.openToWork=oui',
      'metadata.city__exists=1', 'updatedAt=hier', 'updatedAt=2026-13', 'updatedAt=2026-02-31', 'updatedAt=2026-12-01T10:00', 'metadata.skills.key=/',
    ]) assert.ok(errorOf(query), query)
  })

  it('signale un « + » non encodé (« C++ » devient « C » suivi de deux espaces) au lieu de chercher C', () => {
    assert.match(errorOf('metadata.skills.key=C++') ?? '', /%2B/)
  })

  it('refuse une comparaison répétée, trop de valeurs, une valeur trop longue', () => {
    assert.ok(errorOf('metadata.yearsOfExperience__gte=1&metadata.yearsOfExperience__gte=2'))
    assert.ok(errorOf(Array.from({ length: 51 }, (_, i) => `metadata.city=v${i}`).join('&')))
    assert.ok(errorOf(`metadata.city=${'a'.repeat(201)}`))
    const all = (n: number) => Array.from({ length: n }, (_, i) => `metadata.skills.key__all=s${i}`).join('&')
    assert.equal(errorOf(all(10)), null)
    assert.ok(errorOf(all(11)))
    assert.ok(errorOf(`${all(6)}&${all(5).replaceAll('skills.key', 'roles')}`)) // 10 pour toute la demande
  })
})

describe('readMatchingPage', () => {
  // 1 000 documents « 1 » à « 1000 », un sur `every` à Paris, lus par lots de `limit`.
  const collection = (every: number) => {
    const reads: (string | null)[] = []
    const read = (limit: number) => async (cursor: string | null) => {
      reads.push(cursor)
      const from = Number(cursor ?? 0)
      const ids = Array.from({ length: Math.min(limit, 1000 - from) }, (_, i) => from + i + 1)
      return { documents: ids.map(id => ({ id, metadata: { city: id % every === 0 ? 'Paris' : 'Lyon' } })), nextId: ids.length === limit ? String(ids[ids.length - 1]) : null }
    }
    return { reads, read }
  }
  const paris = filtersOf('metadata.city=Paris')

  it('sans filtre, lit un seul lot : la page d\'avant', async () => {
    const { reads, read } = collection(2)
    const page = await readMatchingPage(read(50), { cursor: null, limit: 50, filters: [] })
    assert.equal(page.documents.length, 50)
    assert.equal(page.nextId, '50')
    assert.deepEqual(reads, [null])
  })

  it('avec un filtre, lit plusieurs lots pour remplir la page, sans en dépasser le nombre', async () => {
    const { reads, read } = collection(1000)
    const page = await readMatchingPage(read(50), { cursor: null, limit: 50, filters: paris })
    assert.equal(page.documents.length, 0)
    assert.equal(page.nextId, '500')
    assert.equal(reads.length, RAG_FILTER_BATCHES)
  })

  it('en suivant nextId, rend chaque document voulu une seule fois, jamais plus de `limite` par page', async () => {
    for (const [every, limit] of [[3, 50], [7, 20], [1, 100], [2, 1], [400, 100]]) {
      const { read } = collection(every)
      const found: number[] = []
      let cursor: string | null = null
      do {
        const page: { documents: { id: number }[]; nextId: string | null } = await readMatchingPage(read(limit), { cursor, limit, filters: paris })
        assert.ok(page.documents.length <= limit)
        found.push(...page.documents.map(d => d.id))
        cursor = page.nextId
      } while (cursor)
      assert.deepEqual(found, Array.from({ length: Math.floor(1000 / every) }, (_, i) => (i + 1) * every), `un sur ${every}, limite ${limit}`)
    }
  })
})
