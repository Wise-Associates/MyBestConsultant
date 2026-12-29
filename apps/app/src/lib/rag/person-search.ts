import { z } from 'zod'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import type { ZoneUrls } from '@mbc/core/zones'
import { words } from '@/lib/ao/name-match'
import { cvLinkUrl, type CvLinkSource } from './rag-links'

// Recherche d'un CV par le nom de la personne, pour l'assistant IA (POST /api/rag/personnes, ADR 0091). L'index de
// l'assistant ne contient aucun nom : il donne le nom tapé par un recruteur, MBC lui rend les identifiants des CV, jamais
// un nom. Règles pures, testées dans person-search.test.ts ; lecture : person-search-store.ts.

/** Corps de la demande ; `organisationId` : celle du recruteur, prise par l'assistant dans le contexte que MBC lui donne. */
export const PersonSearchBody = z.strictObject({
  nom: z.string().max(100).refine(nom => nameTerms(nom).length > 0),
  organisationId: z.string().refine(isDocumentId),
  limite: z.number().int().min(1).max(10),
})

const MAX_TERMS = 5

/**
 * Mots du nom à chercher, tels qu'écrits : la base ignore déjà la casse et les accents. Une lettre seule (« J. Exemple »)
 * est ignorée : elle est dans presque tous les noms.
 */
export function nameTerms(name: string): string[] {
  const terms = name.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []
  return [...new Set(terms.filter(term => term.length > 1))].slice(0, MAX_TERMS)
}

/** CV dont le nom contient les mots cherchés, tel que lu en base. */
export interface NamedCv {
  kind: CvLinkSource['kind']
  id: string
  name: string
  email: string
  hasFile: boolean
}

export interface FoundPeople {
  documents: { id: string; kind: NamedCv['kind']; url: string | null }[]
  /** D'autres personnes portent, ou peuvent porter, ce nom : il faut le préciser. */
  more: boolean
}

/**
 * 0 : chaque mot cherché est un mot du nom ; 1 : chacun en est au moins le début (« Mari » trouve « Marie ») ; null : la
 * base a seulement trouvé ces lettres au milieu d'un mot (« Li » dans « Julie »).
 */
export function nameRank(name: string, terms: string[]): 0 | 1 | null {
  const nameWords = words(name)
  const wanted = terms.flatMap(words)
  if (wanted.every(term => nameWords.includes(term))) return 0
  return wanted.every(term => nameWords.some(word => word.startsWith(term))) ? 1 : null
}

/** CV qui portent ce nom, un par personne (même adresse e-mail), noms entiers d'abord ; sinon dans l'ordre reçu. */
export function matchingPeople(cvs: NamedCv[], terms: string[]): NamedCv[] {
  const ranked = cvs.map(cv => ({ cv, rank: nameRank(cv.name, terms) }))
  const people = new Map<string, NamedCv>()
  for (const wanted of [0, 1]) {
    for (const { cv, rank } of ranked) {
      const person = cv.email.toLowerCase() || `${cv.kind}:${cv.id}`
      if (rank === wanted && !people.has(person)) people.set(person, cv)
    }
  }
  return [...people.values()]
}

export function foundPeople(people: NamedCv[], limit: number, urls: ZoneUrls): FoundPeople {
  return {
    documents: people.slice(0, limit).map(({ id, kind, hasFile }) => ({ id, kind, url: hasFile ? cvLinkUrl(kind, id, urls) : null })),
    more: people.length > limit,
  }
}
