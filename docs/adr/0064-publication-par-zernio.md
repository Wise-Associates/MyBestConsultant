# 0064. Publication des offres par Zernio

Date : 2026-11-30. Statut : accepté.

## Contexte

Depuis l'ADR 0056, la plateforme publie les offres par l'API de Buffer, d'abord sur LinkedIn seul, puis (mise à jour du
2026-11-26) sur Facebook, Instagram et X avec un canal Buffer chacun. Buffer ne dit pas si le post est réellement paru
ni à quelle adresse, n'a pas de clé anti-doublon (un délai dépassé oblige à vérifier sur Buffer avant de relancer) et
ne fournit pas les statistiques des posts, dont le diagnostic « Visibilité réseaux sociaux » (2026-11-26) fait la
première priorité. Décision de l'utilisateur (2026-11-30) : publier par Zernio (https://zernio.com), en gardant Buffer
en secours. Un pilote Zernio (Instagram seulement, bouton de test dans `/admin/social`) existait depuis la v1 ; il n'a
jamais été configuré.

## Décision

- **Zernio est la voie prioritaire** (`src/lib/zernio.ts`) : avec `ZERNIO_API_KEY`, `ZERNIO_LINKEDIN_ACCOUNT_ID` et
  `ZERNIO_LINKEDIN_ORGANIZATION_URN`, ni Buffer ni Make ne sont appelés. Sans l'un des trois, la voie précédente
  (Buffer, puis Make) garde la main, comme avant : retirer une variable suffit pour revenir en arrière.
- **Un compte Zernio par réseau**, facultatif hors LinkedIn : `ZERNIO_FACEBOOK_ACCOUNT_ID` (et `ZERNIO_FACEBOOK_PAGE_ID`
  pour une autre page que celle choisie à la connexion), `ZERNIO_INSTAGRAM_ACCOUNT_ID` (compte professionnel ou
  créateur), `ZERNIO_X_ACCOUNT_ID`. Un réseau coché dans `/admin/social` sans compte est « sauté » avec la variable à
  définir (`planDelivery`, `src/lib/social-targets.ts`, commun à Zernio et Buffer).
- **Page entreprise LinkedIn obligatoire** : un compte LinkedIn connecté publie, sans `organizationUrn`, sur
  l'organisation par défaut ou sur le profil personnel du membre (doc. Zernio). L'adresse `urn:li:organization:<n>` est
  vérifiée avant toute publication.
- **Un post Zernio par réseau** (`POST /v1/posts`, `publishNow`), en parallèle, avec le texte du réseau et l'affiche à
  son adresse publique (Zernio la télécharge ; Instagram accepte le 4:5 de l'affiche). Un post par réseau plutôt qu'un
  seul pour tous : un refus de Zernio (doublon, compte déconnecté, solde) ne concerne alors qu'un réseau, et le
  résultat de chacun se lit sans ambiguïté.
- **Clé anti-doublon** `Idempotency-Key` = publication, réseau et numéro d'essai : une requête renvoyée après une
  coupure ne publie pas deux fois ; « Relancer » change de numéro (sinon Zernio rendrait l'essai échoué). Un contenu
  identique déjà envoyé au compte dans les 24 h est refusé (409) : l'état du post existant fait foi.
- **État final et adresse du post** : la réponse est lue pour le réseau (deux noms de champs coexistent dans la doc :
  `platformPostUrl` / `publishedUrl`, `errorMessage` / `error`) ; un post encore en cours est relu toutes les 4 s
  pendant 90 s au plus (`GET /v1/posts/<id>`). L'adresse du post publié est enregistrée dans le résultat du réseau
  (`url`), déjà affiché par `/admin/social`. **Une absence de confirmation n'est jamais une publication** : échec avec
  « vérifiez sur zernio.com avant de relancer » (une relance est sans risque : contenu identique refusé 24 h).
- **Échéance** : la publication tourne en arrière-plan dans les 300 s de la page, après la photo de l'affiche (qui peut
  en prendre une bonne part). Tout appel à Zernio est fini 15 s avant l'échéance (création bornée au temps restant,
  45 s au plus) ; avec moins de 15 s, le réseau n'est pas tenté (« relancez la publication »), pour que le résultat
  soit toujours enregistré.
- **Doublon d'un essai en échec** : si Zernio refuse aussi pendant 24 h le même texte quand le premier post a échoué
  (non vérifié sur un compte réel), le message le dit ; il faut alors attendre ou republier l'offre modifiée.
- **Résultats enregistrés comme un rappel de Make** (`handleCallback`), comme avec Buffer : statuts, suivi des AO,
  tableau de bord et relances inchangés. « Relancer » garde les réseaux déjà publiés et ne renvoie que les autres.
- **« Envoyer un test »** lit chaque compte configuré (`GET /v1/accounts/<id>` : réseau attendu, compte connecté) sans
  rien publier. Le bouton du pilote, qui publiait pour de vrai sur Instagram, est retiré.
- **Erreurs traduites** : clé refusée (401), solde insuffisant (402, X), compte déconnecté ou non autorisé (403), compte
  introuvable (404), limite de requêtes (429), service indisponible (503), délai dépassé (45 s pour la création).

## Conséquences

- **Coût** : comptes connectés facturés par Zernio (les 2 premiers gratuits, puis 6 $ par compte et par mois à la
  date de la décision) ; X facturé à chaque post sur un solde prépayé (0,015 $, 0,20 $ avec un lien : nos posts en
  ont toujours un). Ne connecter X qu'en connaissance de ce coût.
- **Données** : Zernio (ZERNIO SOFTWARE SL, Espagne, DPA applicable par ses conditions) ne reçoit que le texte public
  de l'offre et l'adresse de l'affiche, aucune donnée personnelle.
- **Limites de Zernio** : 25 posts par heure et par compte (le surplus attend), 100 par jour sur Instagram, 250 sur
  Facebook, 50 sur X.
- **Pas encore fait** : webhooks de Zernio (l'état est lu à l'envoi), statistiques des posts, lien vers le post publié
  ailleurs que dans `/admin/social`.
- **Mise en place** : créer l'espace sur zernio.com, connecter les comptes, relever leurs identifiants et la page
  LinkedIn, puis définir les variables (fichier local, portée Preview de Vercel, `/etc/mybestconsultant/app.env` sur le
  VPS par un humain), relancer l'application, « Envoyer un test », cocher les réseaux. Pas de publication depuis un
  poste local : l'affiche doit être à une adresse https publique.
