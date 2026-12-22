# 0084. Viviers paginés par le serveur

Date : 2026-12-22. Statut : accepté (demande de l'utilisateur : « paginate viviers page, with server approach to avoid
long loading » ; pages numérotées choisies par l'utilisateur).

## Contexte

`/recruiter/vivier` lisait d'un coup les 500 CV les plus récents du vivier général (200 pour le vivier d'une offre),
documents complets : profil extrait (expériences, formations, jusqu'à 20 000 caractères), scores de chaque offre. Tout
partait au navigateur, qui filtrait (recherche, offre, « Importé par »), triait et comptait. Avec des viviers partagés par
l'organisation (ADR 0066) et l'import en masse (ADR 0067), la page devenait longue à charger, et un vivier de plus de 500
CV était tronqué (« Les 500 CV les plus récents sont affichés »).

## Décision

- **Une page de 24 CV** (3 colonnes × 8 au vivier général, 2 × 12 au vivier d'une offre), pages numérotées sous les cartes
  (« Précédente · 1 2 … 6 · Suivante »). Page et filtres dans l'adresse : `?page`, `?q`, `?offre` (vivier général),
  `?importe`, `?tri=score` ; rechargement, lien et « Précédent » retrouvent la même vue. Tout changement de filtre repart
  de la page 1 ; la recherche part 300 ms après la dernière frappe, sans entrée dans l'historique.
- **Le serveur filtre, trie et compte sur tout le vivier** (`loadVivierPage`, `src/lib/vivier-page-store.ts`) :
  - petits champs de tous les CV du vivier (`$id`, `recruiterId`, `profileStatus`, et `matchScore` au vivier d'une offre),
    du plus récent au plus ancien, et lignes de `vivier_offer_matches` à 65 ou plus des offres ouvertes (ADR 0026) ;
  - recherche : sous-chaîne sans casse ni accents dans le nom, l'adresse, le nom du fichier et le profil (`Query.or` de
    `Query.contains`), « Importé par » : `recruiterId` ;
  - ordre (`orderVivierIds`, pur) : plus récents ; « Meilleur matching » (meilleur score à 65 ou plus parmi les offres
    ouvertes au vivier général, score de l'offre sinon) ; offre choisie : ses CV seulement, du meilleur score au moins bon ;
  - chiffres (`generalVivierStats`, pur) : tous les CV, CV en attente de profil, « sans offre correspondante », CV par
    offre, CV par recruteur ;
  - CV complets lus pour la page seulement.
- **« Sans offre correspondante »** : le nombre vient du serveur ; la liste (CV complets, pour la synchronisation) est lue
  à l'ouverture de la fenêtre (`getUnmatchedVivierCvs`). Le nombre compte les CV au profil créé (hors file, pas en échec)
  sans offre à 65 ou plus ; la liste écarte en plus un très vieux CV sans profil, ce que seul le profil lu permet de voir.
- **Import depuis la page** : il ramène à la vue par défaut (page 1, sans filtre) ; les CV importés s'y affichent en tête
  tant que le serveur ne les a pas lus : seuls ceux créés après le CV le plus récent qu'il a lu (`newestAt`, date
  d'Appwrite, même horloge que les CV ; `unreadImports`) s'ajoutent à l'affichage et au compte, les autres sont déjà
  comptés et rangés à leur page. La page est relue quand les profils qu'elle suit sont créés, et toutes les 30 s tant que
  d'autres attendent ailleurs (autre page, collègue).
- **Une demande à la fois** : pendant un chargement, les menus (offre, « Importé par », tri) sont bloqués et la recherche
  attend ; chaque demande part des filtres de la page affichée (sinon une recherche partie pendant un changement de menu
  effaçait ce choix, ou l'inverse).
- **Recherche dans le profil** seulement si le mot cherché n'est pas un nom de champ du JSON enregistré (« skills »,
  « title », « name »… trouveraient tous les CV) ni un guillemet ou une barre oblique inverse (échappés dans le JSON) :
  `searchesProfile` ; sinon nom, adresse et fichier seulement. « Importé par » est filtré sur les petits champs déjà lus ;
  seule la recherche demande une seconde lecture.
- Offre choisie : le score de chaque CV de la page pour cette offre vient des correspondances (`offerScoreOf`), un CV ne
  gardant sur lui que ses 10 meilleurs scores. « Sans offre correspondante » : liste des 300 plus récents
  (`UNMATCHED_LIST_MAX`), son nombre remplace celui du serveur une fois lue.

Écartés : « Afficher 24 de plus » (choix de l'utilisateur) ; un attribut « meilleur score » sur `vivier_cvs` pour trier
dans Appwrite (collection à 15/16 attributs, et le tri change avec les offres ouvertes).

## Conséquences

- La page n'envoie plus au navigateur que 24 CV complets ; les lectures sur tout le vivier ne portent que sur de petits
  champs (par pages de 500, `listAllDocuments`). Un vivier de plusieurs milliers de CV fait quelques lectures légères de
  plus à chaque affichage, plus aucune limite de 500.
- Règles pures testées dans `src/lib/vivier-page.test.ts`. Le type `VivierCv` et sa lecture d'un document sont dans
  `src/lib/vivier-cv.ts`, partagés par les actions et la lecture paginée.
- Revue de code du 2026-12-22 : double compte des CV importés, demandes croisées, recherche sur les noms de champ, seconde
  lecture pour « Importé par », compteurs des viviers d'offres lus après le vivier général (désormais en même temps) :
  corrigés. Reste : chaque page ou filtre relit les petits champs de tout le vivier (par pages de 500, l'une après l'autre) ;
  à mesurer sur DEV avec un vivier de plusieurs milliers de CV.
- **À vérifier sur DEV avant la mise en production** : la recherche (`Query.or` de `Query.contains` sur
  `cvProfileJson`, attribut de 20 000 caractères) et la lecture triée par curseur avec `Query.select`, jamais exécutées
  contre un vrai Appwrite à la livraison.
