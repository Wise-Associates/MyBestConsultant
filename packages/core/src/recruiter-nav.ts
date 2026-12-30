// Menu latéral de l'espace recruteur (src/components/recruiter/recruiter-sidebar.tsx, dans le layout recruteur) : les
// rubriques, leurs groupes, dans l'ordre affiché, et la rubrique d'une page. Demande du 2026-11-13 : un menu à gauche à la
// place du sous-menu horizontal (2026-10-30), MBC Search en premier, rubriques rangées en trois groupes.
// Règles pures, testées dans recruiter-nav.test.ts.

export type RecruiterSectionKey =
  | 'publier' | 'dashboard' | 'funnel' | 'ao' | 'reporting' | 'vivier' | 'alertes' | 'cvtheque' | 'mbcsearch' | 'equipe' | 'interviews'
  | 'utilisateurs' | 'abonnement' | 'facturation' | 'organisation'

/** `compte` : rubriques du bas du menu (organisation, utilisateurs, abonnement, facturation), hors des groupes du haut. */
export type RecruiterGroupKey = 'recherche' | 'recrutement' | 'pilotage' | 'compte'

export interface RecruiterSection {
  key: RecruiterSectionKey
  label: string
  href: string
  group: RecruiterGroupKey
  /** Autres pages de la rubrique : la rubrique reste en surbrillance sur elles (et leurs sous-pages). */
  also: string[]
}

/** Groupes du haut du menu, dans l'ordre affiché (le groupe « compte » est en bas : recruiterAccountSections). */
export const RECRUITER_GROUPS: { key: RecruiterGroupKey; label: string }[] = [
  { key: 'recherche', label: 'Recherche' },
  { key: 'recrutement', label: 'Recrutement' },
  { key: 'pilotage', label: 'Pilotage' },
]

/** Rubriques dans l'ordre du menu : celles d'un même groupe se suivent. */
export const RECRUITER_SECTIONS: RecruiterSection[] = [
  // Recherche de profils hors de la plateforme, via Apollo.io (ADR 0018) ; page d'arrivée du recruteur (dashboard-routes.ts).
  { key: 'mbcsearch', label: 'Search', href: '/recruiter/mbc-search', group: 'recherche', also: [] },
  { key: 'cvtheque', label: 'CV Thèque', href: '/recruiter/cvtheque', group: 'recherche', also: [] },
  // « Viviers » (« Mon vivier » jusqu'au 2026-12-08) : partagés par les recruteurs de l'organisation, ADR 0066.
  { key: 'vivier', label: 'Viviers', href: '/recruiter/vivier', group: 'recherche', also: [] },
  // Profils notés 85 ou plus pour une offre, et réglage des e-mails (ADR 0044, demande du 2026-11-18 : sous Mon vivier).
  { key: 'alertes', label: 'Alertes', href: '/recruiter/alertes', group: 'recherche', also: [] },
  // Création d'une offre (saisie, assistant IA, import IA / Excel) : une page à part depuis le 2026-11-17 (avant : une
  // fenêtre ouverte depuis le tableau de bord), en tête du groupe.
  { key: 'publier', label: 'Publier un job', href: '/recruiter/publier', group: 'recrutement', also: ['/recruiter/import'] },
  { key: 'ao', label: 'Appels d’offres', href: '/recruiter/parametres/boites-ao', group: 'recrutement', also: [] },
  // Détail d'une offre (2026-11-17), ses onglets (matching, funnel, réponse client), fiche candidat, import et suivi des
  // annonces (sans rubrique depuis le 2026-10-30 ; ouvert depuis les AO publiés, plus depuis « Mes offres » depuis le
  // 2026-11-17) partent des offres du tableau de bord.
  // Libellé « Tableau de bord » (redevenu le 2026-11-17 ; « Job board » du 2026-11-13 au 2026-11-17) : aussi dans les liens
  // « Retour ». Après les appels d'offres (demande du 2026-11-17).
  { key: 'dashboard', label: 'Tableau de bord', href: '/recruiter/dashboard', group: 'recrutement', also: ['/recruiter/offres', '/recruiter/pipeline', '/recruiter/candidates', '/recruiter/candidate-preview', '/recruiter/import', '/recruiter/annonces'] },
  // Le screening des CV n'a pas de rubrique : il est rangé avec les entretiens IA (lien sur leur page). Dans Pilotage, en
  // tête, depuis le 2026-11-17 (avant : Recrutement).
  { key: 'interviews', label: 'Entretiens IA', href: '/recruiter/interviews', group: 'pilotage', also: ['/recruiter/screening'] },
  { key: 'reporting', label: 'Reporting', href: '/recruiter/reporting', group: 'pilotage', also: [] },
  // La marque employeur se gère depuis la page de l'équipe.
  { key: 'equipe', label: 'Mon équipe', href: '/recruiter/equipe', group: 'pilotage', also: ['/recruiter/marque-employeur'] },
  // Processus de recrutement : pipelines, phases et statuts de l'organisation (réglages, rangés dans Pilotage le 2026-11-15).
  { key: 'funnel', label: 'Pipelines', href: '/recruiter/funnel', group: 'pilotage', also: [] },
  // Bas du menu (demande du 2026-11-13, ADR 0033), derrière le sélecteur de l'organisation : son identité, ses comptes,
  // son abonnement (ordre de la maquette).
  { key: 'organisation', label: 'Organisation', href: '/recruiter/organisation', group: 'compte', also: [] },
  { key: 'utilisateurs', label: 'Utilisateurs', href: '/recruiter/utilisateurs', group: 'compte', also: [] },
  { key: 'abonnement', label: 'Abonnement', href: '/recruiter/abonnement', group: 'compte', also: [] },
  // Factures, carte et coordonnées de facturation (2026-12-30, ADR 0092).
  { key: 'facturation', label: 'Facturation', href: '/recruiter/facturation', group: 'compte', also: [] },
]

/** Rubriques du bas du menu, dans l'ordre affiché. */
export function recruiterAccountSections(): RecruiterSection[] {
  return RECRUITER_SECTIONS.filter(section => section.group === 'compte')
}

/** Groupes du menu avec leurs rubriques, dans l'ordre affiché ; un groupe sans rubrique n'est pas affiché. */
export function recruiterNavGroups(): { key: RecruiterGroupKey; label: string; sections: RecruiterSection[] }[] {
  return RECRUITER_GROUPS
    .map(group => ({ ...group, sections: RECRUITER_SECTIONS.filter(section => section.group === group.key) }))
    .filter(group => group.sections.length > 0)
}

/** `path` est `base` ou une de ses sous-pages (« /recruiter/vivier/abc », pas « /recruiter/viviers »). */
const isUnder = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/** Rubrique de la page `pathname` ; null pour une page hors rubrique (support…). */
export function recruiterSectionOf(pathname: string): RecruiterSectionKey | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  return RECRUITER_SECTIONS.find(section => [section.href, ...section.also].some(base => isUnder(path, base)))?.key ?? null
}

/** Cookie qui garde le menu latéral réduit à ses icônes (choix du recruteur, lu par le layout pour éviter un saut). */
export const SIDEBAR_COOKIE = 'mbc-recruiter-sidebar'
