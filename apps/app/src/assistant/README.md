# Module assistant IA (portable)

Assistant de chat qui répond aux questions des utilisateurs d'un site, avec le modèle ou le service que le site lui
branche, et transmet la conversation au support à la demande de l'utilisateur. Ce dossier n'importe rien de l'application qui l'accueille
(règle ESLint dans `eslint.config.mjs`) : il peut être copié ou publié en paquet pour un autre site.
Décisions : `docs/adr/0007-assistant-ia-portable.md`, `docs/adr/0086-assistant-api-de-reponses.md`,
`docs/adr/0088-assistant-discussions-enregistrees.md`, `docs/adr/0091-assistant-fiches-et-recherche-par-nom.md`.

```
core/types.ts            contrat AssistantHost (ce que le site fournit)
core/rules.ts            règles pures : saisie, historique, consignes du modèle, transcription, conservation
core/links.ts            liens d'une réponse vers le site : écriture, affichage, retrait (règles pures)
core/rich-text.ts        mise en forme d'une réponse : paragraphes, titres, listes, gras (règles pures)
core/turn.ts             points d'entrée : runTurn, loadLatest, handoffToSupport
core/conversations.ts    « Mes discussions » : titres, groupes, limites, recherche (règles pures)
core/manage.ts           points d'entrée : listConversations, openConversation, fileConversation, changeGroup,
                         deleteConversation, searchConversations
core/*.test.ts           tests (node:test), avec le site fictif core/fake-host.ts
react/assistant-chat.tsx fenêtre de chat (React, sans Next.js) et sa feuille de style (.module.css)
react/discussion-list.tsx  « Mes discussions » ; son état : use-discussions.ts
react/window-size.ts     fenêtre agrandie (choix gardé dans le navigateur)
react/launcher-position.ts place du bouton rond déplaçable (règles pures, testées)
```

## Dépendances

- React 19 ou plus.
- `zod` (validation de la saisie, `core/turn.ts`) et `lucide-react` (icônes de la fenêtre).
- Un outil de build qui gère les CSS Modules (`.module.css`) : Next.js, Vite…
- Tests : `node:test` avec `tsx` (`node --import tsx --test "src/assistant/**/*.test.ts"`).

## Ce que le site fournit (`AssistantHost`)

| Élément | Rôle | MyBestConsultant (`src/lib/assistant/host.ts` et `store.ts`) |
|---|---|---|
| `getUser()` | utilisateur de la session qui a droit à l'assistant, sinon `null` | `getCurrentUser()`, candidat ou recruteur à l'adresse vérifiée |
| `store` | conversations : lecture **par utilisateur**, ajout d'un échange, rangement (enregistrée, groupe), suppression, purge, suppression d'un utilisateur | collection Appwrite `assistant_turns` |
| `takeQuota()` | quotas du jour, atomiques : `'ok'`, `'user-limit'` ou `'site-limit'` | `takeDailySlot` : 30 par utilisateur, 1 000 pour la plateforme |
| `answer()` | réponse à la question, avec les derniers échanges : appel à un modèle ou à un service ; ne jamais laisser le texte de l'utilisateur dans le message d'erreur | API de l'assistant (`src/lib/assistant/api.ts`) ; sans elle, `callLLM` module « assistant », sans repli, avec `buildSystemPrompt` et le contenu d'aide `knowledge.ts` |
| `handoff()` | transmission à une personne | ticket du Help Desk (`createTicket`) |
| `cards()` (facultatif) | fiches affichées sous une réponse (titre, faits, texte à déplier, liens), une liste par réponse ; relues à chaque affichage, **jamais enregistrées** ; ne rendre que ce que cet utilisateur a le droit de voir | CV cités (`src/lib/assistant/cv-cards-store.ts`), recruteurs seulement |

## Brancher le module sur un autre site

1. Copier `src/assistant/` (ou installer le paquet quand il existera).
2. Écrire les adaptateurs `AssistantHost` du site. Toutes les méthodes de `store` qui reçoivent un utilisateur filtrent
   **toujours** sur lui : c'est ce qui empêche de lire, de ranger ou de supprimer la conversation d'un autre. `store.file`
   écrit le dernier échange en dernier (l'état affiché vient de lui).
3. Exposer les points d'entrée du serveur (routes ou actions) qui créent un hôte par requête et appellent `runTurn`,
   `loadLatest`, `handoffToSupport`, et un par fonction de `core/manage.ts` ; traduire une exception (base indisponible)
   en erreur affichable. Pour `runTurn`, préférer une route : Next.js exécute les actions serveur une par une, et une réponse lente retiendrait les autres.
   Modèles : `src/app/api/assistant/route.ts`, `src/lib/assistant-actions.ts`, `src/lib/assistant/guard.ts`.
4. Afficher `<AssistantChat welcome="…" retentionDays={…} savedRetentionMonths={…} linkOrigins={[…]} send={…} loadLatest={…}
   handoff={…} discussions={…} />`
   dans les pages des utilisateurs connectés, dans un élément qui définit les variables de style :
   `--assistant-accent`, `--assistant-accent-fg`, `--assistant-surface`, `--assistant-muted`, `--assistant-border`,
   `--assistant-text`, `--assistant-text-muted`, `--assistant-header-bg`, `--assistant-header-fg`,
   `--assistant-danger`, et `--assistant-top-inset` (hauteur d'une barre fixe en haut du site, sous laquelle le bouton
   déplacé reste ; 0 par défaut) (MyBestConsultant : `.mbc-assistant` dans `src/app/globals.css`). Le bouton est rond,
   icône seule ; l'utilisateur le déplace par glisser (souris ou doigt), sa place est gardée dans le navigateur
   (`localStorage`, clé `assistant-launcher-position`) ; un appui sans mouvement ouvre la fenêtre. `linkOrigins`
   (facultatif) : origines du site ; un lien `[libellé](https://…)` écrit par `answer()` avec `formatLink` s'affiche comme
   un lien s'il mène à l'une d'elles, sinon comme du texte.
5. Planifier la purge (`store.purgeBefore({ unsaved: retentionCutoff(now, jours), saved: monthsCutoff(now, mois) })`) et appeler `store.deleteForUser` dans
   **chaque** chemin qui supprime un compte (MyBestConsultant : suppression par l'admin et retrait d'un membre d'équipe).
   Garder la possibilité de masquer l'assistant sans couper la purge (MyBestConsultant : `ASSISTANT_ENABLED` séparé de
   la variable de la collection).
6. Mettre à jour la politique de confidentialité du site (assistant, fournisseur du modèle, durée de conservation).

## Limites connues (v1)

- Pas de streaming : la réponse s'affiche en une fois.
- Si l'enregistrement échoue après la réponse, `runTurn` renvoie quand même la réponse avec `saved: false` (la
  fenêtre l'affiche avec un avertissement) : elle ne sera ni reprise ni transmise.
- Un message refusé par une panne du modèle compte dans les quotas (pas de restitution).
- Si `cards()` échoue, la réponse s'affiche quand même, avec un avertissement à la place des fiches.
- Le module n'a lui-même ni outil ni accès aux données : ce que l'assistant sait chercher dépend de `answer()`, qui doit
  limiter la recherche aux droits de l'utilisateur.
- Mise en forme limitée : paragraphes, titres (en gras), listes à puces ou numérotées avec un niveau d'imbrication,
  `**gras**` et liens vers le site. Tableaux, code et HTML s'affichent tels quels.
