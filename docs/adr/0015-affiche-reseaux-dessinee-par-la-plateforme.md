# 0015 — Affiche des publications sur les réseaux : dessinée par la plateforme, photo par OpenAI, fin de kie.ai

- Statut : accepté
- Date : 2026-10-23

## Contexte

Chaque offre publiée sur les réseaux de My Best Consultant (LinkedIn, Instagram, Facebook, X) part avec une affiche
unique. Jusqu'ici, le scénario Make la faisait générer entièrement par kie.ai (revendeur du modèle d'image
`gpt-image-2` d'OpenAI) : une consigne de 3 000 caractères décrivait logo, scène photo et tous les textes, puis Make
attendait 90 s avant de publier via Buffer.

Depuis le 5 octobre 2026, toutes les publications restaient « envoyées » sans jamais être confirmées : les crédits
kie.ai épuisés arrêtaient le scénario avant tout rappel, et rien ne le signalait dans la plateforme. Les modèles
d'image écorchaient aussi régulièrement les accents des textes en français. Claude ne génère pas d'images (il lit des
images et écrit du texte).

## Décision

**La plateforme dessine l'affiche** (`src/lib/social-poster/poster.tsx`, `next/og` : JSX + CSS → PNG, déjà fourni par
Next.js, aucune dépendance ajoutée) : logo exact, textes exacts, charte (anthracite `#2C2C2E`, or `#E8A33D`, police
Inter du site, fichiers TTF sous licence SIL OFL dans `src/lib/social-poster/fonts/`), format 1080 × 1350 (4:5).
Elle est servie par une route publique, `GET /api/social/poster/<id de la publication>.png` (et `exemple.png`), que
Buffer, Facebook et Make téléchargent : Make ne génère plus rien.

**Seule la photo de la scène est demandée à OpenAI** (`scene.ts`, API d'images, modèle `gpt-image-2` par défaut,
`OPENAI_IMAGE_MODEL` pour en changer, clé OpenAI de Config IA ou `OPENAI_API_KEY`), sans aucun texte dans l'image.
Elle est gardée dans un bucket privé (`social_scenes`, un fichier par publication) pour que l'affiche, redessinée à
chaque téléchargement, montre toujours la même. **Elle est facultative** : sans clé, sans bucket, ou si OpenAI échoue
(crédits, délai de 150 s, modération), l'affiche part sans photo et la raison est notée sur la publication (« Affiche
publiée sans photo : … » dans `/admin/social`). Un problème de crédits ne bloque plus jamais une publication.

**Publication en deux temps** (`lib/social.ts`) : `prepareSocialPost` (contrôles, textes par l'IA de Config IA,
document « queued » qui contient déjà tout ce qui partira chez Make, adresse de l'affiche comprise) dans la Server
Action, sous un verrou par offre (pas de double publication entre la publication automatique et un clic), puis
`deliverSocialPost` (photo dans le temps restant, puis envoi à Make) en arrière-plan avec `after()`, pour ne pas faire
attendre le recruteur jusqu'à 2 minutes. « sent » est écrit avant l'appel à Make : un rappel rapide de Make n'est pas
écrasé et une erreur d'écriture après l'envoi ne déclenche pas de republication. Une fonction interrompue (300 s) laisse
la publication « queued » : elle est tenue pour échouée au bout de 6 min et se relance. Les pages qui lancent ces
actions déclarent `maxDuration = 300`. La publication LinkedIn directe (ancien circuit) ne sert plus que si aucune
publication n'a pu être créée.

**Route publique** : aucune connexion (les réseaux doivent pouvoir télécharger l'image). Elle ne montre que ce que
l'offre publiée montre déjà, relu dans la publication enregistrée (l'image est celle annoncée à Make). Identifiant
vérifié (format d'identifiant Appwrite), publication inconnue, document de réglages, offre désactivée, expirée ou
supprimée → 404 ; un paramètre d'URL est refusé (il ne servirait qu'à contourner le cache). Les identifiants de
publication ne sont pas secrets (horodatage + 7 caractères aléatoires) : acceptable, rien n'y est confidentiel. Cache
au CDN (`s-maxage`) : un jour pour une publication envoyée avec sa photo, une minute sans photo (une relance peut en
ajouter une à la même adresse), aucun en file ou en échec, 5 min pour l'exemple. Stockage de la photo injoignable :
affiche sans photo, non mise en cache.

**Coût borné** : la clé OpenAI de Config IA paie chaque photo (et sert aussi à la lecture des scans des appels
d'offres) ; 10 photos par organisation et 100 pour la plateforme par jour (`takeDailySlot`, places atomiques).
Depuis le 2026-12-15, la plateforme elle-même (offres de ses boîtes d'AO) a 30 photos par jour au lieu de 10 : des
publications partaient sans photo les jours où elle publiait plus de 10 offres (`sceneDailyLimit`).
Au-delà, l'affiche part sans photo. L'intitulé et les compétences, fournis par le recruteur, sont insérés dans la
consigne sans guillemets ni caractères de contrôle.

## Conséquences

- Plus de kie.ai : `KIE_API_KEY` et `src/lib/kie-image.ts` sont supprimés. Le scénario Make doit être simplifié
  (guide dans `/admin/social`, étape « Ancien scénario ») : modules kie.ai, pause, routeur « image prête / échec »,
  lecture JSON et rappel « visuels prêts » retirés ; l'image des modules Buffer et Facebook devient
  `{{1.content.image.url}}`. Tant que ce n'est pas fait, les publications échouent comme avant.
- Coût : une photo OpenAI par publication (qualité `medium`), facturée sur le compte OpenAI de Config IA ; aucune pour
  le test de connexion, l'exemple et le pilote Zernio (affiche d'exemple sans photo).
- Les photos ne contiennent que des personnes fictives et aucune donnée de candidat ; elles ne sont pas purgées (une
  par publication, quelques centaines de Ko). Une purge pourra suivre celle des publications si elle est décidée.
- Changer le dessin de l'affiche ne modifie pas les affiches déjà publiées (déjà téléchargées par les réseaux) ; le
  CDN garde au plus un jour l'ancienne version de celles qui ont été servies.
- Mise en place : bucket `social_scenes` créé par `npm run schema:push -- dev|prod` (ADR 0017, qui remplace le script
  `social:setup` du 2026-10-23), puis `APPWRITE_STORAGE_SOCIAL_SCENES`.
  Le code fonctionne sans (affiches sans photo).

## Mise à jour du 2026-12-02 : affiche lumineuse

Demande de l'utilisateur : « plus de lumière, de sourires et d'énergie », puis « plus d'énergie, des couleurs plus
attirantes, comme l'image de référence », pour l'affiche des offres publiées (publication d'un AO et « Publier un job »,
même affiche). Référence : photo de bureau ensoleillée, collègues qui rient ensemble ; panneau presque noir à droite,
titre en capitales penchées, icônes, bouton orange → jaune, vague orange et coin jaune en bas.

- **Photo** (`scenePrompt`, `rules.ts`) : lumière dorée du soleil, couleurs chaudes et saturées (pas pâles, pas
  froides, pas de murs blancs), trois personnes qui rient autour d'un bureau, **vues de plus loin** (plan moyen, à mi-corps, avec
  le bureau autour : fenêtres, plantes, table, ordinateur, tasse, carnet ; demande du 2026-12-03, les visages en grand
  du deuxième essai ne laissaient rien voir de l'environnement), une chemise et quelques détails
  orange, toujours le métier de l'offre. **Portrait** `1024x1536` (au lieu de `1536x1024`), groupe dans la moitié
  gauche (le bord du panneau, relevé sur la référence, est à 59 % de la largeur en haut, 51 % au milieu, puis s'évase vers la gauche en bas, jusqu'à 40 %, par-dessus la
  vague orange (« une petite courbe en bas ») ;
  « réduire le haut du panneau, plus de place pour les personnes »). Toujours aucun texte dans l'image. Un premier essai (« plein jour, tons clairs ») donnait une photo pâle.
- **Affiche avec photo** (`PhotoPoster`, `poster.tsx`) : photo sur toute l'affiche, sans voile sombre (une lueur orange
  en bas la réchauffe) ; panneau `#1B1F22` à droite, bord en courbe souligné comme sur la première référence (un
  croissant orange large en haut, effilé jusqu'à mi-hauteur, puis un filet or sur tout le bord, plus épais en bas) ; vague orange en bas à gauche, coin jaune en bas à
  droite. Dans le panneau, répartis sur toute la hauteur : l'entreprise en capitales, dernier mot en orange, trait
  effilé ; le titre en capitales penchées (chaque mot incliné de 8° : aucune police Inter ExtraBold italique dans le
  dépôt, et incliner tout le bloc décalerait les lignes), trait effilé ; l'accroche ; les conditions en icônes au trait
  (lieu, contrat, télétravail, rémunération sans son libellé : `posterFacts`, trois par ligne au plus, `factRows`) ; le
  profil, chaque ligne suivie d'une barre orange ; « Postulez en ligne → » sur toute la largeur. Couleurs relevées sur
  la référence : orange `#F88300` et jaune `#FDAC03` (bouton, traits, icônes), vague `#E9570E`, coin `#FDB400`. Toujours
  sans logo ni nom du site (demande du 2026-11-26). Taille du titre : `panelTitleFontSize` (longueur et mot le plus
  long, qui doit tenir sur une ligne du panneau). Règles testées dans `rules.test.ts`.
- **Affiche sans photo** (`PlainPoster` : OpenAI indisponible, quota atteint, exemple de `/admin/social`) : inchangée.
- Dans un `<svg>`, Satori ne dessine que des éléments SVG écrits en clair : un composant React à l'intérieur fait
  disparaître tout le dessin, sans erreur.
- Une photo déjà enregistrée (paysage) est recadrée au centre dans la nouvelle mise en page si son affiche est de
  nouveau téléchargée ; les réseaux ont déjà la leur. Aucune variable ni structure à changer.

## Mise à jour du 2026-12-17 : plus de limite de photos pour nos publications

Demande de l'utilisateur : des publications LinkedIn partaient encore sans photo. Deux limites en étaient la cause possible :

- **la nôtre** : 30 photos par jour pour la plateforme et 10 pour une organisation, Wise Associates comprise quand ses
  recruteurs publient. Retirée pour la plateforme et pour l'organisation dont l'admin a ouvert « Fiche client AO » (liste
  Entreprises, `sceneUnlimited`) ; leurs photos ne comptent plus dans le total. Les organisations clientes gardent 10 par
  jour et 100 pour toutes : l'inscription est libre et chaque photo est à nos frais ;
- **celle d'OpenAI**, par minute, quand plusieurs offres partent d'affilée : un refus 429 abandonnait la photo aussitôt.
  Elle est maintenant redemandée tant qu'il reste du temps (`sceneRetryWaitMs`), la publication attendant d'autant.

Même interrupteur que la fiche du client plutôt qu'un réglage de plus : il désigne déjà l'organisation à qui nos services
payants sont ouverts (son e-mail de prise de contact présente Wise Associates). Restent hors de portée du code : crédits
OpenAI épuisés, et la limite par minute du compte, qui monte avec son niveau chez OpenAI.

## Complément du 2026-12-17 : un réglage à part pour les photos

Demande de l'utilisateur : les photos d'OpenAI n'ont rien à voir avec la fiche du client. Ce complément remplace « Même
interrupteur que la fiche du client » ci-dessus.

- **« Photos sans limite »** : interrupteur à part dans la liste Admin → Entreprises (`tenant_details.posterPhotosUnlimited`,
  noté au journal de l'admin), désactivé par défaut : 10 photos par jour et le total de 100. « Fiche client AO », « Rédactions
  IA / jour » et « Photos sans limite » n'ont aucun effet l'un sur l'autre. La plateforme reste sans limite, sans réglage.
- **Mise en place, dans cet ordre** (production par un humain) : 1. `npm run schema:push -- dev|prod` (attribut « available »
  dans la console) ; 2. déployer ; 3. activer « Photos sans limite » pour Wise Associates. Une organisation où « Fiche client
  AO » était ouverte revient à 10 photos par jour tant que le nouvel interrupteur n'est pas activé. Code déployé avant
  l'attribut : photos limitées, et l'interrupteur répond par une erreur ; rien d'autre ne casse.
