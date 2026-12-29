# 0089 — Dossier complet du client d'un appel d'offres : Apollo, puis recherche web par l'IA

- Statut : accepté
- Date : 2026-12-28, complété le 2026-12-29 (projets de la direction qui a le besoin, e-mail : voir la fin du document)
- Complète l'ADR 0080 (fiche du client chez Apollo) et en retire la section de la page de l'offre

## Contexte

Demande de l'utilisateur du 2026-12-28 : « i want more contacts and more deeper on enterprise history, tree, reason of the
post, info about projects made. For results, if no is returned by apollo, we need to go deeper with claude sonnet or gpt
model. Create a whole page for this search details ». La fiche de l'ADR 0080 donne une société et trois contacts au plus, et
rien quand Apollo ne connaît pas la société. Puis, le même jour, la première version gardant cette fiche au-dessus du lien :
« do not show few things on the apollo client potential, show directly the button that redirect to the entire list of search ».

## Décision

1. **Une page à part**, `/recruiter/parametres/boites-ao/<offre>/client`, ouverte par le bouton « Dossier client complet » de la
   page de l'offre, qui **ne montre et ne cherche plus rien du client** : aucun crédit n'est dépensé en parcourant les offres.
   La recherche part à la première ouverture de la page du client, jamais seule pour une offre ignorée ou de plus de 90 jours.
   La fiche de l'ADR 0080 (identification du client, interlocuteur, deux décideurs) en est la première étape ; sa route
   `/api/recruiter/ao/client/<offre>` est supprimée.
2. **Contenu** : pourquoi cet appel d'offres (extraits de l'AO, faits publiés et hypothèses séparés), 10 contacts au plus
   classés par rôle, histoire, groupe et projets de la société, points de douleur de ses projets, sources numérotées. Client final : sa société seulement,
   **aucun contact** (choix du 2026-12-16, ADR 0080).
   **Points de douleur des projets** (demande du même jour : « can we integrate some "pain project" of the enterprise ? », puis
   « i meant pain point project ») : ce qui pose problème dans les projets du client, un angle pour lui écrire. Deux origines :
   l'AO lui-même, avec la phrase recopiée mot pour mot (question sur la raison de l'AO), et les autres projets de la société,
   avec la page qui publie le problème (question sur la société, 8 recherches web au plus au lieu de 6). Aucune question de
   plus à l'IA, jamais une déduction : une liste vide sinon. Au recruteur seulement, pas repris dans l'e-mail au client
   (depuis le 2026-12-29, ceux que dit l'AO le sont, en termes positifs ; ceux du web toujours pas : complément).
3. **Apollo d'abord** : achats, informatique et métier de la mission, 7 crédits au plus en plus des 6 de la fiche. **Le web
   ensuite** : histoire, groupe, projets, points de douleur et raison y sont toujours cherchés ; des personnes, seulement si Apollo en donne moins
   de trois. Apollo en panne ou sans crédit n'arrête pas le dossier : le web le remplit, les contacts restent « à compléter ».
4. **Claude Sonnet 5.6, puis GPT-6.2** s'il échoue, est coupé, ne trouve aucune page ou rend une réponse illisible. Appels
   directs, hors du routeur et de Config IA (seules ses clés servent) : la recherche web n'existe que chez ces deux
   fournisseurs. Outil `web_search_20250305` : il rend la liste des pages, que le code compare aux sources citées. Le repli
   automatique d'Anthropic en cas de refus n'est pas activé : GPT est le repli.
5. **L'IA cherche, le code vérifie** (`src/lib/ao/client-dossier/`) :
   - une information sans lien vers une page que la recherche a vraiment rendue est écartée, et leur nombre est affiché ;
   - un extrait de l'AO doit y figurer mot pour mot ;
   - une recherche qui porte sur une autre société est rejetée ;
   - un site officiel que la recherche n'a pas ouvert n'est pas retenu ; Apollo n'est interrogé sur des personnes qu'au
     domaine d'une société reconnue : un AO peut se faire passer pour un client ;
   - l'avertissement « vient d'un autre domaine » (ADR 0080) est recalculé quand le dossier trouve la société après la fiche ;
   - **site d'Apollo comparé au site demandé** (cas du premier dossier réel : une administration dont la fiche portait le site
     et les adresses d'un syndicat de ses agents ; leur écrire là révélerait une appartenance syndicale, RGPD art. 9). S'ils
     diffèrent (`hasOtherSite`), la page avertit, masque les adresses qui ne sont pas au nom du site demandé, et la recherche
     web comme celle des personnes partent du site demandé (`siteOf`). Sous-domaine, autre extension et sites en gouv.fr :
     même organisation. Fiches enregistrées avant ce contrôle : revues dès qu'une recherche part (`redoesLookup`) ;
   - aucune adresse, aucun lien ni téléphone écrit par le modèle n'est affiché.
6. **Personnes trouvées sur le web** : nom et fonction publiés pour leur poste, avec la page qui les cite. Réseaux sociaux et
   revendeurs de coordonnées exclus (`BLOCKED_SITES`, demandé au fournisseur et revérifié). Coordonnées demandées à Apollo,
   jamais devinées.
7. **Échec d'une partie** : les autres sont gardées et affichées. « Compléter la recherche » ne refait que ce qui manque ;
   « Rechercher à nouveau », après 24 heures, refait tout et garde l'ancien résultat d'une partie qui échoue. Un contact déjà
   payé n'est jamais perdu. L'identification du client est refaite aussi (`redoesLookup`), y compris quand l'AO n'en donnait
   pas : elle n'a plus d'autre bouton, un client mal lu le serait resté 90 jours. Une société déjà trouvée n'est pas remplacée
   par une réponse vide (`keepsPrevious`).
8. **Sans limite par jour**, comme la fiche : même interrupteur « Fiche client AO » (Wise Associates seulement), mêmes
   vérifications. Un dossier à la fois par offre.
9. **Aucune structure nouvelle** : deux genres de plus dans `ao_client_profiles`, `dossier` (propre à l'offre) et `research`
   (recherche sur une société, partagée 90 jours par les AO de l'organisation). Purge, suppression avec l'offre et avec
   l'organisation s'appliquent. Un dossier trop long perd d'abord ses filiales, puis hypothèses, extraits, faits et points de
   douleur (`fitDossier` : 20 000 caractères par document).

## Conséquences

- **Coût** : 13 crédits Apollo au plus (6 pour la fiche, 7 ensuite) et 0,50 à 0,70 $ d'IA par dossier, **à suivre** sur les premières recherches
  (`/admin/ia-consommation`, fonction « AO : dossier du client (recherche web) » ; recherches web comptées, `WEB_SEARCH_USD`). Une société déjà
  étudiée pour un autre AO ne se repaie pas.
- **Durée** : jusqu'à cinq minutes. Recherches web arrêtées à 270 s, derniers appels d'Apollo et de l'IA commencés à 240 s :
  la route s'arrête à 300 s et le dossier doit être enregistré avant. Page quittée : le serveur termine.
- **Données personnelles** : le texte de l'AO, sans son interlocuteur ni coordonnées connues, part chez Anthropic, et chez
  OpenAI en repli (`store: false`), quel que soit le modèle choisi dans Config IA. À ajouter au registre des traitements, avec
  les personnes citées par des pages publiques.
- **Premier dossier réel** (poste local, base DEV, 2026-12-28) : 0,66 $ d'IA (deux recherches web, 0,21 $ et 0,44 $, faites avec 6
  recherches au plus sur la société), moins d'une minute. Repli GPT pas encore essayé avec le vrai service : ouvrir un dossier
  sans clé Claude avant la mise en production.
- **Limite connue** : le site demandé à Apollo vient de l'IA (ou de l'expéditeur de l'AO). Si l'IA donnait elle-même le site
  d'un autre organisme du même nom, rien ne le signalerait. Une adresse masquée reste 90 jours dans le cache des personnes de
  l'organisation (`person`), jamais affichée.
- **Dossiers enregistrés avant les points de douleur** : toujours lus (`painPoints` à null, `lacksPainPoints`). « Compléter la
  recherche » y est proposé et ne refait que les deux questions à l'IA, sans crédit Apollo. Un champ ajouté plus tard à un
  document enregistré doit rester facultatif de la même façon : sinon le document, déjà payé, est ignoré.

- **Avertissement d'usurpation** (AO venu d'un autre domaine que celui de la société) : affiché en tête du dossier seulement ;
  la page de l'offre ne le montre plus, puisqu'elle ne cherche plus la société.

## Mise en place

Rien à créer ni à régler si la fiche de l'ADR 0080 fonctionne : même collection, même clé Apollo, clés Claude et OpenAI de
Config IA (sinon `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`). La recherche web doit être permise dans la console Anthropic
(réglages de l'organisation). Retour arrière : l'ancien code ignore les documents `dossier` et `research`, purgés à 90 jours ;
il ne supprime pas le dossier avec l'offre.

## Complément du 2026-12-29 : projets de la direction qui a le besoin, et e-mail qui s'en sert

Demande de l'utilisateur : « Can we be more precise on projects list of the entreprise ? it should in the same department of
the announcement (job offer ou tender) that we search for "pain point", "project connu" », puis « according to these info,
well format me the email proposition ». La question sur la société rendait les projets de toute l'entreprise : pour un AO de
la direction des risques, des projets RH ou immobiliers.

Choix de l'utilisateur, parmi ceux proposés :
- « department » = **la direction (métier) et le département géographique** : la direction d'abord, puis les projets menés dans
  le département du lieu de la mission en tête de liste ;
- l'e-mail cite **les projets publiés et les besoins écrits dans l'AO, jamais les problèmes trouvés sur le web** ;
- **texte brut bien présenté**, pas d'e-mail en HTML (« Ouvrir dans IONOS » et « Copier » ne gardent que du texte).

Décision :

1. **Une partie de plus, `direction`**, cherchée en même temps que les autres : une question de plus au modèle qui cherche sur
   le web (`DIRECTION_PROMPT`, 6 recherches au plus), qui lit l'AO, reconnaît la direction et ne cherche que ses projets (6 au
   plus) et ses points de douleur (5 au plus). Chez le client final s'il y en a un : c'est là qu'est le besoin.
2. **Propre à l'offre**, et non dans `research`, partagé par les AO d'une même société : deux AO d'un client viennent souvent de
   deux directions. **Son propre document** (genre `direction`) : rangée dans celui du dossier, elle dépassait les 20 000
   caractères et faisait couper le reste (extraits de l'AO, points de douleur). Lu, écrit et supprimé avec lui
   (`clientDocumentIds`, `store.ts`).
3. **Le code vérifie** (`parseDirection`), en plus des règles du § 5 :
   - un projet doit dire ce qui le rattache à la direction (`rattachement`, affiché), sinon il est écarté et compté ;
   - la direction est dite « citée par l'appel d'offres » seulement si son nom y figure, sinon « déduite par l'IA » ;
   - le département d'un projet n'est retenu que si la page donne un lieu ; c'est le code qui le compare à celui de la mission
     et range la liste. Numéro de département, pas de région : La Défense (92) et Paris (75) sont différents ;
   - direction non reconnue : aucun projet ne lui est prêté ;
   - `part` dit chez qui la direction a été cherchée : celle d'un client final que l'AO n'a plus n'est pas reprise.
4. **Page** : carte « Projets de la direction concernée », points de douleur dans l'ordre AO, direction, reste de la société.
   Ce qui concerne le reste de la société est replié (ouvert si rien n'a été trouvé pour la direction), sans répéter un projet
   déjà montré (`outsideDirection`).
5. **E-mail au client** (ADR 0080) : `factsFor` donne à l'IA trois projets au plus (**nom, années et lieu seulement** : leur
   description, écrite d'après le web, peut citer un retard) et les phrases de l'AO qui disent ses besoins, vérifiées mot pour
   mot, sauf un incident ou un problème non classé ; la direction seulement si l'AO la nomme. Un projet dont le nom porte un nom
   de domaine n'est pas donné : il deviendrait un lien dans l'e-mail du recruteur. Mise en page fixée par la consigne (besoin et projet, trois lignes
   « Nous pouvons vous aider », présentation, demande de 20 minutes) et remise au propre par le code (`tidyLayout`). La fenêtre
   liste les projets donnés à l'IA, à vérifier avant d'envoyer. Sans dossier, l'e-mail part de l'AO seul ; IA indisponible, le
   texte type ne change pas.

Conséquences :
- **Coût** : une recherche web de plus par AO, 0,20 à 0,45 $ (estimation d'après les deux recherches du premier dossier réel, à
  suivre dans `/admin/ia-consommation`). Aucun crédit Apollo de plus.
- **Dossiers déjà enregistrés** : toujours lus (`direction` à null). « Compléter la recherche » ne fait que cette question.
- **Retour arrière** : l'ancien code relit un dossier complet. Il ignore celui dont la direction est « à compléter » (partie
  inconnue de lui), qui serait cherché, donc payé, de nouveau.
- **Pas encore essayé avec les vrais services** : la qualité de la direction reconnue, des projets trouvés et du texte de
  l'e-mail est à juger sur de vrais AO.
