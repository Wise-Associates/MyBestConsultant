#!/usr/bin/env bash
# Sauvegarde du serveur Appwrite auto-hébergé (ADR 0081, guide : docs/sauvegarde-appwrite.md).
# À lancer SUR LE SERVEUR APPWRITE (pas le VPS de l'application), en root, par /etc/cron.d/appwrite-backup.
# Sauvegarde tout le serveur, donc tous ses projets (production et DEV) : base MariaDB (comptes, collections,
# documents, réglages), fichiers des buckets et des fonctions (volumes Docker), .env et docker-compose.yml d'Appwrite
# (le .env porte _APP_OPENSSL_KEY_V1 : sans lui, les fichiers enregistrés sont illisibles).
# Une seule sauvegarde gardée (choix de l'utilisateur du 2026-12-17) : la précédente n'est supprimée qu'une fois la
# nouvelle écrite et vérifiée.
# Résultats dans le journal du système : journalctl -t appwrite-backup
set -euo pipefail

APPWRITE_DIR=${APPWRITE_DIR:-/root/appwrite}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/appwrite}
PASSPHRASE_FILE=${BACKUP_PASSPHRASE_FILE:-/etc/appwrite-backup/passphrase}
# Copie hors du serveur, facultative : cible rsync « utilisateur@hôte:dossier » (Storage Box Hetzner, autre serveur).
REMOTE=${BACKUP_REMOTE:-}
REMOTE_SSH=${BACKUP_REMOTE_SSH:-ssh}
# Adresse appelée après une sauvegarde réussie (healthchecks.io ou équivalent), facultative : sans appel, la sonde
# prévient l'équipe.
PING_URL=${BACKUP_PING_URL:-}
# Volumes recréés par Appwrite au démarrage : inutiles à sauvegarder. MariaDB est sauvegardée par un dump cohérent.
SKIPPED_VOLUMES=(appwrite-mariadb appwrite-redis appwrite-cache)
# Image utilisée pour lire les volumes en lecture seule.
TAR_IMAGE=alpine:3.20

log() { logger --stderr --tag appwrite-backup -- "$*"; }
fail() {
  log "ÉCHEC : $*"
  exit 1
}

umask 077
compose_file=$APPWRITE_DIR/docker-compose.yml
[[ -r $compose_file && -r $APPWRITE_DIR/.env ]] || fail "$APPWRITE_DIR/docker-compose.yml ou .env illisible (APPWRITE_DIR ?)"
[[ -r $PASSPHRASE_FILE ]] || fail "phrase de chiffrement $PASSPHRASE_FILE illisible"
[[ $(stat -c %a "$PASSPHRASE_FILE") == 600 || $(stat -c %a "$PASSPHRASE_FILE") == 400 ]] ||
  fail "$PASSPHRASE_FILE doit être en 600 (chmod 600)"
command -v gpg >/dev/null || fail "gpg absent (apt install gnupg)"
if [[ -n $REMOTE ]]; then command -v rsync >/dev/null || fail "rsync absent (apt install rsync)"; fi

mkdir -p "$BACKUP_DIR/current"
# Une seule sauvegarde à la fois (une sauvegarde lancée à la main pendant celle de la nuit).
exec 9>"$BACKUP_DIR/.lock"
flock --nonblock 9 || fail "une sauvegarde est déjà en cours"

start=$SECONDS
stamp=$(date -u +%Y%m%dT%H%M%SZ)
work=$(mktemp -d "$BACKUP_DIR/.work-XXXXXX")
partial=$BACKUP_DIR/current/appwrite-$stamp.tar.gpg.partial
trap 'rm -rf "$work" "$partial"' EXIT

dc() { docker compose -f "$compose_file" --project-directory "$APPWRITE_DIR" "$@"; }

mariadb_container=$(dc ps -q mariadb)
[[ -n $mariadb_container ]] || fail "conteneur mariadb d'Appwrite arrêté"
project=$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$mariadb_container")

# 1. Base : dump cohérent sans arrêter Appwrite (--single-transaction). Mot de passe lu dans le conteneur, jamais
# écrit dans la ligne de commande du serveur. Fait avant les fichiers : un fichier envoyé pendant la sauvegarde est
# au pire présent sans son document, jamais l'inverse.
# shellcheck disable=SC2016 # variables développées dans le conteneur, pas ici
dc exec -T mariadb sh -c '
  dump=$(command -v mariadb-dump || command -v mysqldump)
  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec "$dump" -uroot --all-databases --single-transaction --quick \
    --routines --events --triggers --hex-blob' | gzip >"$work/mariadb.sql.gz" ||
  fail "dump de MariaDB impossible"
# mysqldump termine son fichier par « -- Dump completed » : absent = dump coupé.
zcat "$work/mariadb.sql.gz" | tail -n 1 | grep -q '^-- Dump completed' || fail "dump de MariaDB incomplet"

# 2. Fichiers : chaque volume du projet Docker d'Appwrite, lu en lecture seule.
mkdir "$work/volumes"
mapfile -t volumes < <(docker volume ls -q --filter "label=com.docker.compose.project=$project")
[[ ${#volumes[@]} -gt 0 ]] || fail "aucun volume trouvé pour le projet Docker « $project »"
saved=0
for volume in "${volumes[@]}"; do
  name=${volume#"${project}_"}
  [[ " ${SKIPPED_VOLUMES[*]} " == *" $name "* ]] && continue
  docker run --rm --network none -v "$volume:/data:ro" "$TAR_IMAGE" tar -C /data -czf - . >"$work/volumes/$name.tar.gz" ||
    fail "lecture du volume $volume impossible"
  saved=$((saved + 1))
done
[[ -s $work/volumes/appwrite-uploads.tar.gz ]] || fail "volume appwrite-uploads (fichiers des buckets) introuvable"

# 3. Configuration du serveur (clé de chiffrement des fichiers, mots de passe de la base).
cp "$APPWRITE_DIR/.env" "$APPWRITE_DIR/docker-compose.yml" "$work/"
# Version d'Appwrite : la restauration se fait avec la même image.
appwrite_container=$(dc ps -q appwrite)
image=$(docker inspect --format '{{ .Config.Image }}' "$appwrite_container" 2>/dev/null || echo inconnue)
printf 'date=%s\nprojet_docker=%s\nimage=%s\n' "$stamp" "$project" "$image" >"$work/INFO"

# 4. Archive chiffrée (AES-256, phrase du fichier), écrite à côté puis renommée : jamais une archive à moitié écrite.
tar -C "$work" -cf - . | gpg --batch --yes --quiet --symmetric --cipher-algo AES256 \
  --passphrase-file "$PASSPHRASE_FILE" --output "$partial" || fail "chiffrement de l'archive impossible"
# Vérification : l'archive se déchiffre et se relit en entier.
gpg --batch --quiet --decrypt --passphrase-file "$PASSPHRASE_FILE" "$partial" | tar -tf - >/dev/null ||
  fail "archive écrite mais illisible"
final=${partial%.partial}
mv "$partial" "$final"

# 5. Une seule sauvegarde gardée : les précédentes partent maintenant que la nouvelle est vérifiée.
find "$BACKUP_DIR/current" -maxdepth 1 -type f -name 'appwrite-*.tar.gpg' ! -path "$final" -delete
size=$(du -h "$final" | cut -f1)

# 6. Copie hors du serveur : le dossier distant reçoit la nouvelle archive, puis l'ancienne y est supprimée
# (--delete-after : jamais de moment sans sauvegarde). Seules les archives sont envoyées.
if [[ -n $REMOTE ]]; then
  rsync --archive --partial --delete-after --timeout=600 -e "$REMOTE_SSH" \
    --include='appwrite-*.tar.gpg' --exclude='*' "$BACKUP_DIR/current/" "$REMOTE/" ||
    fail "archive $final gardée sur le serveur, mais copie vers $REMOTE impossible"
fi

log "sauvegarde réussie : $(basename "$final"), $size, $saved volumes, $((SECONDS - start)) s${REMOTE:+, copiée hors du serveur}"
if [[ -n $PING_URL ]]; then
  curl --silent --show-error --max-time 15 --retry 3 --output /dev/null "$PING_URL" ||
    log "sauvegarde réussie mais sonde $PING_URL injoignable"
fi
