import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CLASSIFICATION_VERSION, type CvClassification } from '../cv-classification'
import {
  buildCvRagDocument, decodeRagCursor, encodeRagCursor, parsePeriod, parseRagPageParams, ragExclusion,
  readClassification, skillKey, skillsInText, type RagSource,
} from './cv-rag'

const NOW = new Date('2026-12-09T10:00:00Z')
const SECRET = 'clé-de-test-des-identifiants-rag-assez-longue'
const URLS = { web: 'https://www.example.test', app: 'https://app.example.test' }
const OPTIONS = { now: NOW, urls: URLS }
const CL_ID = 'cl' + 'a'.repeat(34)
const CV_ID = '6a1b2c3d4e5f60718293'

const CLASSIFICATION: CvClassification = {
  version: 1,
  roles: ['Chef de projet', 'Product Owner'],
  jobFamily: 'pilotage_projet',
  yearsOfExperience: 10,
  seniority: 'senior',
  skills: ['Jira', 'SAFe', 'Power BI', 'Node.js', 'Java'],
  sectors: ['banque', 'assurance'],
  clients: ['Banque Exemple'],
  languages: [{ name: 'Anglais', level: 'courant' }],
  city: 'Paris',
  country: 'France',
  dailyRate: 650,
  availability: 'immédiate',
  educationLevel: 'bac+5',
  certifications: ['PMP'],
  summary: 'Chef de projet senior en banque. Pilote des programmes agiles. Joignable au 06 12 34 56 78.',
}

const PROFILE = JSON.stringify({
  candidateName: 'Camille Martinez', candidateEmail: 'camille@example.com', candidatePhone: '0612345678',
  experiences: [
    { title: 'Chef de projet', company: 'Banque Exemple', period: '03/2019 - 06/2022', missions: ['Pilotage SAFe de 4 équipes sous Jira', 'Tableaux de bord Power BI'] },
    { title: 'Développeur', company: 'Martinez Conseil', period: '2015 - 2019', missions: ['Développement Java et NodeJS', 'Contact : camille@example.com'] },
  ],
})

function source(overrides: Partial<RagSource> = {}, sourceOverrides: Partial<NonNullable<RagSource['source']>> = {}): RagSource {
  return {
    id: CL_ID,
    sourceId: CV_ID,
    kind: 'candidate',
    model: 'gpt-4o-mini',
    storedSourceKey: 'f:file1',
    classification: CLASSIFICATION,
    updatedAt: '2026-12-01T00:00:00.000Z',
    source: {
      role: 'candidate', registered: true, tenantId: '', optedOut: false, openToWork: null, currentSourceKey: 'f:file1',
      hasFile: true, profileJson: PROFILE, names: ['Camille Martinez'], ...sourceOverrides,
    },
    ...overrides,
  }
}
/** CV du vivier de l'organisation `tenantId` (« admin » : la plateforme). */
const vivier = (tenantId: string, o: Partial<RagSource> = {}, so: Partial<NonNullable<RagSource['source']>> = {}) =>
  source({ kind: 'vivier', ...o }, { role: undefined, tenantId, ...so })

describe('ragExclusion', () => {
  it('expose un candidat inscrit, classé par l\'IA, à jour, qui accepte d\'être contacté', () => {
    assert.equal(ragExclusion(source()), null)
  })

  it('expose les CV de tous les viviers : celui de la plateforme et ceux des organisations clientes', () => {
    assert.equal(ragExclusion(vivier('admin')), null)
    assert.equal(ragExclusion(vivier('org1')), null)
  })

  it('écarte un CV du vivier sans organisation (personne ne le voit dans MBC)', () => {
    assert.equal(ragExclusion(vivier('')), 'no_organisation')
  })

  it('écarte un CV dont aucun nom n\'est connu : rien ne serait retiré de ses textes (profil pas encore extrait)', () => {
    assert.equal(ragExclusion(vivier('org1', {}, { names: [] })), 'no_name')
    assert.equal(ragExclusion(source({}, { names: [] })), 'no_name')
    assert.equal(ragExclusion(vivier('org1', {}, { names: ['Camille Martinez'] })), null)
  })

  it('applique aux CV des viviers les mêmes règles de classification', () => {
    assert.equal(ragExclusion(vivier('org1', { model: 'rules-v1' })), 'classified_by_rules')
    assert.equal(ragExclusion(vivier('org1', {}, { currentSourceKey: 'f:file2' })), 'stale')
    assert.equal(ragExclusion(vivier('org1', { source: null })), 'source_missing')
  })

  it('écarte un profil candidat que la personne n\'a pas créé (CV d\'un vivier ajouté au funnel)', () => {
    assert.equal(ragExclusion(source({}, { registered: false })), 'not_registered')
  })

  it('écarte un candidat qui refuse d\'être contacté, un profil de chasseur et une source disparue', () => {
    assert.equal(ragExclusion(source({}, { optedOut: true })), 'opted_out')
    assert.equal(ragExclusion(source({}, { role: 'hunter_profile' })), 'not_candidate')
    assert.equal(ragExclusion(source({ source: null })), 'source_missing')
  })

  it('écarte une classification par les règles, périmée (CV remplacé), vide ou illisible', () => {
    assert.equal(ragExclusion(source({ model: 'rules-v1' })), 'classified_by_rules')
    assert.equal(ragExclusion(source({}, { currentSourceKey: 'f:file2' })), 'stale')
    assert.equal(ragExclusion(source({}, { currentSourceKey: null })), 'stale')
    assert.equal(ragExclusion(source({ classification: { ...CLASSIFICATION, roles: [], skills: [], summary: '' } })), 'empty')
    assert.equal(ragExclusion(source({ classification: null })), 'unreadable')
  })
})

describe('curseur', () => {
  it('rend la classification d\'un curseur, refuse un curseur modifié ou d\'une autre clé', () => {
    const token = encodeRagCursor(CL_ID, SECRET)
    assert.equal(decodeRagCursor(token, SECRET), CL_ID)
    assert.doesNotMatch(token, /a{10}/)
    assert.equal(decodeRagCursor(token, 'une-autre-clé-assez-longue-pour-le-test'), null)
    const tampered = token.slice(0, 20) + (token[20] === 'A' ? 'B' : 'A') + token.slice(21)
    assert.equal(decodeRagCursor(tampered, SECRET), null)
    assert.equal(decodeRagCursor(CL_ID, SECRET), null)
  })
})

describe('parsePeriod', () => {
  it('lit mois et années, compte les mois bornes comprises', () => {
    assert.deepEqual(parsePeriod('03/2019 - 06/2022', NOW), { start: '2019-03', end: '2022-06', ongoing: false, months: 40, approximate: false })
    assert.deepEqual(parsePeriod('janv. 2020 – déc. 2020', NOW), { start: '2020-01', end: '2020-12', ongoing: false, months: 12, approximate: false })
    assert.deepEqual(parsePeriod('2021-04 / 2022-03', NOW), { start: '2021-04', end: '2022-03', ongoing: false, months: 12, approximate: false })
    assert.deepEqual(parsePeriod('2019/03 - 2022/06', NOW), { start: '2019-03', end: '2022-06', ongoing: false, months: 40, approximate: false })
  })

  it('lit les mois écrits en anglais en entier', () => {
    assert.deepEqual(parsePeriod('December 2019 - January 2020', NOW), { start: '2019-12', end: '2020-01', ongoing: false, months: 2, approximate: false })
    assert.equal(parsePeriod('September 2018 - December 2019', NOW).months, 16)
  })

  it('compte une année sans mois au milieu de l\'année, durée signalée approximative', () => {
    assert.deepEqual(parsePeriod('2015 - 2019', NOW), { start: '2015', end: '2019', ongoing: false, months: 49, approximate: true })
  })

  it('lit un poste en cours jusqu\'à aujourd\'hui, en français comme en anglais', () => {
    assert.deepEqual(parsePeriod('Depuis mars 2024', NOW), { start: '2024-03', end: null, ongoing: true, months: 34, approximate: false })
    assert.deepEqual(parsePeriod('2023 - aujourd\'hui', NOW), { start: '2023', end: null, ongoing: true, months: 42, approximate: true })
    for (const text of ['Since January 2020', 'January 2020 – Present', '2020 - maintenant', 'Mai 2024 – en poste', '2021 - to date', '2019 - ongoing']) {
      assert.equal(parsePeriod(text, NOW).ongoing, true, text)
    }
    assert.equal(parsePeriod('January 2020 – Present', NOW).start, '2020-01')
  })

  it('ne place jamais le début d\'un poste en cours après aujourd\'hui', () => {
    assert.deepEqual(parsePeriod('2026 - aujourd\'hui', new Date('2026-02-15T00:00:00Z')), { start: '2026', end: null, ongoing: true, months: 1, approximate: true })
  })

  it('ne devine pas une durée qu\'il ne peut pas lire', () => {
    assert.deepEqual(parsePeriod('2018', NOW), { start: '2018', end: '2018', ongoing: false, months: null, approximate: true })
    assert.equal(parsePeriod('03/2018', NOW).months, null)
    assert.deepEqual(parsePeriod('', NOW), { start: null, end: null, ongoing: false, months: null, approximate: false })
    assert.deepEqual(parsePeriod('quelques mois', NOW), { start: null, end: null, ongoing: false, months: null, approximate: false })
  })

  it('remet dans l\'ordre une période écrite à l\'envers', () => {
    assert.equal(parsePeriod('06/2022 - 03/2019', NOW).months, 40)
  })
})

describe('skillKey et skillsInText', () => {
  it('donne la même clé aux écritures d\'une même compétence', () => {
    assert.equal(skillKey('Power BI'), skillKey('PowerBI'))
    assert.equal(skillKey('Node.js'), skillKey('NodeJS'))
    assert.equal(skillKey('CI/CD'), skillKey('ci cd'))
    assert.equal(skillKey('Sécurité'), skillKey('securite'))
    assert.notEqual(skillKey('C++'), skillKey('C'))
    assert.notEqual(skillKey('C#'), skillKey('C'))
  })

  it('trouve une compétence en mots entiers, pas dans un autre mot', () => {
    assert.deepEqual(skillsInText(['Java', 'Node.js', 'Power BI'], 'Développement JavaScript et NodeJS, rapports power bi'), ['Node.js', 'Power BI'])
    assert.deepEqual(skillsInText(['Java'], 'Développement Java 17'), ['Java'])
    assert.deepEqual(skillsInText(['C++'], 'Code C/C++ embarqué'), ['C++'])
    assert.deepEqual(skillsInText(['R', 'R&D'], 'Responsable R&D'), ['R&D'])
  })

  it('trouve une compétence de plus de quatre mots', () => {
    const skill = 'Microsoft Dynamics 365 Finance Operations'
    assert.deepEqual(skillsInText([skill], `Déploiement de ${skill} en Europe`), [skill])
  })
})

describe('readClassification', () => {
  it('relit une classification enregistrée', () => {
    assert.deepEqual(readClassification(JSON.stringify(CLASSIFICATION)), CLASSIFICATION)
  })

  it('vide un champ secondaire absent ou d\'un autre type', () => {
    const c = readClassification(JSON.stringify({ skills: ['Jira', 3], jobFamily: 'inconnue', sectors: ['banque', 'lune'], educationLevel: 'master', languages: [{ name: 'Anglais', level: 'C1' }] }))
    assert.ok(c)
    assert.deepEqual(c.skills, ['Jira'])
    assert.equal(c.jobFamily, 'autre')
    assert.deepEqual(c.sectors, ['banque'])
    assert.equal(c.educationLevel, 'non_precise')
    assert.deepEqual(c.languages, [{ name: 'Anglais', level: 'non_precise' }])
    assert.equal(c.summary, '')
  })

  it('refuse un champ principal d\'une autre forme, une version plus récente que le code, ce qui n\'est pas un objet JSON', () => {
    assert.equal(readClassification(JSON.stringify({ roles: 'Chef de projet' })), null)
    assert.equal(readClassification(JSON.stringify({ skills: [{ name: 'Jira' }].map(String).join() })), null)
    assert.equal(readClassification(JSON.stringify({ summary: ['phrase'] })), null)
    assert.equal(readClassification(JSON.stringify({ ...CLASSIFICATION, version: CLASSIFICATION_VERSION + 1 })), null)
    assert.equal(readClassification('pas du json'), null)
    assert.equal(readClassification('[1,2]'), null)
    assert.equal(readClassification(null), null)
  })
})

describe('buildCvRagDocument', () => {
  const doc = buildCvRagDocument(source(), OPTIONS)

  it('ne contient ni nom, ni e-mail, ni téléphone, ni identifiant de classification', () => {
    const all = JSON.stringify(doc)
    assert.doesNotMatch(all, /Martinez/i)
    assert.doesNotMatch(all, /Camille/i)
    assert.doesNotMatch(all, /camille@example\.com/)
    assert.doesNotMatch(all, /06 12 34 56 78|0612345678/)
    assert.doesNotMatch(all, new RegExp(CL_ID))
    assert.match(all, /\[nom\] Conseil/)
  })

  it('nettoie aussi les champs de la classification : certifications, compétences, langues, ville', () => {
    const leaky = buildCvRagDocument(source({
      classification: {
        ...CLASSIFICATION,
        certifications: ['PSM I https://www.scrum.org/certificates/1234567', 'AWS SAA credly.com/badges/9f1c-camille'],
        skills: ['Jira', 'Martinez Toolkit'],
        languages: [{ name: 'Anglais camille.martinez@gmail.com', level: 'courant' }],
        city: 'Paris, chez Martinez',
      },
    }), OPTIONS)
    const all = JSON.stringify(leaky)
    assert.doesNotMatch(all, /scrum\.org|credly\.com|gmail|Martinez/i)
    assert.match(all, /PSM I ‹lien masqué›/)
  })

  it('masque les liens sans « http » et un nom court dans le poste ou l\'employeur, sans toucher « Node.js/React »', () => {
    const roy = buildCvRagDocument(source({}, {
      names: ['Ana Roy'],
      profileJson: JSON.stringify({ experiences: [{
        title: 'Fondatrice', company: 'ROY Conseil', period: '2019 - 2024',
        missions: ['Portfolio : anaroy.github.io', 'Profil malt.fr/profile/anaroy', 'Développement Node.js/React et ASP.NET/C#'],
      }] }),
    }), OPTIONS)
    const exp = roy.chunks[1]
    assert.doesNotMatch(exp.text, /roy|github|malt/i)
    assert.match(exp.text, /\[nom\] Conseil/)
    assert.match(exp.text, /Node\.js\/React et ASP\.NET\/C#/)
  })

  it('garde métiers, employeurs, périodes, missions et compétences', () => {
    assert.equal(doc.chunks[0].type, 'profile')
    assert.match(doc.chunks[0].text, /Chef de projet \/ Product Owner/)
    assert.match(doc.chunks[0].text, /Pilotage de projet, PMO/)
    assert.equal(doc.chunks.filter(c => c.type === 'experience').length, 2)
    assert.match(doc.chunks[1].text, /Chef de projet chez Banque Exemple \(03\/2019 - 06\/2022, 40 mois\)/)
    assert.match(doc.chunks[1].text, /Pilotage SAFe de 4 équipes sous Jira/)
    assert.deepEqual(doc.chunks[1].metadata.skills, ['Jira', 'SAFe', 'Power BI'])
    assert.deepEqual(doc.metadata.clients, ['Banque Exemple'])
    assert.equal(doc.metadata.experienceCount, 2)
  })

  it('donne à chaque compétence sa durée et sa dernière utilisation d\'après les expériences qui la citent', () => {
    const skill = (label: string) => doc.metadata.skills.find(s => s.label === label)
    assert.deepEqual(skill('Jira'), { label: 'Jira', key: 'jira', months: 40, lastUsed: '2022-06', ongoing: false, ongoingSince: null })
    assert.equal(skill('Java')?.months, 49)
    assert.equal(skill('Node.js')?.lastUsed, '2019')
  })

  it('ne garde qu\'une compétence par clé', () => {
    const dup = buildCvRagDocument(source({ classification: { ...CLASSIFICATION, skills: ['Power BI', 'PowerBI', 'Jira'] } }), OPTIONS)
    assert.deepEqual(dup.metadata.skills.map(s => s.label), ['Power BI', 'Jira'])
  })

  it('ne dépend pas de la date du jour : un poste en cours n\'a pas de durée, seulement son début', () => {
    const current = source({}, { profileJson: JSON.stringify({ experiences: [{ title: 'Chef de projet', company: 'Banque Exemple', period: 'Depuis mars 2024', missions: ['Pilotage sous Jira'] }] }) })
    const now = buildCvRagDocument(current, OPTIONS)
    const later = buildCvRagDocument(current, { ...OPTIONS, now: new Date('2027-06-09T10:00:00Z') })
    assert.deepEqual(later, now)
    assert.match(now.chunks[1].text, /\(Depuis mars 2024, en cours\)/)
    assert.equal(now.chunks[1].metadata.months, null)
    assert.deepEqual(now.metadata.skills.find(s => s.label === 'Jira'), { label: 'Jira', key: 'jira', months: null, lastUsed: null, ongoing: true, ongoingSince: '2024-03' })
  })

  it('a des identifiants stables et une empreinte qui change avec le contenu', () => {
    assert.equal(doc.chunks[0].id, `${doc.id}:profil`)
    assert.equal(doc.chunks[1].id, `${doc.id}:experience:1`)
    assert.deepEqual(buildCvRagDocument(source(), OPTIONS), doc)
    const changed = buildCvRagDocument(source({ classification: { ...CLASSIFICATION, summary: 'Autre résumé.' } }), OPTIONS)
    assert.notEqual(changed.hash, doc.hash)
    assert.notEqual(changed.chunks[0].hash, doc.chunks[0].hash)
    assert.equal(changed.chunks[1].hash, doc.chunks[1].hash)
  })

  it('porte l\'identifiant du CV dans MBC, comme les AO et les offres, le même quand le CV est remplacé', () => {
    assert.equal(doc.id, CV_ID)
    assert.equal(buildCvRagDocument(source({ storedSourceKey: 'f:file2' }, { currentSourceKey: 'f:file2' }), OPTIONS).id, CV_ID)
  })

  it('donne le lien protégé du CV d\'origine ; null sans fichier', () => {
    assert.equal(doc.url, `https://app.example.test/cv/candidate/${CV_ID}`)
    assert.equal(buildCvRagDocument(vivier('org1'), OPTIONS).url, `https://app.example.test/cv/vivier/${CV_ID}`)
    const noFile = buildCvRagDocument(source({}, { hasFile: false }), OPTIONS)
    assert.equal(noFile.url, null)
    // Le lecteur relit les métadonnées, sans revectoriser les textes.
    assert.notEqual(noFile.hash, doc.hash)
    assert.deepEqual(noFile.chunks, doc.chunks)
  })

  it('se contente de la classification quand le CV n\'a pas d\'expériences lues', () => {
    const bare = buildCvRagDocument(source({}, { profileJson: '' }), OPTIONS)
    assert.equal(bare.chunks.length, 1)
    assert.equal(bare.metadata.experienceCount, 0)
    assert.equal(bare.metadata.skills[0].months, null)
  })

  it('dit qu\'un candidat sans réponse sur sa recherche est en recherche, comme la CV Thèque ; un CV du vivier, inconnu', () => {
    assert.equal(doc.metadata.openToWork, true)
    assert.equal(buildCvRagDocument(source({}, { openToWork: false }), OPTIONS).metadata.openToWork, false)
    assert.equal(buildCvRagDocument(vivier('admin'), OPTIONS).metadata.openToWork, null)
  })

  it('donne l\'organisation d\'un CV du vivier (le lecteur ne le montre qu\'à elle), aucune à un candidat de la base', () => {
    assert.equal(doc.metadata.organisationId, null)
    assert.equal(buildCvRagDocument(vivier('admin'), OPTIONS).metadata.organisationId, 'admin')
    assert.equal(buildCvRagDocument(vivier('org1'), OPTIONS).metadata.organisationId, 'org1')
  })
})

describe('parseRagPageParams', () => {
  const params = (q: string) => parseRagPageParams(new URLSearchParams(q), SECRET)

  it('lit le curseur opaque et la taille de page, 50 par défaut, 100 au plus', () => {
    assert.deepEqual(params(''), { cursor: null, limit: 50 })
    assert.deepEqual(params(`curseur=${encodeRagCursor(CL_ID, SECRET)}&limite=100`), { cursor: CL_ID, limit: 100 })
  })

  it('refuse un curseur qui n\'en est pas un (dont un identifiant de classification en clair) et une taille hors bornes', () => {
    assert.ok('error' in params('curseur=../users'))
    assert.ok('error' in params(`curseur=${CL_ID}`))
    assert.ok('error' in params('limite=0'))
    assert.ok('error' in params('limite=101'))
    assert.ok('error' in params('limite=abc'))
  })
})
