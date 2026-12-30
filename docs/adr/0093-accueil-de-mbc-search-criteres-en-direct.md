# 0093 — Accueil de MBC Search : critères remplis pendant la saisie

- Statut : accepté, pas encore essayé avec la vraie IA ni avec Apollo
- Date : 2026-12-30
- Remplace la partie « Accueil » du point 6 de l'ADR 0032 (MBC Search en conversation) ; la conversation ne change pas

## Contexte

Demande de l'utilisateur du 2026-12-30, avec une maquette : un nouvel accueil pour MBC Search. Le recruteur écrit son
besoin à gauche et voit à droite les cinq critères de sa recherche se remplir ; ses recherches précédentes sont un
tableau. L'ancien accueil (« Précisez », filtres repliés, « Renseigner les critères vous-même ») ne disait qu'après
l'envoi ce que la recherche avait compris.

## Décision

1. **Lecture en direct sans IA** (`src/lib/mbc-search/brief-reading.ts`, pur, testé) : intitulé, lieu, séniorité,
   compétences et secteur sont reconnus dans le navigateur par les listes de mots du classement des CV (ADR 0044).
   Appeler l'IA à chaque pause de frappe aurait pris des places du quota de MBC Search (partagé par l'organisation) et
   répondu en plusieurs secondes. **Cette lecture ne sert qu'à l'affichage** : à l'envoi, l'IA relit tout le besoin
   (`analyseMbcBrief`, inchangée) et reste seule à en tirer les critères envoyés à Apollo. Un mot hors des listes n'est
   donc pas perdu, il n'est simplement pas montré.
2. **Critères du recruteur** : il ajoute, corrige ou retire un critère dans le panneau. Ses choix sont écrits à la fin du
   besoin (« Critères du recruteur : », `briefWithCriteria`) : ils sont visibles dans la conversation et gardés dans
   l'historique comme le reste du texte. Un critère retiré y est noté « Lieu : peu importe », une donnée et non une
   consigne, car les prompts disent à l'IA d'ignorer toute instruction du besoin. Comme le texte le cite toujours, le
   serveur vide aussi ce critère dans la réponse de l'IA (`withoutRemovedCriteria`), sauf si le recruteur a répondu
   ensuite à des questions : sa réponse est plus récente. **Les prompts ne changent pas** (les exemples d'affinage du 3B
   en dépendent, ADR 0063).
3. **Lancement** : possible avec 20 caractères de texte, ou avec un intitulé ou une compétence. Un lieu ou un secteur seul
   ne suffit pas, Apollo renverrait n'importe qui ; la page dit ce qui manque.
4. **Recherches précédentes** (`previous-searches.ts`, pur, testé) : « Reprendre » (enregistrée : sa discussion) ou
   « Relancer » (historique). Sans aucun profil (« Modifier ») ou à partir de 10 000 (« Préciser », « Trop large »), le
   bouton **ouvre les critères sans relancer** : la même recherche donnerait le même résultat et prendrait une place du
   quota. Seul le bouton agit, plus la ligne entière. Supprimer une recherche de l'historique demande confirmation.
5. **Écarts voulus avec la maquette** : couleurs et police du modèle du site (« une seule couleur d'accent »), pleine
   largeur au lieu de 1 720 px (règle du 2026-12-30), barre du site et menu inchangés. Le bouton « Lancer la recherche »
   garde le texte foncé de la maquette (contraste d'environ 5, contre 2,8 en blanc sur l'orange). La bordure du formulaire
   est un gris clair choisi par l'utilisateur, seule couleur écrite hors du modèle.

## Conséquences

- « Renseigner les critères vous-même » n'est plus sur l'accueil ; il reste proposé dans la conversation quand l'IA est
  indisponible. Les compétences obligatoires (★) et les autres réglages se font par « Modifier les critères ».
- Les listes de mots viennent du classement des CV : un ajout profite aux deux. La recherche de termes et les secteurs ont
  été sortis dans `src/lib/text-terms.ts` et `src/lib/cv-sectors.ts`, utilisables dans le navigateur (le classement, lui,
  dépend de `node:crypto`), sans changer le classement.
- Le panneau peut montrer autre chose que ce que l'IA retient ensuite : les critères de l'IA, affichés en puces dans la
  conversation, font foi.
- Aucune donnée nouvelle : ni structure Appwrite, ni variable, ni quota.
