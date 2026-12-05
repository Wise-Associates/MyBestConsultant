# 0056. Publication LinkedIn par l'API de Buffer, sans Make

Date : 2026-11-22. Statut : accepté.

## Contexte

Depuis l'ADR 0015, la plateforme prépare chaque publication (textes, affiche `/api/social/poster/<id>.png`) puis
l'envoie au webhook d'un scénario Make. En production, le scénario ne faisait plus que trois choses :

1. webhook, filtré sur `event = job.published` et le mot de passe partagé ;
2. module « HTTP › Buffer » : `POST https://api.buffer.com`, mutation GraphQL `createPost` (canal LinkedIn, texte
   LinkedIn, `schedulingType: automatic`, `mode: shareNow`, affiche en image) ;
3. module HTTP de rappel : `POST /api/social/callback` avec `{"network":"linkedin","status":"published"|"failed"}`.

Le 2026-11-22, le compte Make n'a plus de crédits : plus aucune offre n'est publiée sur LinkedIn. Demande : ne plus
passer par Make et refaire ce scénario dans la plateforme, avec le compte Buffer existant.

## Décision

- **La plateforme appelle Buffer elle-même** (`src/lib/buffer.ts`) : même mutation que le module Make (éprouvée en
  production), clé API personnelle de Buffer (`Authorization: Bearer`, Buffer → Settings → API), délai de 15 s.
- **Le résultat est enregistré par le même code que le rappel de Make** (`handleCallback`, appelé directement par
  `deliverViaBuffer` dans `src/lib/social.ts`) : statuts, suivi des AO, tableau de bord et relances inchangés.
  « Publiée » = Buffer a créé le post (il le publie ensuite sur LinkedIn, en quelques secondes) : c'est ce que le
  scénario Make rappelait déjà. Buffer ne donne pas l'adresse du post LinkedIn à la création : pas de lien.
- **Buffer est prioritaire** : avec `BUFFER_API_KEY` et `BUFFER_LINKEDIN_CHANNEL_ID`, Make n'est plus appelé même
  si ses variables restent définies. Sans elles, l'ancien circuit Make fonctionne comme avant (retour arrière = retirer
  les deux variables). `/api/social/callback` reste en place pour Make.
- **LinkedIn seulement**, comme le scénario en service. Les autres réseaux activés dans `/admin/social` sont
  enregistrés « sautés » avec la raison, pour que la publication se conclue tout de suite au lieu d'attendre un rappel.
- **Erreurs** : clé refusée (401 ou `UNAUTHORIZED`), quota (429 ou `RATE_LIMIT_EXCEEDED`), erreur typée de la mutation
  (ex. image introuvable) ou réponse illisible = LinkedIn « échec » avec la raison, publication relançable.
  **Délai dépassé** : échec aussi, mais le message demande de vérifier sur Buffer avant de relancer (le post a pu être
  créé). Erreur après l'envoi (base injoignable) : la publication reste « envoyée », jamais déclarée en échec (une
  relance publierait deux fois), comme avec Make.
- **« Envoyer un test »** (`/admin/social`) : avec Buffer, lit le canal (`channel(input: { id })`) et vérifie qu'il
  existe et que c'est un canal LinkedIn, **sans rien publier** ; sinon, test envoyé à Make comme avant.

## Conséquences

- Plus de dépendance à Make ni à ses crédits pour LinkedIn ; une étape et un secret partagé en moins.
- Quotas de l'API Buffer par compte (offre gratuite : 150 requêtes par 15 min, 600 par jour) : largement au-dessus du
  volume d'offres publiées.
- La clé API de Buffer donne accès à tous les canaux du compte : variable serveur seulement, jamais `NEXT_PUBLIC_`.
- **Pas de publication depuis un poste local** : Buffer télécharge l'affiche depuis ses serveurs, son adresse doit être
  publique en https. Depuis `http://localhost`, Buffer refusait le post entier sans le créer ; la plateforme le dit
  maintenant avant l'appel (`imageUrlProblem`). En local, « Envoyer un test » (sans image) fonctionne ; une vraie
  publication demande un site déployé ou un tunnel https dans `NEXT_PUBLIC_APP_URL` (puis une nouvelle publication :
  « Relancer » reprend l'adresse d'affiche enregistrée).
- Ajouter un réseau (Instagram, X…) par Buffer = un canal et une variable de plus, et sa ligne dans `deliverViaBuffer`
  (Instagram demande `metadata.instagram`, voir le guide Make de `/admin/social`).
- Mise en place : `BUFFER_API_KEY` et `BUFFER_LINKEDIN_CHANNEL_ID` dans `.env.local`, en portée Preview de Vercel, et
  dans `/etc/mybestconsultant/app.env` sur le VPS (un humain) avant la mise en production ; relancer l'application ;
  « Envoyer un test » sur `/admin/social` ; puis « Relancer » les publications restées en échec pendant la panne.

## Mise à jour du 2026-11-26 : Facebook, Instagram et X par Buffer

Demande : publier aussi les offres sur les autres réseaux, avant l'agent « community manager ».

- **Un canal Buffer par réseau**, facultatif : `BUFFER_FACEBOOK_CHANNEL_ID`, `BUFFER_INSTAGRAM_CHANNEL_ID`,
  `BUFFER_X_CHANNEL_ID` (`CHANNEL_ENV`, `src/lib/buffer.ts`). Le canal LinkedIn reste obligatoire pour passer par
  Buffer : sans lui, l'ancien circuit (Make, puis LinkedIn direct en secours) garde la main, comme avant.
- **`deliverViaBuffer`** publie en parallèle, sur chaque réseau coché dans `/admin/social` qui a son canal, le texte
  propre au réseau (`captions`, déjà rédigé par `buildContent`) et la même affiche ; un réseau coché sans canal est
  « sauté » avec la variable à définir (`planBufferDelivery`, testé). Un réseau en échec n'empêche pas les autres :
  publication « partielle ».
- **Métadonnées exigées par Buffer** (schéma GraphQL lu le 2026-11-26) : Facebook `metadata.facebook.type = post` ;
  Instagram `metadata.instagram.type = post` et `shouldShareToFeed = true` (déjà dans le guide Make) ; rien pour X.
  Le canal X a le service `twitter` chez Buffer : « Envoyer un test » vérifie le service de chaque canal configuré.
- **Longueurs** (guide « Character limits » de Buffer) : Instagram 2 196, chaque retour à la ligne comptant double
  (`instagramLength`, légende ramenée à 2 150) ; X 280, chaque lien valant 23 (`xLength`, inchangé) ; Facebook
  5 000 (légende de 2 900 au plus, inchangée).
- **« Relancer » ne republie pas un réseau déjà publié** : la relance garde les résultats « publiés » de l'essai
  précédent et `deliverViaBuffer` ne renvoie que les autres. Avant, une relance après un échec sur Instagram aurait
  republié LinkedIn. Avec Make, rien ne change : Make reçoit toujours toute la publication et ses résultats
  repartent de zéro. Limite connue : si l'écriture des résultats de Buffer échoue juste après l'envoi, la publication
  reste « envoyée » sans eux, et une relance republierait ces réseaux (rare : la base doit être injoignable à ce moment).
- **Instagram** : la légende renvoie au « lien dans la bio » ; le lien de la bio du compte est à régler à la main.
  Un compte Instagram personnel n'accepte que les notifications de Buffer (`schedulingType: notification`) : il faut
  un compte professionnel.
- Mise en place : relier chaque compte à Buffer, puis définir sa variable (fichier local, portée Preview de Vercel,
  `/etc/mybestconsultant/app.env` sur le VPS par un humain), relancer l'application, « Envoyer un test », puis cocher le
  réseau dans `/admin/social`. Retirer une variable = réseau « sauté ».

## Mise à jour du 2026-12-05 : Facebook reçoit le texte de LinkedIn

- Le texte Facebook était un format court (accroche et 3 puces rédigées par l'IA) : il ne reprenait ni la description de
  l'offre publiée ni le profil recherché, alors que la version anonymisée relue dans MBC est complète. Facebook reçoit
  désormais **le même texte que LinkedIn** (`buildContent`, `src/lib/social-content.ts`) : contexte, description complète
  raccourcie section par section au-delà de 2 900 caractères (même borne que LinkedIn, bien sous les 5 000 de Facebook),
  avec son propre lien (`utm_source=facebook`) et ses hashtags (2 expertises et le contrat). Facebook replie lui-même un
  long message (« Voir plus »). L'anonymisation ne change pas : le texte vient de la même offre publique.
- Instagram et X gardent leur format court (limites de 2 196 et 280 caractères).
- Diffusion d'un appel d'offres **sans post relu** (LinkedIn non coché dans `/admin/social`, « Publier » de cette page,
  relance) : « Le projet » était le contexte rédigé à part par l'IA, qui répétait la phrase d'ouverture du post
  (« Wise Associates recrute pour… » deux fois de suite, constaté sur Facebook). Il est désormais `tenderProject`, comme à
  la relecture (ADR 0060) : `unreviewedCopy`, appliqué par `prepareLocked` (`src/lib/social.ts`) quand aucune version
  relue n'est transmise. Les offres qui ne viennent pas d'un appel d'offres gardent le contexte de l'IA.
