# MyBestConsultant

Plateforme de recrutement de consultants et de suivi des appels d'offres, multi-organisations (Next.js 16, Appwrite
auto-hébergé). Deux applications dans un même dépôt ([ADR 0068](docs/adr/0068-monorepo-web-et-app.md)) :

- **www** (`apps/web`) : le site public (accueil, offres, blog, entreprises, formules, contact) ;
- **app** (`apps/app`) : les espaces candidat, chasseur et recruteur, le back-office, la connexion, l'API et les offres.

Le code utilisé par les deux est dans `packages/core` et `packages/ui`. Chaque dossier a son README ; les règles de
travail détaillées sont dans [AGENTS.md](AGENTS.md).

## Démarrer

```bash
npm install
cp .env.example .env        # puis remplir les valeurs (projet Appwrite DEV, clés) : voir les commentaires
npm run dev                 # app sur http://localhost:3000
npm run dev:web             # www sur http://localhost:3001 (second terminal)
```

Obligatoires dans `.env` : `NEXT_PUBLIC_APP_URL=http://localhost:3000` et `NEXT_PUBLIC_WEB_URL=http://localhost:3001`
(sinon les applications refusent de démarrer), et pour voir sur www qui est connecté sur app,
`IDENTITY_COOKIE_SECRET` (32 caractères aléatoires). Réseau sans IPv6 ou serveur Appwrite lointain (« fetch failed ») :
`npm run dev:local` et `npm run dev:web:local`.

Vérifications avant un commit : `npm run typecheck`, `npm test`, `npm run lint` (tous les espaces de travail).

## Structure du dépôt (monorepo, ADR 0068)

- `apps/app` (`@mbc/app`, app.mybestconsultant.fr) : espaces candidat, chasseur et recruteur, back-office, connexion,
  API, pages ouvertes par les e-mails, offres. `apps/web` (`@mbc/web`, www) : accueil, pages construites dans l'admin,
  blog, entreprises, offres, MBC Agency, contact, mentions, formules ([ADR 0068](docs/adr/0068-monorepo-web-et-app.md)).
  Chaque application renvoie vers l'autre les adresses qu'elle ne sert pas (`packages/core/src/zones.ts`).
- `packages/core` (`@mbc/core`) et `packages/ui` (`@mbc/ui`) : le code utilisé par les deux applications (accès à
  Appwrite, session, offres, configuration du site ; layout racine et feuille de style, barre et pied du site, pages des
  offres). Importés par `@mbc/core/…` et `@mbc/ui/…`, sans étape de build.
- Toutes les commandes se lancent **depuis la racine** : `npm install` ; app : `npm run dev` (ou `npm run dev:local`),
  `npm run build`, `npm start` (port 3000) ; www : `npm run dev:web` (ou `npm run dev:web:local`), `npm run build:web`,
  `npm run start:web` (port 3001) ; `npm test`, `npm run typecheck`, `npm run lint` pour tous les espaces de travail ;
  scripts de données (`npm run schema:check -- dev`, `npm run ao:setup -- .env.dev`…). Arguments transmis :
  `npm run dev -- -p 3005`.
- Les fichiers `.env*` locaux restent **à la racine** (modèle : `.env.example`) ; `scripts/next.mjs` les charge avant
  de lancer Next. **`NEXT_PUBLIC_APP_URL` et `NEXT_PUBLIC_WEB_URL` sont obligatoires** (en local :
  `http://localhost:3000` et `http://localhost:3001`).
- La session reste sur app ; www sait qui est connecté par un cookie d'identité signé (`IDENTITY_COOKIE_SECRET`, même
  valeur pour les deux ; vide, www affiche « Connexion » à tout le monde). « Déconnexion » passe par
  `/api/auth/logout` d'app.
- Après avoir récupéré la séparation, supprimer une fois `apps/app/.next/dev` (cache de `next dev` qui connaît encore
  les pages déplacées vers www).
- Vercel (previews) : « Root Directory » du projet = `apps/app` (un second projet pour `apps/web`).
- API pour le moteur de matching (CV, appels d'offres, offres), avec ses filtres : [docs/api-rag.md](docs/api-rag.md).

## Déploiement

- **Previews** : Vercel déploie `pre-dev` et `dev`, branchées sur le projet Appwrite DEV.
- **Modèle 3B affiné (facultatif)** : Ministral 3 3B loué sur Nosana, branché dans Config IA comme modèle open source ;
  déployer, brancher, arrêter et refaire l'affinage : [docs/modele-3b-affine.md](docs/modele-3b-affine.md) (ADR 0063).
- **Pull requests** : toutes vers `main`, fusionnées par « Rebase and merge ». Une fusion dans `main` ne déploie rien.
- **Mise en production** : à la main, GitHub → Actions → **Déployer en production** → Run workflow, branche `main`,
  champ vide. Le workflow (`.github/workflows/deploy-vps.yml`) vérifie `main` (types, tests), place `prod` sur `main`
  (avance rapide, ou remplacement seulement si rien de `prod` ne manque à `main`), puis déploie le VPS (Docker, Caddy,
  bascule sans coupure).
  Personne ne pousse sur `prod` à la main. Décisions : [ADR 0025](docs/adr/0025-mise-en-production-manuelle.md)
  (procédure) et [ADR 0027](docs/adr/0027-production-sur-vps.md) (VPS) ; installation, bascule du DNS et
  exploitation : [docs/deploiement-vps.md](docs/deploiement-vps.md). Tant que le DNS pointe vers Vercel, la production
  reste sur Vercel, qui redéploie aussi `prod` à chaque mise en production.
