# 0085. Passages du CV qui expliquent un score

Date : 2026-12-23. Statut : accepté (demande de l'utilisateur du 2026-12-22 : « avoir plus de détails, voir où, dans le CV,
un critère est rempli pour donner le score » ; critères concernés, affichage et durée de conservation choisis par
l'utilisateur). Complète les ADR 0036, 0044, 0061 et 0079.

## Contexte

« Analyser » montrait, pour chaque critère, une barre, des points et des jugements (« Java oui, Kafka partiel »), sans dire
sur quoi ils reposent. L'IA recopiait pourtant déjà la ligne du CV qui prouve un « oui » (exigences, compétences, critères
ajoutés) et l'intitulé du poste retenu ; le code s'en servait pour vérifier le jugement, puis ne gardait que ce dernier.
Pour le lieu, la séniorité, le secteur, la formation, la langue…, l'IA ne citait rien.

## Décision

- **Tous les critères citent le CV** (choix de l'utilisateur). Les critères à une seule valeur répondent
  `{ jugement, citation }` au lieu d'un mot (`FIT_QUOTE_RULE`, `match-scoring.ts`). Cette citation **montre, elle ne prouve
  pas** : sans elle, le jugement ne change pas. Les règles de preuve d'un « oui » des listes sont inchangées. Un simple mot
  reste accepté (`parseFit`), pour les modèles affinés avant cette consigne.
- **Seulement du texte du CV** : la citation de l'IA est cherchée dans le texte qu'elle a lu, et c'est ce texte qui est
  gardé (`src/lib/cv-evidence.ts`, pur, testé). Introuvable : rien n'est montré. Seule exception, une preuve dont tous les
  mots ont été vérifiés mais qui ne se suivent pas : montrée, avec « Mots relevés à plusieurs endroits du CV », sans
  surlignage. Compétence sans preuve : la ligne qui la nomme, signalée « Citée dans le CV ; l'IA n'a pas relevé d'expérience qui la montre ».
- **Affichage** (choix de l'utilisateur) : dans le détail d'un candidat d'« Analyser », sous chaque critère, chaque libellé
  avec son jugement, ses points et sa ligne du CV ; « Voir dans le CV » ouvre le **texte** du CV où tous les passages sont
  surlignés, centré sur celui choisi. La mise en page du PDF n'est pas reproduite ; « Voir le CV » ouvre toujours l'original.
- **Collection `score_evidence`** (aucune permission client) : un document par offre, candidat (clé `candidateWeightsKey`)
  et notation (`basis` : empreinte des critères, `matching` ou `final`), d'identifiant déduit des trois ; une nouvelle
  notation remplace les passages de la précédente. Écrits à côté des scores, jamais dans leur texte : `reason` est court,
  recopié ailleurs et relu par le recalcul des points.
- **Conservés aussi longtemps que le score** (choix de l'utilisateur), et non 30 jours comme le cache de l'ADR 0044, dont
  les réponses de l'IA contiennent aussi des citations. Ce sont des extraits de CV : e-mails, téléphones et liens masqués
  (le texte est celui envoyé à l'IA), mais employeurs, dates et nom écrit dans une ligne y restent. Supprimés avec l'offre,
  le compte du candidat, le CV du vivier et la candidature, **avant** eux : un échec garde le parent et se recommence.
  Tout nouveau chemin de suppression de l'un d'eux les supprime aussi. Une notation dure des minutes : un second passage suit
  la suppression (`sweepEvidence`), et chaque enregistrement vérifie ensuite que l'offre et le candidat existent encore
  (pour une candidature, qui reste après la suppression du compte : la fiche du candidat).
- **Libellés de l'offre changés** : les passages d'avant sont supprimés après la renotation, candidat par candidat
  (`dropReplacedEvidence`) ; ceux d'un candidat pas encore renoté restent, son ancien score étant encore affiché.
- **Un passage n'est montré que pour le score qu'il explique** : le résumé des jugements enregistré avec lui doit être en
  tête de la raison affichée (`explainsScore`). Sinon, l'écran dit que les passages ne sont pas relevés.
- **Enregistrement non bloquant** : un échec est journalisé (`[passages]`), le score reste valable.
- **Lecture par deux routes GET** (`/api/recruiter/matching/<offre>/passages` et `/cv`), pas par des Server Actions, que
  « Rafraîchir » retiendrait plusieurs minutes. Chacune vérifie le recruteur, l'offre et le candidat **montré pour cette
  offre** (`src/lib/matching-access.ts`, mêmes règles que les actions de la page). `/cv` lit et décompresse le fichier : 3
  lectures à la fois par recruteur et par processus (`src/lib/in-flight.ts`), et la page ne le lit qu'une fois par candidat.
- **Intitulé d'un poste écrit plusieurs fois** (en titre du CV, puis sur chaque poste) : le passage ouvert est celui d'une
  ligne datée (`locateTitle`), le titre du CV ne prouvant aucune expérience.

Écartés : surligner le PDF d'origine (positions du texte peu fiables d'un fichier à l'autre, Word non couvert, bien plus de
code) ; demander les citations dans un second appel d'IA (coût doublé, et des citations trouvées après coup ne sont pas ce
sur quoi le jugement repose) ; garder les citations 30 jours seulement (un score sans explication après un mois).

## Conséquences

- **Les consignes de notation changent** : les notations gardées en cache ne servent plus, donc le prochain « Rafraîchir »
  de chaque offre rappelle l'IA pour chacun de ses candidats, une fois, et des scores peuvent bouger. Réponses un peu plus
  longues. MBC Search et le lot de 5 offres du vivier général gardent leurs consignes.
- **Vivier général** : à l'import d'un CV, passages gardés seulement pour les offres à 65 ou plus, et pour le poste, les
  exigences et les compétences (le lot ne cite pas les autres critères). Un CV de vivier déjà noté n'est pas renoté par
  « Rafraîchir » (ADR 0065) : ses passages se demandent un par un, voir le complément ci-dessous.
- Scores enregistrés avant cette version : sans passages jusqu'à la notation suivante.
- « Avis de l'IA » du funnel et « Réponse client » n'affichent pas les passages.
- **Volume** : 2 à 7 Ko par candidat et par notation (mesuré sur des données fictives), sans purge dans le temps ; environ
  0,2 à 0,6 Go pour 1 000 offres de 100 candidats, aussi dans la sauvegarde d'Appwrite.
- Jeux de données d'affinage (ADR 0063) : les consignes de notation entrent dans l'identifiant des exemples, l'enseignant
  répond à nouveau. Un Ministral 3B affiné avant ne cite pas les critères à une seule valeur : jugements et scores
  restent lus, ces passages manquent jusqu'à un nouvel affinage.

## Complément du 2026-12-23 : « Relever les passages du CV »

Demande de l'utilisateur, juste après la mise en production : « Rafraîchir » ne donnait pas les passages des CV de vivier
notés avant. Le détail d'un CV de vivier sans passages propose un bouton : l'IA note de nouveau **ce CV**, et son score et
ses passages sont remplacés ensemble (le score peut donc changer, l'écran le dit avant et après).

- Un CV à la fois, à la demande, et non dans « Rafraîchir » : celui-ci ne prend que 10 CV par passage, d'abord ceux qui
  n'ont aucun score, et renoter tous les autres ferait payer l'IA pour des candidats que personne n'ouvre et bouger tous
  leurs scores.
- Critères : ceux d'où vient le score affiché (`rereadPlan`, testé) — ceux du recruteur pour l'offre ou le candidat,
  sinon ceux de l'offre en vigueur, ou le barème. Un CV noté sur le barème à son import passe donc sur les critères de
  l'offre si elle en a : son score peut changer davantage. Si le recruteur a en plus ses propres libellés, le CV est noté
  sur les deux (deux appels d'IA, une place du quota) : le score de l'offre seul resterait « en cours de notation ».
- Passages relus après leur enregistrement : s'ils manquent, l'écran le dit au lieu d'annoncer un succès.
- `POST /api/recruiter/matching/<offre>/passages` (`src/lib/vivier-reread.ts`) : même accès que la lecture, demande venue
  d'une page du site, adresse vérifiée, une place du quota des comparaisons du vivier par CV, 3 relectures à la fois par
  recruteur et par processus. Offres ouvertes de l'organisation (sauf score sur les critères propres du recruteur) ; pas
  de bouton sur une offre partagée par la plateforme.
- Aucune structure ni variable nouvelle.

## Mise en place

Dans cet ordre, pour chaque projet (DEV, puis production par un humain, après sauvegarde de la base) :

1. `npm run schema:check -- dev` (ou `prod`) : une seule ligne attendue pour cette fonction,
   `+ score_evidence : collection créée ($permissions : [], documentSecurity : false)`. `schema:push` applique tout ce qui
   attend dans le fichier : une autre ligne se vérifie avant d'aller plus loin.
2. `npm run schema:push -- dev` (ou `prod`), puis 5 attributs et 2 index « available » dans la console. Poussée interrompue
   en route : la suivante est refusée (attributs obligatoires manquants sur une collection existante) ; tant qu'aucun code
   n'y écrit, supprimer la collection `score_evidence`, vide, dans la console et recommencer.
3. `APPWRITE_COLLECTION_SCORE_EVIDENCE=score_evidence` (fichier local, Preview de Vercel, `/etc/mybestconsultant/app.env`),
   **avant** le déploiement : le code en place l'ignore, et les scores calculés entre un déploiement et l'ajout de la
   variable resteraient sans passages. Jamais avant la collection : les suppressions d'offres, de comptes, de CV de vivier,
   de candidatures et d'organisations seraient refusées.
4. Déployer le code, puis « Rafraîchir » une offre et chercher `[passages]` dans les journaux.

Sans la variable : aucun passage enregistré ni affiché, le détail d'un score reste celui d'avant ; les nouvelles consignes
s'appliquent quand même.

**Retour arrière**, dans cet ordre : 1. revenir au code précédent, ou retirer la variable et relancer l'application ; 2.
supprimer la collection aussitôt après. L'inverse bloque les suppressions (collection absente) ; s'arrêter à la première
étape laisse des extraits de CV que plus rien ne supprime avec l'offre, le compte, le CV ou la candidature. Aucun score n'en
dépend ; les passages des CV de vivier déjà notés ne reviennent qu'un par un, à la demande.
