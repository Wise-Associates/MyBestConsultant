# 0072 — Organisation à l'inscription : recruteur seulement, nom obligatoire, SIRET facultatif

- Statut : accepté
- Date : 2026-12-09

## Contexte

Demandes de l'utilisateur (2026-12-09) : ne jamais créer d'organisation par défaut pour un candidat ou un chasseur ;
pour un recruteur, rendre le nom de l'organisation obligatoire et ajouter un SIRET facultatif.

État avant ce changement : seule l'inscription d'un recruteur créait une organisation (`createTenantForRecruiter`), mais
la règle `role === 'recruiter'` était recopiée à trois endroits (inscription, réparation d'un compte inachevé à la
connexion) ; sur DEV, les 15 organisations appartenaient à des recruteurs. Le nom était exigé, mais un nom fait
d'espaces passait et devenait « Entreprise ». La collection `tenants` est à 16 attributs sur 16 (AGENTS.md) : aucun
attribut de plus.

## Décision

1. **Une règle** (`roleHasOrganisation`, `src/lib/signup-organisation.ts`, testée) : seul le recruteur a une
   organisation. Utilisée par l'inscription (`createUserAccountAndProfile`) et la réparation (`getOrCreateUserProfile`),
   et vérifiée par `createTenantForRecruiter` lui-même, qui refuse tout autre rôle : un nouveau chemin d'inscription ne
   peut pas en créer une par erreur. Candidats et chasseurs (formulaire, Google, LinkedIn) n'en ont jamais.
2. **Nom de l'organisation** obligatoire pour le recruteur (`parseRecruiterOrganisation`) : espaces regroupés, 2 à 200
   caractères (taille de `tenants.name`), message « Le nom de l'organisation est requis. » ; champ « Nom de
   l'organisation » du formulaire.
3. **SIRET facultatif** (`parseSiret`, règle de référence de python-stdnum) : espaces, points et tirets ignorés, 14
   chiffres, clé de Luhn du SIREN (9 premiers chiffres) puis des 14 chiffres ; les établissements de La Poste (SIREN
   356000000, hors siège 35600000000048) : somme des chiffres multiple de 5 ; « 00000000000000 » refusé. Pas de contrôle
   d'existence auprès de l'INSEE, pas d'unicité : deux recruteurs d'une même société peuvent s'inscrire chacun (exiger
   l'unicité permettrait de bloquer une société en déposant son SIRET le premier ; les collègues rejoignent par invitation).
4. **Collection `tenant_details`** (un document par organisation, même identifiant, attribut `siret`, aucune permission
   client ; `src/lib/appwrite/tenant-details.ts`), variable `APPWRITE_COLLECTION_TENANT_DETAILS`. Vide : le SIRET n'est
   pas demandé (champ masqué) ni lu, pour qu'un SIRET saisi ne soit jamais perdu en silence. D'autres données légales de
   l'organisation iraient ici.
5. **Écriture** (`createTenantSiret`) : création seulement, SIRET revérifié quel que soit l'appelant ; une future
   modification passera par une action qui vérifie l'organisation de l'appelant. La création d'un compte par l'admin
   (`createUserManually`) ne transmet que des champs explicites (jamais de SIRET) et valide le nom quand il est donné
   (sans nom, l'organisation est créée au nom de la personne à sa première connexion, comme avant).
6. **Inscription atomique** : le SIRET est écrit juste après l'organisation ; tout échec annule l'inscription et retire
   alors aussi l'organisation créée (et ses données), puis le compte de connexion (avant : seul le compte était retiré,
   l'organisation restait sans propriétaire).

## Conséquences

- Le SIRET n'est affiché nulle part pour l'instant (admin, page Organisation) ni modifiable après l'inscription.
- **Mise en place** : DEV `npm run schema:push -- dev` (collection `tenant_details`), puis
  `APPWRITE_COLLECTION_TENANT_DETAILS=tenant_details` dans le fichier local ; production, par un humain : sauvegarde,
  `schema:check -- prod`, `schema:push -- prod`, puis la variable dans `/etc/mybestconsultant/app.env` **après** la
  collection (variable sans collection : toute inscription de recruteur avec un SIRET échoue et est annulée).
- **Retour arrière** : retirer la variable (le champ disparaît) ou revenir sur le code ; la collection peut rester.
