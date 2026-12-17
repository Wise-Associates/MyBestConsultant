# 0081 — Sauvegarde du serveur Appwrite

Date : 2026-12-17 — Statut : acceptée

## Contexte

Le serveur Appwrite auto-hébergé (1.7.4, son propre serveur) portait toutes les données de MyBestConsultant sans
aucune sauvegarde : le guide du VPS renvoyait à « celles de son serveur », qui n'existaient pas. Les sauvegardes
planifiées d'Appwrite sont réservées à Appwrite Cloud.

## Décision

- Une tâche planifiée **sur le serveur Appwrite** (`deploy/appwrite-backup/`, guide `docs/sauvegarde-appwrite.md`),
  chaque nuit : dump cohérent de MariaDB sans arrêt, volumes d'Appwrite (fichiers des buckets…), `.env` et
  `docker-compose.yml`, dans une archive chiffrée (GnuPG, AES-256), relue avant de remplacer la précédente, copiée par
  rsync vers une destination hors du serveur si elle est configurée, sonde appelée après chaque réussite.
- **Une seule sauvegarde gardée** (choix de l'utilisateur : peu de stockage). Une erreur remarquée après la sauvegarde
  suivante n'est plus réparable ; voir « Garder plus d'une sauvegarde » du guide.

## Options écartées

- **GitHub Actions** (export par l'API d'Appwrite) : pas d'accès à la base (restauration incomplète, mots de passe et
  réglages des projets perdus, temps de restauration long), CV et données personnelles transitant et stockés chez
  GitHub (États-Unis), artefacts gardés 90 jours au plus.
- **Copie des volumes Docker de MariaDB** : demande d'arrêter Appwrite pour être cohérente.

## Conséquences

- Le script s'installe à la main sur le serveur Appwrite (il n'est pas déployé par `mbc-deploy`).
- La phrase de chiffrement doit être dans le gestionnaire de mots de passe de l'équipe, et la restauration testée une
  fois.
