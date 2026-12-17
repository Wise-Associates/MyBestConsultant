# 0082 — Filtres de l'API RAG

- Statut : accepté
- Date : 2026-12-17

## Contexte

Demande de l'utilisateur (2026-12-17) : pouvoir filtrer les routes `/api/rag/*` (ADR 0069, 0071) sur tous les champs. Elles ne
savaient rendre que la collection entière, page par page. Le numéro 0081 est réservé (sauvegarde du serveur Appwrite).

## Décision

1. **Un filtre est le chemin d'un champ de la réponse** (`metadata.skills.key=python`), avec un suffixe pour les autres
   comparaisons (`__gte`, `__contains`, `__all`…). Pas de crochets (`champ[gte]`) : `curl` les interprète. Mode d'emploi et
   liste des champs : [docs/api-rag.md](../api-rag.md).
2. **Tous les champs, garanti par un test** : chaque route déclare ses champs et leur type à côté de son document
   (`CV_RAG_FIELDS`, `AO_RAG_FIELDS`, `JOB_RAG_FIELDS`). `rag-filter.test.ts` compare ces listes aux documents réellement
   construits : un champ ajouté sans filtre fait échouer les tests.
3. **Filtrage après nettoyage** (`src/lib/rag/rag-filter.ts`), sur le document renvoyé, jamais sur les données d'origine : un
   filtre ne permet pas de vérifier un nom ou une adresse que la réponse ne montre pas. Le journal ne garde que le nom des
   filtres, pas leurs valeurs.
4. **Conditions d'une même liste remplies par le même élément** (24 mois de Python, pas d'une autre compétence). Les négations
   (`__ne`, `__exists=false`) portent sur la liste entière.
5. **Refus plutôt qu'oubli** : tout paramètre inconnu répond 400. Ignoré, il rendrait des documents que l'appelant croit
   filtrés. Un paramètre étranger, accepté sans effet jusqu'ici, est donc refusé.
6. **Plusieurs lots par demande** : une demande filtrée lit jusqu'à `RAG_FILTER_BATCHES` (10) lots de `limite` documents pour
   remplir sa page (`readMatchingPage`). Sans filtre, une demande lit un seul lot, comme avant.
7. **`filtered`** dans chaque réponse : vrai, elle ne doit pas servir à synchroniser un index, car les documents écartés
   passeraient pour supprimés. Champ ajouté, aucun ne change de sens : les versions de format ne bougent pas.

8. **Temps borné** (revue de sécurité du même jour) : accents isolés retirés avant la mise en minuscules sans accents, dont le
   temps est quadratique sur une longue suite d'accents (100 offres piégées figeaient le serveur 11 secondes) ; 50 valeurs
   par demande, dont 10 avec `__all`, qui relit le document pour chaque valeur. Tests dans `rag-filter.test.ts`.

## Options écartées

- **Filtrer dans Appwrite** : presque tous les champs d'un CV sont dans un bloc JSON (`cv_classifications.data`) ou calculés
  (durées, compétences normalisées) ; ceux d'un AO viennent de trois collections. Il faudrait de nouveaux attributs et index.
- **`POST` avec un filtre en JSON** : permettrait le « OU » entre champs, mais ne se teste pas depuis une simple adresse. À
  reprendre si ce besoin se confirme.

## Conséquences

- Filtrer ne rend pas la lecture plus rapide : les documents sont lus puis écartés. Pour des recherches fréquentes,
  interroger l'index du moteur de matching.
- Mesures sur DEV le 2026-12-17, depuis un poste de développement : 126 CV, 354 AO et 42 offres ; nombres filtrés égaux à un
  décompte fait à part ; 7 secondes au plus par demande (354 AO lus).
- Accès, périmètre et nettoyage inchangés. Ni structure Appwrite, ni variable, ni dépendance nouvelle.
- **Retour arrière** : revenir sur le code ; un appel sans filtre fonctionne dans les deux versions.
