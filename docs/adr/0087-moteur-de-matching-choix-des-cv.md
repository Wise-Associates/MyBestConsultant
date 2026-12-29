# 0087. Moteur de matching : choix des CV à noter et des offres d'un nouveau candidat

Date : 2026-12-28. Statut : accepté (demande de l'utilisateur : « I want to integrate the matching api in place of our ai
matching » ; plan validé, avec la précision « the question is an improvement, not ai cost »). Complète les ADR
[0044](0044-cache-classification-prefiltre-matching.md) (préfiltre), [0047](0047-correspondances-ia-nouveaux-candidats.md)
(nouveaux candidats) et [0065](0065-viviers-dans-le-matching-d-une-offre.md) (viviers). La notation ne change pas. Depuis
l'ADR [0090](0090-signaux-au-moteur-de-matching.md), les changements sont signalés au moteur : les délais de 15 à 20 minutes
ci-dessous sont ceux d'avant, et ceux d'une panne.

## Contexte

Le matching d'une offre se fait en deux temps : choisir une dizaine de CV, puis les faire noter sur 100 par l'IA. Le choix
se faisait par mots (index Meilisearch, champs classés du CV) : un bon CV écrit avec d'autres mots que l'offre n'était
jamais noté. Pour un nouveau candidat, ses 10 offres étaient choisies de la même façon.

Le dépôt `matching_cv_offres` fournit un moteur qui lit le CV et l'offre en entier, par le sens et par les mots (contrats :
ses `docs/api_cvs.md` et `docs/api_offres.md`). Il est hébergé sur `wise-rag` et synchronisé avec MyBestConsultant toutes
les 15 minutes par l'API RAG (ADR 0069, 0071). Il **donne un ordre, jamais un score** : son `docs/architecture.md` laisse
la notation à une étape d'IA suivante, celle que MyBestConsultant a déjà.

## Décision

- **Le moteur choisit, notre IA note.** Le score sur 100 reste celui des ADR 0036, 0049 et 0061 : le seuil de 65, les
  e-mails automatiques, les critères, les poids et les passages cités en dépendent.
- **Choix du moteur d'abord, filtre habituel ensuite** (`rankedFirst`, `src/lib/matching-api.ts`) : les CV du moteur passent
  en premier, ceux du filtre par mots prennent les places restantes, et les suivants passent au prochain « Rafraîchir ».
  Mêmes maximums par passage : 10 CV de la base candidats, 10 des viviers. Sans index Meilisearch, les CV les plus récents
  complètent comme avant (`recentTarget`) : le classement du moteur mêle les deux groupes et des CV déjà notés, il peut ne
  donner personne à noter dans l'un d'eux.
- **Chaque identifiant reçu est revérifié dans Appwrite**, comme ceux de l'index : candidat avec un CV et non désinscrit ;
  CV de vivier de l'organisation de l'appelant. De la réponse, MyBestConsultant ne garde que les identifiants.
- **Offre pas encore connue du moteur** (jusqu'à 20 minutes après sa publication) : si elle vient d'un appel d'offres, le
  moteur est interrogé sur celui-ci, qu'il connaît déjà (`matchingOfferIds`). C'est à la publication que partent les
  e-mails automatiques. Sinon, filtre habituel.
- **Le moteur ne peut pas choisir** (offre inconnue, offre partagée par la plateforme, panne, délai de 60 s) : filtre
  habituel, et la page le dit (`rankingNotice` : « Rafraîchir », sourcing d'un AO, Sourcing IA de l'admin). Les cas sont
  journalisés. Une erreur aurait empêché de noter alors que l'ancien choix marche toujours.
- **Nouveaux candidats** (ADR 0047) : leurs 10 offres sont choisies par le moteur, puis par le préfiltre par mots
  (`offersToScore`). Un CV tout juste déposé n'y est pas encore : la tâche attend (cron toutes les 10 minutes, essai non
  compté), **une heure au plus** (`AUTO_MATCH_ENGINE_WAIT_MS`), puis se passe de lui : un CV en double, sans nom ou classé
  par les règles n'entre jamais dans le moteur. Les recruteurs sont donc prévenus 15 à 30 minutes après le dépôt, et non
  plus aussitôt.
- **Le moteur est ménagé** (revue de sécurité du 2026-12-28) : il calcule sur peu de processeurs, partagés avec l'assistant,
  et « Rafraîchir » n'a pas de quota. Un classement est réutilisé 10 minutes (identifiants seulement, en mémoire du
  serveur), deux demandes identiques partagent le même appel, et trois appels au plus partent à la fois ; au-delà, filtre
  habituel.
- **File des nouveaux candidats** : le cron lit d'abord les tâches les moins récemment vérifiées, et non plus les plus
  anciennes. Presque toutes attendent désormais le cron ; dans l'ordre d'arrivée, 100 comptes à l'adresse jamais vérifiée
  l'auraient occupé pendant 72 h.
- **Import d'un CV dans un vivier : inchangé.** Il est déjà comparé à toutes les offres ouvertes de l'organisation (les 100
  plus récentes) : un choix en écarterait.

## Conséquences

- Les technologies ★ (ADR 0061) n'écartent plus un CV choisi par le moteur ; elles comptent dans son score. Elles écartent
  toujours les CV ajoutés par le filtre.
- « Rafraîchir » et la publication durent quelques secondes de plus (5 à 9 s, un seul appel pour la base candidats et les
  viviers d'une offre).
- Le coût d'IA ne baisse pas. Il peut monter un peu : les maximums sont les mêmes, mais ils sont plus souvent atteints (le
  filtre par mots trouvait parfois moins de 10 CV, ou moins de 10 offres pour un nouveau candidat).
- La réponse du moteur contient le texte des CV, que MyBestConsultant n'utilise pas : un paramètre qui ne renverrait que
  les identifiants, dans `matching_cv_offres`, éviterait de les faire circuler.
- **Production seulement** : l'index ne contient que les CV et les offres de production. Ailleurs, variables vides : le
  choix reste celui d'avant.

## Mise en service (un humain)

1. Le moteur répond sur `wise-rag` (dépôt `matching_cv_offres`, `docs/deploiement-vps.md`).
2. Dans `/etc/mybestconsultant/app.env` (jamais `web.env`) : `MATCHING_API_URL=https://matching.mybestconsultant.fr`, et
   `MATCHING_API_KEY` et `MATCHING_API_OFFRES_KEY` avec les valeurs de `/etc/matching-cv-offres/matching.env` sur
   `wise-rag`. Puis redéploiement : elles sont lues au démarrage.
3. Essai : « Rafraîchir » sur une offre publiée depuis plus de 20 minutes ; aucun message sur le moteur ne doit s'afficher.
   Journaux de l'application : « [moteur de matching] ».

Chaque clé active un sens : `MATCHING_API_KEY` seule, les CV d'une offre ; `MATCHING_API_OFFRES_KEY` seule, les offres d'un
nouveau candidat. **Retour arrière** : vider `MATCHING_API_URL` et redéployer.
