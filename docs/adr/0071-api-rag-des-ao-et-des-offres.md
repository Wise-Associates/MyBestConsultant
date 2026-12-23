# 0071 — API des appels d'offres et des offres pour le matching RAG

- Statut : accepté
- Date : 2026-12-09

## Contexte

Demande de l'utilisateur (2026-12-09), après l'API des CV (ADR 0069) : « une API qui expose tous les AO et les offres
pour le RAG ». Les appels d'offres (`ao_offers`, reçus dans les boîtes de chaque organisation, ADR 0005) gardent le vrai
client et un texte brut, souvent avec les coordonnées d'un interlocuteur ; les offres (`jobs`) sont publiques quand elles
sont actives et non expirées (page `/jobs`, toutes organisations) ; un AO publié devient l'offre `ao<AO>`.

## Décision

Choix de l'utilisateur (2026-12-09) : AO de **toutes les organisations** ; client nommé ; coordonnées et noms des
personnes retirés ; tous les statuts, avec statut et date limite ; offres : les offres publiques. Complété après deux
revues indépendantes (sécurité, code) le même jour.

1. **Routes** `GET /api/rag/appels-offres` et `GET /api/rag/offres`, même jeton que les CV (`RAG_API_TOKEN`, contrôles
   partagés : `ragAccessRefusal`, `src/lib/rag/rag-auth.ts` ; `RAG_ID_KEY` n'est demandée que pour les CV). Pages dans
   l'ordre des identifiants : `?curseur=<nextCursor>&limite=1..100` (50 par défaut), `nextCursor` = identifiant du
   dernier document lu, null à la dernière page ; une page peut avoir moins de documents que `limite`. Réponses : 409
   (curseur dont le document a été supprimé : recommencer, `listRagPage`, `src/lib/rag/rag-page.ts`, partagé avec les
   CV) ; 503 (AO : aucun AO du tout, collection vide ou mauvais projet) ; 500 (lecture impossible, ou plus de la moitié
   d'une page de 10 AO ou plus écartés pour une donnée en défaut, `assertFewAnomalies`) — ne pas vider l'index.
2. **AO** (`buildAoRagDocument`, `src/lib/rag/offer-rag.ts`, testé ; lecture `src/lib/rag/offer-rag-store.ts`) :
   - `organisationId` = organisation de la boîte qui a reçu l'AO (« admin » : la plateforme). **Le lecteur ne montre à
     une organisation que ses AO** : l'API les donne tous, la séparation est à sa charge. Un AO dont l'e-mail ou la boîte
     est introuvable est écarté et journalisé (`organisation_inconnue:<id>`) : jamais rattaché à une autre organisation.
   - Client (`client`) et clients cités gardés, leurs coordonnées seules masquées.
   - **Personnes** (`personNames`) : noms affichés des expéditeurs (e-mail, message d'origine) et de l'interlocuteur lu
     par l'IA, retirés (« [nom] ») dans les deux ordres (« DURAND Jeanne ») et, pour un nom de personne (2 à 4 mots, ni
     chiffre ni mot d'une boîte générique comme « Service Recrutement »), mot par mot à partir de 4 lettres (« Mme
     Durand », « Cordialement, Jeanne ») ; jamais un nom ou un mot du client (expéditeur affiché « Banque Exemple »).
   - **Coordonnées** : e-mails (même déguisés : « x [at] y.fr », `OBFUSCATED_EMAIL`), téléphones et liens (avec ou sans
     « http » : `cvTextForScoring`, `PERSONAL_LINK`) masqués partout, date limite comprise ; lignes de contact de la
     description retirées avant son découpage (`removePersonalContacts` : « Contact : … », « Tél. … », comme « Publier
     sans anonymiser »), pas sur les champs d'une ligne (elle retirerait un intitulé ou une compétence « Mobile »).
   - `status` (to_review, published, ignored), `deadline` telle qu'enregistrée (coordonnées masquées) et `deadlineDate`
     (AAAA-MM-JJ, lue comme l'application la lit : `parseOfferDate`, l'année manquante d'après la réception),
     `receivedAt`, `jobId` (offre publique de l'AO publié), critères de matching enregistrés pour l'AO.
3. **Offres** (`buildJobRagDocument`) : ce que montre `/jobs` et rien de plus (`isPublicJob` : actives, non expirées ;
   ni critères de matching ni champs internes), toutes organisations (`organisationId`), entreprise affichée, `aoId` pour
   une offre publiée depuis un AO (`aoOfferIdOfJob`). Coordonnées et liens masqués, lignes de contact retirées.
4. **Textes** : un résumé (non borné, quelques centaines de caractères), puis la description découpée par section
   (`parseDescription` : contexte, missions, profil, modalités), 1 500 caractères au plus par texte, titre de section
   (120 caractères au plus) compris. Chaque paragraphe est nettoyé avant d'être mesuré et coupé entre deux mots (un
   téléphone, un nom ou un emoji n'est jamais coupé en deux). Identifiants `<document>:resume`, `<document>:section:
   <rang>`, empreinte par texte (texte et métadonnées) et par document. Le document ne dépend que des données.
5. **Temps linéaire** (revue de sécurité : une offre de 65 535 caractères figeait le serveur 66 s à chaque passage) :
   expressions ancrées au début de leur suite ou bornées dans les modules partagés — `EMAIL` de `contact-mask.ts` et
   d'`anonymize.ts`, `OBFUSCATED_EMAIL`, `EMPTY_BRACKETS`, espaces avant un retour à la ligne, `CONTACT_LINE` limitée à
   sa ligne, `LABEL` et `cleanItem` de `description-sections.ts`, `PERSONAL_LINK` ; titre de section coupé avant tout
   nettoyage. Test de temps sur des textes hostiles (`offer-rag.test.ts`). Profite aussi à la publication des AO, à
   l'export CV et à la notation.
6. **Synchronisation du lecteur** : parcours complet de chaque route ; un document absent du parcours est à retirer
   (AO supprimé ou purgé après 365 jours ; offre désactivée, expirée ou supprimée).

## Conséquences

- **Données des organisations** : un seul jeton donne les AO de toutes les organisations (leurs clients, leurs tarifs,
  leurs critères) ; le système RAG doit être de Wise Associates et filtrer par `organisationId`. Restreindre plus tard à
  la plateforme = filtrer sur `organisationId === 'admin'` dans `loadAoRagPage`.
- **Résultat sur DEV** (avant les corrections des revues, mêmes volumes) : 354 AO (92 de la plateforme, 262 d'autres
  organisations ; 337 à valider, 17 publiés), 253 dates limites sur 253 lues ; aucun nom complet, adresse ni téléphone
  d'expéditeur ou d'interlocuteur retrouvé ; 43 offres publiques (6 issues d'un AO), aucun e-mail ni lien.
- **Limites** : un nom de personne écrit dans un AO sans être celui d'un expéditeur ou de l'interlocuteur lu par l'IA
  n'est pas reconnu ; un mot d'au moins 4 lettres d'un nom de personne est retiré partout dans l'AO (« Martin » aussi
  dans « Saint-Martin »).
- **Pas de changement de structure**, pas de nouvelle variable.
- **Mise en place** : déployer (le jeton `RAG_API_TOKEN` de l'ADR 0069 suffit). **Retour arrière** : revenir sur le code.

## Addendum du 2026-12-23 : adresses de l'original

Demande de l'utilisateur : ouvrir l'original d'un résultat depuis le système de matching. Règles pures
`src/lib/rag/rag-links.ts` (testées).

- **AO**, `url` : page de l'AO dans MBC (`/admin/candidats/<id>` pour la plateforme, `/recruiter/parametres/boites-ao/<id>`
  pour une organisation), qui demande une session de cette organisation. `sourceUrl` : annonce ou avis d'origine cité par
  l'e-mail (`ao_offer_details.sourceUrl`, ADR 0031), ou `null`.
- **Offres**, `url` : page publique sur www (`/jobs/<id>`).
- **Seul lien renvoyé d'un AO** : les liens des textes restent masqués. `sourceUrl` est écartée (`originalAdUrl`, revue de
  sécurité du jour) si elle n'est pas en http(s), porte un accès (`token=`, `key=`, `sig=`, session, mot de passe), un
  e-mail, un téléphone, une page personnelle (LinkedIn, Calendly, WhatsApp) ou le nom complet d'un expéditeur ou de
  l'interlocuteur. Dans le doute, `null` : le lien reste sur la page de l'AO dans MBC. Limites : un e-mail encodé
  autrement (base64) dans un lien de suivi ou une personne que l'IA n'a pas relevée passent ; l'annonce, sur le site du
  client, peut nommer quelqu'un.
- Champs ajoutés sans changer de sens aux autres : `OFFER_RAG_FORMAT_VERSION` reste 1. L'empreinte de chaque document
  change une fois (le lecteur relit les adresses), pas celle des textes : rien à revectoriser.
