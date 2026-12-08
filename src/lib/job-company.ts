// Entreprise affichée d'une offre créée par un recruteur (jobs.companyName) : le nom de son organisation, jamais le nom
// d'une personne. Jusqu'au 2026-12-08, « Publier un job » et l'import d'offres y écrivaient le prénom et le nom du
// recruteur, affichés ensuite comme entreprise sur /jobs, dans le titre des pages et le JSON-LD des offres.
// Règles pures, testées (job-company.test.ts), partagées par la création des offres et `npm run jobs:fix-company`.

/** Longueur de tenants.name (appwrite.config.json). */
const ORGANISATION_NAME_MAX = 200

/** Nom d'organisation utilisable comme entreprise d'une offre, ou '' (vide, illisible ou d'un seul caractère). */
export function companyOfOrganisation(name: unknown): string {
  if (typeof name !== 'string') return ''
  const clean = name.replace(/\s+/g, ' ').trim()
  return clean.length >= 2 ? clean.slice(0, ORGANISATION_NAME_MAX) : ''
}

/** Comparaison sans casse, accents, ponctuation ni espaces en trop : « Rodrigue SOMVILLE » = « rodrigue  somville ». */
function normalized(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export interface PersonName { firstName?: string; lastName?: string }

/** Vrai si `companyName` est le nom de l'une de ces personnes, dans un ordre ou l'autre (« Prénom Nom », « Nom Prénom »). */
export function isPersonName(companyName: string, people: PersonName[]): boolean {
  const company = normalized(companyName)
  if (!company) return false
  return people.some(({ firstName = '', lastName = '' }) => {
    const first = normalized(firstName)
    const last = normalized(lastName)
    if (!first || !last) return false
    return company === `${first} ${last}` || company === `${last} ${first}`
  })
}

/**
 * Ce que `npm run jobs:fix-company` fait d'une offre :
 * - `fix` : l'entreprise est le nom de son auteur ou de son recruteur → nom de l'organisation (`null` si l'organisation
 *   n'a pas de nom utilisable : l'offre n'affiche alors aucune entreprise, plutôt qu'une personne) ;
 * - `tender` : offre publiée depuis un appel d'offres (« ao… ») : son entreprise est le libellé choisi à la relecture,
 *   jamais touché ;
 * - `kept` : pas d'entreprise, ou une entreprise qui n'est pas le nom de ces personnes.
 */
export type JobCompanyPlan =
  | { note: 'fix'; companyName: string | null }
  | { note: 'tender' }
  | { note: 'kept' }

export function planJobCompany(
  job: { id: string; companyName?: string | null },
  people: PersonName[],
  organisationName: string,
): JobCompanyPlan {
  if (job.id.startsWith('ao')) return { note: 'tender' }
  const company = typeof job.companyName === 'string' ? job.companyName : ''
  if (!isPersonName(company, people)) return { note: 'kept' }
  return { note: 'fix', companyName: companyOfOrganisation(organisationName) || null }
}
