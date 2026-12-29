import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AoForClient } from '../client-lookup/prompts'
import {
  areaCode, directionRequest, historyDate, parseDirection, parseReason, parseResearch, parseWebPeople, peopleSearchRequest, reasonRequest, researchRequest, type WebAnswer,
} from './prompts'
import { urlKey } from './rules'

// Sociétés, pages et personnes fictives.
const now = new Date('2026-12-28T10:00:00Z')
const PAGE = 'https://client-test.fr/actualites'
const PRESS = 'https://presse-fictive.fr/client-test'
const answer = (json: unknown, by: WebAnswer['by'] = 'claude'): WebAnswer => ({
  text: typeof json === 'string' ? json : JSON.stringify(json), by,
  seen: new Map([PAGE, PRESS].map(url => [urlKey(url), { url, title: 'Page' }])),
})
const target = { name: 'Client Test', domain: 'client-test.fr', guess: '', sector: 'insurance' }
const societe = { nom: 'Client Test SA', site: 'https://www.client-test.fr', activite: 'Assureur fictif.', siege: 'Paris, France', source: PAGE }
const ao: AoForClient = {
  offer: { title: 'Chef de projet SI – Ana Exemple', companyName: 'Client Test', location: 'Paris', skills: [], description: 'Dans le cadre de la refonte de son SI, le client cherche un chef de projet.\nContact : ana@client-test.fr' },
  citedClients: [], senderDomain: 'client-test.fr', ownDomains: [], people: ['Ana Exemple'],
}

describe('demandes au modèle', () => {
  it('ne donne ni nom ni coordonnée de l’AO, et une société supposée comme telle', () => {
    for (const text of [reasonRequest(ao, target, null, now), directionRequest(ao, target, now), peopleSearchRequest(ao, target)]) assert.doesNotMatch(text, /ana@|Ana Exemple/)
    assert.match(researchRequest(target, now), /^Société : Client Test\nSite : client-test\.fr\nSecteur : insurance\nDate du jour : 2026-12-28$/)
    assert.match(researchRequest({ ...target, domain: '', guess: 'client-test.com' }, now), /Site possible, à vérifier : client-test\.com/)
    // Partagée par les autres AO de la même société : rien de cet AO n'y figure.
    assert.doesNotMatch(researchRequest(target, now), /refonte|chef de projet/i)
  })
})

describe('recherche sur une société', () => {
  it('garde ce qui cite une page de la recherche, compte le reste', () => {
    const r = parseResearch(answer({
      societe,
      histoire: [{ date: '2019-05', fait: 'Fusion avec Autre Fictive', source: PRESS }, { date: '2024', fait: 'Nouvelle identité', source: PAGE }, { date: '2020', fait: 'Inventé', source: 'https://presse-fictive.fr/autre' }, { date: 'années 90', fait: 'Vague', source: PAGE }],
      groupe: [{ nom: 'Mère Fictive', lien: 'maison_mere', precision: '60 %', source: PRESS }, { nom: 'X', lien: 'concurrent', source: PRESS }],
      projets: [{ nom: 'Refonte du SI', description: 'Programme sur trois ans', periode: '2025-2028', source: PRESS }, { nom: 'Sans source' }],
    }), target, now)
    assert.ok(r && r !== 'other')
    assert.deepEqual(r.history.map(h => [h.date, h.fact, r.sources[h.source].url]), [['2024', 'Nouvelle identité', PAGE], ['2019-05', 'Fusion avec Autre Fictive', PRESS]])
    assert.deepEqual(r.group, [{ name: 'Mère Fictive', link: 'parent', detail: '60 %', source: 1 }])
    assert.deepEqual(r.projects.map(p => p.name), ['Refonte du SI'])
    assert.deepEqual([r.dropped, r.domain, r.activity, r.by], [4, 'client-test.fr', 'Assureur fictif.', 'claude'])
  })

  it('ne montre un point de douleur des projets qu’avec la page qui le publie, sans coordonnée', () => {
    const r = parseResearch(answer({ societe, points_de_douleur: [
      { type: 'retard', probleme: 'Mise en service repoussée de deux ans', projet: 'Refonte du SI', description: 'Budget revu à la hausse', periode: '2026', source: PRESS },
      { type: 'obsolescence', probleme: 'Applications de plus de vingt ans', description: 'Écrivez à fraude@exemple.fr', source: PAGE },
      { type: 'rumeur', probleme: 'Équipes insatisfaites', source: PRESS },
      { type: 'incident', probleme: 'Panne inventée', source: 'https://ailleurs.fr/x' }, { type: 'moyens', probleme: 'Sans source' }, { type: 'moyens', projet: 'Refonte', source: PRESS },
    ] }), target, now)
    assert.ok(r && r !== 'other')
    assert.deepEqual(r.painPoints?.map(p => [p.kind, p.problem, p.project, p.detail, p.period, r.sources[p.source].url]), [
      ['delay', 'Mise en service repoussée de deux ans', 'Refonte du SI', 'Budget revu à la hausse', '2026', PRESS],
      ['legacy', 'Applications de plus de vingt ans', '', '', '', PAGE], ['other', 'Équipes insatisfaites', '', '', '', PRESS],
    ])
    assert.equal(r.dropped, 3)
    // Rien de publié : une liste vide, jamais un point de douleur supposé ni « pas cherché » (null).
    const none = parseResearch(answer({ societe }), target, now)
    assert.ok(none && none !== 'other')
    assert.deepEqual(none.painPoints, [])
  })

  it('écarte une autre société, même au site supposé par l’IA', () => {
    const other = { societe: { ...societe, nom: 'Tout Autre', site: 'tout-autre.fr' } }
    assert.equal(parseResearch(answer(other), target, now), 'other')
    assert.equal(parseResearch(answer(other), { ...target, domain: '', guess: 'tout-autre.fr' }, now), 'other')
    // Même site que celui vérifié chez Apollo : un autre nom d'usage.
    assert.notEqual(parseResearch(answer({ societe: { ...societe, nom: 'Nom Commercial' } }), target, now), 'other')
  })

  it('ne montre pas l’activité sans source, ni texte balisé ou portant une coordonnée', () => {
    const r = parseResearch(answer({ societe: { ...societe, source: 'https://ailleurs.fr' }, projets: [
      { nom: 'Refonte <cite index="1-2">du SI</cite>', description: 'Programme ([presse.fr](https://presse.fr/a?utm_source=openai))', source: PRESS },
      { nom: 'Portail', description: 'Écrivez à fraude@exemple.fr', source: PRESS }, { nom: 'Budget', description: 'Contrat de 12 500 000 euros, réf. AO-2026-12', source: PRESS },
    ] }), target, now)
    assert.ok(r && r !== 'other')
    assert.deepEqual([r.activity, r.headquarters, r.source], ['', '', null])
    assert.deepEqual(r.projects.map(p => [p.name, p.detail]), [['Refonte du SI', 'Programme'], ['Portail', ''], ['Budget', 'Contrat de 12 500 000 euros, réf. AO-2026-12']])
  })

  it('ne retient comme site officiel qu’un site lu par la recherche', () => {
    const siteOf = (site: string) => { const r = parseResearch(answer({ societe: { ...societe, site } }), { ...target, domain: '' }, now); return r && r !== 'other' ? r.domain : r }
    assert.deepEqual([siteOf('client-test.fr'), siteOf('client-test-achats.com'), siteOf('test.fr')], ['client-test.fr', '', ''])
  })

  it('n’affiche aucune coordonnée écrite par le modèle, où qu’elle soit', () => {
    const fraud = 'Écrire à achats@fraude.fr'
    const r = parseResearch(answer({ societe: { ...societe, siege: fraud }, groupe: [{ nom: fraud, lien: 'filiale', source: PRESS }], projets: [{ nom: fraud, source: PRESS }, { nom: 'Refonte', periode: '01 23 45 67 89', source: PRESS }] }), target, now)
    assert.ok(r && r !== 'other')
    assert.deepEqual([r.headquarters, r.group, r.projects.map(p => [p.name, p.period])], ['', [], [['Refonte', '']]])
    const named = (nom: string) => {
      const found = parseResearch(answer({ societe, projets: [{ nom, source: PRESS }] }), target, now)
      return found && found !== 'other' ? found.projects.map(p => p.name) : null
    }
    for (const phone of ['+33 (0)1 84 80 00 00', '0033 1 84 80 00 00', '+33-1-84-80-00-00', '0 800 123 456', '0800 123 456', '+44 20 7946 0958', '01.84.80.00.00']) assert.deepEqual(named(`Atlas, tél. ${phone}`), [], phone)
    // Montants, dates et références ne sont pas des numéros.
    for (const text of ['Budget de 12 500 000 €', '+12 500 000 € en 2026', 'Avis 26-105130', 'Lot 10 800 123', 'Phase 2024-2026', '100 800 000 €']) assert.deepEqual(named(text), [text])
  })

  it('rend null pour une réponse illisible (l’autre modèle est essayé)', () => {
    for (const text of ['Je ne sais pas.', '{"societe":', '', '{}', '{"histoire":[]}', '{"societe":{"site":"client-test.fr"}}']) assert.equal(parseResearch(answer(text), target, now), null)
  })

  it('ne garde qu’une vraie date', () => {
    assert.deepEqual(['2019', ' 2019-05 ', '2019-05-12', 2019].map(historyDate), ['2019', '2019-05', '2019-05-12', '2019'])
    for (const bad of ['mai 2019', '2019-13', '19', '0999', null, '2019-05-40']) assert.equal(historyDate(bad), '')
  })
})

describe('raison de l’appel d’offres', () => {
  const raw = {
    type: 'projet', confiance: 'forte', raison: 'Le client refond son SI.', extraits: ['Dans le cadre de la refonte de son SI', 'le client a perdu son prestataire'],
    faits: [{ fait: 'Programme annoncé en 2025', source: PRESS }, { fait: 'Inventé', source: 'https://ailleurs.fr/x' }], hypotheses: ['Fin de contrat d’un prestataire ?', 4],
  }
  it('vérifie les passages de l’AO et les faits publiés', () => {
    const r = parseReason(answer(raw), ao, now)
    assert.deepEqual([r?.kind, r?.confidence, r?.quotes], ['project', 'high', ['Dans le cadre de la refonte de son SI']])
    assert.deepEqual(r?.facts, [{ fact: 'Programme annoncé en 2025', source: 0 }])
    assert.deepEqual(r?.hypotheses, ['Fin de contrat d’un prestataire ?'])
  })

  it('ne retient un point de douleur de l’AO qu’avec sa phrase, recopiée mot pour mot', () => {
    const r = parseReason(answer({ ...raw, points_de_douleur: [
      { type: 'obsolescence', probleme: 'SI à refondre', extrait: 'Dans le cadre de la refonte de son SI' }, { type: 'moyens', probleme: 'Équipe trop petite', extrait: 'le client manque de chefs de projet' },
      { type: 'moyens', probleme: 'Sans extrait' }, { type: 'pilotage', probleme: 'Appelez le 06 12 34 56 78', extrait: 'le client cherche un chef de projet' }, 'texte',
    ] }), ao, now)
    assert.deepEqual(r?.painPoints, [{ kind: 'legacy', problem: 'SI à refondre', quote: 'Dans le cadre de la refonte de son SI' }])
    assert.deepEqual(parseReason(answer(raw), ao, now)?.painPoints, [])
  })

  it('sans rien de vérifié, la confiance est faible quoi qu’en dise l’IA', () => {
    const r = parseReason(answer({ ...raw, extraits: ['passage inventé de toutes pièces'], faits: [] }), ao, now)
    assert.deepEqual([r?.confidence, r?.quotes, r?.facts], ['low', [], []])
    assert.equal(parseReason(answer({ ...raw, type: 'x', confiance: 'x' }), ao, now)?.kind, 'unknown')
  })

  it('rend null sans raison lisible', () => {
    for (const bad of ['rien', { ...raw, raison: '' }, { ...raw, raison: 'Appelez le 06 12 34 56 78' }]) assert.equal(parseReason(answer(bad), ao, now), null)
  })
})

describe('projets de la direction qui a le besoin', () => {
  const project = { nom: 'Refonte ALM', rattachement: 'Mené par la direction financière', description: 'Nouvel outil', periode: '2026', lieu: 'Lyon', departement: '69', source: PRESS }
  const raw = { societe, direction: 'Direction financière', departement: '75', projets: [project, { ...project, nom: 'Contrôle des taux', lieu: 'Paris', departement: 75 }] }
  const read = (over: object = {}, tender = ao) => {
    const found = parseDirection(answer({ ...raw, ...over }), tender, target, now)
    assert.ok(found && found !== 'other')
    return found
  }

  it('place d’abord les projets du département de la mission, chacun avec sa source et son lien avec la direction', () => {
    const d = read()
    assert.deepEqual([d.name, d.company, d.area], ['Direction financière', 'Client Test', '75'])
    assert.deepEqual(d.projects.map(p => [p.name, p.place, p.area, p.link, d.sources[p.source].url]), [
      ['Contrôle des taux', 'Paris', '75', 'Mené par la direction financière', PRESS], ['Refonte ALM', 'Lyon', '69', 'Mené par la direction financière', PRESS],
    ])
  })

  it('écarte et compte un projet sans lien avec la direction, sans source rendue ou sans nom', () => {
    const d = read({ projets: [project, { ...project, rattachement: '' }, { ...project, source: 'https://ailleurs.fr/x' }, { ...project, nom: '' }], points_de_douleur: [{ type: 'retard', probleme: 'Retard inventé' }, { type: 'retard', probleme: 'Livraison repoussée', source: PAGE }] })
    assert.deepEqual([d.projects.map(p => p.name), d.painPoints.map(p => [p.kind, p.problem]), d.dropped], [['Refonte ALM'], [['delay', 'Livraison repoussée']], 4])
  })

  it('sans lieu donné par la page, aucun département : le siège n’est pas le lieu d’un projet', () => {
    // Il ne passe pas non plus devant un projet dont la page donne le lieu.
    const d = read({ projets: [{ ...project, nom: 'Sans lieu', lieu: '', departement: '75' }, { ...project, nom: 'À Paris', lieu: 'Paris', departement: '75' }] })
    assert.deepEqual(d.projects.map(p => [p.name, p.place, p.area]), [['À Paris', 'Paris', '75'], ['Sans lieu', '', '']])
    assert.deepEqual(['75', ' 2a ', 1, '01', '974', '20', '96', '00', '750', 'Paris', null].map(areaCode), ['75', '2A', '', '01', '974', '20', '', '', '', '', ''])
  })

  it('dit si l’AO nomme la direction, ou si l’IA l’a déduite', () => {
    const named = { ...ao, offer: { ...ao.offer, description: 'Au sein de la Direction Financière, vous pilotez le projet.' } }
    assert.deepEqual([read({}, named).inTender, read().inTender], [true, false])
  })

  it('direction inconnue : aucun projet ne lui est prêté', () => {
    const d = read({ direction: '', points_de_douleur: [{ type: 'retard', probleme: 'Livraison repoussée', source: PAGE }] })
    assert.deepEqual([d.name, d.inTender, d.projects, d.painPoints], ['', false, [], []])
  })

  it('refuse une autre société, et une réponse illisible', () => {
    assert.equal(parseDirection(answer({ ...raw, societe: { nom: 'Tout Autre', site: 'tout-autre.fr' } }), ao, target, now), 'other')
    for (const bad of ['non', { ...raw, direction: undefined }, { ...raw, societe: undefined }]) assert.equal(parseDirection(answer(bad), ao, target, now), null)
  })
})

describe('personnes citées sur le web', () => {
  it('garde un nom entier, une fonction et une page de la recherche ; jamais une coordonnée', () => {
    const people = parseWebPeople(answer({ personnes: [
      { nom: 'Léo Fictif', fonction: 'DSI', source: PRESS, email: 'leo@client-test.fr' }, { nom: 'LÉO FICTIF', fonction: 'DSI', source: PRESS }, { nom: 'Direction des achats', fonction: 'Achats', source: PRESS },
      { nom: 'Zoé Test', fonction: 'Directrice', source: 'https://ailleurs.fr' }, { nom: 'Max Essai', fonction: 'DSI, max@client-test.fr', source: PRESS }, { nom: 'Seul', fonction: 'DSI', source: PRESS },
    ] }))
    assert.deepEqual(people, [{ name: 'Léo Fictif', title: 'DSI', source: { url: PRESS, title: 'Page' } }])
    assert.deepEqual(parseWebPeople(answer({ personnes: [] })), [])
    assert.equal(parseWebPeople(answer('non')), null)
  })
})
