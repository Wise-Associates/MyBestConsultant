# apps/app — espaces connectés (app.mybestconsultant.fr)

Application Next.js des personnes connectées et de l'API ([ADR 0068](../../docs/adr/0068-monorepo-web-et-app.md)).
Les règles détaillées de chaque fonction sont dans [AGENTS.md](../../AGENTS.md) (ses chemins `src/…` partent d'ici).

## Ce qu'elle sert

- Espaces : `src/app/candidate`, `src/app/hunter`, `src/app/recruiter`, back-office `src/app/admin`.
- Connexion et comptes : `src/app/(auth)` (login, register, rejoindre, mot de passe oublié, vérification d'adresse).
- Pages ouvertes par les e-mails : `src/app/(public)/interview`, `recommandation`, `repondre`, `desabonnement`.
- Offres : `src/app/(public)/jobs` (pages communes avec www, code dans `packages/ui/src/jobs` ; ici seulement, la
  fenêtre « Postuler »).
- Toute l'API : `src/app/api` (tâches planifiées, webhooks Stripe, routes des espaces, `/api/auth/logout`…).
- Le reste du site public est sur www : `next.config.ts` y renvoie ses adresses, `src/app/[slug]` les pages construites
  dans l'admin.

## Travailler ici

- Depuis la racine du dépôt : `npm run dev` (port 3000), `npm run build`, `npm test`, `npm run typecheck`.
- Nouvelle page de premier niveau : l'ajouter à `APP_PATHS` de `packages/core/src/zones.ts` (sinon
  `src/zones-routes.test.ts` échoue et www ne la renverrait pas ici).
- Code dont www a aussi besoin : dans `packages/core` (sans React) ou `packages/ui` (composants), jamais importé de
  `apps/web` vers ici ni l'inverse.
- Authentification et droits : chaque action et route appelle `getCurrentUser()` (ou `requireAdmin()`) elle-même ;
  le cookie d'identité de www (`getViewer`) ne sert jamais ici.
- Variables : toutes celles de `.env.example` (production : `/etc/mybestconsultant/app.env`).
