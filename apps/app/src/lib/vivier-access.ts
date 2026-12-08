// Viviers partagés par l'organisation (ADR 0066, décision du 2026-12-08, qui remplace « un vivier est personnel » du
// 2026-11-03) : tout recruteur de l'organisation voit et utilise les CV des viviers (vivier général, et vivier des offres
// qu'il peut ouvrir, ADR 0043). Supprimer un CV ou relancer son analyse reste à celui qui l'a importé, au propriétaire
// et aux administrateurs de l'organisation. Chaque CV indique de quel vivier il vient. Règles pures, testées.

export interface VivierViewer {
  /** Profil (users.$id) du recruteur connecté. */
  profileId: string
  /** Propriétaire ou administrateur de l'organisation (offer-viewer.ts, fermé par défaut), ou admin de la plateforme. */
  managesOrganisation: boolean
}

/** Peut supprimer ce CV du vivier ou relancer son analyse. */
export function canChangeVivierCv(viewer: VivierViewer, cv: { recruiterId?: unknown }): boolean {
  if (viewer.managesOrganisation) return true
  return typeof cv.recruiterId === 'string' && cv.recruiterId !== '' && cv.recruiterId === viewer.profileId
}

/**
 * Noms des recruteurs, par profil (users.$id) ; null si la lecture des noms a échoué (on ne sait alors pas qui a importé,
 * jamais « ancien recruteur » à tort).
 */
export type OwnerNames = Readonly<Record<string, string>> | null

/** Nom de celui qui a importé ; null si inconnu (compte supprimé, ou noms illisibles). */
function knownName(recruiterId: string, names: OwnerNames): string | null {
  const name = (names?.[recruiterId] ?? '').trim()
  return name || null
}

/**
 * Vivier d'où vient un CV : « Mon vivier », « Vivier de Prénom Nom », « Vivier d'un ancien recruteur » (compte lu
 * absent), ou « Vivier d'un collègue » quand les noms n'ont pas pu être lus.
 */
export function vivierOwnerLabel(recruiterId: string, viewerProfileId: string, names: OwnerNames): string {
  if (recruiterId && recruiterId === viewerProfileId) return 'Mon vivier'
  const name = knownName(recruiterId, names)
  if (name) return `Vivier de ${name}`
  return names === null ? 'Vivier d’un collègue' : 'Vivier d’un ancien recruteur'
}

export interface ImporterOption { value: string; label: string; count: number }

/**
 * Choix du filtre « Importé par » de la page des viviers : tous, puis soi-même (s'il a importé des CV), puis chaque
 * collègue par ordre alphabétique, avec leur nombre de CV. `value` : '' = tous, sinon le profil de celui qui a importé.
 */
export function importerOptions(cvs: readonly { recruiterId: string }[], viewerProfileId: string, names: OwnerNames): ImporterOption[] {
  const counts = new Map<string, number>()
  for (const cv of cvs) counts.set(cv.recruiterId, (counts.get(cv.recruiterId) ?? 0) + 1)
  const mine = counts.get(viewerProfileId) ?? 0
  const others = [...counts.entries()]
    .filter(([id]) => id !== viewerProfileId)
    .map(([id, count]) => ({ value: id, label: knownName(id, names) ?? (names === null ? 'Un collègue' : 'Ancien recruteur'), count }))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'))
  return [
    { value: '', label: 'Tous', count: cvs.length },
    ...(mine > 0 ? [{ value: viewerProfileId, label: 'Moi', count: mine }] : []),
    ...others,
  ]
}

/**
 * Filtre « Importé par » appliqué : le choix fait, tant qu'il figure parmi les options ; sinon tous (ses CV ont été
 * supprimés depuis, et le menu a pu disparaître : la liste ne doit jamais rester vide sans moyen d'en sortir).
 */
export function effectiveImporter(selected: string, options: readonly ImporterOption[]): string {
  return selected && options.some(o => o.value === selected) ? selected : ''
}
