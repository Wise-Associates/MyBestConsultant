import { z } from 'zod'

// Champs d'une offre que le recruteur modifie (« Modifier » de « Mes offres » et du détail de l'offre). Ni le statut
// (archiver / remettre en ligne, avec la limite de la formule) ni l'expiration (admin seulement) : réglés ailleurs.
// Tailles : celles des attributs de `jobs` (appwrite.config.json).
// Contrat, télétravail et entreprise acceptent `null` : c'est ce qu'Appwrite rend pour un attribut facultatif vide, et
// la fenêtre le renvoie tel quel (« Non précisé »). Avant le 2026-12-10, `.optional()` le refusait : une offre sans
// télétravail renseigné ne pouvait plus être enregistrée.
const JobEditSchema = z.object({
  title: z.string().trim().min(1).max(200),
  companyName: z.string().trim().max(1000).nullish(),
  location: z.string().trim().min(1).max(200),
  contractType: z.enum(['cdi', 'cdd', 'freelance', 'mission']).nullish(),
  remote: z.enum(['onsite', 'hybrid', 'remote']).nullish(),
  salary: z.number().int().min(0).max(100_000_000).nullish(),
  skills: z.array(z.string().trim().min(1).max(100)).max(10),
  description: z.string().trim().min(1).max(65_535),
})

export type JobEdit = z.infer<typeof JobEditSchema>

// Dans l'ordre du formulaire : le message nomme les champs refusés, et seulement eux.
const FIELD_HINTS: Record<keyof JobEdit, string> = {
  title: 'le titre (obligatoire, 200 caractères au plus)',
  companyName: 'l’entreprise cliente (1 000 caractères au plus)',
  location: 'la localisation (obligatoire, 200 caractères au plus)',
  contractType: 'le contrat',
  remote: 'le télétravail',
  salary: 'le montant (nombre entier positif)',
  skills: 'les compétences (10 au plus, 100 caractères chacune)',
  description: 'la description (obligatoire)',
}

export function parseJobEdit(input: unknown): { data: JobEdit } | { error: string } {
  const parsed = JobEditSchema.safeParse(input)
  if (parsed.success) return { data: parsed.data }
  const refused = new Set(parsed.error.issues.map(issue => issue.path[0]))
  const hints = (Object.keys(FIELD_HINTS) as (keyof JobEdit)[]).filter(key => refused.has(key)).map(key => FIELD_HINTS[key])
  return { error: hints.length ? `Vérifiez ${hints.join(', ')}.` : 'Modification invalide : rechargez la page et réessayez.' }
}
