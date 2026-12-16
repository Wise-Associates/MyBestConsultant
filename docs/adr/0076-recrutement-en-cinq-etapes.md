# 0076 — Recrutement en cinq étapes : un écran par étape

- Statut : accepté
- Date : 2026-12-15

## Contexte

Les pages d'une offre (détail, Matching IA, funnel, réponse client) étaient reliées par des onglets (ADR 0040) qui ne
disaient ni dans quel ordre avancer, ni où en était le recrutement ; le titre de l'offre était caché derrière un bouton
« i ». Prototype cliquable en deux versions : l'utilisateur a choisi la version A, un écran par étape (2026-12-15), codée
en quatre lots. Cet ADR décrit le lot 2 ; le lot 1 (indicateurs du tableau de bord) est déjà en place.

## Décision

1. **Cinq étapes**, une liste unique `RECRUITMENT_STEPS` (`src/lib/recruitment-steps.ts`) : Mon annonce
   (`/recruiter/offres/<id>`), Trouver un candidat (`/recruiter/pipeline/<id>/trouver`, nouvelle page), Analyser
   (`…/matching`), Funnel (`/recruiter/pipeline/<id>`), CV format cabinet (`…/client`). Les adresses existantes ne
   changent pas.
2. **Rien n'est verrouillé** : la barre indique, elle n'interdit pas. Les règles du funnel (compte rendu obligatoire,
   ADR 0040) restent les seules à bloquer un déplacement.
3. **Étape atteinte calculée, jamais enregistrée** (`recruitmentProgress`, pur, testé), d'après le candidat le plus
   avancé : recrue validée ou candidat chez le client (non refusé par lui) → CV ; candidat actif au-delà de la colonne
   d'arrivée → Funnel ; une personne trouvée ou une candidature → Analyser ; sinon Trouver. Aucun attribut Appwrite.
   Candidatures illisibles : la barre reste, sans dire ce qui est fait.
4. **Bandeau commun** (`RecruitmentHeader`, `src/components/recruiter/recruitment-header.tsx`) : titre visible, état de
   l'offre, actions de la page, barre des étapes. Il remplace `JobTabs`, `JobHeaderGrid` et le bouton « i », et défile
   avec la page. `StepFooter` mène à l'étape précédente et à la suivante.
5. **« Trouver un candidat »** lit les résultats déjà enregistrés, sans appel d'IA : nombre de personnes trouvées, de
   plus de 90 et de 65 ou plus, sources (viviers, MBC Search, base candidats, candidatures) et quatre meilleures. Une
   personne présente dans plusieurs sources compte une fois (`foundPeople`, `src/lib/found-people.ts`, testé). Mêmes
   contrôles d'accès que les autres pages d'une offre.
6. **« Mes offres »** du tableau de bord : la colonne « Pipeline » devient « Étape du recrutement », et « Voir pipeline »
   devient « Continuer », qui ouvre l'étape atteinte (« Voir le funnel » reste dans le menu de la ligne).

## Conséquences

- Pas de structure Appwrite ni de variable d'environnement à ajouter ; retour arrière = `git revert`.
- `countMatchesByJob` ne compte pas le vivier général : pour une offre sans candidature ni correspondance,
  `jobsWithVivierMatches` lit en plus une ligne de `vivier_offer_matches` (`foundForJob`), sinon l'offre resterait à
  « Trouver un candidat » alors que son vivier a des profils notés.
- Le prototype montrait un suivi des e-mails envoyés aux candidats : non repris, la plateforme n'enregistre pas ces envois.
- À venir : un type d'entretien par étape du funnel et issue KO (lot 3), CV et rapport final (lot 4) ; d'ici là, la
  cinquième étape est la page « Réponse client ».

## Addendum (2026-12-16)

La colonne « Étape du recrutement » de « Mes offres » (point 6) est retirée, à la demande de l'utilisateur. « Continuer »
ouvre toujours l'étape atteinte et en donne le nom dans son infobulle ; « Voir le rapport » le remplace une fois le
recrutement terminé. Le calcul de l'étape (`recruitmentProgress`) ne change pas : il sert à ce bouton et au bandeau de
l'offre.
