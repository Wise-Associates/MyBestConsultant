# 0065 — Viviers dans le matching d'une offre, préfiltrés par l'index des CV

- Statut : accepté
- Date : 2026-12-02
- Complété par : [0087](0087-moteur-de-matching-choix-des-cv.md) (CV choisis d'abord par le moteur de matching)
- Note : les numéros 0062 à 0064 sont pris par des changements pas encore fusionnés (dont le journal de consommation
  de l'IA, renuméroté 0070 le 2026-12-09) ; 0057 et 0058 sont déjà doublés.

## Contexte

Signalement de l'utilisateur (2026-12-02) : « les CV des viviers ne sont pas pris en compte par le matching ». Constat
dans le code :

- un CV du **vivier général** n'était comparé aux offres ouvertes qu'**à son import** (et par « Synchroniser », pour
  les seuls CV qui ne correspondent à aucune offre) : une offre publiée après l'import ne lui était jamais comparée ;
- le **matching d'une offre** (publication, « Rafraîchir » du Matching IA, « Recalculer » d'un AO, critères changés) ne
  notait que la **base candidats** ;
- seules les notes de **65 ou plus** étaient gardées pour le Matching IA (`vivier_offer_matches`), et les raisons des
  10 meilleures correspondances seulement sur le CV : un CV noté sous 65 n'apparaissait nulle part ;
- un CV du **vivier d'une offre** dont la notation à l'import avait échoué restait sans score, donc caché.

L'index de recherche des CV (Meilisearch, ADR 0044) contient déjà tous les CV des viviers avec leur organisation et
leur recruteur : c'est lui qui donne les statistiques « Mon vivier » et « Organisation ».

## Décision

**Chaque lancement du matching d'une offre note aussi les viviers** (demande de l'utilisateur : « quand on lance le
matching, les viviers aussi, pas seulement la base candidats ») : `scoreViviersForJob` (`src/lib/vivier-offer-scoring.ts`).

1. **Quels CV** : d'abord ceux du **vivier de l'offre** restés sans score (ou notés sur d'anciens libellés de ses
   critères), puis ceux du **vivier général** les plus proches de l'offre. **10 au plus par passage**
   (`VIVIER_PASS_MAX`, autant que la base candidats après son préfiltre, choix de l'utilisateur) ; le passage suivant
   prend les suivants.
2. **Préfiltre par l'index** (`prefilterVivier`, `src/lib/search/prefilter.ts`) : mêmes recherches (intitulés,
   technologies), même filtre des critères (★, assouplissements) et même pré-score que la base candidats
   (`offer-filter.ts`), sur le **filtre des statistiques des CV** (`statsFilter` : « Mon vivier » pour un recruteur,
   les viviers de l'organisation pour un passage sans recruteur). Chaque CV retenu est **revérifié dans Appwrite**
   (organisation, recruteur, vivier général, profil créé), lu dans l'ordre de l'index par lots de 50 jusqu'à en avoir 10
   à noter. Sans index (non configuré, en panne) ou s'il ne connaît aucun CV de ces viviers pour l'offre : les plus
   récents.
3. **À noter** (`needsOfferScoring`, `vivier-matching.ts`) : CV jamais noté pour l'offre, ou noté sur des critères de
   l'offre dont les libellés ont changé. **Un score fait à l'import (barème) est gardé** : pas de renotation des anciens
   scores (choix de l'utilisateur). Un CV importé depuis moins de 5 minutes est laissé à la notation de son import
   (`isSettled`).
4. **Même notation que la base candidats** : `matchingScorer` (critères de l'offre s'il y en a, ADR 0061, sinon le
   barème « matching »), même texte du CV (`vivierCvText`), choix de l'utilisateur.
5. **Enregistrement** : vivier de l'offre sur le CV (`matchScore`, `matchReason`), comme à l'import ; vivier général par
   le même chemin que la comparaison à l'import (`saveVivierOfferScores`, `src/lib/appwrite/vivier-offer-matches.ts` :
   CV relu, scores fusionnés, lignes `vivier_offer_matches` puis `offerMatchesJson`).
6. **Toutes les notes gardées** (choix de l'utilisateur : « Moins de 65 » du Matching IA) : `vivier_offer_matches` a une
   ligne par CV et par offre notée, quel que soit le score (`wantedRows`) ; les raisons sont gardées dans
   `offerMatchesJson` des meilleurs scores aux moins bons tant que le JSON reste sous 19 000 caractères
   (`serializeOfferScores`, `STORED_SCORES_MAX_CHARS` ; avant : les 10 meilleures correspondances).
7. **Offres concernées** : les offres **ouvertes de l'organisation** seulement. Sur une offre partagée par la plateforme,
   les scores d'un CV du vivier général seraient retirés à sa comparaison suivante (`mergeOfferScores` ne garde que les
   offres ouvertes de l'organisation) : le passage ne se fait pas et le Matching IA le dit.
8. **Quota** : une place des comparaisons du vivier (`vivierMatchOrg` / `vivierMatchAll`, 200 par organisation et 2 000
   pour toutes par jour, selon la formule) par CV noté, vivier de l'offre compris, prise après la lecture de son texte
   et juste avant son appel d'IA (`takeVivierMatchingSlot`, `src/lib/vivier-matching-quota.ts`, partagé avec la page du
   vivier) ; un refus arrête le passage. **Adresse e-mail vérifiée** du compte à l'origine du passage, toujours
   (revue de sécurité du 2026-12-02 : le quota de toutes les organisations est commun et l'inscription libre, des
   comptes non vérifiés publiant des offres l'auraient épuisé) : « Rafraîchir » refuse un recruteur non vérifié ; la
   publication d'une offre ne note pas les viviers si l'auteur n'est pas vérifié (`tryAutoSourceCandidates`, option
   `emailVerified` ; null pour l'admin de la plateforme) ; le sourcing d'un AO et les critères changés passent après
   leur propre vérification (`sourcingSlot`, `takeCriteriaJudgeSlot`).

| Lancement du matching | Viviers notés |
|---|---|
| Publication d'une offre (création, import, AO publié : `tryAutoSourceCandidates`) | viviers de tous les recruteurs de l'organisation, en même temps que la base candidats (`scoreViviersInBackground`) |
| « Rafraîchir » du Matching IA | vivier du recruteur, 3e requête après les deux de la base candidats (`refreshVivierMatchingAction`) ; compte rendu sur la page |
| « Recalculer » du sourcing d'un AO publié | vivier du recruteur (tous ceux de l'organisation pour l'admin), en même temps que la base candidats |
| Critères de l'offre changés (`rescoreGeneral`) | libellés changés : un passage des viviers de l'organisation après la base et le vivier de l'offre ; poids ou ★ seuls : scores du vivier général notés sur les critères recalculés sans IA (`rescoreStoredVivierScores`) |

Un CV du vivier général noté sur les critères de l'offre est aussi jugé sur les **critères propres** du recruteur
(`candidatesOf`, `candidateOfJob` de `matching-actions.ts`) ; un CV noté sur le barème à l'import ne l'est jamais.

## Conséquences

- Le Matching IA montre les CV du vivier général sous 65 (« Moins de 65 ») et ceux des offres publiées après leur import.
- `vivier_offer_matches` grossit : jusqu'à une ligne par CV du vivier général et par offre ouverte de l'organisation
  (100 au plus, `getOpenJobsOfTenant`). Lecture par l'index de l'offre, inchangée.
- Coût de l'IA : jusqu'à 10 notations de plus par publication d'une offre et par « Rafraîchir », bornées par le quota
  des comparaisons du vivier. Un import de nombreuses offres consomme ce quota en arrière-plan : les comparaisons
  à l'import des CV peuvent alors être refusées le même jour.
- Comme pour la base candidats, quand l'index trouve des CV proches de l'offre, seuls ceux-là sont notés : une fois tous
  notés, « Rafraîchir » n'en prend pas d'autres (pas de complément par les plus récents). Un CV entre dans l'index à sa
  classification, juste après son import. Sans index, les 1 000 CV les plus récents sont lus au plus par passage.
- Un CV dont la notation échoue (IA indisponible, réponse illisible) est repris en tête du passage suivant ; sa place du
  quota est prise après la lecture de son texte (un CV illisible ne la consomme pas), avant l'appel d'IA.
- Deux passages simultanés sur le même CV du vivier général (publication et « Rafraîchir », ou passage et comparaison à
  l'import) peuvent effacer le score de l'un (relecture puis écriture, comme à l'import) : le CV est renoté au passage
  suivant (appel d'IA et place du quota payés deux fois).
- Une raison effacée faute de place dans `offerMatchesJson` (CV comparé à beaucoup d'offres, scores les plus bas) laisse
  le score sans détail et sans marque des critères : ce CV n'est pas renoté après un changement des libellés.

## Mise en place

Aucune structure à créer (collections et attributs existants). Après le déploiement, pour afficher aussi les notes sous
65 des CV déjà comparés : `npm run vivier:matches -- <env>` (simulation), puis `--apply` (DEV), production par un humain
(`--prod --apply`). Ces anciennes lignes n'ont pas de raison (elle n'était pas gardée). Sans ce script, seules les
nouvelles notes apparaissent.
