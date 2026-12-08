# 0066 — Viviers partagés par les recruteurs de l'organisation

- Statut : accepté
- Date : 2026-12-08
- Remplace : la règle « un vivier est personnel, aucun collègue ne le voit » (décision du 2026-11-03, reprise par les
  ADR 0016, 0026, 0045, 0061, 0065).

## Contexte

Demande de l'utilisateur (2026-12-08) : « les viviers doivent être disponibles pour tous les utilisateurs connectés de
l'organisation, pas par utilisateur ; mais il faut indiquer quelque part que c'est le vivier de "…" », avec les
conséquences sur la liste des viviers, le matching, les statistiques et toutes les pages qui montrent des viviers.

Jusque-là, chaque lecture d'un CV de `vivier_cvs` était filtrée sur `recruiterId` (profil de celui qui l'a importé),
sauf pour un compte admin : pages du vivier, fichier du CV, fiche du profil, Matching IA, « Ajouter dans le funnel »,
sourcing des AO, critères propres, préfiltre de l'index, statistiques « Mon vivier », export « CV format cabinet »,
repère « Dans votre vivier » de MBC Search.

## Décision

1. **Voir et utiliser : toute l'organisation.** Tout recruteur de l'organisation voit les CV de ses viviers et s'en sert
   comme des siens : liste, fiche, fichier du CV, Matching IA, « Ajouter dans le funnel », sourcing des AO, critères
   propres, export « CV format cabinet ». La règle tient en un filtre : `tenantId` du CV = organisation de la session,
   jamais lu dans la requête. Un CV d'une autre organisation reste « introuvable ».
2. **Les offres gardent leur règle (ADR 0043).** La page du vivier d'une offre n'est ouverte qu'à qui peut ouvrir
   l'offre (un membre : ses offres). Le CV lui-même est une donnée de l'organisation : sa fiche et son fichier
   s'ouvrent pour tout recruteur de l'organisation, par exemple depuis les statistiques.
3. **Changer : celui qui a importé, le propriétaire et les administrateurs.** Supprimer un CV et « Analyser à nouveau »
   restent à celui qui l'a importé et à ceux qui gèrent l'organisation (`canChangeVivierCv`,
   `src/lib/vivier-access.ts`, testé ; rôle relu dans l'organisation, fermé par défaut, `loadVivierViewer`). Les
   boutons sont masqués pour les autres et le serveur le revérifie (`changeableVivierDoc`).
4. **Chaque CV dit d'où il vient.** Carte du vivier : « Mon vivier » ou « Vivier de <Prénom Nom> » (`vivierOwnerLabel`),
   « Vivier d'un ancien recruteur » pour un compte supprimé ; filtre « Importé par » dès que plusieurs recruteurs ont
   importé (`importerOptions`). Matching IA et fiche : « Vivier de <Prénom Nom> », comme avant.
5. **Statistiques : deux périmètres de viviers.** CV Thèque › Statistiques garde « Mon vivier » (CV importés par le
   recruteur) et ajoute « Viviers de l'organisation » (périmètre `tenant` de l'index, déjà utilisé par la page
   Organisation), avec la liste des profils derrière chaque nombre (mêmes quotas). La page Organisation ne change pas.
6. **MBC Search.** « Dans un vivier » signale un profil déjà importé par n'importe quel recruteur de l'organisation, et
   « Ajouter au vivier » le refuse en nommant le vivier.
7. **Libellés.** La rubrique du menu devient « Viviers » ; la page et le vivier d'une offre disent que les CV sont
   partagés avec les recruteurs de l'organisation.

## Conséquences

- Les CV importés avant ce changement deviennent visibles des collègues dès le déploiement : rien à migrer
  (`recruiterId` reste sur chaque CV, il sert maintenant à l'affichage et au droit de changer).
- Les paramètres « propriétaire » devenus inutiles sont retirés plutôt que laissés à `null` : `getJobMatches` n'a plus
  `vivierOwner`, `aoOfferSourcingOf` non plus, `scoreViviersForJob` et `prefilterVivier` n'ont plus `ownerId`,
  `judgeOnCriteria` reçoit l'organisation, l'export lit `loadOrganisationVivierCv(cvId, tenantId)`.
- Alertes : celles du vivier ont été retirées par l'ADR 0047 et aucune n'est produite aujourd'hui ; la liste des
  alertes anciennes nomme désormais tout CV de l'organisation. Revenir à des alertes sur les CV des viviers serait une
  nouvelle décision.
- Une décision contraire plus tard (revenir à des viviers personnels) devra remettre le filtre `recruiterId` à tous ces
  endroits : la liste est dans cet ADR et dans AGENTS.md (« Vivier général des recruteurs »).
