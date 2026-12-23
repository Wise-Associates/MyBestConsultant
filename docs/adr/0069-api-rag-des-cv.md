# 0069 — API des CV pour un matching par recherche sémantique (RAG)

- Statut : accepté ; périmètre élargi le 2026-12-11 (tous les viviers, voir l'addendum)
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

## Addendum du 2026-12-11 — CV de tous les viviers

**Contexte.** Vérification en production le 2026-12-11 avec le jeton : 122 CV servis, tous des candidats de la base,
pour 1 011 à 1 099 classifications lues ; l'utilisateur en attendait plus de 400. Les CV des viviers des
organisations clientes (raison `out_of_scope`) étaient exclus par décision du 2026-12-09 ; la part de chaque raison en
production n'a pas été relevée (elle est dans les journaux : `[rag] page servie : … non exposés : …`). Sur DEV, avec
ce changement : 131 CV servis au lieu de 106 (105 candidats, 26 CV des viviers de 2 organisations clientes), aucun
e-mail, téléphone ni lien dans les textes et métadonnées.

**Décision de l'utilisateur (2026-12-11)** : « tous les CV des viviers doivent aussi être inclus ». Puis, à la question
de les distinguer : chaque CV du vivier porte son organisation.

1. `ragExclusion` (`cv-rag.ts`) expose le CV de **tout vivier**, celui de la plateforme et ceux des organisations
   clientes, vivier général et viviers des offres. L'organisation est lue sur le CV (`vivier_cvs.tenantId`), plus sur sa
   classification. Seule exclusion propre aux viviers : un CV **sans organisation** (`no_organisation`, attribut
   facultatif dans la structure), que personne ne voit dans MBC. La raison `out_of_scope` disparaît des journaux.
2. **`metadata.organisationId`** sur chaque document : l'organisation du vivier (« admin » : la plateforme), `null` pour
   un candidat de la base. Remplace la règle « jamais d'identifiant d'organisation » de la décision 6 : sans elle, le
   lecteur ne pourrait pas tenir le vivier d'une organisation à l'écart des autres (même choix que les AO, ADR 0071).
   **`RAG_FORMAT_VERSION` passe à 2** (revue de sécurité du jour) : un document `vivier` désignait le vivier de la
   plateforme, il désigne maintenant un CV réservé à son `organisationId` ; un lecteur écrit pour la version 1 les
   traiterait comme partagés. Empreinte de chaque document changée une fois, pas celle des textes.
3. **CV sans nom connu écarté** (`no_name`, revue de sécurité du jour) : sans nom, `buildCvRagDocument` ne retire rien
   des textes, ni la société d'un indépendant (« Dupont Conseil ») ; cas d'un CV du vivier dont le profil n'a pas été
   extrait (en file, en échec, ancien), qui revient une fois son profil extrait (`cv:profiles`, « Analyser à nouveau »).
   Règle appliquée à tous les CV ; pas une anomalie (un arriéré ne fait pas refuser les pages).
4. Inchangé : les profils candidats créés par « Ajouter dans le funnel » (`not_registered`) restent écartés, ce sont
   des copies d'un CV de vivier, exposé lui-même ; mêmes règles de classification (par les règles, périmée, vide) pour
   tous les CV.
5. `npm run cv:profiles` suit le même périmètre : CV de tous les viviers dont le profil a été créé ; consommation de
   l'IA notée au nom de l'organisation du CV (ADR 0070), l'appel restant aux frais de la plateforme.

**Conséquences.**

- **Données des organisations clientes** : les CV d'un vivier sont importés par l'organisation cliente, pour son
  recrutement. Les donner au système RAG de Wise Associates est un traitement de plus de ces données personnelles :
  à couvrir par le contrat ou les conditions d'utilisation des organisations et par le registre des traitements avant
  la mise en production. Le lecteur doit filtrer sur `organisationId` : un CV du vivier d'une organisation n'est montré
  qu'à elle (« admin » : à la plateforme).
- **Refus de contact** : un CV du vivier n'a pas de refus de contact (l'attribut n'existe que sur les profils
  candidats) ; un candidat qui a refusé d'être contacté reste exposé par les copies de son CV dans les viviers.
- **Volume** : plus de CV par page (jusqu'à `limite`) et une lecture des CV du vivier par page, comme avant pour
  la plateforme ; le nombre servi en production dépend des autres raisons d'exclusion.
- **Anomalies** : une classification restée après la suppression de son CV du vivier (suppression de la classification
  en échec) devient `source_missing` (journalisée). Au-delà de la moitié d'une page de 10 CV ou plus, la page est
  refusée (500). Avant la mise en production : `npm run cv:classify -- .env --prod` (simulation) compte ces restes
  (« classifications sans CV à effacer ») ; `--apply` les efface, et classe aussi les CV qui ne le sont pas (appels
  d'IA).
- **Mise en place**, dans cet ordre : 1. le lecteur filtre sur `organisationId` (CV du vivier d'une organisation
  montré à elle seule ; « admin » : la plateforme) et accepte `formatVersion` 2 — **avant** le déploiement, sinon les
  viviers des organisations clientes seraient mélangés dès son parcours suivant ; 2. contrat ou conditions des
  organisations et registre des traitements à jour ; 3. déployer (aucune structure ni variable nouvelle) ; 4.
  `cv:profiles` (simulation, `--apply` par lots) pour les CV des viviers sans profil extrait.
- **Retour arrière** : revenir sur ce changement ; le lecteur retire de son index les CV des viviers au parcours
  suivant.

## Addendum du 2026-12-17 : retrouver le CV d'un identifiant (admin)

**Contexte.** Le système de matching RAG ne renvoie que l'identifiant anonyme d'un CV (« cv » + 32 caractères). Pour
juger la pertinence d'un résultat, l'équipe doit pouvoir ouvrir le CV correspondant. Seul MBC peut faire le lien
(`ragDocumentId`, HMAC par `RAG_ID_KEY`) ; le champ `hash` des documents est l'empreinte du contenu, pas un identifiant.

**Décision.** Page `/admin/cvtheque/rag` (bouton « Identifiants RAG » de la CV Thèque de l'admin) : l'admin colle
jusqu'à 50 identifiants et obtient pour chacun le nom, l'origine (base candidats, profil de chasseur, vivier et son
organisation) et, pour un candidat, le lien vers son CV (`/api/cv/…`) ; un CV du vivier n'a pas de lien (ce fichier
n'est servi qu'aux recruteurs de son organisation). Server Action `lookupRagIdsAction` : admin vérifié et `RAG_ID_KEY`
présente (`ragLookupRefusal`), saisie validée en bloc (`parseRagIds`), rien de journalisé sur les personnes. Règles
pures `src/lib/rag/rag-id-lookup.ts` (testées), lecture `rag-id-lookup-store.ts`.

**Pas de table de correspondance** : il faudrait un attribut de plus sur `cv_classifications` et une copie à tenir à
jour. Les classifications sont relues par pages de 100 (identifiants seuls), l'identifiant RAG de chacune recalculé,
et la lecture s'arrête dès que tous les identifiants demandés sont trouvés ; quelques milliers de calculs HMAC par
recherche, réservée à l'admin.

**Conséquences.** L'API RAG est inchangée : elle ne renvoie toujours ni nom ni identifiant interne. Un identifiant
introuvable vient d'un CV supprimé depuis ou d'une autre `RAG_ID_KEY` (autre environnement, clé changée). Les noms
affichés ne doivent pas repartir vers le système de matching. Aucune structure ni variable nouvelle.

## Addendum du 2026-12-23 : identifiant du CV dans MBC et lien vers l'original

**Contexte.** Les utilisateurs du système de matching doivent ouvrir l'original d'un résultat. Demandes de l'utilisateur
du 2026-12-23 : une adresse par document, sur les trois routes ; et pour les CV, l'identifiant d'origine, comme les AO et
les offres.

**Décision.**

1. `id` = identifiant du document dans MBC : profil du candidat (`users`) ou CV du vivier (`vivier_cvs`), selon `kind`.
   `ragDocumentId` (HMAC par `RAG_ID_KEY`) est supprimé. **`RAG_FORMAT_VERSION` passe à 3** : `id` change de sens.
2. `url` = `/cv/<kind>/<id>` sur app (`cvLinkUrl`, `src/lib/rag/rag-links.ts`) ; `null` sans fichier. La page
   (`src/app/(public)/cv/[kind]/[id]`) demande une session, vérifie les droits (`cvFileHref`, testé), puis renvoie vers la
   route du fichier, qui les vérifie de nouveau : CV d'un candidat pour tout recruteur et l'admin (`/api/cv`), CV d'un
   vivier pour son organisation seulement (`/api/vivier-cv`). Un candidat qui refuse d'être contacté n'est plus ouvert.
   CV absent, d'une autre organisation ou lien faux : même page, qui ne dit pas si le CV existe.
3. Après une connexion par mot de passe, retour au lien demandé (`authReturnPath`, `dashboard-routes.ts`) : `/cv/…` et les
   pages d'AO seulement. L'inscription ne ramène toujours qu'à une offre.
4. `/admin/cvtheque/rag` cherche directement l'identifiant parmi les profils et les CV des viviers ; `matchRagIds` et le
   parcours des classifications sont supprimés.

**Conséquence sur l'anonymat (annule le point « identifiants » de la revue de sécurité du 2026-12-09).** Les textes et
métadonnées restent sans nom ni coordonnée, mais un CV n'est plus anonyme pour qui a un compte recruteur : l'identifiant
d'un candidat figure dans l'adresse de sa fiche (`/recruiter/candidate-preview/pool/<id>`), qui montre son nom. Le système
de matching garde donc des données pseudonymisées, au sens du RGPD des données personnelles : à traiter comme telles
(accès, durée, suppression d'un CV absent d'un parcours), et un identifiant ou une `url` ne se publient pas. Un candidat
copié du funnel dans un vivier (ADR 0077) y a un identifiant calculé depuis l'organisation et le candidat : qui a les deux
peut rapprocher la copie du candidat.

**`RAG_ID_KEY`** ne sert plus qu'à chiffrer le curseur ; toujours demandée par la route.

**Mise en place.** 1. Déploiement ; 2. tout de suite après, un passage complet du lecteur qui accepte la disparition de tous
les anciens identifiants. `matching_cv_offres` refuse par défaut de retirer plus de 10 % des CV en une fois
(`PART_SUPPRESSIONS_MAX_CVS`) : sans dérogation, il garderait les anciens CV à côté des nouveaux. Pour ce seul passage :
`python run_synchronisation.py --simulation --part-suppressions-max 1`, vérifier le rapport, puis la même commande sans
`--simulation`. L'empreinte des textes (`chunks[].hash`) ne dépend pas de l'identifiant. Aucune structure ni variable
nouvelle.
