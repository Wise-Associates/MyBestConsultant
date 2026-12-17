# Sauvegarde du serveur Appwrite

Appwrite (auto-hébergé, version 1.7.4, `appwrite.mybestconsultant.fr`) tourne sur **son propre serveur**, pas sur le
VPS de l'application. Les sauvegardes automatiques d'Appwrite n'existent que sur Appwrite Cloud : sur un serveur à soi,
il faut les faire soi-même. Décision : [ADR 0081](adr/0081-sauvegarde-du-serveur-appwrite.md).

Fichiers : `deploy/appwrite-backup/appwrite-backup.sh` (le script) et `deploy/appwrite-backup/appwrite-backup.cron`
(la tâche planifiée). Ils ne sont pas installés par `mbc-deploy` : ils se copient à la main sur le serveur Appwrite.

## Ce qui est sauvegardé

Tout le serveur, donc **tous ses projets** (production `bestconsult` et DEV `bestconsultant-dev`) :

- la base MariaDB entière (comptes et mots de passe chiffrés, sessions, collections, documents, réglages des projets,
  clés d'API), par un dump cohérent fait **sans arrêter Appwrite** ;
- les volumes Docker d'Appwrite (fichiers des buckets : CV, enregistrements, logos… ; fonctions, certificats,
  configuration), sauf MariaDB (déjà dans le dump), Redis et le cache (recréés au démarrage) ;
- le `.env` et le `docker-compose.yml` d'Appwrite. **Le `.env` contient `_APP_OPENSSL_KEY_V1` : sans lui, les fichiers
  sauvegardés sont illisibles.**

Le tout dans une seule archive chiffrée (GnuPG, AES-256) : `appwrite-<date UTC>.tar.gpg`.

**Une seule sauvegarde est gardée** (choix du 2026-12-17) : chaque nuit, la nouvelle remplace la précédente, qui n'est
supprimée qu'une fois la nouvelle écrite et relue. Conséquence : une donnée supprimée par erreur et remarquée plus d'un
jour après n'est plus récupérable. Pour garder davantage, voir « Garder plus d'une sauvegarde ».

## Installation (sur le serveur Appwrite, en root)

1. Prérequis : `apt install gnupg rsync` (rsync seulement pour la copie hors du serveur). Docker et le dossier
   d'Appwrite (`docker-compose.yml` et `.env`, souvent `/root/appwrite`) sont déjà là.
2. Script :
   ```bash
   install -m 700 -o root -g root appwrite-backup.sh /usr/local/sbin/appwrite-backup.sh
   ```
3. Phrase de chiffrement (longue et aléatoire) :
   ```bash
   install -d -m 700 /etc/appwrite-backup
   openssl rand -base64 48 > /etc/appwrite-backup/passphrase && chmod 600 /etc/appwrite-backup/passphrase
   ```
   **Copiez-la dans le gestionnaire de mots de passe de l'équipe** : sans elle, la sauvegarde ne se déchiffre pas, et
   un serveur perdu emporte la copie qui s'y trouve.
4. Réglages, dans `/etc/appwrite-backup/env` (600) ; seules les lignes utiles :
   ```bash
   APPWRITE_DIR=/root/appwrite          # dossier du docker-compose.yml d'Appwrite
   BACKUP_DIR=/var/backups/appwrite     # copie sur le serveur
   BACKUP_REMOTE=u123456@u123456.your-storagebox.de:appwrite   # copie hors du serveur (facultative, conseillée)
   BACKUP_REMOTE_SSH="ssh -p 23 -i /root/.ssh/appwrite-backup"  # clé SSH dédiée (Storage Box : port 23)
   BACKUP_PING_URL=https://hc-ping.com/<identifiant>           # sonde (facultative, conseillée)
   ```
   Sans `BACKUP_REMOTE`, la sauvegarde reste **sur le serveur Appwrite seulement** : elle protège d'une erreur
   (suppression, mauvaise migration), pas de la perte du serveur. La destination distante ne reçoit que l'archive
   chiffrée et n'en garde qu'une, comme le serveur.
5. Premier essai à la main, puis lecture du journal :
   ```bash
   set -a; . /etc/appwrite-backup/env; set +a; /usr/local/sbin/appwrite-backup.sh
   journalctl -t appwrite-backup -n 20
   ```
   Attendu : `sauvegarde réussie : appwrite-….tar.gpg, <taille>, <n> volumes, <durée> s`.
6. Tâche planifiée (chaque nuit à 2 h UTC) :
   ```bash
   install -m 644 -o root -g root appwrite-backup.cron /etc/cron.d/appwrite-backup
   ```
7. Sonde : sur healthchecks.io (ou équivalent), une vérification attendue toutes les 24 h, alerte par e-mail à
   l'équipe. Le script ne l'appelle qu'après une sauvegarde réussie : un échec, un serveur arrêté ou une tâche qui ne
   tourne plus déclenchent l'alerte.

Place disque : prévoir sur le serveur environ deux fois la taille de la base et des fichiers (dossier de travail et
archive) pendant la sauvegarde.

## Ce que fait le script

1. Dump de MariaDB (`--single-transaction` : cohérent sans arrêt), vérifié complet.
2. Archive de chaque volume, lu en lecture seule. Fait après le dump : un fichier envoyé pendant la sauvegarde est au
   pire présent sans son document, jamais l'inverse.
3. Copie du `.env` et du `docker-compose.yml`.
4. Archive chiffrée écrite à côté, relue entièrement, puis renommée ; les anciennes supprimées seulement ensuite.
5. Copie hors du serveur par rsync (`--delete-after` : l'ancienne copie distante part après l'arrivée de la nouvelle).

Tout échec arrête le script avec un message `ÉCHEC : …` dans `journalctl -t appwrite-backup` ; la sauvegarde
précédente reste en place. Deux lancements en même temps : le second s'arrête.

## Restauration

Sur un serveur Appwrite (le même ou un nouveau, **même version d'Appwrite** que la ligne `image=` du fichier `INFO`),
en root :

1. Déchiffrer et extraire :
   ```bash
   mkdir -m 700 /root/restore && cd /root/restore
   gpg --batch --decrypt --passphrase-file /etc/appwrite-backup/passphrase appwrite-<date>.tar.gpg | tar -xf -
   ```
2. Remettre `.env` et `docker-compose.yml` dans le dossier d'Appwrite, puis démarrer seulement MariaDB :
   `docker compose up -d mariadb`.
3. Recharger la base (remplace toutes les données actuelles du serveur) :
   ```bash
   zcat mariadb.sql.gz | docker compose exec -T mariadb sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mariadb -uroot'
   ```
4. Recharger chaque volume (exemple pour les fichiers des buckets ; `docker volume ls` donne le nom exact,
   `<projet>_appwrite-uploads`) :
   ```bash
   docker run --rm -v appwrite_appwrite-uploads:/data -v "$PWD/volumes":/backup:ro alpine:3.20 \
     sh -c 'rm -rf /data/* && tar -C /data -xzf /backup/appwrite-uploads.tar.gz'
   ```
5. `docker compose up -d`, puis vérifier une page du site, une connexion et l'ouverture d'un CV.

Supprimer `/root/restore` ensuite (données personnelles en clair). **Tester une fois cette restauration** sur un
serveur jetable : une sauvegarde jamais restaurée n'est pas une sauvegarde.

## Garder plus d'une sauvegarde

Pour garder les 7 dernières nuits, il suffirait de ne supprimer que les archives au-delà des 7 plus récentes (étape 5
du script) et de garder `--delete-after` côté distant : à décider (RGPD : une donnée supprimée reste alors 7 jours dans
les sauvegardes).
