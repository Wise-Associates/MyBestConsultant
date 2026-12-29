# 0090. Signaux au moteur de matching : CV, offres et appels d'offres

Date : 2026-12-29. Statut : accepté (demande de l'utilisateur : « write the signal calls in MyBestConsultant, on each point that
put and delete entities related to the matching »). Complète l'ADR [0087](0087-moteur-de-matching-choix-des-cv.md).

## Contexte

Le moteur de matching (dépôt `matching_cv_offres`) garde une copie des CV, des offres et des appels d'offres, lue par l'API RAG
(ADR 0069, 0071) toutes les 15 minutes. Un CV déposé ou une offre publiée n'y entrait donc qu'après 15 à 20 minutes, et un
candidat désinscrit y restait autant. Le moteur a désormais une API de synchronisation (contrat : son
`docs/api_synchronisation.md`) : on lui signale un identifiant, il relit ce document et met son index à jour.

## Décision

- **Un seul module**, `signalMatching` (`packages/core/src/matching-signal.ts`), appelé après chaque écriture qui change ce que
  l'API RAG expose. Il est dans `packages/core` parce que `jobs.ts` y écrit les offres.
- **Le signal ne porte qu'un identifiant** : ni contenu, ni organisation. L'API RAG décide seule de ce qui est exposé. Un
  signal de trop est donc sans danger, et l'ordre des signaux est sans importance.
- **Jamais attendu, jamais bloquant** : l'utilisateur n'attend pas le moteur, et une panne n'empêche aucun enregistrement. Elle
  est journalisée (« [moteur de matching] envoi en échec »). Les enregistrements en attente sont abandonnés : la synchronisation
  complète du moteur les rattrape. Pas de file enregistrée : elle ferait double emploi avec ce rattrapage.
- **Une suppression est gardée et renvoyée** toutes les 5 minutes jusqu'à ce que le moteur la reçoive. Sa synchronisation complète
  refuse en effet les suppressions massives (plus de 10 % des CV ou 30 % des offres d'un coup) : les CV d'une grande organisation
  supprimée pendant une panne resteraient chez lui.
- **Quatre envois à la fois** : supprimer une organisation ou importer des offres signale des centaines de documents.
- **`PUT` pour un document enregistré, `DELETE` pour un document supprimé.** Offre désactivée ou expirée, candidat désinscrit :
  `PUT`, le document existe encore mais n'est plus exposé. Exception : les offres d'une organisation supprimée sont signalées
  par `DELETE` dès leur fermeture, pour être renvoyées en cas de panne.

| Document | Signalé quand |
|---|---|
| CV | il est classé ou reclassé (`saveClassification`), ou remplacé par un fichier illisible ; sa classification est supprimée avec lui (`deleteClassification` : CV d'un vivier, compte, organisation) ; son profil est relu, ou modifié dans un champ exposé ; le candidat se désinscrit ; l'admin corrige son nom |
| Offre | elle est créée (formulaire, imports, LinkedIn, admin, publication d'un AO), modifiée, désactivée, remise en ligne, expirée (cron) ou supprimée |
| Appel d'offres | il est créé, change de statut, reçoit ses détails ou ses critères, voit son e-mail traité une seconde fois, est supprimé ou purgé |

- **Un CV n'est pas signalé à son import** : l'API RAG ne l'expose qu'une fois classé. De même, un candidat qui remplace son CV
  est signalé après la nouvelle classification : avant, le signal le retirerait du matching pendant l'analyse.
- **Un test garde la liste** (`apps/app/src/lib/matching-signal-points.test.ts`) : il compte les écritures et les signaux de chaque
  fichier. Une écriture ajoutée ou un signal retiré le fait échouer, sauf raison notée (scores, dates de publication, comptes de
  recruteurs, profils de chasseurs…). `matching-signal-calls.test.ts` vérifie quel document est signalé.
- **Page de désabonnement** : publique et sans session. L'identifiant est désormais vérifié et un candidat déjà désinscrit
  n'est pas réécrit ; sinon, chaque appel ferait relire les CV par le moteur.

## Conséquences

- Un changement est dans l'index environ une demi-minute après son enregistrement (15 à 20 secondes mesurées par le moteur hors
  charge), une à deux minutes de plus pendant une synchronisation complète. Un CV doit d'abord être analysé et classé.
- **Lectures en plus** : pour chaque groupe de signaux (50 au plus), le moteur appelle l'API RAG avec un filtre `id`, qui parcourt
  toute la collection. Lire directement ces documents allégerait la base et raccourcirait le délai : à faire si la charge le montre.
- Un classement déjà calculé reste réutilisé 10 minutes (ADR 0087).
- **Non signalé** : les scripts lancés d'un poste (`cv:classify`, `jobs:move-tenant`…), un candidat qui remplace son CV en
  postulant (son nouveau CV n'est pas classé, voir ci-dessous). La synchronisation complète les traite.
- **Suppressions gardées en mémoire seulement** : si l'application redémarre pendant une panne du moteur, elles sont perdues. Après la
  suppression d'une grande organisation, vérifiez `/v1/etat` sur `wise-rag` : `reussie: false` signale des suppressions retenues, à
  accepter une fois par `run_synchronisation.py --part-suppressions-max` (dépôt du moteur, `docs/synchronisation.md`).
- **Limite trouvée en faisant ce travail, non corrigée** : le CV joint à une candidature remplace celui du profil
  (`/api/apply`) sans être classé ni relu. Le candidat n'est alors plus exposé par l'API RAG, donc plus proposé par le moteur,
  jusqu'à un `npm run cv:classify`.

## Mise en service (un humain)

1. Sur `wise-rag`, l'API de synchronisation est en service et sa route ouverte au serveur de MyBestConsultant (dépôt
   `matching_cv_offres`, `docs/deploiement-vps.md`, partie 6).
2. Dans `/etc/mybestconsultant/app.env` (jamais `web.env`) : `MATCHING_SYNC_API_URL=https://matching.mybestconsultant.fr` et
   `MATCHING_SYNC_API_TOKEN` avec la valeur de `MATCHING_API_SYNCHRONISATION_KEY` de `/etc/matching-cv-offres/matching.env`.
   Puis déploiement : elles sont lues au démarrage.
3. Essai : modifier une offre, puis lire `/v1/etat` sur `wise-rag` (même guide, « Surveiller ») ; aucun message « envoi en
   échec » dans les journaux de l'application.

**Retour arrière** : vider les deux variables et redéployer. Le moteur continue par ses synchronisations complètes.
