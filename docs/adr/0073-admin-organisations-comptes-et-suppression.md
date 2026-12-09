# 0073 — Admin : organisations et comptes, suppression en deux temps

- Statut : accepté (phases 1 et 2 livrées ; phase 3, suppression complète d'un compte, à venir)
- Date : 2026-12-09

## Contexte

Demande de l'utilisateur (2026-12-09) : un CRUD complet des organisations et des utilisateurs dans l'admin, avec des
garde-fous pour la suppression. État avant ce changement :

- `/admin/tenants` listait 100 organisations au plus, sans page de détail ni modification ; `createTenant` refusait un
  slug déjà pris, créait un compte sans rôle et écrivait sur la fiche un attribut `companyName` qui n'existe pas
  (échec après la création de l'organisation : organisation sans propriétaire, compte sans fiche).
- `/admin/users` supprimait un compte actif d'un clic, même le propriétaire d'une organisation (qui en recevait une
  nouvelle, vide, à sa connexion suivante : `getOrCreateUserProfile`) ou le dernier admin actif, sans trace ; aucun
  moyen de modifier un compte ; un identifiant de fiche envoyé par le navigateur était accepté.

Décisions de l'utilisateur (2026-12-09) : suppression **en deux temps** (suspendre l'organisation / désactiver le compte,
puis « Supprimer définitivement » avec le nom ou l'e-mail tapé et un aperçu de ce qui part) ; les comptes d'une
organisation **cochés un par un** pour partir avec elle, sinon refus ; un **journal** dans une nouvelle collection.

## Décision

1. **Règles pures** (`src/lib/admin/deletion-guards.ts`, `confirmation.ts`, testées) :
   - compte : jamais le sien ; désactivé d'abord ; jamais le dernier admin actif ; jamais le propriétaire d'une
     organisation (`tenants.recruiterId`) sauf avec elle — transférer la propriété ou supprimer l'organisation d'abord ;
   - organisation : jamais celle de la plateforme (« admin ») ; suspendue d'abord ; aucun abonnement Stripe **encore
     actif d'après Stripe** (un abonnement annulé garde son identifiant sur l'organisation : l'identifiant seul ne dit
     rien) ; tous ses comptes cochés, propriétaire compris, et seulement eux ; aucune opération en cours ;
   - confirmation tapée : espaces ignorés, casse comprise ;
   - nouveau propriétaire : un recruteur actif de la même organisation.
2. **Journal** `admin_audit` (`src/lib/admin/audit-store.ts`) : action, type, identifiant de l'entité, admin, état
   (« en cours » → « terminée » / « échec »), détails en JSON (5 000 caractères). Ni nom, ni e-mail, ni texte d'erreur :
   des identifiants Appwrite (pseudonymes), des noms de champs et des nombres ; il survit à la suppression qu'il prouve.
   Une suppression définitive écrit son entrée **avant** de commencer (sans elle, rien n'est supprimé) ; les autres
   actions font leurs contrôles avant la première écriture, puis notent ce qui a été fait sans jamais échouer à cause
   du journal (une action appliquée annoncée comme ratée serait relancée ou contournée). Variable
   `APPWRITE_COLLECTION_ADMIN_AUDIT` ; vide = actions non notées et aucune suppression définitive. Durée de
   conservation : à décider.
3. **Organisation** (`/admin/tenants/<id>`, `src/lib/admin/org-admin.ts`) : nom et SIRET (validés comme à
   l'inscription), membres et transfert de propriété, **suspension** — statut d'abonnement `suspended` (l'arrêt admin que
   le webhook Stripe ne remplace pas), comptes actifs désactivés et sessions fermées, ce qu'il faut pour revenir en
   arrière noté d'abord dans `tenant_details` (`suspendedAt`, `statusBeforeSuspension`, `suspendedAuthIds` ; `tenants`
   est à 16/16), invitations en attente comprises (l'invité entrerait sinon pendant la suspension), un compte en échec
   n'arrêtant pas les autres (« Reprendre la suspension ») — et **réactivation** (comptes désactivés par la suspension
   seulement, statut d'avant remis, corrigé d'après Stripe : pendant le gel, le webhook n'écrit rien, un abonnement
   résilié entre-temps ne doit pas revenir « actif »). `tenant_details.suspendedAt` fait foi, pas le statut d'abonnement
   `suspended`, qui est aussi le gel de facturation de « Abonnements » : un compte d'une organisation suspendue ne se
   réactive pas seul (admin ou équipe), aucune invitation n'y est envoyée ni acceptée, et « Abonnements » ne change pas
   son statut. Toute l'équipe est lue (une offre sur mesure va jusqu'à 500 comptes), puis relue une fois la suspension
   notée. Les offres publiques restent ouvertes aux candidatures (à décider).
4. **Comptes** (`/admin/users`) : « Modifier » (nom, téléphone, e-mail ; e-mail changé = plus vérifié ; pas de
   changement de rôle, qui changerait l'existence d'une organisation) ; « Supprimer » ouvre une fenêtre qui lit d'abord
   les raisons d'un refus, puis demande l'e-mail tapé ; l'action revérifie tout, écrit le journal, puis supprime. La
   suppression des données d'un compte est dans `src/lib/admin/account-deletion.ts` (déplacée de l'action pour servir
   aussi à l'organisation), qui retire aussi le compte des administrateurs de son organisation et rend ce qui n'a pas
   pu être supprimé après le compte (entrée du journal en « échec », admin prévenu). La fiche est retrouvée par le
   serveur, jamais d'après le navigateur. Un e-mail changé perd sa vérification avant le changement (une panne ne
   laisse jamais la nouvelle adresse « vérifiée »).

## Phase 3 (à venir) : suppression complète d'un compte

Fichier du CV du candidat (s'il n'est plus cité par une candidature), candidatures et ce qui en dépend, profils créés par
un chasseur et leurs fichiers, recommandations, demandes au support.
5. **Création d'une organisation** par l'admin : même chemin que l'inscription d'un recruteur (`createUserAccountAndProfile`
   : slug unique, rôle, SIRET facultatif, tout retiré en cas d'échec).

## Phase 2 : suppression définitive d'une organisation

`src/lib/admin/org-deletion.ts`, panneau « Suppression définitive » de la fiche (`deletion-panel.tsx`), action
`deleteOrganisationAction`.

- **Aperçu** (`orgDeletionPreview`, affiché une fois l'organisation suspendue) : nombre de documents par étape (« non
  configurée » quand la variable de la collection est vide), comptes de l'organisation (toutes les fiches de
  `tenantId`, quel que soit le rôle), refus : pas suspendue, compte encore actif, abonnement Stripe encore actif sur son
  client ou enregistré sur elle (offre sur mesure comprise ; Stripe injoignable ou non configuré : invérifiable, donc
  refus), opération en cours (verrou des boîtes AO ou de la file du vivier non expiré ; profil du vivier en création,
  diffusion, entretien IA en cours modifiés depuis moins de 15 min — plus anciens, abandonnés), journal non configuré,
  compte de l'admin dans l'organisation.
- **Lancement** : tous les refus revérifiés, chaque compte coché (et seulement eux), nom de l'organisation tapé ; entrée
  « organisation.supprimer » « en cours » écrite avant toute suppression, sous un verrou partagé avec la réactivation
  (`withOrgAdminLock` : jamais les deux à la fois). L'entrée marque la suppression commencée : la page ne propose plus
  que « Reprendre », la réactivation est refusée.
- **Étapes** (`STEPS`, dans cet ordre) : **offres fermées aux candidatures** d'abord, publications (et photos), entretiens
  (enregistrements de la liste et ceux envoyés sans y être rattachés), screenings, e-mails aux candidats, candidatures
  (historique du funnel, pièces jointes, CV que ni une fiche ni une autre candidature ne cite — copie d'un CV du vivier),
  correspondances IA et du vivier général, clients, alertes, offres (groupes LinkedIn, pondérations, jugements), CV des
  viviers (versions « Format ESN », correspondances, fichier s'il n'est cité par aucune autre organisation,
  classification et index de recherche, jugements), classifications restantes, CV format cabinet (et fichiers), modèle
  CV (fichier puis document), commentaires, e-mails AO (chaque offre après ses détails et sa ligne d'index), index et
  boîtes AO, pipelines, recherches enregistrées, MBC Search, demandes au support (messages, pièces jointes), **comptes**
  (`deleteAccountCascade`), offre sur mesure, données légales. Un enfant est toujours supprimé avec son parent, avant
  lui : un échec ne laisse jamais un enfant sans le parent qui permet de le retrouver, et chaque appel progresse.
- **Vérification** : avant l'organisation, chaque étape est recomptée ; une donnée arrivée pendant la suppression fait
  reprendre. Puis l'organisation (document) en dernier.
- **Images du logo et de la marque employeur gardées** (revue de sécurité du 2026-12-09) : le bucket des logos est
  partagé (logo du site, autres organisations, photos de candidats) et n'importe quelle adresse se colle dans la marque
  employeur ; supprimer les fichiers cités par l'organisation pouvait supprimer ceux d'autrui. Leurs identifiants sont
  notés dans l'entrée du journal (`imagesGardees`) pour un examen à la main. Correction durable à faire : nommer les
  fichiers envoyés d'après l'organisation, et ne supprimer que ceux-là.
- **Restes** : ce qu'un compte laisse après sa suppression est noté dans l'entrée (`restes`, gardés d'un appel à
  l'autre) ; la fin est alors « échec » au lieu de « terminée ».
- **Pendant la suspension**, la file des profils du vivier ne passe plus sur l'organisation (IA aux frais de la
  plateforme, données écrites pendant la suppression).
- **Reprise** : un appel travaille environ 40 s ; la page relance jusqu'à la fin (90 appels au plus), et s'arrête si
  l'admin la quitte. Interrompue, l'entrée reste « en cours » et la page propose « Reprendre la suppression ».
- **Gardés** : journal de consommation de l'IA (90 jours), client et factures Stripe, état technique des boîtes AO sans
  donnée personnelle (points de reprise ; compteurs purgés après 7 jours), comptes des candidats inscrits qui ont postulé
  et le CV de leur profil, images du bucket des logos (ci-dessus).
- **Pas couvert, à décider** : comptes de candidats créés par « Ajouter dans le funnel » depuis le vivier de
  l'organisation (compte sans mot de passe, fiche et copie du CV, sans trace de l'organisation qui l'a créé : rien ne
  permet de les retrouver aujourd'hui) ; collection `consultant_journeys` (code sur une autre branche, pas dans `STEPS`) ;
  copies déjà envoyées hors de nos systèmes (publications, e-mails).
- Vérifié sur DEV : aperçu de 5 organisations (toutes les requêtes valides) ; organisation fictive créée, suspendue puis
  supprimée par la vraie cascade (refus sans compte coché et avec un mauvais nom, puis aucun reste, entrée « terminée »).

## Conséquences

- **Mise en place** : DEV `npm run schema:push -- dev` (collection `admin_audit`, attributs `suspendedAt`,
  `statusBeforeSuspension`, `suspendedAuthIds` de `tenant_details`), puis `APPWRITE_COLLECTION_ADMIN_AUDIT=admin_audit`
  (et `APPWRITE_COLLECTION_TENANT_DETAILS` si elle ne l'est pas : la suspension en dépend). Production, par un humain :
  sauvegarde, `schema:check -- prod`, `schema:push -- prod`, les variables dans `/etc/mybestconsultant/app.env`, puis le
  déploiement. Le passage en production ajoute aussi les ajouts d'autres changements pas encore poussés (`tenant_details`
  de l'ADR 0072, `llm_usage`, attributs de file de `vivier_cvs`) : lire toute la liste de `schema:check -- prod`. Si
  `schema:push -- prod` s'arrête après la création de `admin_audit` mais avant tous ses attributs, la reprise est
  refusée (attribut obligatoire ajouté à une collection existante) : vérifier qu'elle est vide, la supprimer dans la
  console, relancer. Sans la variable du journal, la suppression d'un compte depuis l'admin est refusée (message
  explicite).
- **Retour arrière** : revenir sur le code ; les collections peuvent rester. Une organisation suspendue se réactive par
  sa page avant le retour arrière (l'ancien code ne sait pas lever la suspension).
