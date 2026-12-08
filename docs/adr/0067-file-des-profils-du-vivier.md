# 0067 — Import des CV du vivier d'abord, profils créés ensuite par une file du serveur

- Statut : accepté
- Date : 2026-12-08

## Contexte

Demande de l'utilisateur (2026-12-08) : « un import des CV plus fluide : importer d'abord, puis, une fois tout importé,
créer les profils, pour éviter l'attente » ; « automatiquement après l'import, en arrière-plan, même si l'on quitte la
page, dans une sorte de file ».

Jusque-là, chaque CV importé dans un vivier était envoyé au stockage puis passait aussitôt par `attachVivierCv`, qui
lisait le CV avec l'IA (profil), le comparait aux offres et le classait, avant de répondre ; le navigateur traitait trois
CV à la fois et la fenêtre d'import attendait l'IA pour chacun. Quitter la page arrêtait les CV pas encore commencés.

## Décision

1. **Import = envoi seulement.** Le navigateur envoie chaque fichier au bucket puis appelle `registerVivierCv`
   (mêmes contrôles qu'avant : organisation de la session, offre ouverte, fichier tout juste envoyé et rattaché à aucun
   CV), qui enregistre le CV avec `profileStatus` « pending » sans appel d'IA. La carte apparaît tout de suite avec
   « Profil en attente ».
2. **Profils créés par une file sur le serveur** (`src/lib/vivier-profile-queue-store.ts`, règles pures testées dans
   `vivier-profile-queue.ts`) : CV en file, les plus anciens d'abord, 3 à la fois, par passages de 4 minutes au plus
   (sous les 300 s d'une requête), aucun CV commencé dans les 90 dernières secondes. Création d'un profil : le code
   d'avant, déplacé dans `src/lib/vivier-profile.ts` (`createVivierCvProfile` : lecture par l'IA, Matching IA sur
   l'offre du vivier ou sur les offres ouvertes, classification). Vivier général : comparaison aux offres ouvertes au
   nom de celui qui a importé (son adresse vérifiée et le quota des comparaisons, `vivierMatching`, comme avant) ; vivier
   d'une offre : notation sur cette offre sans quota propre, bornée par le quota des imports (point 3).
3. **Import limité** (revue de sécurité du 2026-12-08 : sans borne, une inscription libre pouvait faire traiter des
   milliers de CV, au moins deux appels d'IA chacun, aux frais de la plateforme ; décision de l'utilisateur : quota de
   formule et adresse vérifiée) : adresse e-mail vérifiée, puis une place par CV sur le quota du jour de la formule
   (`vivierImport`, 300 en standard, réglable dans une offre sur mesure comme les autres quotas) et sur le plafond de
   toutes les organisations (5 000) ; « Analyser à nouveau » prend la même place. Refus : le fichier tout juste envoyé
   est supprimé et la page cesse d'envoyer les suivants.
4. **Trois déclencheurs** : la page, une fois les envois finis (`startVivierProfiles`, passage lancé avec `after` : la
   réponse n'attend pas, il continue si l'on quitte la page) ; l'ouverture d'une page du vivier qui a des CV en attente
   (sur la preview Vercel, sans cron) ; le cron `vivier-profiles` toutes les 5 minutes sur le VPS (`deploy/crontab`),
   pour les longs imports et les passages interrompus (déploiement). Le cron fait le tour des organisations qui ont des
   CV en attente (un lot de 3 chacune, puis la suivante) : l'arriéré d'une organisation ne retarde pas les autres.
5. **Jamais deux fois le même CV** : un passage à la fois par organisation (verrou `vpq_<organisation>`, `vpq_all` pour
   le cron) et chaque CV pris sous son propre verrou (`vpc_<CV>`), documents à identifiant fixe d'AO_STATE
   (`acquireSyncLock`, 6 minutes). Un CV resté « processing » plus de 10 minutes (passage arrêté) est repris.
6. **Échecs** : un second essai automatique, puis « failed » (`MAX_PROFILE_ATTEMPTS` = 2) ; la carte propose alors
   « Analyser à nouveau » (celui qui a importé, le propriétaire et les administrateurs, ADR 0066). L'essai est compté
   **au moment où le CV est pris** (`claimPatch`) : un CV qui fait tomber le processus (PDF énorme, redémarrage,
   déploiement) finit en « failed » (`claimDecision` → « give-up ») au lieu d'être repris toutes les 10 minutes sans fin.
   Une erreur d'Appwrite sur un CV (verrou, lecture, écriture) le laisse au passage suivant sans arrêter les autres ; la
   lecture des CV en file va au-delà de ceux déjà vus par le passage (premier échec, pris par un autre passage).
7. **Suivi dans la page** : au vivier général, la fenêtre « Importer des CV » se ferme d'elle-même une fois tous les CV
   envoyés (demande du 2026-12-08 ; un fichier en erreur la garde ouverte) ; « profils créés : 12 / 40 » s'affiche alors
   sur la page, et la carte « Profil en attente de création », état relu toutes
   les 5 s (`getVivierCvsState`, CV de l'organisation de la session seulement) pour les 100 CV en attente **les plus
   anciens** (ordre de la file, `pollTargets`) ; un CV supprimé ailleurs sort de la liste (`mergePolledCvs`). Si rien ne
   bouge pendant 30 s alors que des CV attendent, la page redemande un passage (preview sans cron, passage fini avant
   les derniers CV ; sans effet si un passage tourne déjà). Règles testées dans `vivier-profile-queue.test.ts`.

## Conséquences

- **Structure** : deux attributs facultatifs sur `vivier_cvs` (`profileStatus`, chaîne de 12 ; `profileAttempts`,
  entier ; 15 attributs sur 16) et un index `profileStatus_idx` (sans lui, chaque requête de la file parcourrait toute
  la collection, qui n'a pas d'index sur `tenantId`). Les CV existants ont ces valeurs vides : hors de la file.
- **Mise en place, dans cet ordre** :
  1. DEV : `npm run schema:push -- dev` (3 lignes « + », identifiant du projet à taper, OUI aux deux tableaux de la
     CLI : attributs puis index) ; vérifier dans la console que `profileStatus`, `profileAttempts` et
     `profileStatus_idx` sont « available » (`schema:check` ne voit pas un attribut en échec) ; le fichier repris
     depuis DEV ne doit changer que de ces 3 ajouts ; commit avec le code, puis la preview `pre-dev`.
  2. Production (un humain, après la fusion dans `main` et avant « Déployer en production ») : depuis `main`,
     `schema:check -- prod` (seulement les « + » attendus, aucun « ✗ », aucune ligne « · » sur `vivier_cvs` : 16/16
     sinon), sauvegarde de la base, `schema:push -- prod`, vérification « available » dans la console, de nouveau
     `schema:check -- prod`.
  3. Déploiement (la crontab suit) ; le journal du cron `vivier-profiles` doit montrer 200 et `{created, failed, retried}`.
- **Code déployé avant la structure** : l'import répond « Import impossible pour le moment » (Appwrite : attribut
  inconnu) ; le fichier déjà envoyé au bucket reste sans CV ni règle de suppression (comme pour tout enregistrement en
  échec avant ce changement) ; le cron répond 500 toutes les 5 minutes et l'ouverture d'une page du vivier le journalise.
- **Retour arrière** : revenir sur le code seulement, garder les attributs (l'ancien code les ignore). Laisser d'abord la
  file se vider : un CV encore « pending » s'affiche sous l'ancien code comme un échec (« Analyser à nouveau »), et s'il
  est réanalysé, le code remis plus tard le traitera de nouveau (un appel d'IA et une place de quota de plus). Retirer
  les attributs, si un jour nécessaire : l'index puis les attributs, dans la console, une fois qu'aucun code ne s'en sert.
- **Surveillance** : aucun CV « processing » depuis plus de 10 minutes ; nombre de « failed ».
- **VPS** : la ligne `vivier-profiles` de `deploy/crontab` et le nom de la tâche dans `deploy/mbc-cron.sh`, appliqués au
  déploiement suivant. Aucune variable d'environnement nouvelle (`CRON_SECRET` existe).
- CV importés avant ce changement : `profileStatus` vide, ils ne sont pas dans la file (profil créé, ou « Analyser à
  nouveau » comme avant).
- Le coût en IA ne change pas (un appel de lecture par CV, puis la comparaison aux offres sous le quota du jour) ; il
  n'est plus porté par la page ouverte mais par le serveur.
- La raison d'une comparaison refusée (quota, adresse non vérifiée) n'est plus affichée à l'import : elle est
  journalisée, et le CV apparaît dans « Sans offre correspondante » avec les offres non comparées, à synchroniser.
