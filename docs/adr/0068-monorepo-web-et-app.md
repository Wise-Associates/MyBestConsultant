# 0068 — Monorepo : deux applications, « web » (www) et « app » (app.)

- Statut : accepté ; phase 1 faite, phases 2 à 6 à venir
- Date : 2026-12-08

## Contexte

Demande de l'utilisateur (2026-12-08) : séparer MyBestConsultant en deux projets. **app** = « mon espace » des
candidats, chasseurs et recruteurs, plus les offres, sur `app.mybestconsultant.fr` ; **web** = le reste du site public,
plus les offres, sur `www.mybestconsultant.fr`.

Le code était une seule application Next.js (≈ 900 fichiers) : pages publiques et espaces partagent le client Appwrite,
le modèle et le thème du site, le code des offres, la barre du site ; la session tient dans des cookies limités à un seul
nom de domaine ; 29 fichiers construisent des adresses absolues avec une seule variable `NEXT_PUBLIC_APP_URL`.

## Décision

Choix de l'utilisateur, le 2026-12-08 :

1. **Un dépôt, deux applications Next.js** (espaces de travail npm) : `apps/web`, `apps/app`, et du code partagé dans
   `packages/*` (Appwrite, offres, configuration et thème du site, composants communs). Deux builds, deux images, deux
   déploiements qui peuvent évoluer séparément.
2. **Le back-office (`/admin`) va dans app**, avec les autres espaces connectés (même connexion, même session).
3. **Session partagée** : les cookies de session valent pour `.mybestconsultant.fr` ; www sait qui est connecté (barre
   du site, « Postuler ») et envoie vers app pour toute action connectée.
4. **Offres des deux côtés** : mêmes pages d'offres sur www et sur app (code partagé) ; www est la version indexée par
   les moteurs de recherche (adresses canoniques, sitemap) ; « Postuler » et les actions des recruteurs vont sur app.

En six phases, le site restant en état de marche après chacune :

1. **Monorepo sans changement de comportement** (faite, ci-dessous).
2. Code partagé dans `packages/` (`core` : Appwrite, offres, configuration du site, authentification, types ; `ui` :
   barre et pied du site, cartes d'offres, composants de base), après avoir démêlé les 23 fichiers partagés qui
   importent des pages (libellés et types de l'admin, deux actions serveur).
3. `apps/web` : accueil, pages `[slug]`, blog, entreprises, offres, MBC Agency, contact, mentions, formules, sitemap,
   robots, image OpenGraph. app garde la connexion, les espaces, `/admin`, toutes les routes `/api/*`, les liens envoyés
   par e-mail (entretien, recommandation, réponse, désabonnement) et les offres. Redirections permanentes des anciennes
   adresses vers le bon domaine.
4. Liens entre les deux : cookies de session sur `.mybestconsultant.fr` (variable, limités au nom d'hôte en local et en
   preview), `NEXT_PUBLIC_WEB_URL` et `NEXT_PUBLIC_APP_URL`, liens d'un domaine à l'autre en `<a>`, offres d'app
   canoniques vers www, app non indexée. Tout sous-domaine de `mybestconsultant.fr` recevra la session : n'y mettre que
   des services de confiance.
5. Déploiement : deux images, Caddy (`www` → web, `app` → app, bleu / vert pour chacune), cron vers app ; à faire à la
   main : DNS d'`app.`, plateforme Web d'Appwrite pour `app.mybestconsultant.fr`, adresses de retour OAuth (Google,
   LinkedIn), webhook Stripe, previews Vercel.
6. Documentation par application.

## Phase 1 (2026-12-08)

- **Dossiers** : l'application est déplacée telle quelle (`git mv`, historique gardé) dans `apps/app` : `src/`,
  `public/`, `scripts/`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `postcss.config.mjs`,
  `components.json`, `vercel.json`, et son `package.json` (nom `@mbc/app`, mêmes dépendances, plus `@next/env` épinglé
  à la version de `next`). Restent à la racine : `package.json` (espace de travail), `package-lock.json` (aucune version
  de dépendance changée), `appwrite.config.json`, `Dockerfile`, `deploy/`, `docs/`, `.github/`, `.claude/`, les
  `.env*` locaux et `.env.example`.
- **Commandes** : toutes se lancent depuis la racine, comme avant. `dev`, `build`, `start`, `lint`, `typecheck`, `test`
  passent à l'espace `@mbc/app` (arguments transmis : `npm run dev -- -p 3001`). Les scripts de données et
  d'exploitation (`schema:*`, `ao:*`, `cv:classify`…) tournent depuis la racine avec le `tsconfig` d'app : un fichier
  d'environnement en argument (`.env.dev`) et `appwrite.config.json` restent lus à la racine.
- **Fichiers `.env*` à la racine** : Next ne lit que ceux du dossier de l'application et garde le premier jeu lu ;
  `apps/app/scripts/next.mjs` (et `dev-local.mjs`) les chargent avant de lancer Next (`root-env.mjs`). Une variable déjà
  définie (Vercel, image, VPS, CI) n'est jamais remplacée. Un chargement dans `next.config.ts` a été essayé : sans effet
  (cache de `@next/env`).
- **Image** : build de l'espace à la racine ; standalone tracé depuis la racine (`outputFileTracingRoot`) : le serveur
  est `apps/app/server.js`, qui se place dans son dossier au démarrage (fichiers lus sur disque comme les modèles de CV
  inchangés). `deploy/compose.app.yml` : le cache de Next en écriture passe à `/app/apps/app/.next/cache` (conteneur
  en lecture seule).
- **Vérifié** : types, 1 574 tests, lint (aucune erreur nouvelle : les 14 erreurs sont celles d'avant), build,
  vérification des pages générées, `next dev` depuis la racine avec les variables de la racine (accueil, offres,
  connexion, entreprises, blog), serveur standalone lancé comme dans l'image (fichier du contrôle de santé, pages,
  fichiers statiques). L'image Docker elle-même n'a pas été construite ici (disque de Docker plein) : elle le sera par
  le workflow.
- **À faire par un humain** : sur Vercel (previews), régler « Root Directory » du projet sur `apps/app` ; sans quoi les
  previews échouent.
