// Pages que l'assistant cite par leur adresse, telle que son aide la donne : « Viviers » (/recruiter/vivier). Listes
// fermées : une adresse inventée par le modèle, ou soufflée par le texte d'un CV, reste du texte. pages.test.ts vérifie que
// chaque page existe et que l'aide n'en cite pas d'autre. La page visée revérifie la session et les droits.

import { formatLink } from '@/assistant/core/links'

export const ASSISTANT_PAGES = {
  app: [
    '/candidate/dashboard', '/candidate/support', '/jobs',
    '/recruiter/abonnement', '/recruiter/alertes', '/recruiter/annonces', '/recruiter/cvtheque', '/recruiter/dashboard', '/recruiter/equipe',
    '/recruiter/facturation', '/recruiter/funnel', '/recruiter/interviews', '/recruiter/interviews/questions', '/recruiter/marque-employeur', '/recruiter/mbc-search',
    '/recruiter/organisation', '/recruiter/parametres/boites-ao', '/recruiter/parametres/boites-ao/boites', '/recruiter/profil', '/recruiter/publier',
    '/recruiter/reporting', '/recruiter/screening', '/recruiter/screening/best', '/recruiter/support', '/recruiter/utilisateurs', '/recruiter/vivier',
  ],
  web: ['/abonnement', '/blog', '/contact', '/entreprises', '/legal', '/mbc-agency'],
} as const

const ZONES = new Map<string, 'app' | 'web'>([
  ...ASSISTANT_PAGES.app.map(path => [path, 'app'] as const), ...ASSISTANT_PAGES.web.map(path => [path, 'web'] as const),
])

/** Adresse entière : ni au milieu d'une autre (« https://pirate.example/jobs », « offre/jobs »), ni suivie de paramètres. */
const PATH = String.raw`(?<![\p{L}\p{N}_\/.:\-])\/[a-z][a-z\/\-]*(?![\p{L}\p{N}_\/?#\-])`
/** Nom de la page juste avant son adresse : « Viviers », "Viviers", **Viviers**, ou [Viviers] ; pas une référence ([C1]). */
const NAME = [
  String.raw`«[^«»[\]()\n]{1,58}»`, String.raw`["“][^"“”[\]()\n]{1,58}["”]`,
  String.raw`\*\*(?![A-Z]\d{1,3}\*\*)[^\s*[\]()](?:[^*[\]()\n]{0,56}[^\s*[\]()])?\*\*`, String.raw`\[(?![A-Z]\d{1,3}\])[^[\]()\n]{1,58}\]`,
].join('|')
const PAGE = new RegExp(`(${NAME}) ?\\(\`?(${PATH})\`?\\)|\`?(${PATH})\`?`, 'gu')

/** Texte dont les pages connues sont des liens : sur leur nom quand il précède l'adresse, sinon sur l'adresse. */
export function withPageLinks(text: string, sites: { web: string; app: string }): string {
  return text.replace(PAGE, (match, name: string | undefined, named: string | undefined, alone: string | undefined) => {
    const path = named ?? alone ?? ''
    const zone = ZONES.get(path)
    if (!zone) return match
    const url = sites[zone] + path
    if (!name) return formatLink(path, url)
    // Le gras entoure le lien : dans un libellé, ses marques se verraient.
    if (name.startsWith('**')) return `**${formatLink(name.slice(2, -2), url)}**`
    return formatLink(name.startsWith('[') ? name.slice(1, -1) : name.replaceAll('**', ''), url)
  })
}
