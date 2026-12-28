# 0088 — Assistant IA : discussions enregistrées, groupes et recherche

- Statut : accepté
- Date : 2026-12-28
- Complète les ADR 0007 (conservation de 30 jours) et 0086 (réponses de l'API)

## Contexte

Demandes de l'utilisateur du 2026-12-28 : « i want to be able to save discussion, use wide windows, consult ancient
discussions », puis « I want to be able to group discussions, and see later on some search ». Jusque-là, la fenêtre ne
rouvrait que la dernière discussion, sur 380 px de large, et tout était supprimé après 30 jours.

La discussion d'un recruteur peut citer des CV de candidats, et la suppression du compte d'un candidat ne l'atteint pas
(ADR 0086) : jusqu'ici, la limite de 30 jours bornait ce risque.

## Décision

1. **Durées** (choix de l'utilisateur) : une discussion ordinaire reste supprimée après 30 jours. Dans une discussion
   enregistrée, **chaque message est supprimé 12 mois après son envoi** (`ASSISTANT_SAVED_RETENTION_MONTHS`). Écarté :
   « tant que l'utilisateur ne la supprime pas » (choix fait pour MBC Search, ADR 0041), sans date de fin pour des données
   de candidats. La suppression du compte efface tout, enregistrées comprises. Les deux durées sont annoncées dans la fenêtre
   et dans le contenu d'aide.
2. **Un groupe enregistre** : une discussion rangée dans un groupe est toujours enregistrée, sinon elle en disparaîtrait au
   bout de 30 jours. Un seul groupe par discussion. Un groupe est créé avec sa première discussion et disparaît avec la
   dernière ; le supprimer garde ses discussions, enregistrées et sans groupe. Groupes et discussions sont personnels.
   Limites : 100 discussions enregistrées, 20 groupes (comptées avant l'écriture : des demandes simultanées peuvent les
   dépasser un peu, sans conséquence, le volume restant borné par le quota de messages).
3. **Deux attributs facultatifs sur chaque échange** (`assistant_turns`, 7/16 : `savedAt`, `groupName`) plutôt qu'une
   collection des discussions : la purge et la suppression avec le compte restent une requête sur une seule collection, et une
   discussion ne peut pas perdre sa fiche. En contrepartie, ranger une discussion écrit tous ses échanges, un par un (pas
   d'écriture groupée dans `node-appwrite` 15).
4. **Rangement interrompu** : le dernier échange est écrit en dernier et c'est lui qui donne l'état affiché. Une panne au
   milieu montre l'ancien état avec une erreur, et recommencer termine le travail. Sans nouvel essai, les échanges déjà écrits
   gardent leur nouveau rangement : après un enregistrement interrompu, les plus anciens restent 12 mois, et la discussion
   réapparaît comme enregistrée quand les autres ont été supprimés à 30 jours. Limite acceptée. Les échanges sont relus
   après écriture : une réponse arrivée pendant le rangement est rangée aussi. Un nouvel échange prend le rangement de sa
   discussion, relu après son écriture ; une discussion supprimée pendant la réponse ne réapparaît pas (la réponse est
   affichée, marquée non enregistrée). « Enregistrer » n'envoie pas de groupe : une fenêtre qui n'est pas à jour ne retire
   pas la discussion du sien.
5. **Recherche faite par le serveur du site, pas par la base** : tous les échanges de l'utilisateur sont lus page par page et
   comparés sans tenir compte des accents ni de la casse. Elle porte sur ce qui est affiché (ni adresse de lien, ni marque de
   gras), et tous les mots doivent figurer dans la discussion. Volume borné par le quota (30 messages par jour) et par les
   durées ci-dessus ; 20 recherches et 30 changements (enregistrer, ranger, supprimer) par minute et par utilisateur. Un texte
   est mis sous une seule forme Unicode à l'enregistrement, après le contrôle de sa longueur : le faire sur un texte démesuré,
   ou à chaque recherche, permettrait à un compte de bloquer le serveur.
6. **Fenêtre agrandie** : 1 000 px au plus, avec la liste à gauche à partir de 800 px d'écran ; choix gardé dans le navigateur.
   En dessous, et sur téléphone, « Mes discussions » prend la place de la discussion.
7. **Exemples d'affinage** : `collect-assistant.ts` ne lit que les 30 derniers jours. Une discussion est gardée 12 mois pour son
   auteur, pas pour l'affinage d'un modèle.

## Conséquences

- **DEV d'abord** : `npm run assistant:setup -- .env.dev`, puis `--apply`, avant de pousser sur `pre-dev`. Y enregistrer une
  discussion, puis appeler `/api/cron/assistant-purge` : HTTP 200, et la discussion est toujours là. La purge contient le
  premier `Query.isNull` du projet sur une date, testé jusqu'ici avec une base fictive seulement. Puis `schema:pull` et
  relecture du diff (AGENTS.md).
- **Mise en production, dans cet ordre, par un humain** :
  1. Vérifier que Vercel Cron est désactivé et que les anciens déploiements de production y sont supprimés
     (`docs/deploiement-vps.md`, parties 6 et 7) : leur purge ne connaît pas `savedAt` et supprimerait chaque nuit les messages
     enregistrés de plus de 30 jours.
  2. Sauvegarde, puis `npm run assistant:setup -- .env --prod` (deux lignes « + attribut », 7/16), puis `--prod --apply` jusqu'à
     « Terminé. ».
  3. **Seulement ensuite**, le déploiement. Sans les attributs, l'envoi et la reprise d'une discussion marchent, mais la liste et
     l'enregistrement affichent une erreur, et **la purge quotidienne échoue** (« Attribute not found in schema: savedAt ») :
     rien n'est perdu, mais les 30 jours ne sont plus tenus.
  4. Le lendemain, `journalctl -t mbc-cron` montre `assistant-purge : HTTP 200`.
- **Retour à une version d'avant cet ADR** : sa purge (3 h 30 UTC) supprime tous les messages de plus de 30 jours, enregistrés
  compris, et la sauvegarde de la nuit suivante remplace celle qui les contenait. `mbc-deploy rollback` réinstalle la crontab :
  la suspendre avant ne sert à rien. Donc, **après** le retour et avant 3 h 30 UTC, commenter la ligne `assistant-purge` avec
  `sudo -u deploy crontab -e`, vérifier avec `sudo -u deploy crontab -l`, et recommencer après chaque commande `mbc-deploy`.
  Une fois la nouvelle version remise en ligne (elle réinstalle la ligne), lancer cette tâche une fois à la main : elle porte
  aussi les 30 jours et le journal de consommation de l'IA. Garder les attributs : les supprimer effacerait les enregistrements.
  Une discussion enregistrée continuée pendant le retour apparaît ensuite comme non enregistrée (l'ancien code n'écrit pas
  `savedAt`) : l'enregistrer de nouveau suffit.
- **Politique de confidentialité** : ajouter les 12 mois des discussions enregistrées (responsable du traitement).
- **Aide du dépôt `mbc-assistant`** : elle annonce 30 jours et « Nouvelle conversation » ; à mettre à jour avec ce déploiement,
  sinon l'assistant décrit l'ancienne fenêtre.
- Une ancienne réponse reste telle qu'elle était : un CV ou une offre supprimé depuis a encore son lien, que la page visée
  refuse. Reposer la question donne des résultats à jour.
- Une discussion de plus de 100 échanges n'affiche que les 100 derniers, en le disant ; la recherche les lit tous.
