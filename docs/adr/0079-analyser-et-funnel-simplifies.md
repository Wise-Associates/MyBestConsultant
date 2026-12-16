# 0079 — « Analyser » et « Funnel » simplifiés, sans perte de fonction

- Statut : accepté
- Date : 2026-12-15

## Contexte

Le recrutement se fait en cinq étapes, un écran par étape (ADR 0076, prototype version A). « Mon annonce », « Trouver un
candidat » et « CV format cabinet » suivent le prototype ; « Analyser » et « Funnel » gardaient leurs anciens écrans sous la
barre des étapes : trois colonnes à partir de 1440 px, deux présentations différentes selon la largeur, jusqu'à dix boutons
par carte. Demande de l'utilisateur : un écran simple, efficace et compréhensible, **sans perdre les fonctions en place**.

## Décision

Les deux écrans suivent le même principe, à toutes les largeurs :

1. **Un titre, une phrase, une seule liste** (candidats notés, ou colonnes du funnel). Plus de colonne à gauche ni à droite.
2. **Un clic sur un candidat ouvre son détail à droite** (`Sheet`), avec toutes ses informations et toutes ses actions, en
   toutes lettres. Une action qui ouvre une autre fenêtre ferme d'abord le détail (`leave`, `pipeline-client.tsx`).
3. **Les réglages sont repliés derrière un bouton** : « Régler la notation » (Analyser), « Réglages » (Funnel). Ceux
   d'« Analyser » restent montés quand ils sont fermés : des critères modifiés et pas encore enregistrés ne sont pas perdus.
4. **La carte du funnel ne montre que ce qui fait avancer** : nom, score, compte rendu, « Compte rendu » ou « Étape
   suivante », « KO », et l'action suggérée par la phase tant qu'elle n'est pas faite.

Rien n'est supprimé côté serveur : mêmes Server Actions, mêmes contrôles, mêmes adresses et filtres dans l'adresse.

| Fonction | Où elle est maintenant |
|---|---|
| Analyser : critères de l'offre, mes critères, pondérations, histogramme, guide du score, compétences de l'offre | « Régler la notation » |
| Analyser : filtres par score, source et revue, recherche | au-dessus de la liste, avec leurs nombres |
| Analyser : détail du score, revue, critères ou poids d'un candidat, « Relancer le matching », fiche | détail du candidat |
| Analyser : pages de la liste | « Afficher N candidats de plus » |
| Funnel : score minimal, tri, candidats et moyenne par phase, pondération, colonnes, offre publiée | « Réglages » |
| Funnel : e-mails envoyés et réponses | « E-mails envoyés » |
| Funnel : screening, entretien IA, e-mail, WhatsApp, accepter, étiquettes et note, statut de phase, résultats d'entretien, déplacer, historique, supprimer | détail du candidat |
| Funnel : glisser-déposer, étapes du candidat, compte rendu, KO | inchangés (carte et détail) |

## Conséquences

- Un clic de plus pour les actions moins fréquentes (e-mail, WhatsApp, entretien IA hors de sa phase).
- Les phases vides restent des colonnes, plus étroites, au lieu de bandes à ouvrir ; l'option « Phases vides : réduites /
  affichées » n'a plus d'objet.
- Avec le menu du recruteur ouvert, les sept colonnes par défaut tiennent à 1440 px ; plus étroit, les colonnes défilent de
  côté ; sur téléphone, elles sont l'une sous l'autre.
- Les formes de chargement `MatchingSkeleton` et `PipelineSkeleton` suivent ces écrans : à changer avec eux.
