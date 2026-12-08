# 0068 — Monorepo : deux applications, « web » (www) et « app » (app.)

- Statut : accepté ; phases 1 à 3 faites, phases 4 à 6 à venir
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
2. Code partagé dans `packages/` (`core` : Appwrite, offres, configuration du site, session, types ; `ui` : barre et
   pied du site, page d'accueil, pages construites dans l'admin, affichage des offres) (faite, ci-dessous).
3. `apps/web` : accueil, pages `[slug]`, blog, entreprises, offres, MBC Agency, contact, mentions, formules, sitemap,
   robots, image OpenGraph. app garde la connexion, les espaces, `/admin`, toutes les routes `/api/*`, les liens envoyés
   par e-mail (entretien, recommandation, réponse, désabonnement) et les offres. Redirections des anciennes adresses
   vers la bonne application, `NEXT_PUBLIC_WEB_URL` et `NEXT_PUBLIC_APP_URL`, liens d'une application à l'autre (faite,
   ci-dessous).
4. Session et adresses : cookies de session sur `.mybestconsultant.fr` (variable, limités au nom d'hôte en local et en
   preview), adresse de chaque lien absolu (e-mails, réseaux, sourcing : offre → www, espace → app), offres d'app
   canoniques vers www (`alternates.canonical` dans `jobPageMetadata`), app non indexée (un `robots.ts` propre à app :
   aujourd'hui `/robots.txt` et `/sitemap.xml` d'app sont renvoyés vers ceux de www par `[slug]`). Le lien « Postuler »
   de www vers app (candidat connecté) n'est atteint qu'avec la session partagée. Tout sous-domaine de
   `mybestconsultant.fr` recevra la session : n'y mettre que des services de confiance (revue de sécurité à faire).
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

## Phase 2 (2026-12-08)

- **Quoi** : le code partagé est ce dont les futures pages de www ont besoin, calculé sur le graphe des imports (pages
  d'accueil, `[slug]`, blog, entreprises, offres, MBC Agency, contact, mentions, formules, sitemap, robots, image
  OpenGraph, layouts ; sans « Postuler », qui ira sur app). 42 modules (et leurs 20 fichiers de tests) vont dans
  `packages/core` (`@mbc/core` : `src/lib/x` → `src/x`, `src/lib/appwrite/` → `src/appwrite/`, `src/types/` →
  `src/types/`, types des pages construites → `src/types/pages.ts`) et 23 composants dans `packages/ui` (`@mbc/ui` :
  `src/components/<dossier>/` → `src/<dossier>/`, `og-image.tsx` et `brand-icons.tsx`). Le reste de `src/lib` et de
  `src/components` reste dans `apps/app` : il ne sert qu'aux espaces connectés.
- **Trois liens coupés** pour que ce code n'entraîne pas le reste de l'application : `isDocumentId` sort de
  `lib/ao/access.ts` (`appwrite/document-id.ts` ; sans cela, `appwrite/jobs.ts` amenait toute la chaîne des appels
  d'offres, synchronisation, matching et réseaux, 214 fichiers au lieu de 65) ; `logoutAction` sort de
  `app/(auth)/actions.ts` (`appwrite/logout-action.ts`, utilisée par la barre du site et le back-office) ; l'historique
  des liens « Retour » sort du composant du recruteur (`recruiter-trail-store.ts`, que la barre vide à la déconnexion).
  Les autres imports de pages par du code partagé (libellés AO, types de Config IA, actions des entretiens…) restent :
  ils sont entre fichiers d'`apps/app`.
- **Règles** : `@mbc/ui` peut importer `@mbc/core`, jamais l'inverse ; un paquet n'importe jamais une application
  (`@/…`) ; à l'intérieur d'un paquet, imports relatifs. Les applications importent `@mbc/core/<chemin>` et
  `@mbc/ui/<chemin>` par les `paths` de leur `tsconfig.json`, et les paquets sont compilés avec l'application (ni build
  ni `exports` : ils mélangent `.ts`, `.tsx` et `index.ts`, ce que les `exports` de npm ne savent pas décrire).
  Tailwind ne lisant que le dossier de l'application, `globals.css` ajoute `@source` pour `packages/ui/src`.
- **Espaces de travail** : `packages/*` en plus d'`apps/*` ; chaque paquet déclare ses dépendances (mêmes versions que
  l'application) et a ses scripts `typecheck`, `lint` (et `test` pour core) ; à la racine, `npm test`,
  `npm run typecheck` et `npm run lint` les lancent pour chaque espace de travail (dont le workflow de déploiement).
  Les paquets chargent les types globaux de Next (`next-types.d.ts`) que les applications reçoivent de `next-env.d.ts`.
- **Image** : le Dockerfile copie les `package.json` des paquets avant `npm ci` ; `.dockerignore` écarte les dossiers
  `.next` et `node_modules` de chaque espace de travail (avant, seulement à la racine).
- **Vérifié** : types (trois espaces), 1 574 tests (1 399 + 175), lint (les mêmes 14 erreurs qu'avant, dont 5 dans les
  composants déplacés), build, pages générées au build, classes Tailwind propres aux composants partagés présentes dans
  le CSS, `next dev` : accueil, offres, offre, entreprises, entreprise, blog, connexion, formules, contact, mentions,
  MBC Agency, robots, sitemap, image OpenGraph en 200, admin et recruteur redirigés vers la connexion ; affichage
  vérifié dans le navigateur (accueil, offres en mobile, page entreprise avec la barre et le pied du site).

## Phase 3 (2026-12-08)

Décision de l'utilisateur (2026-12-08) : les pages propres à www **quittent** `apps/app` (plutôt que d'y rester jusqu'à la
mise en ligne). Conséquence : **les phases 3 à 5 partent en production ensemble**, le jour où www est en ligne
(les phases 1 et 2 peuvent partir avant) ; une image d'app seule n'a plus d'accueil.

- **`apps/web`** (`@mbc/web`, port 3001 en local) : routes déplacées (`git mv`) depuis `apps/app/src/app` : accueil,
  `[slug]`, `blog`, `sitemap.ts`, `robots.ts`, `opengraph-image.tsx`, `(public)/entreprises`, `mbc-agency`, `contact`,
  `legal`, `abonnement` ; images de l'accueil (`public/homepage`) et fichier de validation Google (`public/google…html`)
  déplacés ; logo et icônes copiés (les deux en ont besoin). Le plan du site, `robots.txt` et les adresses canoniques
  des entreprises désignent www (`SITE_URL` = `NEXT_PUBLIC_WEB_URL`, aussi `metadataBase` des deux applications).
- **Partagé** : layout racine (`packages/ui/src/root-layout.tsx`) et `globals.css` (`packages/ui/src/globals.css`), dont
  chaque application garde un `layout.tsx` de quelques lignes (`dynamic`, qui doit être dans le fichier de la route) ;
  pages des offres (`packages/ui/src/jobs/`, routes minces dans les deux). Sur app, la route d'une offre passe sa fenêtre
  « Postuler » (`apply-modal.tsx`, qui envoie la candidature : code d'app) ; sur www, un candidat connecté reçoit un lien
  vers la même offre sur app avec `?postuler=1`, qui ouvre la fenêtre. Ce qui ne sert plus qu'à www est sorti des
  paquets (accueil, rendu des pages construites, bandeau de logos, lecture du blog et de l'accueil) : **un paquet ne
  contient que ce que les deux applications utilisent** (graphe des imports recalculé).
- **Quelle application sert quoi** : `packages/core/src/zones.ts` (règles pures, testées) : `APP_PATHS` (espaces,
  connexion, `/api`, liens des e-mails), `WEB_PATHS`, `SHARED_PATHS` (`/jobs`) ; toute autre page de premier niveau est
  à www (pages construites dans l'admin). Chaque application renvoie à l'autre ses adresses (`crossZoneRedirects` dans
  `next.config.ts` ; sur app, `src/app/[slug]/page.tsx` pour les pages construites), paramètres gardés : 308 en
  production, 307 en développement (une redirection permanente reste dans le navigateur, `localhost` compris). Les liens
  du code partagé (barre, pied, boutons et cartes des pages construites, héros, page d'une offre, formules) passent par
  `siteHref()` (`site-zone.ts`) : relatifs dans la même application, adresse complète de l'autre — pas de détour par une
  redirection ni de préchargement d'une page absente. `src/zones-routes.test.ts` de chaque application vérifie que ses
  routes et les listes concordent.
- **Adresses** : `NEXT_PUBLIC_APP_URL` (app) et `NEXT_PUBLIC_WEB_URL` (www, nouvelle) obligatoires et différentes
  (`zoneUrlsFromEnv`, dans `next.config.ts` : sinon ni build ni démarrage) ; `MBC_ZONE` (`web` / `app`) écrite par
  `next.config.ts` (`env`). Dockerfile et workflow passent `NEXT_PUBLIC_WEB_URL` (variable de dépôt GitHub à créer
  avant la mise en production). Les autres usages de `NEXT_PUBLIC_APP_URL` (e-mails, OAuth, réseaux) sont revus en
  phase 4.
- **Outils** : lanceur (`next.mjs`, `dev-local.mjs`, `root-env.mjs`) et contrôle des pages générées au build
  (`check-prerendered.mjs`) dans `scripts/` à la racine, pour les deux applications ; `@next/env` en dépendance de la
  racine. Scripts `dev:web`, `dev:web:local`, `build:web`, `start:web`.
- **Vérifié** : types (quatre espaces de travail), 1 595 tests, lint : les 5 erreurs (antérieures) des composants
  partagés corrigées sans désactiver de règle (état `mounted` jamais lu et apostrophe d'`hero-animated`, html précédent
  gardé en état et non dans une référence lue au rendu dans `html-iframe`, valeur de l'autre poignée prise au début du
  glissement dans `range-slider`, vérifié en glissant les deux poignées sur /jobs) ; restent les 9 erreurs antérieures
  d'`apps/app` ; deux avertissements nouveaux corrigés (directive mal placée d'une image des entreprises, `<head>` du
  layout racine hors d'un dossier `app/`), build et pages générées au build des deux applications, build refusé sans `NEXT_PUBLIC_WEB_URL`. Les deux
  en `next dev` (app 3005, www 3006) : toutes les pages de www en 200, offre en 200 sur les deux ; www renvoie
  connexion, inscription, espaces, admin, API, entretiens, vérification d'adresse vers app ; app renvoie accueil, blog,
  entreprises, contact, plan du site et une page construite (paramètres gardés) vers www ; liens directs vérifiés dans
  le HTML (barre de www vers app, barre d'app vers www, « Postuler maintenant » de www vers l'inscription sur app).
  Affichage vérifié dans le navigateur (accueil www, connexion app, offre www en mobile). Relecture indépendante du code
  écrit à la main (règles des zones, redirections, liens, page d'une offre) : `SITE_URL` réduit à l'origine (une barre
  finale dans `NEXT_PUBLIC_WEB_URL` donnait `//jobs` dans le plan du site), segment des pages construites encodé une
  seule fois (`encodePathSegment` : Next le donne déjà encodé, « café » devenait `caf%25C3%25A9`), tests ajoutés (aucune
  boucle entre les deux listes, « /\\ »). **Non vérifié** : parcours
  connecté (candidat qui postule depuis www, session vue par www), images Docker.
- **À savoir** : après avoir récupéré ce changement, supprimer une fois `apps/app/.next/dev` (le cache de `next dev`
  connaît encore les pages déplacées et Turbopack s'arrête en boucle). En local, les cookies valent pour `localhost`
  quel que soit le port : la session ouverte sur app est vue par www ; en production, il faut la phase 4.
- **Avant la mise en production (phase 5)** : variable de dépôt `NEXT_PUBLIC_WEB_URL`, `NEXT_PUBLIC_APP_URL` passée à
  `https://app.mybestconsultant.fr`, image et conteneur de www, Caddy, DNS, plateforme Appwrite, OAuth, webhook
  Stripe et appels du scanner (`/api/veille/*`, `/api/scraper/status`) vers app : un webhook ne suit pas forcément une
  redirection.
