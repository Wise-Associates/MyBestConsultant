# Production de MyBestConsultant sur un VPS

Guide d'installation et d'exploitation, de la commande du serveur à la vie courante. Décision et raisons :
[ADR 0027](adr/0027-production-sur-vps.md).

Ce guide s'adresse à la personne qui installe et administre le serveur. Les commandes sont à lancer telles quelles ;
les valeurs entre `<…>` sont à remplacer. Comptez une demi-journée pour l'installation, puis une heure pour la bascule.

## Sommaire

1. [Vue d'ensemble](#1-vue-densemble)
2. [Le serveur](#2-le-serveur)
3. [Préparer le serveur](#3-préparer-le-serveur-une-fois)
4. [Configurer GitHub](#4-configurer-github-une-fois)
5. [Premier déploiement](#5-premier-déploiement-avant-le-dns)
6. [Bascule du DNS](#6-bascule-du-dns)
7. [Quitter Vercel pour la production](#7-quitter-vercel-pour-la-production)
8. [Travail au quotidien](#8-travail-au-quotidien)
9. [Exploitation](#9-exploitation)
10. [Dépannage](#10-dépannage)
11. [Mise en ligne de la séparation www / app](#11-mise-en-ligne-de-la-séparation-www--app-adr-0068)
12. [Mise en ligne du paiement et de la facturation](#12-mise-en-ligne-du-paiement-et-de-la-facturation-adr-0092)

## 1. Vue d'ensemble

```
Internet ──► Caddy (ports 80 et 443, HTTPS)
               ├─ www.mybestconsultant.fr ──► mbc-web-<couleur> (site public, apps/web, port 3000 interne)
               └─ app.mybestconsultant.fr ──► mbc-app-<couleur> (espaces, admin, API, apps/app, port 3000 interne)
                                                       │
                                                       ├─► Appwrite de production (autre serveur, inchangé)
                                                       └─► IA, Stripe, Make, boîtes IMAP des organisations
```

Depuis la séparation (ADR 0068, mise en ligne : partie 11), une version est faite de deux conteneurs de la même
couleur, construits du même commit et basculés ensemble.

- **Une seule version en ligne**, « bleue » ou « verte ». Un déploiement démarre l'autre couleur, attend qu'elle
  réponde, fait passer Caddy dessus, puis arrête l'ancienne quand ses requêtes et ses tâches de fond sont finies.
  Le site ne s'interrompt pas.
- **Rien n'est construit sur le serveur.** GitHub Actions vérifie le code (types, tests), construit l'image Docker et
  l'envoie au serveur par SSH.
- **Le serveur ne garde aucune donnée** : tout est dans Appwrite. Il ne contient que des fichiers reproductibles depuis
  le dépôt, et les secrets (`app.env`).
- **Mise en production à la main** ([ADR 0025](adr/0025-mise-en-production-manuelle.md)) : les pull requests vont
  vers `main` (« Rebase and merge »), et une fusion ne déploie rien. GitHub → Actions → « Déployer en production »
  vérifie `main`, place `prod` sur `main` (avance rapide, ou remplacement seulement si rien de `prod` ne manque à
  `main`), puis déploie.
- **Ce qui ne change pas** : les previews Vercel de `pre-dev` / `dev` (projet Appwrite DEV), le serveur Appwrite.

| Dans le dépôt | Rôle |
|---|---|
| `Dockerfile`, `.dockerignore` | Images des deux applications (Next.js en mode `standalone`) : cibles `app` et `web` |
| `deploy/compose.app.yml` | Conteneurs d'une version (une couleur) : `app` et `web`, durcis : lecture seule, sans privilège, sans port publié |
| `deploy/compose.proxy.yml`, `deploy/caddy/Caddyfile` | Caddy : HTTPS, redirection du domaine nu, en-têtes, limites ; sert aussi `wise-associates.fr` (9, « Site Wise Associates ») et `demo.elisiia.com` (9, « Démo Cotation ») |
| `deploy/mbc-deploy.sh` | Déploiement sans coupure, retour arrière, état |
| `deploy/crontab`, `deploy/mbc-cron.sh` | Tâches planifiées (remplacent les `crons` de `vercel.json`) |
| `.github/workflows/deploy-vps.yml` | « Déployer en production », lancé à la main : vérification, image, `prod` placée sur `main`, envoi et bascule |

| Sur le serveur | Contenu |
|---|---|
| `/etc/mybestconsultant/app.env` | Secrets et réglages de production d'app (root, lisible par `deploy`) |
| `/etc/mybestconsultant/web.env` | Réglages du site public, sous-ensemble d'`app.env` (3.9 bis) |
| `/opt/mybestconsultant/repo` | Copie du dépôt (lecture seule), placée sur le commit déployé |
| `/opt/mybestconsultant/state` | Couleur et commit en ligne, cible de Caddy |
| `/usr/local/bin/mbc-deploy` | Copie installée de `deploy/mbc-deploy.sh` |

Le `docker-compose.yml` à la racine du dépôt est un ancien Appwrite local de développement : il ne sert pas ici.

Le serveur héberge aussi la veille (`veille-marches-emplois`, sans Caddy), le site Wise Associates
(`wise-associates.fr`, dépôt TNP-Clone, servi par ce Caddy) et la démo Cotation (`demo.elisiia.com`, dépôt
MagaVis/POC_AFD_COTATION_DEMO, servie par ce Caddy). Chacun a son guide `docs/deploiement-vps.md`, son script de
déploiement et sa clé SSH ; leurs conteneurs ne sont pas sur le réseau `mbc`.

## 2. Le serveur

- **Système** : Ubuntu Server 24.04 LTS.
- **Taille** : 2 vCPU, 6 Go de mémoire au moins (8 Go plus confortables), 40 Go de disque. Pendant une bascule, deux
  versions tournent ensemble ; chacune est limitée à 3 Go (app 2 Go, site public 1 Go : `deploy/compose.app.yml`).
- **Lieu** : dans l'Union européenne (données personnelles : CV, candidatures), de préférence chez le même hébergeur
  et dans la même région que le serveur Appwrite : chaque page fait plusieurs appels à Appwrite.
- **Réseau** : une adresse IPv4 fixe (et IPv6 si possible). Sortie vers Internet ouverte : ports 443 (Appwrite, IA,
  Stripe, Make, GitHub, Docker Hub) et 993 (boîtes IMAP des organisations).
- **Accès** : votre clé SSH personnelle déposée à la création du serveur.

## 3. Préparer le serveur (une fois)

Toutes les commandes de cette partie se lancent sur le serveur.

### 3.1 Compte d'administration et SSH

Connecté en `root` (première connexion) :

```bash
adduser <votre-prenom>                      # mot de passe : celui de sudo
usermod -aG sudo <votre-prenom>
install -d -m 700 -o <votre-prenom> -g <votre-prenom> /home/<votre-prenom>/.ssh
cp /root/.ssh/authorized_keys /home/<votre-prenom>/.ssh/
chown <votre-prenom>: /home/<votre-prenom>/.ssh/authorized_keys
```

Dans un **second terminal**, vérifiez `ssh <votre-prenom>@<ip>` puis `sudo -v`. Seulement ensuite, coupez la
connexion de `root` et les mots de passe :

```bash
# « 00- » : sshd garde la première valeur lue, et certains hébergeurs livrent 50-cloud-init.conf avec
# PasswordAuthentication yes ; un fichier lu après lui serait sans effet.
sudo tee /etc/ssh/sshd_config.d/00-mybestconsultant.conf > /dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication) '
# attendu : les trois lignes à « no »
```

Gardez le premier terminal ouvert jusqu'à ce qu'une nouvelle connexion réussisse.

### 3.2 Système

```bash
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y unattended-upgrades git curl cron
sudo dpkg-reconfigure -plow unattended-upgrades      # répondre Oui : correctifs de sécurité automatiques
sudo timedatectl set-timezone UTC                    # les heures de deploy/crontab sont en UTC
# Mémoire d'appoint : deux versions de l'application tournent pendant une bascule.
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 3.3 Pare-feu

```bash
sudo ufw limit OpenSSH                       # SSH ouvert, mais tentatives répétées ralenties
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
```

Attention : les ports publiés par Docker contournent `ufw`. Seul Caddy publie des ports (80 et 443) ; n'ajoutez jamais
de `ports:` à `deploy/compose.app.yml`.

### 3.4 Docker

Installation depuis le dépôt officiel de Docker (référence : <https://docs.docker.com/engine/install/ubuntu/>) :

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
# Les conteneurs continuent de tourner pendant une mise à jour de Docker.
echo '{ "live-restore": true }' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker
docker compose version                       # v2.24 ou plus récent
```

### 3.5 Utilisateur `deploy` et dossiers

`deploy` lance les conteneurs et les tâches planifiées. Il est dans le groupe `docker`, ce qui revient à être
administrateur du serveur : personne ne s'y connecte avec un mot de passe, et sa seule clé SSH ne peut lancer que
`mbc-deploy` (3.8).

```bash
sudo adduser --disabled-password --gecos "" deploy
sudo usermod -aG docker deploy
sudo install -d -o deploy -g deploy -m 750 /opt/mybestconsultant
# 755 : Caddy, sans privilège dans son conteneur, doit pouvoir y lire la version active (rien de secret).
sudo install -d -o deploy -g deploy -m 755 /opt/mybestconsultant/state
sudo install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
sudo install -d -o root -g deploy -m 750 /etc/mybestconsultant
```

### 3.6 Copie du dépôt

Le serveur lit le dépôt avec sa propre clé, en lecture seule :

```bash
sudo -u deploy ssh-keygen -t ed25519 -N "" -C "vps-mybestconsultant (lecture du depot)" -f /home/deploy/.ssh/github_repo
sudo -u deploy tee /home/deploy/.ssh/config > /dev/null <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_repo
  IdentitiesOnly yes
EOF
sudo cat /home/deploy/.ssh/github_repo.pub
```

Sur GitHub : dépôt `Wise-Associates/MyBestConsultant` → Settings → Deploy keys → Add deploy key, collez la clé
publique, **sans** cocher « Allow write access ». Puis :

```bash
sudo -u deploy ssh -T git@github.com
# Vérifiez l'empreinte affichée avec celles publiées par GitHub
# (https://docs.github.com/fr/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints),
# répondez yes. Réponse attendue : « You've successfully authenticated ».
sudo -u deploy git clone git@github.com:Wise-Associates/MyBestConsultant.git /opt/mybestconsultant/repo
sudo -u deploy git -C /opt/mybestconsultant/repo checkout --quiet --detach origin/prod
```

Le dossier `deploy/` doit exister sur `prod` (ce guide y arrive avec lui). Ne modifiez jamais de fichier dans cette
copie : chaque déploiement la place sur le commit déployé, et une modification locale le ferait échouer.

### 3.7 Script de déploiement

```bash
sudo install -m 755 /opt/mybestconsultant/repo/deploy/mbc-deploy.sh /usr/local/bin/mbc-deploy
sudo -u deploy mbc-deploy status            # attendu : « aucune version déployée »
```

### 3.8 Clé SSH de GitHub Actions

Sur **votre poste** (pas sur le serveur), dans un dossier temporaire :

```bash
ssh-keygen -t ed25519 -N "" -C "github-actions deploiement mybestconsultant" -f mbc-deploy-key
cat mbc-deploy-key.pub
```

Sur le serveur, autorisez cette clé **pour la seule commande `mbc-deploy`** (une ligne, clé publique collée après
le dernier espace) :

```bash
sudo -u deploy tee /home/deploy/.ssh/authorized_keys > /dev/null <<'EOF'
restrict,command="/usr/local/bin/mbc-deploy" ssh-ed25519 AAAA...collez-la-cle... github-actions deploiement mybestconsultant
EOF
sudo chmod 600 /home/deploy/.ssh/authorized_keys
```

Depuis votre poste, vérifiez : `ssh -i mbc-deploy-key deploy@<ip> status` affiche « aucune version déployée », et
`ssh -i mbc-deploy-key deploy@<ip> ls` est refusé (usage). La clé privée `mbc-deploy-key` ira dans GitHub (4.2) :
effacez ensuite les deux fichiers de votre poste. Perdue ou exposée : générez-en une autre et remplacez les deux côtés.

**Cette clé vaut un accès à la production.** Elle ne lance que `mbc-deploy`, mais elle peut lui envoyer n'importe
quelle image, qui démarrerait avec les secrets de `app.env` : le serveur ne peut pas vérifier qu'une image vient bien
du workflow. Elle n'est donc donnée qu'au job de déploiement, lancé depuis la branche `main` (4.1), et ne doit exister
nulle part ailleurs.

Empreinte du serveur pour GitHub, à relever depuis votre poste, **avec l'adresse IP** que vous mettrez dans
`VPS_HOST` (4.2) :

```bash
ssh-keyscan -t ed25519 <ip> 2>/dev/null > mbc-known-hosts
ssh-keygen -lf mbc-known-hosts                         # à comparer avec la ligne suivante, lancée sur le serveur :
# sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

### 3.9 Secrets de production : `app.env`

```bash
sudo install -o root -g deploy -m 640 /dev/null /etc/mybestconsultant/app.env
sudoedit /etc/mybestconsultant/app.env
```

Contenu : **toutes les variables de la portée Production de Vercel** (Settings → Environment Variables), avec les
mêmes valeurs ; leur liste et leur rôle sont dans `.env.example`. Les variables marquées « Sensitive » sur Vercel ne se
relisent pas : reprenez-les à leur source (gestionnaire de mots de passe de l'équipe, console du fournisseur).

Format : une variable par ligne, **chaque valeur entre apostrophes**, `NOM='valeur'`, sans `export`, sur une seule
ligne (un JSON reste sur une ligne). Sans apostrophes, Docker modifie la valeur sans rien dire : tout ce qui suit un
`$` disparaît (`abc$def` devient `abc`), comme un ` #` et ce qui le suit. Une valeur qui contient elle-même une
apostrophe ne passe pas : régénérez ce secret. Points à vérifier :

- `NEXT_PUBLIC_APP_URL=https://app.mybestconsultant.fr` et `NEXT_PUBLIC_WEB_URL=https://www.mybestconsultant.fr`
  (depuis la séparation, ADR 0068), et les autres `NEXT_PUBLIC_*` : **identiques** aux variables de l'environnement
  GitHub (4.2), qui sont celles écrites dans les images.
- `IDENTITY_COOKIE_SECRET` (32 caractères aléatoires : `openssl rand -base64 32`) et
  `IDENTITY_COOKIE_DOMAIN=.mybestconsultant.fr` : **les mêmes dans `web.env`** (3.9 bis).
- `CRON_SECRET` : 16 caractères au moins, lu aussi par les tâches planifiées.
- `AO_CREDENTIALS_KEY` : la même que sur Vercel, sinon les mots de passe des boîtes AO enregistrés sont illisibles.

Ne copiez pas ce fichier ailleurs que sur le serveur et dans le gestionnaire de mots de passe de l'équipe.

### 3.9 bis Variables du site public : `web.env`

```bash
sudo install -o root -g deploy -m 640 /dev/null /etc/mybestconsultant/web.env
sudoedit /etc/mybestconsultant/web.env
```

Le site public (conteneur `mbc-web-<couleur>`) ne lit qu'une partie des réglages : **ne recopiez pas tout `app.env`**
(ni clé d'IA, ni Stripe, ni SMTP, ni `CRON_SECRET`, ni `AO_CREDENTIALS_KEY`). Même format qu'`app.env`. Contenu :

- les `NEXT_PUBLIC_*` d'`app.env` ;
- toutes les lignes `APPWRITE_*` d'`app.env` (adresse, projet, base, collections, buckets), sauf `APPWRITE_API_KEY` :
  une **clé propre au site public** (console Appwrite → Overview → Integrations → API keys), aux seuls droits
  `documents.read`, `users.read` et `messages.write` (formulaire de contact), essayée d'abord sur DEV ; à défaut, la
  clé d'app ;
- `IDENTITY_COOKIE_SECRET` et `IDENTITY_COOKIE_DOMAIN`, identiques à ceux d'`app.env` ;
- `SUPPORT_EMAIL` et `SUPPORT_EMAILS` s'ils sont dans `app.env`.

## 4. Configurer GitHub (une fois)

Dépôt `Wise-Associates/MyBestConsultant` → Settings.

### 4.1 Environnement `production`

Environments → New environment → `production` :

- **Deployment branches and tags** → Selected branches and tags → `main` seulement (avant le 2026-11-05 : `prod`, à
  remplacer). Les secrets ci-dessous ne sont donnés qu'aux workflows lancés sur `main`.
- **Required reviewers** (fortement conseillé), avec **Prevent self-review** : une seconde personne valide chaque
  mise en production dans l'onglet Actions. Sans cela, toute personne qui peut écrire dans le dépôt peut lancer une
  mise en production ou un retour arrière seule.

### 4.1 bis Protection des branches `main` et `prod`

Settings → Rules → Rulesets → New branch ruleset, deux règles actives :

- Cible `main`, sans contournement : **Require a pull request before merging** (au moins une approbation ; méthode
  autorisée : **Rebase**), **Block force pushes**, **Restrict deletions**. La restriction de l'environnement à `main`
  (4.1) ne vaut que ce que vaut la protection de `main`.
- Cible `prod` : **Restrict updates**, **Block force pushes**, **Restrict deletions** ; Bypass list → **Repository
  admin**, « Always allow » : le jeton de 4.2 agit au nom d'un administrateur, et le remplacement contrôlé de `prod`
  (ADR 0025) est une poussée forcée. Pas de « Require a pull request » : `prod` n'est modifiée que par le workflow,
  sans pull request. Une ancienne règle de `prod` qui l'exige est à remplacer, sinon l'étape « Mise à jour de prod »
  est refusée.

### 4.2 Secrets et variables

Dans l'environnement `production` :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `VPS_SSH_KEY` | Contenu de `mbc-deploy-key` (clé privée, 3.8) |
| Secret | `VPS_SSH_KNOWN_HOSTS` | Contenu de `mbc-known-hosts` (3.8) |
| Secret | `PROD_BRANCH_TOKEN` | Jeton qui fait avancer `prod` (ci-dessous) |
| Variable | `NEXT_PUBLIC_APP_URL` | `https://app.mybestconsultant.fr` (`https://www.mybestconsultant.fr` avant la séparation) |
| Variable | `NEXT_PUBLIC_WEB_URL` | `https://www.mybestconsultant.fr` (exigée depuis la séparation : sans elle, le build s'arrête) |
| Variable | `NEXT_PUBLIC_APPWRITE_ENDPOINT` | `https://appwrite.mybestconsultant.fr/v1` |
| Variable | `NEXT_PUBLIC_APPWRITE_PROJECT_ID` | Identifiant du projet Appwrite de production (comme sur Vercel) |
| Variable | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Clé publique Stripe de production (`pk_live_…`, comme sur Vercel) |

Puis, dans Secrets and variables → Actions → onglet Variables → **Repository variables** :

| Nom | Valeur |
|---|---|
| `VPS_HOST` | Adresse IP du serveur, celle utilisée pour `ssh-keyscan` (3.8) |

Sans `VPS_HOST`, le workflow s'arrête tout de suite avec un message, sans toucher à `prod`.

**Jeton `PROD_BRANCH_TOKEN`**, créé par un administrateur du dépôt : photo de profil → Settings → Developer settings →
Personal access tokens → **Fine-grained tokens** → Generate new token :

- Resource owner : `Wise-Associates` ; Repository access : Only select repositories → `MyBestConsultant` ;
- Repository permissions : **Contents** Read and write, **Workflows** Read and write (Metadata en lecture s'ajoute
  seul), rien d'autre ;
- Expiration : un an au plus ; notez la date dans l'agenda de l'équipe pour le renouveler avant.

Si l'organisation fait approuver les jetons, un propriétaire l'approuve (Organization settings → Personal access
tokens → Pending requests). Collez-le dans le secret `PROD_BRANCH_TOKEN` de l'environnement `production`, et nulle
part ailleurs. Il écrit dans tout le dépôt au nom de son propriétaire : seule l'étape « Mise à jour de prod » le reçoit.
Pourquoi pas le jeton automatique de GitHub Actions : il ne peut jamais faire avancer une branche sur un commit qui
modifie un fichier de `.github/workflows/` (ADR 0025).

## 5. Premier déploiement (avant le DNS)

Le DNS pointe encore vers Vercel : les visiteurs n'arrivent pas sur le serveur, vous pouvez tester sans risque.

1. GitHub → Actions → **Déployer en production** → Run workflow → branche `main`, champ vide → Run.
   Comptez une dizaine de minutes : dépendances, types, tests, image, mise à jour de `prod`, envoi, démarrage. Le
   rattrapage de `main` (ADR 0025, « Mise en place ») doit avoir été fait, sinon le job verify refuse ; la première
   fois, il annonce le remplacement de `prod` (attendu, une seule fois). Tant que la branche de production de Vercel
   est `prod`, Vercel redéploie aussi sa production (même code) : c'est attendu.
2. Sur le serveur :

   ```bash
   sudo -u deploy mbc-deploy status
   # attendu : en ligne : version blue ; mbc-app-blue et mbc-caddy « (healthy) »
   sudo docker exec mbc-caddy wget -qSO /dev/null http://mbc-app-blue:3000/ 2>&1 | head -1
   # attendu : HTTP/1.1 200 OK — la page d'accueil, qui lit Appwrite : les secrets et le réseau sont bons
   sudo docker logs --tail 50 mbc-app-blue
   ```

3. Normal tant que le DNS pointe ailleurs :
   - les journaux de Caddy (`sudo docker logs mbc-caddy`) signalent des certificats impossibles à obtenir ; Caddy
     réessaie seul ;
   - les tâches planifiées du serveur échouent (`sudo journalctl -t mbc-cron` : « appel impossible ») : elles
     n'appellent que ce serveur, qui n'a pas encore de certificat, et Vercel Cron les fait encore.

En cas d'échec, le journal du workflow (job « deploy », étape « Envoi au serveur et bascule ») montre la raison,
gardée aussi sur le serveur (`/opt/mybestconsultant/state/dernier-deploiement.log`) : voir
[Dépannage](#10-dépannage).

## 6. Bascule du DNS

### La veille

- Baissez à 300 s la durée de vie (TTL) des enregistrements de `mybestconsultant.fr` et `www.mybestconsultant.fr`.
- Vérifiez que l'enregistrement CAA du domaine autorise Let's Encrypt : `dig +short CAA mybestconsultant.fr` doit
  contenir `letsencrypt.org` (c'est le cas au 2026-11-04).
- Prévenez l'équipe : pas de mise en production pendant la bascule.

### Le jour même

1. Chez le gestionnaire du DNS :
   - `mybestconsultant.fr` : remplacez l'enregistrement A de Vercel par `A <ipv4 du serveur>` (et `AAAA <ipv6>`).
   - `www.mybestconsultant.fr` : supprimez le CNAME vers Vercel, ajoutez `A <ipv4>` (et `AAAA <ipv6>`).
2. Suivez Caddy : `sudo docker logs -f mbc-caddy`, jusqu'à « certificate obtained successfully » pour les deux noms
   (quelques minutes après la propagation).
3. Désactivez tout de suite **Vercel Cron** (Vercel → projet → Settings → Cron Jobs → Disable), pour que les tâches
   ne tournent plus que sur le serveur.
4. Vérifiez, dans un navigateur et en ligne de commande :
   - `curl -sI https://mybestconsultant.fr | head -3` : redirection 301 vers `https://www.mybestconsultant.fr/` ;
   - `curl -sI https://www.mybestconsultant.fr | grep -i -E "^(server|strict-transport)"` : `server: Caddy`, HSTS ;
   - connexion candidat, recruteur et admin, puis une action qui enregistre (un profil, une offre de test) ;
   - un CV déposé, un logo d'entreprise, un entretien IA enregistré ;
   - `/admin/candidats` → « Synchroniser maintenant » (routes longues) ;
   - un « CV format cabinet » (2 à 3 min) ;
   - `https://www.mybestconsultant.fr/api/social/poster/exemple.png` (affiche, polices) ;
   - Stripe → Developers → Webhooks → le point d'arrivée `/api/stripe/webhook` → Send test event : réponse 2xx ;
   - une tâche planifiée sans effet de bord :
     `sudo -u deploy /bin/bash /opt/mybestconsultant/repo/deploy/mbc-cron.sh deactivate-expired-jobs`, puis
     `sudo journalctl -t mbc-cron -n 5` : `HTTP 200`.

### Retour arrière pendant la bascule

Vercel garde la production pendant 7 jours (étape 7) : remettez les anciens enregistrements DNS et réactivez Vercel
Cron. Valeurs relevées le 2026-11-04 (à revérifier dans Vercel → Settings → Domains avant la bascule) : A
`216.198.79.1` pour `mybestconsultant.fr`, CNAME `da0cfd5abc43f0bc.vercel-dns-017.com.` pour `www`.

## 7. Quitter Vercel pour la production

Après 7 jours sans problème :

1. Vercel → projet → Settings → Domains : retirez `mybestconsultant.fr` et `www.mybestconsultant.fr`.
2. Vercel → Settings → Environment Variables : supprimez les variables de portée **Production** seulement (gardez
   Preview : les previews en dépendent).
3. **L'ancienne production reste en ligne** sur l'adresse `…vercel.app` du projet, avec les secrets qu'elle avait au
   déploiement (retirer une variable ne touche que les déploiements suivants) et un code qui ne recevra plus de
   correctifs. Vercel → Deployments : supprimez les déploiements de production. Vérifiez :
   `curl -sI https://<projet>.vercel.app | head -1` doit répondre 401 ou 404.
4. Changez les secrets que Vercel a détenus et qui peuvent l'être : clé d'API Appwrite, clé secrète Stripe et
   `STRIPE_WEBHOOK_SECRET`, `CRON_SECRET`, `SOCIAL_WEBHOOK_SECRET` (à changer aussi dans le scénario Make), clés d'IA.
   Nouvelles valeurs dans `app.env`, puis redéploiement (partie 8). Pas `AO_CREDENTIALS_KEY` : la changer rend
   illisibles les mots de passe des boîtes AO.
5. Pull request vers `main`, puis mise en production (partie 8), qui remplace `vercel.json` par ce qui suit (plus
   de `crons`, plus de build de production sur Vercel ; les previews continuent) :

   ```json
   {
     "git": {
       "deploymentEnabled": {
         "prod": false
       }
     }
   }
   ```

6. Dans `AGENTS.md`, remplacez les mentions de Vercel Cron par la crontab du VPS (`deploy/crontab`).

## 8. Travail au quotidien

| Je veux… | Je fais… |
|---|---|
| Développer, tester | Comme avant : branche, `pre-dev` / `dev`, preview Vercel sur le projet Appwrite DEV, puis pull request vers `main` (une fusion ne déploie rien) |
| Mettre en production | Actions → **Déployer en production** → Run workflow, branche `main`, champ vide → Run. Met en production **tout** `main` ; suivez-le dans Actions (environ 10 min, plus la validation si Required reviewers) |
| Corriger en urgence | Pull request vers `main`, puis mise en production. Jamais de commit poussé directement sur `prod` : il bloque la mise en production suivante jusqu'à ce que la même modification entre dans `main` |
| Changer la structure Appwrite | Comme avant (`schema:check -- prod`, `schema:push -- prod` par un humain), **avant** la mise en production |
| Ajouter une variable d'environnement | L'ajouter dans `app.env` sur le serveur **avant** la mise en production du code qui la lit. Pour une `NEXT_PUBLIC_*` : aussi dans les variables de l'environnement GitHub `production` |
| Changer un secret sans nouveau code | Modifier `app.env`, puis `sudo -u deploy mbc-deploy rollback <commit en ligne>` (relance la même image avec le nouveau fichier, sans coupure), ou Run workflow avec le commit en ligne dans le champ (champ vide : met aussi en production ce que `main` a reçu depuis) |
| Revenir à la version précédente | `sudo -u deploy mbc-deploy status` (images présentes), puis `sudo -u deploy mbc-deploy rollback <commit>`. Plus ancien que les 5 dernières : Actions → Déployer en production → Run workflow → un commit déjà mis en production (les autres sont refusés ; `prod` n'est pas modifiée). **Vers une version d'avant les discussions enregistrées de l'assistant (ADR 0088) : sa purge de 3 h 30 UTC supprimerait les messages enregistrés de plus de 30 jours ; suivre l'ADR juste après le retour.** |
| Changer le Caddyfile, les tâches planifiées, le conteneur de l'application | Modifier `deploy/…` dans une pull request : appliqué au déploiement suivant |
| Changer `deploy/compose.proxy.yml` (version de Caddy…) | Pull request, puis après le déploiement (qui affiche « ATTENTION : deploy/compose.proxy.yml a changé ») : `sudo -u deploy mbc-deploy proxy`, hors des heures de travail (coupure de quelques secondes) |

Un retour arrière ne défait pas une modification de structure Appwrite : le code ancien doit la supporter.

## 9. Exploitation

### Commandes utiles

```bash
sudo -u deploy mbc-deploy status                                  # version en ligne, conteneurs, images
sudo cat /opt/mybestconsultant/state/dernier-deploiement.log      # journal du dernier déploiement
sudo docker logs --since 1h mbc-app-$(sudo cat /opt/mybestconsultant/state/active-color)   # journaux d'app (espaces)
sudo docker logs --since 1h mbc-web-$(sudo cat /opt/mybestconsultant/state/active-color)   # journaux du site public
sudo docker logs --since 1h mbc-caddy                             # certificats, erreurs du proxy
sudo journalctl -t mbc-cron --since yesterday                     # tâches planifiées
sudo docker stats --no-stream                                     # mémoire et processeur
df -h / && sudo docker system df                                  # disque
```

Votre compte d'administration n'est pas dans le groupe `docker` (qui donne les droits de `root`) : `sudo` à chaque
commande Docker, c'est voulu.

Les journaux de chaque conteneur sont limités à 100 Mo (5 fichiers de 20 Mo). Caddy n'écrit pas de journal d'accès
(adresses IP des visiteurs) : l'activer seulement pour un diagnostic, puis le retirer.

### Redémarrage du serveur

Les conteneurs repartent seuls (`restart: unless-stopped`). Coupure de quelques dizaines de secondes : redémarrez hors
des heures de travail quand `/var/run/reboot-required` existe (correctifs du noyau).

### Mises à jour

- **Système** : correctifs de sécurité automatiques (3.2). Une fois par mois : `sudo apt-get update && sudo apt-get
  upgrade` (Docker compris ; les conteneurs continuent grâce à `live-restore`).
- **Node.js** : version et empreinte exactes dans `Dockerfile` (`NODE_IMAGE`), à monter ensemble par une pull
  request ; l'empreinte d'une version : `docker buildx imagetools inspect node:<version>-trixie-slim` (ligne Digest).
- **Caddy** : même chose dans `deploy/compose.proxy.yml`, puis `sudo -u deploy mbc-deploy proxy` (partie 8).
- **Meilisearch** : même chose dans `deploy/compose.search.yml`, puis `sudo -u deploy mbc-deploy search` ; lire les notes
  de version avant (une montée majeure peut demander de repartir d'un index vide, que la synchronisation remplit :
  `sudo -u deploy /opt/mybestconsultant/repo/deploy/mbc-cron.sh search-sync`).
- **Mettre à jour mbc-deploy** : quand `deploy/mbc-deploy.sh` change, le journal du déploiement affiche
  « ATTENTION : deploy/mbc-deploy.sh diffère de la copie installée ». Après ce déploiement :
  `sudo install -m 755 /opt/mybestconsultant/repo/deploy/mbc-deploy.sh /usr/local/bin/mbc-deploy`.

### Index de recherche des CV (Meilisearch, facultatif)

Préfiltre du matching et statistiques des CV (ADR 0044, phase 2) : conteneur `mbc-search` (`deploy/compose.search.yml`),
sur le réseau interne `mbc`, **aucun port publié**. Sans lui, l'application marche comme avant (le matching prend les
candidats les plus récents). Mise en place, une fois, après un déploiement qui contient `compose.search.yml` :

```bash
# 1. Clé maîtresse (hors du dépôt) : sert seulement à créer la clé de l'application.
sudo install -m 640 -o root -g deploy /dev/null /etc/mybestconsultant/search.env
echo "MEILI_MASTER_KEY=$(openssl rand -hex 32)" | sudo tee /etc/mybestconsultant/search.env > /dev/null
# 2. Démarrage (et plus tard : application d'un changement de compose.search.yml).
sudo -u deploy mbc-deploy search
# 3. Clé de l'application : seulement l'index « cvs » et les actions dont elle a besoin. Recopier la valeur de "key".
sudo docker exec mbc-search sh -c 'curl -s -X POST http://127.0.0.1:7700/keys -H "Authorization: Bearer $MEILI_MASTER_KEY" -H "Content-Type: application/json" --data "{\"name\":\"mybestconsultant-app\",\"actions\":[\"search\",\"documents.add\",\"documents.get\",\"documents.delete\",\"indexes.create\",\"indexes.get\",\"settings.update\",\"tasks.get\"],\"indexes\":[\"cvs\"],\"expiresAt\":null}"'
```

4. Dans `/etc/mybestconsultant/app.env` : `MEILI_URL=http://mbc-search:7700` et `MEILI_API_KEY=<clé de l'étape 3>`
   (jamais la clé maîtresse), puis un déploiement (ou `rollback` sur le commit en ligne) pour que l'application les lise.
5. Remplir l'index **sur le serveur** — Meilisearch n'est joignable que depuis l'application, sur le réseau interne :
   `sudo -u deploy /opt/mybestconsultant/repo/deploy/mbc-cron.sh search-sync` (route `/api/cron/search-sync`, avec
   `CRON_SECRET` ; résultat : `journalctl -t mbc-cron`, nombres écrits et retirés : `docker logs mbc-app-<couleur>`,
   ligne « index synchronisé »). Ensuite, la même synchronisation tourne chaque nuit (`deploy/crontab`, 04:15 UTC) :
   elle rattrape les CV non indexés, retire ceux supprimés et applique un changement de réglages de l'index
   (`CV_INDEX_SETTINGS`). À relancer aussi après un `npm run cv:classify` (le script n'écrit pas l'index). Sans index
   installé, la tâche ne fait rien. `npm run search:sync` reste pour un poste qui joint Meilisearch (local).

Données : volume Docker `mbc-search_meili_data` ; elles se reconstruisent entièrement par la synchronisation (Appwrite
reste la source), pas de sauvegarde à prévoir. Montée de version : voir le commentaire de `compose.search.yml`.

### Site Wise Associates

Caddy sert aussi `wise-associates.fr` (blocs en fin de `deploy/caddy/Caddyfile`) : le conteneur `wise-site`, déployé
par le dépôt TNP-Clone (son guide `docs/deploiement-vps.md`, son ADR 0003), sur le réseau Docker **interne**
`wise-site`, que Caddy rejoint en plus de `mbc` (`deploy/compose.proxy.yml`). Le site n'atteint ainsi ni
l'application ni Internet. `mbc-deploy` crée les deux réseaux s'ils manquent (serveur neuf ou reconstruit).

**Mise en place, une fois, dans cet ordre** (la copie installée de `mbc-deploy` ne crée pas encore `wise-site`, et
Docker refuse de démarrer ou de garder Caddy avec un réseau absent : le déploiement serait refusé, la version en ligne
restant en place) :

1. Sur le serveur, avant la mise en production qui apporte ces blocs (sans effet s'il existe déjà) :
   `sudo docker network inspect wise-site > /dev/null 2>&1 || sudo docker network create --internal wise-site`.
2. Mise en production (« Déployer en production »). Le journal signale que `mbc-deploy.sh` diffère de la copie
   installée et que `compose.proxy.yml` a changé.
3. `sudo install -m 755 /opt/mybestconsultant/repo/deploy/mbc-deploy.sh /usr/local/bin/mbc-deploy`.
4. Hors des heures de travail : `sudo -u deploy mbc-deploy proxy` (Caddy recréé, coupure de quelques secondes).
5. Vérifier :

   ```bash
   sudo docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' mbc-caddy   # mbc wise-site
   curl -sI https://www.mybestconsultant.fr | head -1                                               # HTTP/2 200
   ```

Tant que le DNS de `wise-associates.fr` pointe vers l'ancien hébergement, le journal de Caddy montre des échecs de
certificat pour ces deux noms : c'est normal, et sans effet sur les certificats de MyBestConsultant. Tant que le
conteneur `wise-site` n'existe pas, ce site répond 502, MyBestConsultant n'en est pas affecté.

### Démo Cotation

Caddy sert aussi `demo.elisiia.com` (dernier bloc de `deploy/caddy/Caddyfile`) : le proxy `cotation-proxy` de la
démo Cotation, déployée par le dépôt MagaVis/POC_AFD_COTATION_DEMO (son guide `docs/deploiement-vps.md`, son
ADR 0002), sur le réseau Docker **interne** `cotation-demo`, que Caddy rejoint en plus de `mbc` et `wise-site`
(`deploy/compose.proxy.yml`). Ce proxy demande un compte à chaque invité et ne laisse passer que la consultation ;
l'API et l'interface de la démo sont sur un autre réseau interne, que Caddy ne rejoint pas. La démo n'atteint ni
l'application ni Internet. `mbc-deploy` crée `cotation-demo` s'il manque.

**Mise en place, une fois, dans cet ordre** (mêmes raisons que pour le site Wise Associates ci-dessus) :

1. Sur le serveur, avant la mise en production qui apporte ce bloc (sans effet s'il existe déjà) :
   `sudo docker network inspect cotation-demo > /dev/null 2>&1 || sudo docker network create --internal cotation-demo`.
2. Mise en production (« Déployer en production »). Le journal signale que `mbc-deploy.sh` diffère de la copie
   installée et que `compose.proxy.yml` a changé.
3. `sudo install -m 755 /opt/mybestconsultant/repo/deploy/mbc-deploy.sh /usr/local/bin/mbc-deploy`.
4. Hors des heures de travail : `sudo -u deploy mbc-deploy proxy` (Caddy recréé, coupure de quelques secondes).
5. Vérifier :

   ```bash
   sudo docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' mbc-caddy   # cotation-demo mbc wise-site
   curl -sI https://www.mybestconsultant.fr | head -1                                               # HTTP/2 200
   ```

Tant que le DNS de `demo.elisiia.com` ne pointe pas vers ce serveur, le journal de Caddy montre des échecs de
certificat pour ce nom : c'est normal, et sans effet sur les autres certificats. Tant que la démo n'est pas déployée,
ce nom répond 502. La retirer : partie « Fin de la démo » du guide de la démo (bloc, réseau et sa création ici,
puis `mbc-deploy proxy`, et seulement ensuite `docker network rm cotation-demo`).

### Surveillance

Vercel signalait les pannes ; plus personne ne le fait. Mettez en place une sonde externe (UptimeRobot, Better Stack…)
sur `https://www.mybestconsultant.fr/logo.png` toutes les minutes, avec alerte par e-mail à l'équipe.

### Sauvegarde

Rien à sauvegarder sur le serveur hormis `app.env` (gestionnaire de mots de passe de l'équipe). Serveur perdu : un
nouveau serveur, ce guide (parties 3 et 4, `VPS_HOST` et `VPS_SSH_KNOWN_HOSTS` à changer), Run workflow, DNS. La veille,
le site Wise Associates et la démo Cotation se réinstallent ensuite avec leurs propres guides.
Appwrite tourne sur son propre serveur : sa sauvegarde (base, fichiers, configuration) s'y installe à part,
voir `docs/sauvegarde-appwrite.md` (ADR 0081).

### Ce qui protège la production

- HTTPS partout, HSTS, domaine nu redirigé ; seuls les ports 22, 80 et 443 ouverts ; SSH par clé, sans `root`.
- L'application et Caddy tournent sans privilège, sur un système de fichiers en lecture seule ; l'application n'a
  aucun port publié et ne peut pas prendre plus de 2 Go ; un envoi de plus de 12 Mo est refusé par Caddy.
- La clé SSH de GitHub Actions ne lance que `mbc-deploy`, mais elle vaut un accès à la production (3.8). Elle n'est
  donnée, avec le jeton `PROD_BRANCH_TOKEN`, qu'au job « deploy », lancé depuis `main`, qui n'exécute aucun code du
  dépôt sur la machine de GitHub (le code et ses dépendances tournent dans le job « verify », sans secret ni droit
  d'écriture, et dans le build Docker, isolé). L'empreinte du serveur est vérifiée. Protégez `main`, `prod` et
  l'environnement `production` (4.1, 4.1 bis).
- `prod` n'est modifiée que par le workflow : avance rapide, ou remplacement seulement si chacun de ses commits a son
  équivalent dans `main`, et jamais si `prod` a changé pendant le run (`--force-with-lease`). Aucune modification de
  `prod` n'est perdue.
- Le serveur ne lit le dépôt qu'en lecture seule ; aucun secret dans l'image ni dans le dépôt ; images de Node et de
  Caddy désignées par leur empreinte.

## 10. Dépannage

| Symptôme | Cause probable et solution |
|---|---|
| `mbc-deploy` : « flux inattendu, autre chose que les images… » | Copie installée de `mbc-deploy` d'avant la séparation (une seule image attendue) : réinstallez-la (3.7), relancez |
| `mbc-deploy` : « image mybestconsultant-web:<commit> absente » lors d'un `rollback` | Commit d'avant la séparation : partie 11, « Revenir avant la séparation » |
| `mbc-deploy` : `mbc-web-<couleur>` ne démarre pas | `web.env` absent ou incomplet (3.9 bis) : `sudo docker logs mbc-web-<couleur>` dans le journal du déploiement |
| `app.mybestconsultant.fr` sans certificat, connexion impossible depuis www | DNS d'`app.` absent ou pas encore propagé (partie 11) : `sudo docker logs mbc-caddy`, Caddy réessaie seul |
| www ne reconnaît pas une personne connectée sur app (« S'inscrire » affiché, pas de « Support Helpdesk ») | `IDENTITY_COOKIE_SECRET` ou `IDENTITY_COOKIE_DOMAIN` absents ou différents entre `app.env` et `web.env` ; reconnexion nécessaire après correction |
| Workflow, étape Image : « Pages générées au build, sans les secrets de production » | Une page ou une route lit des données au build (le build n'a pas les secrets). Ajoutez `export const dynamic = 'force-dynamic'` aux pages citées (`scripts/check-prerendered.mjs`) |
| Workflow, job verify : « … n'a jamais été mis en production » | Un retour arrière ne vise qu'un commit déjà déployé : prenez-en un dans Actions (déploiements réussis) ou dans `mbc-deploy status` |
| Workflow, job verify : « Lancez ce workflow depuis la branche main » | Run workflow sur une autre branche : relancez en choisissant `main` |
| Workflow, job verify : « prod contient des modifications absentes de main » | Les commits cités sont sur `prod` et pas dans `main` : poussés directement sur `prod`, ou rattrapage de l'ADR 0025 pas fait. Faites-les entrer dans `main` par une pull request (« Rebase and merge »), puis relancez. Toujours refusé après (modification changée en résolvant un conflit) : ADR 0025, Conséquences |
| Job deploy : « Branch "main" is not allowed to deploy to production » | L'environnement `production` est encore limité à `prod` : 4.1 |
| Job deploy en attente (« Waiting for review ») | Normal avec Required reviewers (4.1) : une autre personne approuve dans Actions |
| Étape « Mise à jour de prod » : secret absent ou `Bad credentials` | `PROD_BRANCH_TOKEN` absent, expiré ou révoqué : nouveau jeton (4.2). Rien n'a été déployé |
| Étape « Mise à jour de prod » : `Repository rule violations`, `Permission denied`, `403` ou « refusing to allow … workflow » | Protection de `prod` qui exige une pull request ou ne laisse pas passer les administrateurs (4.1 bis), ou jeton sans Contents / Workflows en écriture (4.2). Rien n'a été déployé |
| Étape « Mise à jour de prod » : `rejected … (stale info)` | `prod` a reçu un commit pendant la mise en production : rien n'a été écrasé ni déployé. Relancez ; le job verify dira si ce commit manque à `main` |
| Workflow : « la version … ne démarre pas » | Ses journaux sont affichés juste au-dessus. Souvent une variable absente ou fausse dans `app.env`. L'ancienne version reste en ligne |
| Workflow : « Caddy refuse la nouvelle configuration ou ne démarre pas » | Erreur dans `deploy/caddy/Caddyfile` du commit (message au-dessus). L'ancienne version reste en ligne ; corriger par une pull request |
| Caddy redémarre en boucle (`sudo docker ps` : « Restarting ») et `caddy adapt` signale « File to import not found: /mbc-state/upstream.caddy » | Le dossier `/opt/mybestconsultant/state` n'est pas lisible par tous (créé en 750) : `sudo chmod 755 /opt/mybestconsultant/state`. `mbc-deploy` le corrige seul depuis le 2026-11-04 (après réinstallation, partie 9) |
| Workflow : « flux inattendu » | L'image reçue ne porte pas le nom annoncé ou en contient d'autres. Ne vient pas du workflow : vérifiez qui détient la clé SSH (3.8), changez-la |
| Déploiement : « ATTENTION : deploy/compose.proxy.yml a changé » | Normal après une modification de ce fichier : `sudo -u deploy mbc-deploy proxy` hors des heures de travail |
| Déploiement : « ATTENTION : deploy/mbc-deploy.sh diffère de la copie installée » | Réinstallez-la (partie 9, Mises à jour) |
| Workflow : « lecture de GitHub impossible » | Clé de lecture du dépôt (3.6) retirée ou GitHub injoignable |
| Workflow : « un autre déploiement est en cours » | Un déploiement tourne encore (l'arrêt de l'ancienne version prend jusqu'à 5 min) ; relancer après |
| Workflow : `Host key verification failed` | `VPS_SSH_KNOWN_HOSTS` ne correspond pas au serveur (serveur réinstallé ?) : refaire 3.8 |
| Workflow : `Permission denied (publickey)` | `VPS_SSH_KEY` et `authorized_keys` ne correspondent pas (3.8) |
| Site en erreur 502 | Plus de version en ligne : `sudo -u deploy mbc-deploy status`, journaux de l'application, puis `sudo -u deploy mbc-deploy rollback <commit>` |
| Certificat refusé, site injoignable en HTTPS | DNS pas encore propagé (`dig +short www.mybestconsultant.fr`), ports 80/443 fermés chez l'hébergeur, CAA sans Let's Encrypt. `sudo docker logs mbc-caddy` |
| Tâche planifiée : « appel impossible » | Avant la bascule du DNS : normal (partie 5). Après : Caddy arrêté ou certificat absent (`sudo docker logs mbc-caddy`) |
| Tâche planifiée : `HTTP 401` | `CRON_SECRET` de `app.env` changé sans redéploiement, ou valeur sans apostrophes modifiée par Docker (3.9) |
| Tâche planifiée : `HTTP 502` sur `ao-inbox` | Aucune boîte AO lisible : bandeau et détail dans `/admin/candidats` |
| Erreurs « fetch failed » vers Appwrite | Réseau sortant du serveur, ou Appwrite arrêté : `sudo docker exec mbc-caddy wget -qSO /dev/null https://appwrite.mybestconsultant.fr/v1/health/version` |
| Erreur « Failed to find Server Action » juste après un déploiement | Un onglet ouvert sur l'ancienne version (identifiants des actions changés au build, comme sur Vercel) : recharger la page |

## 11. Mise en ligne de la séparation www / app (ADR 0068)

Une seule fois, le jour où la séparation (branche `feat/monorepo`, phases 1 à 5 de l'ADR 0068) part en production.
Toutes les étapes sont faites par un humain ; **l'ordre compte**.

### La veille

1. **DNS** : enregistrements `app.mybestconsultant.fr` (A et AAAA) vers ce serveur, durée de vie courte. Relevez aussi
   tous les enregistrements de `mybestconsultant.fr` : aucun sous-domaine confié à un tiers (suivi de clics
   d'e-mails, page de statut…) ni CNAME orphelin, qui recevraient le cookie d'identité et pourraient en poser.
2. **Appwrite de production** :
   - plateforme Web `app.mybestconsultant.fr` (console → Overview → Platforms), en plus de www (retours des e-mails de
     vérification d'adresse et de mot de passe oublié) ;
   - durée des sessions : 30 jours (Auth → Security) ;
   - clé API du site public (3.9 bis).
3. **Connexion Google / LinkedIn** : sur un projet où ces fournisseurs sont activés (désactivés sur DEV le
   2026-12-08), vérifiez qu'une connexion aboutit : Appwrite doit garder `oauthState` dans l'adresse de retour (contrôle
   contre la connexion forcée). Sinon, la connexion par Google échoue avec un message, sans rien ouvrir.
4. **GitHub, environnement `production`** (4.2) : `NEXT_PUBLIC_WEB_URL` (nouvelle), `NEXT_PUBLIC_APP_URL` (changée).
5. **Serveur** :
   - `app.env` (3.9) : `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_WEB_URL`, `IDENTITY_COOKIE_SECRET`, `IDENTITY_COOKIE_DOMAIN` ;
   - `web.env` (3.9 bis) ;
   - **nouvelle copie de `mbc-deploy`** (3.7) : l'ancienne refuse les deux images (« flux inattendu ») ;
   - mémoire : 6 Go au moins (partie 2).

### Le jour même

1. GitHub → Actions → « Déployer en production ». `mbc-deploy` démarre `mbc-app-<couleur>` et `mbc-web-<couleur>`,
   Caddy passe www et app. ensemble, l'ancienne version s'arrête.
2. **Adresses des services extérieurs, juste après** : webhook Stripe →
   `https://app.mybestconsultant.fr/api/stripe/webhook` (www le renvoie en 308, que Stripe ne suit pas) ; scanner de
   la veille et scraper (`/api/veille/*`, `/api/scraper/status`) → `app.` ; application LinkedIn de publication
   (adresse de retour `/api/linkedin-oauth/callback`) → `app.`. Le rappel de Make et les affiches suivent
   `NEXT_PUBLIC_APP_URL` seuls.
3. **Fermer toutes les sessions** : avant la séparation, www posait la session sur son seul nom d'hôte ; www efface
   ces cookies, mais leur secret reste valable chez Appwrite. Depuis un poste avec le `.env` de production :
   `npm run sessions:close-all -- .env --prod` (compte), puis `--prod --apply` (ferme ; identifiant du projet demandé).
   Tout le monde se reconnecte sur app., ce qu'impose déjà le changement de domaine.
4. **Vérifier** : www (accueil, offres, une offre), `https://app.mybestconsultant.fr/login`, connexion, puis sur www
   « S'inscrire » a disparu et « Connexion » mène droit à l'espace ; un ancien lien d'e-mail (`https://www.mybestconsultant.fr/interview/…`)
   mène à app. ; `sudo -u deploy mbc-deploy status` ; `sudo journalctl -t mbc-cron` (appels vers `app.` en 2xx).

### Ensuite

- Previews Vercel : projet existant avec « Root Directory » = `apps/app`, second projet pour `apps/web`, chacun avec
  `NEXT_PUBLIC_APP_URL` et `NEXT_PUBLIC_WEB_URL` (adresses des deux previews).
- 30 jours après : retirer `apps/web/src/proxy.ts` (ménage des anciens cookies de session de www).

### Revenir avant la séparation

`mbc-deploy rollback` refuse un commit d'avant la séparation (pas d'image du site public). Dans l'ordre : remettre
`NEXT_PUBLIC_APP_URL=https://www.mybestconsultant.fr` dans `app.env` ; installer la copie de `mbc-deploy` de ce
commit (`git -C /opt/mybestconsultant/repo show <commit>:deploy/mbc-deploy.sh`, puis 3.7) ;
`sudo -u deploy mbc-deploy rollback <commit>` (son image doit être encore sur le serveur : `mbc-deploy status`) ;
`sudo docker rm -f mbc-web-blue mbc-web-green` ; webhook Stripe et services extérieurs remis sur www.

## 12. Mise en ligne du paiement et de la facturation (ADR 0092)

Par un humain, dans cet ordre.

### Avant

0. **Structure Appwrite** : `npm run schema:check -- prod`, sauvegarde de la base, puis `npm run schema:push -- prod` (attribut
   facultatif `tenant_details.trialMonths`, durée de l'essai par organisation). Oublié, seul l'enregistrement d'une durée échoue.
1. **Compte Stripe, mode réel** : activation terminée (encaissements autorisés) ; Paramètres → Facturation → Factures : nom, adresse,
   n° de TVA de l'entreprise et pied de page des factures (forme juridique, capital, RCS, pénalités de retard et indemnité
   de 40 €) ; e-mails aux clients : factures et échecs de paiement activés.
   Paramètres → Moyens de paiement : activer le **virement bancaire** (offres sur mesure payées sur facture ; absent par défaut)
   et désactiver ceux que vous ne voulez pas sur ces factures (Klarna, Amazon Pay, Satispay, Link…).
   Paramètres → Facturation → Abonnements : relances d'un paiement refusé, et ce que devient l'abonnement après la dernière
   (résilié : l'accès reste fermé et la facture reste ouverte chez Stripe, à annuler ou à recouvrer).
2. **Webhook** (Développeurs → Webhooks) : `https://app.mybestconsultant.fr/api/stripe/webhook`, avec les cinq évènements
   `invoice.payment_succeeded`, `invoice.payment_failed`, `invoice.overdue`, `customer.subscription.updated`,
   `customer.subscription.deleted`. Sa clé de signature → `STRIPE_WEBHOOK_SECRET`.
3. **Clés réelles** : `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` dans `/etc/mybestconsultant/app.env` (jamais dans `web.env`) ;
   `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` dans les variables de l'environnement GitHub `production` (écrite dans l'image au build).
4. **Fin de l'essai** : `TRIAL_END_ENFORCED_SINCE=<jour de la mise en production, AAAA-MM-JJ>` dans `app.env`. Les premières
   fermetures ont lieu 30 jours après. Prévenir les organisations avant ; laisser vide pour ne pas encore l'appliquer.
   Un essai plus long ou plus court pour une organisation : `/admin/subscriptions`, « Modifier l'abonnement ».
5. **Vérifier** depuis un poste qui a le fichier de production : `npm run stripe:check -- <fichier>`. Aucune ligne « ✗ ».
6. Mentions légales et conditions générales de vente publiées sur le site.

### Déployer, puis vérifier

1. Workflow « Déployer en production ».
2. Un vrai paiement Essentiel avec une carte de l'équipe : page de confirmation « Paiement confirmé », facture dans
   « Facturation » (82,50 € HT + 16,50 € de TVA), webhook en 2xx chez Stripe ; puis résilier, et rembourser depuis Stripe.
3. `/admin/subscriptions` : date de fin d'essai affichée pour les organisations à l'essai.

### Revenir en arrière

Fin d'essai seule : vider `TRIAL_END_ENFORCED_SINCE` dans `app.env`, puis relancer la même version
(`sudo -u deploy mbc-deploy rollback <commit en ligne>`, partie 8). Code : `mbc-deploy rollback <commit précédent>`, sans rien à défaire dans Appwrite ; les abonnements ouverts entre-temps restent valables chez Stripe.
