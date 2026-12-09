#!/usr/bin/env bash
# Déploiement sans coupure de MyBestConsultant sur le VPS (ADR 0027, docs/deploiement-vps.md).
# Installé sur le serveur en /usr/local/bin/mbc-deploy ; tourne sous l'utilisateur deploy.
#
# Appelé par GitHub Actions par SSH, avec une clé limitée à cette commande :
#   docker save mybestconsultant:<commit> mybestconsultant-web:<commit> | gzip | ssh deploy@<vps> deploy <commit>
# À la main sur le serveur :
#   sudo -u deploy mbc-deploy status             version en ligne, conteneurs, images
#   sudo -u deploy mbc-deploy rollback <commit>  remet une version dont l'image est encore sur le serveur
#   sudo -u deploy mbc-deploy proxy              applique un changement de deploy/compose.proxy.yml (version de Caddy…)
#   sudo -u deploy mbc-deploy search             démarre ou met à jour l'index de recherche (deploy/compose.search.yml)
#
# Une version = deux images du même commit (ADR 0068) : mybestconsultant (app, app.mybestconsultant.fr) et
# mybestconsultant-web (site public, www), deux conteneurs de la même couleur (deploy/compose.app.yml).
# Déroulé : images chargées → fichiers deploy/ du même commit (git) → nouvelle couleur (bleue / verte) démarrée et en
# bonne santé → Caddy passe dessus (les deux sites d'un coup) → l'ancienne couleur finit ses requêtes et ses tâches,
# puis s'arrête. Une erreur avant le passage de Caddy laisse l'ancienne version en ligne, fichiers compris.
set -euo pipefail

ROOT=${MBC_ROOT:-/opt/mybestconsultant}
REPO=$ROOT/repo
STATE=$ROOT/state
LOG=$STATE/dernier-deploiement.log
NETWORK=mbc
# Images gardées sur le serveur pour un retour arrière sans GitHub (par application).
KEEP_IMAGES=5
# Dépôts des deux images d'une version : app, puis le site public.
REPOSITORIES=(mybestconsultant mybestconsultant-web)
# Au moins stop_grace_period de compose.app.yml.
STOP_TIMEOUT=330

log() { printf '[mbc-deploy] %s\n' "$*" >&2; }
die() { log "ÉCHEC : $*"; exit 1; }

# `sudo -u deploy mbc-deploy …` garde le dossier courant de l'administrateur (son dossier personnel), où deploy n'a
# pas le droit d'entrer : docker compose échoue alors (« stat .: permission denied »). Toujours partir d'ici.
cd "$ROOT" || die "dossier $ROOT introuvable ou inaccessible pour $(id -un)"

app_compose() { # couleur commit arguments…
  APP_COLOR=$1 IMAGE_TAG=$2 docker compose -p "mbc-app-$1" -f "$REPO/deploy/compose.app.yml" "${@:3}"
}
proxy_compose() {
  docker compose -p mbc-proxy -f "$REPO/deploy/compose.proxy.yml" "$@"
}
# Index de recherche des CV (Meilisearch, ADR 0044) : facultatif, démarré seulement par « search ».
search_compose() {
  docker compose -p mbc-search -f "$REPO/deploy/compose.search.yml" "$@"
}
reload_caddy() {
  docker exec mbc-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
}

show_status() {
  if [[ -f $STATE/active-color ]]; then
    log "en ligne : version $(<"$STATE/active-color"), commit $(<"$STATE/active-commit")"
  else
    log "aucune version déployée"
  fi
  docker ps --all --filter 'name=^mbc-' --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
  log "images présentes (retour arrière possible vers un commit qui a les deux) :"
  for repository in "${REPOSITORIES[@]}"; do
    docker image ls "$repository" --format "  {{.Repository}}:{{.Tag}}  {{.CreatedSince}}"
  done
  log "journal du dernier déploiement : $LOG"
}

# Par SSH, la commande demandée arrive dans SSH_ORIGINAL_COMMAND (clé limitée par command= dans authorized_keys).
read -r -a args <<< "${SSH_ORIGINAL_COMMAND:-$*}"
action=${args[0]:-}
commit=${args[1]:-}
case $action in
  status)
    show_status
    exit 0
    ;;
  proxy | search)
    [[ ${#args[@]} -eq 1 ]] || die "usage : $action"
    ;;
  deploy | rollback)
    [[ ${#args[@]} -eq 2 && $commit =~ ^[0-9a-f]{40}$ ]] || die "usage : $action <commit complet de 40 caractères>"
    ;;
  *)
    die "usage : deploy <commit> | rollback <commit> | proxy | search | status"
    ;;
esac

mkdir -p "$STATE"
# Caddy lit upstream-app.caddy et upstream-web.caddy dans ce dossier en root, mais sans aucun privilège (cap_drop) : sans droit de lecture pour
# tous, il ne le voit pas (« File to import not found ») et redémarre en boucle. Rien de secret ici.
chmod 755 "$STATE"
exec 9> "$STATE/deploy.lock"
flock -n 9 || die "un autre déploiement est en cours"

# Si la connexion SSH tombe (workflow annulé, réseau), le déploiement va quand même au bout au lieu de s'arrêter au
# milieu de la bascule : signaux de fin de session ignorés, sortie recopiée dans $LOG par tee, qui continue
# d'écrire le fichier quand la connexion est fermée (-p).
trap '' HUP PIPE
exec > >(tee -p "$LOG" >&2) 2>&1

# Réseaux de Caddy (compose.proxy.yml), créés s'ils manquent (serveur neuf ou reconstruit), avant tout démarrage de
# Caddy, « proxy » compris : « mbc » pour l'application ; « wise-site » et « cotation-demo », internes (ni Internet ni
# l'application), pour le site Wise Associates (dépôt TNP-Clone) et la démo Cotation (dépôt
# MagaVis/POC_AFD_COTATION_DEMO), dont les scripts de déploiement refusent un réseau non interne.
docker network inspect "$NETWORK" > /dev/null 2>&1 || docker network create "$NETWORK" > /dev/null
docker network inspect wise-site > /dev/null 2>&1 || docker network create --internal wise-site > /dev/null
docker network inspect cotation-demo > /dev/null 2>&1 || docker network create --internal cotation-demo > /dev/null

if [[ $action == proxy ]]; then
  # Recréer Caddy coupe le site quelques secondes : jamais pendant un déploiement, seulement par cette commande.
  caddy_image=$(proxy_compose config --images)
  log "vérification du Caddyfile avec $caddy_image"
  docker run --rm -v "$REPO/deploy/caddy:/etc/caddy:ro" -v "$STATE:/mbc-state:ro" "$caddy_image" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || die "Caddyfile refusé ; Caddy n'est pas modifié"
  log "remplacement de Caddy selon deploy/compose.proxy.yml (coupure de quelques secondes)"
  proxy_compose up --detach --wait --wait-timeout 60 || die "Caddy ne démarre pas : docker logs mbc-caddy"
  log "terminé"
  exit 0
fi

if [[ $action == search ]]; then
  # Fichiers du commit en ligne (comme « proxy ») ; la clé maîtresse reste hors du dépôt, dans search.env (root:deploy, 640).
  [[ -r ${MBC_SEARCH_ENV_FILE:-/etc/mybestconsultant/search.env} ]] || die "fichier search.env absent ou illisible (guide, « Index de recherche »)"
  log "démarrage ou mise à jour de l'index de recherche selon deploy/compose.search.yml"
  search_compose up --detach --wait --wait-timeout 120 || die "l'index de recherche ne démarre pas : docker logs mbc-search"
  log "terminé"
  exit 0
fi

# Le commit annoncé doit être dans prod (vérifié avant de lire l'image). Le contenu de l'image, lui, n'est pas
# vérifiable ici : la clé SSH de GitHub Actions vaut un accès à la production (ADR 0027).
git -C "$REPO" fetch --quiet origin prod || die "lecture de GitHub impossible (clé de déploiement du dépôt ?)"
git -C "$REPO" merge-base --is-ancestor "$commit" origin/prod || die "le commit $commit n'est pas dans la branche prod"

images=()
for repository in "${REPOSITORIES[@]}"; do images+=("$repository:$commit"); done
if [[ $action == deploy ]]; then
  log "chargement des images ${images[*]}"
  loaded=$(gunzip | docker load)
  # Le flux ne doit contenir que les deux images annoncées : une autre étiquette (une version gardée pour un retour
  # arrière) aurait été remplacée ; le déploiement s'arrête pour qu'on le voie. Caddy est désigné par son empreinte.
  expected=$(printf 'Loaded image: %s\n' "${images[@]}" | sort)
  [[ $(sort <<< "$loaded") == "$expected" ]] || die "flux inattendu, autre chose que les images ${images[*]} : ${loaded//$'\n'/ ; }"
fi
for image in "${images[@]}"; do
  if ! docker image inspect "$image" > /dev/null 2>&1; then
    # Un commit d'avant la séparation (ADR 0068) n'a pas d'image du site public : ce script ne sait pas y revenir
    # (une seule application, une seule entrée dans Caddy). Procédure : guide, « Revenir avant la séparation ».
    die "image $image absente du serveur"
  fi
done

active=""
previous_commit=""
if [[ -f $STATE/active-color ]]; then
  active=$(<"$STATE/active-color")
  previous_commit=$(<"$STATE/active-commit")
fi
if [[ $active == blue ]]; then next=green; else next=blue; fi
if [[ -n $active ]]; then unchanged="la version précédente reste en ligne"; else unchanged="aucune version n'était en ligne"; fi

# Fichiers de déploiement (compose, Caddyfile, crontab) du commit déployé : la configuration suit le code.
log "fichiers de déploiement du commit $commit"
git -C "$REPO" checkout --quiet --detach "$commit"
if ! cmp -s "${BASH_SOURCE[0]}" "$REPO/deploy/mbc-deploy.sh"; then
  log "ATTENTION : deploy/mbc-deploy.sh diffère de la copie installée ; réinstallez-la (guide, « Mettre à jour mbc-deploy »)"
fi

restore_files() {
  if [[ -n $previous_commit ]]; then git -C "$REPO" checkout --quiet --detach "$previous_commit"; fi
}
remove_next() {
  app_compose "$next" "$commit" down || log "la version $next n'a pas pu être retirée : docker rm -f mbc-app-$next"
}

log "démarrage de la version $next"
if ! app_compose "$next" "$commit" up --detach --wait --wait-timeout 180; then
  for container in "mbc-app-$next" "mbc-web-$next"; do
    log "journaux de $container :"
    docker logs --tail 80 "$container" || log "(journaux illisibles)"
  done
  remove_next
  restore_files
  die "la version $next ne démarre pas ; $unchanged"
fi

switch_proxy() {
  local running
  running=$(docker container inspect --format '{{.State.Running}}' mbc-caddy 2> /dev/null || echo false)
  # --no-recreate : un Caddy recréé partirait sur la nouvelle couleur avant toute vérification (voir « proxy »).
  # Caddy absent ou arrêté (premier déploiement) : il lit la couleur en démarrant et doit répondre.
  proxy_compose up --detach --no-recreate --wait --wait-timeout 60 || return 1
  if [[ $running == true ]]; then reload_caddy || return 1; fi
}

log "passage de Caddy sur la version $next (app. et www)"
# Une entrée par site (deploy/caddy/Caddyfile) : app. vers mbc-app-<couleur>, www vers mbc-web-<couleur>. Gardées pour
# revenir en arrière si Caddy refuse la nouvelle configuration.
declare -A upstream_backup=()
for site in app web; do
  if [[ -f $STATE/upstream-$site.caddy ]]; then upstream_backup[$site]=$(<"$STATE/upstream-$site.caddy"); fi
  printf 'reverse_proxy mbc-%s-%s:3000\n' "$site" "$next" > "$STATE/upstream-$site.caddy.new"
  mv "$STATE/upstream-$site.caddy.new" "$STATE/upstream-$site.caddy"
done
if ! switch_proxy; then
  # Caddy, jamais recréé ici, garde sa configuration précédente quand un rechargement échoue.
  for site in app web; do
    if [[ -n ${upstream_backup[$site]:-} ]]; then printf '%s\n' "${upstream_backup[$site]}" > "$STATE/upstream-$site.caddy"; fi
  done
  remove_next
  restore_files
  die "Caddy refuse la nouvelle configuration ou ne démarre pas (message ci-dessus) ; $unchanged"
fi
# Entrée unique d'avant la séparation (ADR 0068), que le Caddyfile ne lit plus.
rm -f "$STATE/upstream.caddy"

# Commit d'abord : un arrêt brutal entre les deux écritures laisse la couleur d'avant, que Caddy ne sert plus.
printf '%s\n' "$commit" > "$STATE/active-commit"
printf '%s\n' "$next" > "$STATE/active-color"
log "version $next en ligne (commit $commit)"
crontab "$REPO/deploy/crontab" || log "ATTENTION : tâches planifiées non installées (cron absent ?), voir le guide 3.2"

wanted_proxy=$(proxy_compose config --hash caddy)
running_proxy=$(docker container inspect --format '{{index .Config.Labels "com.docker.compose.config-hash"}}' mbc-caddy)
if [[ $wanted_proxy != "caddy $running_proxy" ]]; then
  log "ATTENTION : deploy/compose.proxy.yml a changé ; pour l'appliquer : sudo -u deploy mbc-deploy proxy"
fi
# Index de recherche installé (facultatif) dont la configuration a changé : jamais appliqué pendant un déploiement.
if running_search=$(docker container inspect --format '{{index .Config.Labels "com.docker.compose.config-hash"}}' mbc-search 2> /dev/null); then
  if [[ $(search_compose config --hash meilisearch) != "meilisearch $running_search" ]]; then
    log "ATTENTION : deploy/compose.search.yml a changé ; pour l'appliquer : sudo -u deploy mbc-deploy search"
  fi
fi

if [[ -n $active ]]; then
  log "arrêt de la version $active : requêtes et tâches en cours terminées d'abord (${STOP_TIMEOUT} s au plus)"
  # mbc-web-<couleur> n'existe pas pour une version d'avant la séparation (ADR 0068).
  for container in "mbc-app-$active" "mbc-web-$active"; do
    if docker container inspect "$container" > /dev/null 2>&1; then
      docker stop --time "$STOP_TIMEOUT" "$container" > /dev/null
      docker rm "$container" > /dev/null
    fi
  done
fi

# docker image ls liste les plus récentes d'abord.
for repository in "${REPOSITORIES[@]}"; do
  docker image ls "$repository" --format '{{.Tag}}' | tail -n "+$((KEEP_IMAGES + 1))" | while read -r tag; do
    if [[ $tag != "$commit" ]]; then
      docker image rm "$repository:$tag" > /dev/null || log "image $repository:$tag non supprimée"
    fi
  done
done
# Image remplacée par un nouveau build du même commit (redéploiement) : sans étiquette, sinon jamais supprimée.
docker image prune --force > /dev/null || log "images sans étiquette non supprimées"
log "terminé"
