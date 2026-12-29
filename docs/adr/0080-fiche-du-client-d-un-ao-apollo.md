# 0080 — Fiche du client d'un appel d'offres : société et contacts chez Apollo

- Statut : accepté, complété le 2026-12-16 (accès et quotas remplacés : voir le complément en fin de document)
- Date : 2026-12-16
- Complété par l'ADR 0089 (2026-12-28) : dossier complet du client, sur sa propre page, avec recherche web. **La section de la
  page de l'offre et sa route sont retirées** : cette recherche est la première étape du dossier

## Contexte

Demande de l'utilisateur : sur la page d'un appel d'offres (`/recruiter/parametres/boites-ao/<offre>`), une section avec
la société du client et ses contacts, tirés de l'API d'Apollo, entièrement automatique, l'IA dirigeant la recherche. La
page ne montrait que l'interlocuteur lu dans l'e-mail. Choix de l'utilisateur, sur proposition :

1. la recherche part **à la première ouverture de l'offre**, pas à la réception (des crédits pour des offres ignorées) ;
2. elle porte sur **le client affiché**, c'est-à-dire la société de l'expéditeur (ADR 0004) ; pour un client final cité par
   l'AO, sa société seulement, **jamais de contact** : l'approcher directement contournerait l'intermédiaire ;
3. contacts : l'interlocuteur de l'e-mail, complété, et **deux décideurs au plus** choisis par l'IA.

## Décision

- **L'IA propose, le code vérifie et demande** (`src/lib/ao/client-lookup/`). Première question : domaine du client, client
  final, fonctions à chercher. Seconde : qui retenir dans la liste numérotée des employés trouvés (intitulés seulement).
  L'IA ne reçoit ni coordonnée ni le nom des personnes connues de l'AO (expéditeur, interlocuteur ; un autre nom écrit dans
  une phrase peut rester) et n'écrit jamais une demande à Apollo.
- **Jamais une autre société** : celle d'Apollo n'est montrée que si son domaine est celui de l'expéditeur, et que l'IA le
  donne pour le client (un AO peut venir d'un portail d'annonces), si les noms désignent la même société (`sameCompanyName`) ou si son domaine est le nom du client collé (`isExpectedCompany`). Sinon
  « introuvable ». Un client final doit figurer parmi les sociétés citées par l'AO. L'interlocuteur n'est cherché qu'avec
  son adresse ou un domaine vérifié, et affiché que si c'est bien lui (`isSamePerson`).
- **Avertissement d'usurpation** (`domainWarning`, revue de sécurité du 2026-12-16) : un fraudeur qui signe du nom d'un vrai
  acheteur, depuis un domaine imité, obtiendrait la fiche de cet acheteur à côté de sa propre adresse. Quand l'AO ne vient
  pas du domaine de la société reconnue, la page le dit en tête de la fiche, avant toute adresse.
- **Intitulés courts** (4 mots au plus, imposé par le code) : Apollo exige presque tous les mots. Essais du 2026-12-16 chez
  une ESN : 2 personnes pour quatre intitulés longs, 12 pour « achats, acheteur, procurement, purchasing ».
- **Coût : 5 crédits au plus** (société, client final, interlocuteur, deux décideurs ; la recherche d'employés est
  gratuite, rien n'est facturé pour une société ou une personne introuvable). Société et personnes déjà trouvées par
  l'organisation sont relues sans crédit. Verrou par offre : deux onglets ne paient pas deux fois.
- **Ne part pas seule** avant 3 secondes sur l'offre (les flèches ← → font défiler les offres), ni pour une offre ignorée
  ou reçue depuis plus de 90 jours : bouton « Rechercher le client ».
- **Une route, pas une Server Action** (`/api/recruiter/ao/client/<offre>` : GET relit, POST cherche) : le navigateur
  exécute les Server Actions une par une, une recherche d'une minute retiendrait « Publier ».
- **Accès** : recruteur de la session, offre de son organisation (et qu'il peut ouvrir une fois publiée, ADR 0043). Chercher
  exige l'abonnement actif, les AO et MBC Search dans la formule, et l'adresse vérifiée ; relire une fiche est libre. Un quota
  par jour s'y ajoutait, remplacé le jour même par une ouverture par organisation (complément en fin de document). « Rechercher à nouveau » : après 24 h, ou s'il manque quelque chose à la fiche.
- **Données** : collection `ao_client_profiles` (4 attributs, aucune permission client) : la fiche de l'offre (même
  identifiant), les sociétés et les personnes trouvées. **90 jours** à partir de la plus ancienne donnée de la fiche, puis
  purge (`/api/cron/mbc-search-purge`). La fiche part aussi avec l'offre ; les sociétés et personnes gardées pour être
  relues sans crédit restent jusqu'à leurs 90 jours ; tout part avec l'organisation. À part de `mbc_reveals` : un
  contact de client n'est pas un candidat, et `mbc_reveals` sert aux exemples d'affinage.
- Ni téléphone portable (8 crédits), ni e-mail personnel. Rien n'est publié avec l'offre.

## Conséquences

- **RGPD** : l'adresse de l'interlocuteur est envoyée à Apollo pour le compléter. Les personnes contactées doivent
  apprendre l'origine de leurs coordonnées au premier message (la page le rappelle). À ajouter par un humain au registre
  des traitements et à la politique de confidentialité si elles ne citent pas Apollo pour cet usage.
- Personne qui demande l'effacement de ses données : console Appwrite, collection `ao_client_profiles`, documents dont
  `dataJson` contient son adresse.
- **La purge manquait en production** : `mbc-search-purge` n'était que dans `vercel.json`, ni dans `deploy/crontab` ni dans les
  tâches acceptées par `deploy/mbc-cron.sh` (`cron-jobs.test.ts` le vérifie désormais) ; elle y est ajoutée et supprime aussi les profils révélés de MBC Search (ADR 0018).
- La fiche dépend de ce qu'Apollo sait : organismes publics et petites structures y sont peu présents.
- Réglée pour les recruteurs ; `/admin/candidats` n'a pas la section (`clientApi` absent), le cœur est réutilisable.

## Mise en place (dans cet ordre, DEV puis production, production par un humain)

1. `npm run schema:push -- dev|prod` (collection `ao_client_profiles`, vérifier ses attributs et index « available »).
   **Toujours avant la variable** : variable sans collection, la section répond « indisponible », et la suppression d'un AO
   et la purge des AO échouent.
2. `APPWRITE_COLLECTION_AO_CLIENT_PROFILES=ao_client_profiles` (fichier local, Preview de Vercel,
   `/etc/mybestconsultant/app.env`) ; `APOLLO_API_KEY` y est déjà pour MBC Search et doit ouvrir `organizations/enrich`.
3. Déployer. Sans la variable ou la clé, la section n'est pas affichée : le code peut être déployé avant.

Retour arrière : supprimer la collection dans la même opération que le retrait de la variable (sinon plus de purge).

## Complément du 2026-12-16 : Wise Associates seulement, sans limite par jour, et e-mail de prise de contact

Demandes de l'utilisateur. Ce complément remplace les quotas et l'ouverture à toutes les formules décrits plus haut.

- **Ouverte organisation par organisation** : interrupteur « Fiche client AO » de la liste Admin → Entreprises
  (`tenant_details.aoClientLookup`, noté au journal de l'admin), **fermée par défaut**. La page et la route le vérifient.
  Fermée : ni section, ni lecture des fiches déjà faites (gardées jusqu'à leurs 90 jours).
- **Plus de quota par jour** (`aoClient`, `aoClientOrg`, `aoClientAll` retirés, offres sur mesure comprises : la valeur
  enregistrée est ignorée). Le quota protégeait les crédits d'une inscription libre ; l'ouverture par l'admin le remplace.
  Restent les bornes d'une recherche : 5 crédits, une à la fois par offre, données de moins de 90 jours relues sans payer,
  « Rechercher à nouveau » après 24 h ou s'il manque quelque chose. Les conditions d'abonnement, de formule et d'adresse
  vérifiée ne changent pas.
- **E-mail de prise de contact** : un clic sur l'adresse d'un contact propose le texte fourni par l'utilisateur, rempli sans
  IA (contact, intitulé sans sa référence, référence lue dans l'intitulé, la description ou l'objet, recruteur). Relu et
  modifié, il s'ouvre dans un nouveau message d'IONOS Webmail ; MBC n'envoie rien. Le texte présente Wise Associates : même
  interrupteur que la fiche. Une autre organisation ouverte un jour proposerait ce texte : le rendre réglable avant.
- **Adresse d'IONOS** (`https://mailbusiness.ionos.fr/appsuite/#app=io.ox/mail&mailto=…`) : format avec lequel Open-Xchange
  App Suite s'inscrit lui-même pour les liens « mailto: », lu le 2026-12-16 dans le code que le webmail envoie au navigateur
  (8.46.7) ; pas une interface documentée d'IONOS, elle peut changer. Deux limites constatées :
  - le recruteur doit d'abord se connecter : la redirection de connexion décode l'adresse une fois de trop et ne garde que
    le destinataire, quel que soit le codage. Le texte est donc aussi copié, à coller ;
  - adresse trop longue : erreur 431 pendant cette même redirection (2 891 caractères acceptés, 3 291 refusés). Au-delà de
    2 500, destinataire et objet seulement, texte à coller.
- Écarté : envoi par MBC (SMTP), qui n'aurait ni la signature ni les messages envoyés du recruteur ; lien « mailto: » simple,
  qui n'ouvre IONOS que si chaque poste est réglé ainsi.

**Mise en place, dans cet ordre** (production par un humain) : 1. `npm run schema:push -- dev|prod` (attribut
`tenant_details.aoClientLookup`, « available » dans la console) ; 2. déployer ; 3. Admin → Entreprises : ouvrir « Fiche client
AO » pour Wise Associates. `APPWRITE_COLLECTION_TENANT_DETAILS` doit être définie. Code déployé avant l'attribut : la
fonction est fermée pour tous et l'interrupteur répond par une erreur, rien d'autre ne casse. **Retour arrière** : fermer
l'interrupteur ; revenir au code d'avant rouvre la fonction à toutes les organisations, avec ses quotas.

## Complément du 2026-12-22 : texte rédigé par l'IA et envoi depuis la boîte du recruteur

Demandes de l'utilisateur : un e-mail « assisté », dont la valeur par défaut est rédigée, et une boîte d'envoi à régler
pour ne plus copier le texte dans une messagerie. Choix faits avec lui : boîte **de chaque recruteur** (pas une adresse
commune), **copie dans ses « Envoyés »**, **champ de consigne** pour faire réécrire, e-mail proposé **au même endroit**
(contacts de l'étape 1). Ce complément remplace « MBC n'envoie rien » et l'envoi par SMTP « écarté » plus haut : les deux
raisons de l'écart (pas de signature, pas de trace dans les messages envoyés) sont traitées.

- **Texte rédigé par l'IA à l'ouverture** de la fenêtre, d'après l'offre (intitulé, référence, client, lieu, démarrage,
  durée, compétences, 4 000 caractères de l'AO entre délimiteurs) et le texte de Wise comme modèle (présentation du cabinet
  gardée, rien d'inventé). Ligne « Publication des AO » de Config IA (`PUBLICATION_AI`), journal `ao-client-email`.
  **L'IA n'écrit que le corps** : l'appel (« Bonjour <nom> », nom seulement pour une personne) et la formule finale
  (« Cordialement » puis la signature de la boîte, sinon le nom du recruteur) sont ajoutés par le code ; le nom et
  l'adresse du contact ne sont pas envoyés à l'IA. **Consigne** (500 caractères) : le texte actuel est réécrit, appel et
  formule finale gardés tels que le recruteur les a laissés ou retouchés (`splitBody`) ; « Revenir au texte précédent »
  annule la dernière réécriture. IA indisponible, réponse illisible ou plafond atteint : premier texte = texte type
  d'avant, signalé ; réécriture = message, le texte reste. Règles : `client-email.ts`, `client-email-ai.ts` (testés).
- **Boîte d'envoi** dans « Mon profil » (`/recruiter/profil#envoi-ao`, même ouverture par l'admin ; retrait toujours
  permis) : adresse, mot de passe (chiffré avec `AO_CREDENTIALS_KEY`, lié au compte, aux deux serveurs et à l'identifiant,
  jamais renvoyé au navigateur), signature facultative, et **messagerie** à choisir (demande du même jour) : **IONOS
  (ionos.fr)** par défaut (`smtp.ionos.fr` 465, `imap.ionos.fr` 993), **Gmail / Google Workspace** (`smtp.gmail.com` 465,
  `imap.gmail.com` ; mot de passe d'application obligatoire, expliqué dans le formulaire) ou **autre messagerie**
  (serveurs et identifiant saisis ; SMTP 465 ou 587 seulement, TLS exigé). Messageries proposées : `SENDER_PRESETS`,
  reconnues sur une boîte enregistrée par `presetOf`. **Gmail range lui-même chaque message envoyé par son SMTP dans
  « Messages envoyés »** : pour lui (`serverKeepsSentCopy`), MBC ne dépose pas de copie (elle apparaîtrait en double) et ne
  teste pas l'IMAP (il peut être désactivé dans le compte). « Tester et enregistrer » vérifie l'envoi (SMTP) puis la
  réception (IMAP) et cherche le dossier des messages envoyés (`\Sent`, sinon un nom usuel) ; rien n'est enregistré si un
  test échoue. Serveurs vérifiés comme ceux des boîtes AO : nom d'hôte exigé dès la saisie, puis `resolvePublicHost`
  (adresses publiques, connexion à l'adresse vérifiée, certificat vérifié). Collection `ao_email_senders` (document = compte), supprimée avec le compte,
  le membre retiré et l'organisation. Code : `email-sender-input.ts` (testé), `email-sender.ts`.
- **Envoi** : message construit une fois (texte brut, `From` = nom du recruteur et adresse de sa boîte), envoyé par sa
  boîte, puis déposé dans ses « Envoyés » (IMAP APPEND ; dossier enregistré disparu : celui que la boîte désigne
  maintenant, gardé ensuite, `depositCopy`) ; une copie impossible n'annule pas l'envoi et est dite. **Le serveur n'écrit
  qu'aux adresses que la page montre pour l'offre** (interlocuteur lu, sinon expéditeur hors veille, contacts Apollo de la
  fiche : `clientRecipients`), adresses simples seulement : la route ne peut pas servir de relais. Objet sur une ligne,
  200 caractères ; message de 5 000. **Pas de double envoi** : le même message (objet et texte) au même contact est refusé
  tant que sa marque existe (document « slot » de `ao_sync_state`, `takeOnceMark`, purgé après 7 jours ; retirée si
  l'envoi échoue) — une réponse perdue après l'envoi ne fait pas renvoyer l'e-mail au client par « Réessayer », et la
  fenêtre dit alors de vérifier les messages envoyés. Échange SMTP par la connexion de bas niveau de nodemailer
  (`SMTPConnection`), fermée par le code au-delà de 45 s (ses délais ne bornent que l'attente entre deux réponses ; couper
  le socket d'origine laissait la session TLS ouverte : vérifié contre un serveur de test, comme l'arrêt du processus
  qu'aurait causé un événement `error` sans écouteur, d'où les écouteurs sur la connexion SMTP et IMAP). IONOS reste
  proposé (sans boîte, seul moyen).
- **Texte de l'IA et injection** : l'AO est une donnée venue de l'extérieur. Ses délimiteurs sont retirés de son texte (il
  ne peut pas en « sortir » pour écrire une consigne) et ses coordonnées personnelles aussi (`removePersonalContacts`).
  Un texte de l'IA qui contient un lien (`http`, `www`) ou une adresse e-mail absents du modèle, du texte actuel et de la
  consigne est écarté (`foreignLinks`) : texte type pour un premier texte, message pour une réécriture. Ni les numéros ni
  les noms de domaine sans `http` / `www` ne sont cherchés (dates, références, « ASP.NET/C# » en auraient l'air) : le
  recruteur relit avant d'envoyer, l'envoi n'est jamais automatique.
- **Routes** (et non Server Actions, qui retiendraient « Publier ») : `POST /api/recruiter/ao/client/<offre>/email`
  (rédaction) et `…/envoi`, cœur `client-email-server.ts` : demande venue d'une page du site, recruteur, organisation
  ouverte par l'admin, offre qu'il peut voir, abonnement actif et adresse vérifiée (`clientEmailDenial`).
- **Plafonds du jour** (garde-fous, pas des quotas de formule : `CLIENT_EMAIL_DAILY_LIMITS`) : 300 textes de l'IA et
  200 envois par organisation ; tests de boîte : 20 par recruteur, 30 par organisation, et, communs avec les boîtes AO,
  10 par boîte visée (serveur SMTP et serveur IMAP, chacun avec l'identifiant : le test SMTP dit à lui seul si un mot de
  passe est le bon) et 500 pour la plateforme.

**Mise en place, dans cet ordre** (production par un humain) : 1. `npm run schema:push -- dev|prod` (collection
`ao_email_senders`, puis `schema:check`) ; 2. `APPWRITE_COLLECTION_AO_EMAIL_SENDERS=ao_email_senders` (fichier local,
Preview de Vercel, `/etc/mybestconsultant/app.env`), seulement une fois la collection créée ; 3. déployer. Sans la
variable : texte rédigé par l'IA, ouverture dans IONOS seulement. `AO_CREDENTIALS_KEY` doit être définie (déjà exigée par
les boîtes AO). **Retour arrière** : retirer la variable masque l'envoi ; ne pas la retirer tant que la collection
contient des boîtes (la suppression des comptes en dépend) : supprimer la collection dans la même opération.
**Non vérifié** à la livraison : envoi réel par IONOS et dépôt de la copie (mot de passe d'une vraie boîte nécessaire),
nom du dossier des messages envoyés chez IONOS.

## Complément du 2026-12-22 (2) : recherche du client mise en forme par l'IA

Constat de l'utilisateur : pour un AO dont le client est « COVEA TRANSVERSE — MAAF » (Niort), la fiche disait « Société
introuvable », alors que l'assistant d'Apollo trouvait MAAF Assurances (maaf.fr, 3 600 personnes). Deux causes :

- `organizations/enrich` ne cherche une société **que par son domaine** (paramètre `domain`, seul accepté) : quand l'IA ne
  donnait pas de domaine (« vide plutôt que deviné »), la demande par `name` ne pouvait rien trouver.
- le nom cherché était le « Client » écrit dans l'AO, ici composé d'une entité interne et d'une marque : aucune fiche ne
  porte ce nom.

Décision (demande « use ai assistant to format the query ») : **l'IA met en forme la recherche**, comme l'assistant
d'Apollo. Elle propose de 1 à 3 recherches (`recherches` : nom et domaine du site officiel), la plus probable d'abord : un
« Client » composé se cherche par la marque ou la société (« MAAF Assurances », maaf.fr), puis par le groupe (« Covéa »,
covea.fr) ; le domaine est le plus probable même sans certitude, puisqu'il est vérifié. **Le code vérifie toujours** :

- chaque nom proposé doit être une partie du « Client » écrit (`clientNameParts` : tirets entourés d'espaces, « / », « | »,
  « · », virgules, parenthèses) au sens de `sameCompanyName`, ou l'inverse (`belongsToClient`) ; sans client écrit, la
  société de l'expéditeur. Un autre nom (une autre société de l'AO, une invention) est écarté avec son domaine ;
- Apollo n'est interrogé que par domaine, sur les **2 premières** recherches qui en ont un (`MAX_COMPANY_TRIES`) ; la
  première société dont le nom est celui de la recherche (ou le domaine celui de l'expéditeur) l'emporte ; une autre
  société rendue pour un domaine supposé est écartée (1 crédit perdu au plus par essai : Apollo ne facture que ce qu'il
  trouve). `MAX_CREDITS` passe de 5 à 6 ;
- sans aucun domaine, rien n'est demandé à Apollo et la fiche le dit (« Site de … inconnu »).

Une fiche « introuvable » peut être recherchée de nouveau tout de suite (`canRefresh`) : rien n'est payé tant qu'Apollo ne
trouve rien, et la recherche, mise en forme autrement, peut aboutir. Écarté pour l'instant : la recherche gratuite de
sociétés par nom approché d'Apollo (non vérifiée avec la clé de la plateforme : à essayer avant de s'en servir, un essai
mal réglé coûterait un crédit par recherche).

## Complément du 2026-12-23 : destinataire modifiable et test à soi-même

Demande de l'utilisateur : modifier l'adresse du contact avant d'envoyer, et recevoir d'abord l'e-mail soi-même pour le
voir. Choix de l'utilisateur : **n'importe quelle adresse** (et non les seuls contacts de l'offre et ses propres
adresses, proposé comme plus sûr).

- Fenêtre : champ « À » modifiable, rempli avec le contact cliqué (« Rétablir » ramène son adresse) ; une seule adresse
  simple (`PLAIN_EMAIL`), sinon « Envoyer » et l'ouverture dans IONOS sont bloqués. **« M'envoyer un test »** envoie
  l'e-mail tel quel à la boîte d'envoi du recruteur ; la fenêtre reste ouverte pour l'envoyer ensuite au client.
- Serveur (`client-email-server.ts`) : le destinataire n'est plus limité aux contacts de l'offre (`clientRecipients`
  ne sert plus qu'au nom de « Bonjour <nom> ») ; une autre adresse est écrite sans nom. Vers sa propre adresse (boîte
  d'envoi ou connexion) : à son nom, sans la marque anti-doublon (un test peut être refait).
- Ce qui protège encore : recruteur connecté à l'adresse vérifiée, organisation ouverte par l'admin, abonnement actif,
  demande venue d'une page du site, 200 envois par organisation et par jour (tests compris), même message refusé une
  seconde fois au même destinataire. **Risque accepté** : une session volée pourrait écrire à n'importe qui depuis la boîte
  du recruteur, dans la limite de ce plafond (avant, seulement aux contacts de l'offre).

## Complément du 2026-12-29 : l'e-mail s'appuie sur le dossier du client

Voir le complément du 2026-12-29 de l'ADR 0089 (point 5) : projets publiés de la direction qui a le besoin, besoins écrits
dans l'AO, mise en page fixe en texte brut. Les points de douleur trouvés sur le web n'y sont jamais donnés à l'IA.
