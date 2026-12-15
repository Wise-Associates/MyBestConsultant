# 0077 — Échec (KO) dans le funnel : mis au vivier, ou gardé comme candidat

- Statut : accepté
- Date : 2026-12-15

## Contexte

Lot 3 du recrutement en cinq étapes (ADR 0076, prototype version A). Un échec se notait en déplaçant la carte dans la
colonne « Refusé » ou « Vivier ». « Vivier » n'était qu'un statut : le CV n'entrait dans aucun vivier, donc n'était jamais
comparé aux autres offres. Rien ne disait non plus à quelle étape le candidat avait échoué.

## Décision

1. **Bouton « KO »** sur chaque carte, dans la fenêtre du funnel et dans le panneau de droite. La fenêtre demande pourquoi
   (compte rendu de l'étape, obligatoire comme pour tout départ d'étape, ADR 0040), puis ce que devient le candidat :
   « Mettre dans mon vivier » ou « Garder comme candidat ».
2. **Aucune structure Appwrite nouvelle** (`applications` est à 15/16) : l'échec est l'étape en cours au résultat négatif
   avec son compte rendu (`withKo`, `failedStep`, `src/lib/candidate-funnel.ts`, testés) et le statut des anciennes
   colonnes, `on_hold` (vivier) ou `rejected` (candidat gardé), lu par `outStatuses` (`src/lib/funnel-stage-utils.ts`).
3. **Les colonnes « Vivier » et « Refusé » quittent le tableau.** Les candidats sortis sont dans la liste « En échec (KO) »
   sous les colonnes : étape, compte rendu, destination, « Remettre dans le funnel » (retour à l'étape de l'échec,
   compte rendu à refaire : celui de l'échec ne doit ni débloquer l'étape ni finir dans la fiche du client) et suppression.
   Un candidat sorti ne peut plus être déplacé, analysé ou invité depuis une page ouverte avant (`outOfFunnel`), ni proposé
   au client. Les candidatures déjà refusées ou mises au vivier y apparaissent, sans étape d'échec.
4. **« Mon vivier » devient vrai** : le CV est copié dans le vivier général de l'organisation
   (`src/lib/candidate-vivier-store.ts`), comme un CV importé : adresse e-mail vérifiée, une place du quota d'import, profil
   créé par la file (ADR 0067), comparaison aux offres ouvertes. Un candidat n'y est jamais deux fois : identifiant tiré de
   l'organisation et du candidat, et contrôle de l'adresse e-mail. L'adresse de son compte est gardée à la place de celle
   du CV, pour que « Ajouter dans le funnel » d'une autre offre retrouve la même personne. Si la copie échoue, l'échec est enregistré quand même,
   la raison s'affiche et la liste propose « Ajouter à mon vivier ».
5. **Suppression du compte du candidat** : ses copies partent avec lui, dans toutes les organisations
   (`deleteVivierCopiesOfCandidate`, retrouvées par le nom du fichier ; avant le compte, un échec bloque la suppression).
6. **« Réponses prêtes à envoyer »** (tableau de bord) ne compte plus que les candidats **retenus** — arrivés à
   l'étape « Embauché » ou dans « Embauchés » —, pas encore envoyés au client, dont le CV format cabinet est prêt.

7. **Un avis « Défavorable » ne fait plus avancer** (2026-12-15) : ni « Valider », ni « Étape suivante » (tous deux
   grisés ; « KO » reprend le compte rendu déjà écrit), ni le déplacement de la carte vers la suite, y compris côté serveur
   (`validationRefusal`, `stepBlockingMove`). Avant, un dernier entretien validé ainsi donnait un candidat « retenu ».
   « Réservé » laisse avancer. Les étapes déjà validées avec un avis défavorable ne sont pas modifiées.

## Conséquences

- Pas de structure ni de variable à ajouter. Après un `git revert`, les candidats en échec réapparaissent dans les colonnes
  « Vivier » et « Refusé » ; les CV copiés restent au vivier, mais la suppression d'un compte ne les retrouve plus :
  garder `deleteVivierCopiesOfCandidate`.
- Candidature directe à une offre partagée par la plateforme : « KO » inactif, son état étant commun à toutes les
  organisations.
- Un profil proposé par un chasseur ne peut pas être mis au vivier : il reste dans celui de son chasseur.
- Remettre un candidat dans le funnel ne retire pas son CV du vivier.
- Le CV copié est celui de la candidature : une version plus récente déposée ensuite par le candidat n'y est pas reprise.
- La fenêtre « Candidatures » de « Mes offres » change toujours le statut seul (« Refusé », « Vivier ») : ces personnes
  arrivent dans la liste avec « Ajouter à mon vivier ».
- À revoir au lot 4 : la barre des étapes tient le recrutement pour terminé dès qu'un candidat est dans « Embauchés ».
