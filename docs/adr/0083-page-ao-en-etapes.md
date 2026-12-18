# 0083. Page d'un appel d'offres en 5 étapes

Date : 2026-11-26. Statut : proposé (maquette du 2026-11-25 en attente de validation par la direction). Première tranche.

## Contexte

La page d'une offre AO (`/admin/candidats/<id>`, `/recruiter/parametres/boites-ao/<id>`) montrait tout à la fois :
données extraites, contact, sourcing, originaux, description, puis le formulaire de publication avec ses alertes et ses
aperçus. Demande de David (2026-11-25) : la transformer en parcours « étape par étape », simple et interactif, sur le
modèle de MBC Search, avec un résumé et une vérification avant la création de l'offre (référence : Collective). Une
maquette en 5 étapes a été faite avant le code.

## Décision

- **Cinq étapes, une à la fois** : 1. Lire l'AO (description reçue, compétences, contact du client, annonce et e-mail
  d'origine) ; 2. Décider (« Publier une offre », « Plus tard », « Ignorer » : la réponse se
  sélectionne, au clic ou par les touches 1 à 3, et le bouton du bas l'applique ; recruteur affecté côté
  recruteur ; candidats déjà disponibles) ; 3. Rédiger (version anonymisée ou telle que reçue, préparée seulement au choix de
  l'utilisateur : la rédaction par l'IA coûte, rien ne part en arrivant à l'étape — demande du 2026-11-26 ; « Rédiger à nouveau » ; alertes ; intitulé et client présenté, description, objet et modalités, compétences
  en étiquettes ; critères de matching) ; 4. Vérifier (vérifications, offre publique et post LinkedIn côte à côte, « J'ai relu », «
  Publier l'offre ») ; 5. Publier et suivre (suivi, offre publiée, AO suivant). « L'essentiel » de l'AO reste à droite.
- **Règles pures** dans `src/lib/ao/offer-steps.ts` (testées) : étape ouverte à l'arrivée selon l'état de l'offre
  (publiée → 5 ; version relue ou publication en cours → 4 ; version en préparation ou à relire → 3 ; ignorée → 2 ;
  sinon 1), étapes accessibles (« Vérifier » seulement avec une version, « Rédiger » et « Vérifier » plus après la
  publication, le suivi seulement une fois publiée), résultat affiché par la barre pour une étape faite.
- **Première tranche sans changement côté serveur** : mêmes actions, mêmes contrôles (relecture obligatoire, ADR 0013),
  même préparation et même publication tenues par la section AO (`offer-publications.tsx`). L'étape affichée n'est pas
  enregistrée : rouvrir l'offre la recalcule.
- **Retirés** : les onglets de l'aperçu (remplacés par les deux aperçus côte à côte) et la navigation répétée en bas de
  la page (la barre du haut, collée pendant le défilement, la garde).

## Tranche 2 : les 5 rubriques de l'offre (2026-11-26)

Demande de David du 2026-11-25 (une rubrique, un champ) ; décisions de l'utilisateur le 2026-11-26.

- **Étape 3** : 1. Présentation de la société (lecture seule, « Compléter / Modifier la présentation » dans un nouvel
  onglet, pour garder la version en cours sous les yeux) ; 2. Contexte de la mission (zone de texte) ; 3. Tâches
  et livrables attendus et 4. Profil attendu (une ligne par élément) ; 5. Objet et modalités (démarrage, durée, type de
  mission, expérience, puis contrat, montant, lieu, télétravail ; autres lignes de modalités gardées).
- **Rubriques 2 à 5 dans la description publiée**, sous des titres fixes (`src/lib/ao/offer-rubrics.ts`, testé) que la
  page publique, le post LinkedIn et la notation rangent déjà dans la bonne section. Lues une fois à la préparation de la
  version (`readRubrics` : texte écrit par l'application relu tel quel, autre texte découpé par `parseDescription`, rien
  perdu : sections inconnues gardées dans le contexte sous leur titre), gardées telles que saisies à côté de la version
  (`offer-publications.tsx`, comme les compétences) et réécrites à chaque modification (`writeRubrics`). Modalités vides
  complétées par celles de l'AO (`withAoTerms`). L'accroche d'une ligne de l'IA n'est plus écrite (décision du
  2026-11-26) ; « Type de mission » (assistance technique ou forfait) rejoint les modalités.
- **Rubrique 1** : marque employeur de l'organisation (« À propos », logo) ou présentation de Wise Associates
  (« Réseaux sociaux ») pour la plateforme (`offer-presentation.ts`). Jamais écrite dans la description (un titre
  « Présentation » y serait lu comme le contexte). Montrée à l'étape 3 et dans l'aperçu, pas encore publiée sur l'offre
  ni le post (tranche 3). Présentation de moins de 30 caractères : **avertissement, sans bloquer la publication** (décision
  du 2026-12-18, voir « Corrections » ; du 2026-11-26 au 2026-12-18 : publication refusée) ; une lecture en échec
  (`readBrandByTenantId`) n'est jamais prise pour une présentation absente. Logo facultatif.

- **Ouverture du contexte au nom de l'organisation qui publie** (demande de David du 2026-11-25 : « Altrion recrute
  pour un grand groupe… », « Wise Associates recrute pour un grand groupe… ») : la première phrase écrite par l'IA
  (« <client décrit> recrute un profil pour … », ADR 0060) est réécrite par le code en « <organisation> recrute pour
  <client décrit> un profil pour … » (`withRecruiterOpening`, version anonymisée seulement, sans appel d'IA ; autre forme :
  laissée telle quelle). Le nom de l'organisation ne doit être ni masqué par l'anonymisation (le domaine de
  l'expéditeur fait partie des noms à masquer) ni refusé comme mention de la plateforme : seule cette ouverture est mise
  de côté pendant l'anonymisation (`takeOpening` / `putOpening`, dans `publicVersion`, partagée par l'aperçu et la
  publication) et dans le contrôle des mentions de Wise Associates ; ailleurs dans le texte, la règle de l'ADR 0060
  reste. Le post LinkedIn d'un AO s'ouvre ainsi par cette phrase (première phrase du contexte).
- **Aperçus de l'étape 4 dans deux onglets** (« Offre publique », « Post LinkedIn ») : côte à côte, ils étaient trop
  serrés (demande du 2026-11-26).

## Suite prévue (tranches suivantes)

1. La présentation de la société publiée sur l'offre publique et le post, et les titres des rubriques en gras dans le post.
2. Un résumé « Ce que demande le client » par l'IA à l'étape 1.
3. Le brouillon de la version enregistré en base : depuis le 2026-12-18 il est gardé dans l'onglet, perdu si on le ferme.

## Conséquences

- Même page pour l'admin et les recruteurs (composant partagé `ao-offer-detail.tsx`, barre d'étapes et « L'essentiel »
  dans `ao-offer-stepper.tsx`).
- Les touches ← et → passent toujours d'une offre à l'autre ; les touches 1 à 3 répondent à la question de l'étape 2.

## Reprise sur le monorepo (2026-12-18)

La branche n'avait jamais été publiée ; elle a été reprise sur `main` après le passage en monorepo (ADR 0068). Numéro
changé (0063 a été pris entre-temps par l'affinage du 3B). Ce que `main` avait décidé entre-temps est gardé :

- **Ouverture « <organisation> recrute pour »** : un seul module, `recruiter-opening.ts` (celui de `main`), qui reconnaît
  les deux titres de contexte (« Le contexte » et « Contexte de la mission » de la rubrique 2) ; `withContextOpening` y
  réécrit le texte seul de la rubrique.
- **Mentions de Wise Associates ou de MyBestConsultant** : plus refusées à la publication (décision du 2026-11-28, ADR
  0060), seulement signalées à la relecture ; **critères de matching** jamais refusés ni anonymisés (décision du
  2026-11-30, ADR 0061). Le refus de la branche pour ces deux cas est retiré.
- **Fiche du client chez Apollo et e-mail proposé au client** (ADR 0080) : à l'étape 1, sous le contact du client et les
  sources ; **assistant des critères** et **autres intitulés proposés** dans l'éditeur des critères de l'étape 3.

## Corrections après comparaison avec l'ancienne page (2026-12-18)

- **Présentation manquante : avertissement au lieu d'un refus.** Elle n'est pas encore affichée sur l'offre publique, et
  le refus n'apparaissait qu'après la rédaction par l'IA. Signalée dès l'étape 2, relue au retour sur la page
  (`router.refresh()` au focus, la version en cours étant gardée). À revoir quand elle sera publiée (tranche 3).
- **Recherche de candidats** toujours montée, masquée hors de ses étapes : changer d'étape ne la fait plus oublier (elle
  pouvait être relancée, donc payée deux fois). Offre publiée : les candidats sont à l'étape 5, avec le suivi.
- **Anonymat** : l'avertissement « tout autre nom du client reste dans le texte » est de retour à l'étape 3, et la
  vérification de l'étape 4 ne parle que des noms connus.
- **En-tête** : expéditeur d'origine et objet de l'e-mail de nouveau affichés. E-mail d'origine sur toute la largeur.
- **Offre similaire déjà en ligne** signalée dès l'étape 3. « Le projet » figé pendant la publication. Erreur affichée à
  côté du bouton qui l'a causée. Second clic sur la version déjà choisie : sans effet.
- **Écran étroit** : barre d'étapes sur une ligne ; « L'essentiel » avant le contenu aux étapes 1 et 2, après ensuite.
- **Pleine largeur** (demande du 2026-12-18) : la page va jusqu'à 1920 px, comme les autres pages de l'espace recruteur.
  Aperçu de l'étape 4 : missions et profil côte à côte, « Le projet » à droite du post quand la place le permet.
- **Numéro de l'étape affichée** en orange pastel, jamais orange vif.
- **Page rechargée** (demande du 2026-12-18) : l'étape est dans l'adresse (`?etape=3`) et la version en cours (texte,
  modifications, relecture, critères) dans le `sessionStorage` de l'onglet (`draft-storage.ts`, testé) : plus de rédaction
  à refaire ni de quota consommé. Un jour au plus, effacée à la publication, à l'abandon et à la déconnexion
  (`ao-draft-cleanup.tsx`). Une rédaction par l'IA encore en cours au moment du rechargement est perdue.
- **Titres des étapes** (demande du 2026-12-18) : « Importer l'AO », « Qualifier l'AO », « Préparer l'offre », « Publier
  l'offre », « Suivre l'offre », au lieu de « Lire l'AO », « Décider », « Rédiger », « Vérifier », « Publier et suivre » (noms
  gardés plus haut). Contenu et ordre inchangés : seul le bouton « Publier l'offre » de l'étape 4 publie.
