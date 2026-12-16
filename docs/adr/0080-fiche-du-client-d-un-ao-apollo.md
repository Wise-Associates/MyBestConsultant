# 0080 — Fiche du client d'un appel d'offres : société et contacts chez Apollo

- Statut : accepté
- Date : 2026-12-16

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
  exige l'abonnement actif, les AO et MBC Search dans la formule, l'adresse vérifiée et une place du jour (quota `aoClient` de
  la formule, `plans.ts` : 30 en standard, 5 en formule gratuite ; 200 pour toutes) ; relire une fiche est libre. Une
  recherche en échec compte. « Rechercher à nouveau » : après 24 h, ou s'il manque quelque chose à la fiche.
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
