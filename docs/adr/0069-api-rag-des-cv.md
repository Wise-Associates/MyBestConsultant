# 0069 — API des CV pour un matching par recherche sémantique (RAG)

- Statut : accepté
- Date : 2026-12-09

## Contexte

Demande de l'utilisateur (2026-12-09) : « que manque-t-il à cv_classifications pour être exploitable par une
vectorisation et un matching RAG ? Fais-le, et expose une API qui donne ces CV avec leurs expertises, exploitables pour un
matching RAG ».

Mesures sur DEV (182 classifications) avant ce changement :

- La classification (ADR 0044) est un profil court et normalisé (métiers, famille, compétences, secteurs, résumé de
  3 phrases ; environ 200 jetons) : suffisant pour retrouver des CV, insuffisant pour un matching qui s'appuie sur le
  parcours, faute d'expériences (poste, employeur, période, missions).
- Les expériences existent ailleurs : dans le profil extrait du CV (`cvProfileJson` de `users` et `vivier_cvs`), à côté
  du nom, de l'e-mail et du téléphone. 24 % des CV classés n'en avaient pas : 13 % sans profil extrait du tout (échec
  silencieux de l'extraction au dépôt, profil saisi à la main), les autres sans expérience lue.
- Les périodes sont du texte libre (« 2019 - 2022 », « Depuis 2023 ») : 93 % lisibles, 79 % avec le mois.
- Les compétences sont une liste plate, sans lien avec les expériences, et dispersées (1 729 écritures pour 3 730
  mentions : « Power BI » / « PowerBI »).
- Rien ne permettait à un système externe de rester synchronisé (changements, suppressions RGPD) ni de filtrer (refus
  d'être contacté, organisation propriétaire du CV).
- 52 profils candidats sur 181 n'ont pas été créés par la personne : « Ajouter dans le funnel » crée, pour le CV du
  vivier d'une organisation dont l'adresse ne correspond à aucun compte, un compte sans mot de passe et un profil
  candidat qui ne se distingue d'une inscription par rien d'autre (`resolveCandidateFromVivier`, matching-actions.ts).

## Décision

Choix de l'utilisateur (2026-12-09) : base candidats et vivier de la plateforme seulement ; aucune identité, employeurs
et clients gardés ; un script pour extraire les profils manquants ; textes prêts à vectoriser, les vecteurs étant
calculés par le système qui lit l'API (aucun nouveau sous-traitant de données dans MBC). Complété après quatre revues
indépendantes (sécurité, code, échecs silencieux, script de données), le même jour.

1. **Route `GET /api/rag/cvs`** (`src/app/api/rag/cvs/route.ts`), jeton propre `RAG_API_TOKEN` (32 caractères au moins,
   `Authorization: Bearer …`, comparé en temps constant par `hasBearerSecret`). Pages dans l'ordre des classifications :
   `?curseur=<nextCursor>&limite=1..100` (50 par défaut), `nextCursor` null à la dernière page ; une page peut contenir
   moins de CV que `limite` (CV non exposés), il faut suivre `nextCursor`. Réponses : 401 (jeton), 400 (paramètres),
   409 (curseur dont le CV a été supprimé entre deux pages : recommencer), 503 (configuration, ou aucune classification
   du tout : ne pas vider l'index), 500 (lecture impossible, ou plus de la moitié d'une page en anomalie : ne pas vider
   l'index). Refusée (503) si `RAG_API_TOKEN` ou `RAG_ID_KEY` manque, est trop court, ou vaut un autre secret
   (`CRON_SECRET`, `VEILLE_CONFIG_TOKEN`, `SCRAPER_STATUS_TOKEN`, `SOCIAL_WEBHOOK_SECRET` — envoyé à Make —,
   `STRIPE_WEBHOOK_SECRET`, `MEILI_API_KEY`, `APPWRITE_API_KEY`, l'un l'autre).
2. **Périmètre** (`ragExclusion`, `src/lib/rag/cv-rag.ts`, testé) : candidats **inscrits par eux-mêmes** (compte de
   connexion existant, celui du profil, avec un mot de passe : `registeredCandidateIds`,
   `src/lib/rag/registered-candidates.ts`) qui acceptent d'être contactés, et CV du vivier de la plateforme (`tenantId`
   « admin », vérifié sur la classification **et** sur le CV). Jamais les viviers des organisations clientes : écartés
   d'après la classification, avant toute lecture de leur source (`cv-rag-store.ts`), ni les profils créés depuis eux.
   Écartés aussi : profils de chasseurs, classifications par les règles (sans IA), faites pour un CV remplacé depuis,
   vides ou illisibles.
3. **Identifiants opaques** : l'identifiant d'une classification est une empreinte sans clé de l'identifiant du compte,
   que tout recruteur voit dans les adresses des fiches. L'API renvoie donc `ragDocumentId` (HMAC de la classification
   avec `RAG_ID_KEY`) et un curseur chiffré (AES-256-GCM, même clé dérivée) ; `RAG_ID_KEY` reste dans MBC, le lecteur ne
   l'a pas. Changer la clé change tous les identifiants (le lecteur réindexe). Relier un identifiant à une personne,
   dans MBC, reste à faire (recalcul de l'HMAC sur les classifications).
4. **Document par CV** (`buildCvRagDocument`) : métadonnées de filtrage (famille, séniorité, années, secteurs,
   compétences, langues, études, ville, TJM, disponibilité, « en recherche », entreprises clientes et employeurs cités —
   champ `clients` —), et des textes : un texte « profil », puis un texte par expérience (poste, employeur, période et
   durée, missions, compétences citées). Chaque texte a un identifiant (`<document>:profil`,
   `<document>:experience:<rang>`) et une empreinte ; le document a la sienne.
   - **Aucune identité** : sur **chaque** chaîne renvoyée (textes et métadonnées : compétences, certifications, langues,
     ville…), e-mails, téléphones et liens masqués (`cvTextForScoring`, plus les liens sans « http » d'un domaine suivi
     d'un chemin et les pages personnelles `*.github.io`…), puis le nom connu de la personne (compte, nom lu sur le CV)
     retiré (`replaceNames` : nom complet dans les deux ordres ; mots d'au moins 4 lettres dans les phrases, de 2 lettres
     dans le poste, l'employeur et les clients — « Roy Conseil »). Ni identifiant de compte, de fichier ou de classification.
   - **Périodes** lues par `parsePeriod` (français et anglais ; début, fin, en cours, mois bornes comprises ; une année
     sans mois compte depuis juillet, durée marquée approximative ; une date seule ne donne pas de durée).
   - **Le document ne dépend que des données** : un poste en cours n'a pas de durée (elle changerait chaque mois, et avec
     elle les empreintes) ; le lecteur la calcule depuis `start` et, par compétence, depuis `ongoingSince`.
   - **Compétences** : clé normalisée (`skillKey` ; « R&D » est un mot), une par clé, expériences qui les citent en mots
     entiers (`skillsInText`), mois des expériences terminées sans double compte des chevauchements, dernière
     utilisation, poste en cours.
   - **Classification enregistrée** relue par `readClassification` : une forme inconnue d'un champ principal ou une
     version des consignes plus récente que le code rend le CV « illisible » (journalisé), jamais vidé en silence.
5. **Synchronisation du lecteur** : parcours complet de toutes les pages ; un CV absent du parcours est à retirer de son
   index (compte supprimé, refus d'être contacté, CV remplacé pas encore reclassé) — c'est ce qui propage les
   suppressions RGPD. Empreinte d'un document changée : relire ses métadonnées ; revectoriser les textes dont l'empreinte
   a changé, retirer ceux dont l'identifiant a disparu. `formatVersion` change quand un champ change de sens : tout
   réindexer. Journal de MBC : CV écartés pour une donnée en défaut, avec l'identifiant de la classification (`[rag]`).
6. **Profils manquants** : `npm run cv:profiles -- <env> [--apply] [--prod] [--limit N]` (`scripts/cv-profiles.mts`,
   règles `src/lib/cv-profile-backfill.ts`, testées) extrait le profil des CV du périmètre (mêmes règles que l'API ; CV
   du vivier de la plateforme au profil créé, ni en file ni en échec) qui n'en ont jamais eu par l'extraction actuelle
   (`extractCvProfile`, modèle par défaut de Config IA et sa chaîne de repli, 90 s par réponse). Compétences et résumé
   saisis par le candidat gardés tels quels, même vides ; le reste vient de l'extraction. Chaque document est relu avant
   l'extraction (le CV lu est celui du moment) et juste avant l'écriture (CV remplacé ou profil complété : ignoré).
   Idempotent : un profil déjà extrait n'est pas refait, même sans expérience. PDF scanné : signalé, sans frais.
   Chaque écriture est journalisée (`écrit candidat|vivier <id>`) ; code de sortie 1 dès qu'un CV échoue ; en
   production, l'identifiant du projet est demandé après le plan.
7. La consigne de la classification ne change pas : le modèle affiné de classification (ADR 0063) reste valable.

## Conséquences

- **Données personnelles** : les textes restent des données personnelles pseudonymisées (parcours, employeurs,
  périodes) ; le lecteur doit être un système de Wise Associates, couvert par le registre des traitements, et appliquer
  les suppressions du parcours. Un fournisseur de vecteurs externe recevrait ces textes : à décider avant (sous-traitant).
- **Résultat sur DEV** (après `cv:profiles --apply` : 23 profils extraits, 4 PDF scannés ignorés) : 106 CV exposés sur
  182 classifications (41 profils candidats non inscrits par eux-mêmes, 31 de viviers d'organisations clientes, 2 refus
  de contact, 1 profil de chasseur, 1 classé par les règles), 96 % avec expériences, 595 textes (médiane 469
  caractères), pages de 50 CV ≤ 250 Ko. Aucun identifiant interne ni nom, e-mail ou téléphone de compte dans les
  100 premiers CV.
- **Limites** : 21 % seulement des compétences ont une durée — les missions extraites (1 à 4 phrases courtes par poste,
  reformulées par l'IA) ne citent pas toutes les compétences du CV, et un poste en cours n'en donne pas. Les missions ne
  sont pas des citations exactes du CV. Parcours non atomique : un CV ajouté pendant un parcours apparaît au suivant.
  Un candidat qui refuse d'être contacté mais dont le CV est aussi dans le vivier de la plateforme reste exposé par
  cette copie (la règle porte sur la source).
- **Hors de ce changement, signalé** : les profils créés par « Ajouter dans le funnel » figurent aussi dans la « Base
  candidats » de toutes les organisations (Matching IA, CV Thèque) : le CV du vivier d'une organisation devient visible
  des autres.
- **Script en production** : il passe par la chaîne de repli de Config IA comme une extraction au dépôt (vérifier le
  modèle par défaut et la chaîne avant) ; chaque profil écrit fait entrer le candidat dans la fenêtre des recherches
  enregistrées des recruteurs (alertes, 6 h) : procéder par lots (`--limit`). Fenêtre de quelques millisecondes entre la
  relecture et l'écriture (Appwrite 1.7 n'a pas d'écriture conditionnelle).
- **Pas de changement de structure.**
- **Mise en place (un humain pour la production)** : générer `RAG_API_TOKEN` et `RAG_ID_KEY`, deux valeurs distinctes
  (`openssl rand -base64 36`), les mettre dans `/etc/mybestconsultant/app.env` sur le serveur (et le fichier local pour
  DEV) ; ne donner au système RAG que `RAG_API_TOKEN`. Déployer. Puis : sauvegarde de la base, `npm run cv:profiles --
  .env --prod` (simulation), `--prod --apply --limit 20 | tee <fichier hors du dépôt>` en heures creuses, vérifier 2 ou
  3 profils écrits, puis le reste par lots.
- **Retour arrière** : retirer `RAG_API_TOKEN` (la route refuse tout) ou revenir sur le code. Profils écrits par
  `cv:profiles` : `cvProfileJson` des identifiants journalisés « écrit … », restauré depuis la sauvegarde (même format
  que ceux du dépôt, rien d'autre n'est modifié).
