# apps/web — site public (www.mybestconsultant.fr)

Application Next.js du site public ([ADR 0068](../../docs/adr/0068-monorepo-web-et-app.md)) : accueil, pages
construites dans l'admin (`src/app/[slug]`), blog, entreprises, offres, MBC Agency, contact, mentions, formules, plan
du site, `robots.txt`.

## Ce qu'elle ne fait pas

- **Pas de session** : la session Appwrite reste sur app. www sait qui est connecté par le cookie d'identité signé
  posé par app (`getViewer()`, `packages/core/src/appwrite/auth.ts`), pour l'affichage seulement.
- Connexion, inscription, « Postuler », espaces, API : sur app. `next.config.ts` y renvoie ces adresses ; les liens du
  code partagé y vont directement (`siteHref`, `packages/core/src/site-zone.ts`). Ni profil ni déconnexion dans la
  barre : une personne connectée y a « Connexion », qui la mène à son espace sur app.
- `src/proxy.ts` efface les cookies de session posés par www avant la séparation : à retirer 30 jours après la mise en
  ligne.

## Travailler ici

- Depuis la racine du dépôt : `npm run dev:web` (port 3001), `npm run build:web`, `npm test`, `npm run typecheck`.
- Nouvelle page de premier niveau : l'ajouter à `WEB_PATHS` de `packages/core/src/zones.ts` (sinon
  `src/zones-routes.test.ts` échoue et app ne la renverrait pas ici).
- Composants propres au site public : `src/components` ; données propres (blog, accueil) : `src/lib`. Ce qu'app utilise
  aussi va dans `packages/`.
- Variables : un sous-ensemble d'`.env.example` (production : `/etc/mybestconsultant/web.env`, guide
  `docs/deploiement-vps.md`, 3.9 bis) : `NEXT_PUBLIC_*`, `APPWRITE_*` (clé aux droits réduits), `IDENTITY_COOKIE_*`.
