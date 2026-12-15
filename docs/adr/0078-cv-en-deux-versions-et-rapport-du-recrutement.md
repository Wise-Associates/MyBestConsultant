# 0078 — Fin du recrutement : CV en français et en anglais, rapport final

- Statut : accepté
- Date : 2026-12-15

## Contexte

Lot 4, le dernier, du recrutement en cinq étapes (ADR 0076, prototype version A). L'étape 5 montrait seulement les candidats
déjà envoyés au client : rien n'invitait à préparer le CV du candidat retenu, et aucune page ne récapitulait le recrutement.
Un recrutement était tenu pour terminé dès qu'un candidat arrivait dans « Embauchés », même sans CV.

## Décision

1. **L'étape « CV format cabinet » commence par le candidat retenu** (toutes ses étapes du funnel validées, ou dans
   « Embauchés », et pas refusé par le client) : son CV, l'envoi au client, puis le bouton « Voir le rapport du
   recrutement ». Les candidats envoyés et la réponse du client restent en dessous.
2. **Toujours deux versions, française et anglaise** (décision de l'utilisateur) : pas de choix de langue depuis cette étape,
   seulement l'anonymisation. Un CV n'est « prêt » que si les deux langues existent **dans la même anonymisation** (`cvPair`,
   `isCvReady`, `src/lib/cv-export/stored.ts`, testés) ; même règle pour « Réponses prêtes » du tableau de bord. La CV
   Thèque et le vivier gardent le choix de la langue.
3. **Terminé = une recrue dans « Embauchés », et son CV prêt ou la réponse « Retenu » du client** (`recruitmentProgress`,
   `src/lib/recruitment-steps.ts`, testé). Versions non enregistrées sur ce site (variables `CV_EXPORTS` absentes) : la
   recrue suffit. Une recrue que le client refuse ne compte plus : le recrutement revient au funnel. CV illisibles : aucun n'est tenu pour prêt, jamais un recrutement annoncé terminé à tort.
4. **Rapport `/recruiter/pipeline/<offre>/rapport`, calculé et non enregistré** (`src/lib/recruitment-report.ts`, testé) :
   durée, personnes trouvées, bons profils, candidat retenu, puis les cinq étapes. Tout est relu dans l'offre, le matching,
   le funnel et les CV ; une donnée absente est dite absente. Mêmes contrôles d'accès que l'étape 5 (`loadClientData`), aucun
   appel d'IA. Les scores sont ceux que voit le recruteur, avec ses poids.
5. **« Voir le rapport »** remplace « Continuer » au tableau de bord et s'affiche sur chaque étape une fois le recrutement
   terminé. Le PDF passe par l'impression du navigateur.

## Conséquences

- Ni structure Appwrite, ni variable, ni dépendance à ajouter. Retour arrière : `git revert`.
- Les offres déjà pourvues dont la recrue n'a pas de CV dans les deux langues affichent « Recrue trouvée, CV à préparer »
  au lieu de « terminé », jusqu'à la génération du CV ou la réponse « Retenu » du client.
- Une génération prend une place du quota du jour, deux langues comprises.
- Organisation sans modèle Word : l'étape renvoie vers la CV Thèque pour le déposer. Profil proposé par un chasseur de têtes :
  pas de CV format cabinet, seule la réponse « Retenu » du client termine le recrutement.
- Le rapport est un document interne, les candidats y sont nommés (c'est écrit en tête) ; pour le client, la fiche sans nom
  et le CV anonymisé restent les bons documents.
- Un CV généré avant un nouveau CV du candidat, ou dans un ancien modèle Word, reste « prêt » mais l'étape 5 et le rapport le
  signalent : sinon, changer de modèle rouvrirait les recrutements terminés.
- Les candidatures d'une offre sont lues en entier (`getApplicationsByJob` s'arrêtait aux 100 plus récentes) : sur une offre
  très demandée, la recrue pouvait manquer au rapport et au funnel.
- Le rapport change si l'offre change : ce n'est pas une archive. Une candidature supprimée n'y est plus comptée.
- Date de fin lue dans le funnel ou son historique ; sans elle (anciennes offres), la durée n'est pas calculée.
