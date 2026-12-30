# 0075 — Avatars et fond de caméra de l'entretien vocal

- Statut : accepté
- Date : 2026-12-15
- Modifié par : [ADR 0094](0094-voix-elevenlabs-de-l-entretien-vocal.md) (voix ElevenLabs des avatars)

## Contexte

L'entretien vocal (`/interview/<id>/v2`, ADR 0035, 0052, 0053, 0055) est toujours mené par Alex (photo, voix
masculine), dans une salle sombre aux couleurs violettes qui ne sont pas celles de la marque. Demande du 2026-12-15 :
laisser le recruteur choisir l'avatar qui mène l'entretien, chacun avec une voix Google, permettre au candidat de flouter
ou de remplacer le fond de sa caméra, et rendre la salle plus professionnelle (préparation en deux colonnes, salle façon
visioconférence). Portraits : illustrations dessinées pour le projet (choix de l'utilisateur), Alex garde sa photo.

## Décision

1. **Catalogue fermé** `src/lib/interview-avatars.ts` (pur, testé) : Alex (voix `GOOGLE_TTS_VOICE`, par défaut
   Chirp 3 HD Charon), Claire (Aoede), Thomas (Orus), Léa (Kore), Nadia (Leda), chacun avec son portrait
   (`public/interview-avatars/`), son genre et une description. Le recruteur choisit dans `InterviewConfigForm`
   (« Nouvel entretien » et fenêtre « Entretien IA » du pipeline) ; « Écouter » lit une phrase d'exemple fixe par
   `GET /api/recruiter/interview-avatars/<id>/sample` (recruteur dont la formule comprend les entretiens IA, adresse
   vérifiée, quotas des voix de l'organisation et de la plateforme ; MP3 gardé 6 h par avatar en mémoire, réécouté sans
   quota). Le screening garde Alex.
2. **Enregistrement** : attribut facultatif `interviews.avatarId` (texte 32, 15/16 attributs), validé contre le
   catalogue par `createInterviewSession`. Alex n'est jamais écrit : un identifiant absent ou inconnu vaut Alex
   (`resolveAvatar`), si bien que les invitations déjà envoyées et un projet sans l'attribut gardent Alex. Un autre
   avatar sur un projet sans l'attribut : message « pas encore activé », journalisé.
3. **Voix** : la route `/api/interview/<id>/speech` lit l'avatar sur l'entretien, jamais dans la demande ; le nom de la
   voix vient du catalogue. Chaîne : Google avec la voix de l'avatar → OpenAI `tts-1` du même genre (`onyx` / `nova`) —
   sauf refus de Google pour quota (429, ADR 0052) → voix du navigateur du même genre (`fallbackVoiceIndex`). Phrases
   (« Je suis Claire, votre recruteuse… ») construites par `lineText` avec l'avatar.
4. **Passage à Alex** : la voix de la première question est préparée pendant le test du micro. Si elle échoue pour un
   autre avatar, la salle passe à Alex (portrait, nom, voix) pour tout l'entretien, avant « Commencer » ; chaque demande
   porte alors `voice: 'alex'`, seule valeur acceptée par le serveur (`speechAvatar`, `parseSpeechRequest`) : la demande
   peut redescendre vers Alex, jamais choisir une autre voix. Le visage ne change jamais pendant l'entretien. Le passage
   est signalé par `reportRecordingFailure` (sans donnée personnelle).
5. **Fond de caméra** (candidat) : Aucun, Flou léger, Flou fort, Bureau, Salle de réunion, Couleur unie (anthracite de
   la marque). Calcul sur l'appareil avec MediaPipe Image Segmenter (`@mediapipe/tasks-vision` **1.2.3**, épinglé :
   bibliothèque de Google, Apache-2.0, maintenue ; seule solution de segmentation de personne dans le navigateur sans
   service externe) et le modèle « selfie segmenter » (float16, version 1, 250 Ko, `public/models/`). Les fichiers
   WebAssembly sont copiés de `node_modules` vers `public/mediapipe/` (non versionné, 15 Mo) par
   `scripts/copy-mediapipe-wasm.mjs`, lancé par `predev`, `predev:local` et `prebuild` : rien n'est chargé d'un CDN,
   aucune image ne quitte l'appareil. Le site n'a pas de CSP globale : rien à ouvrir. La caméra est dessinée dans un
   canvas (`src/lib/camera-background-engine.ts`) dont le flux (`captureStream`) sert à l'aperçu **et** à
   l'enregistrement : le recruteur voit le fond choisi. Choix gardé dans le navigateur (`localStorage`), modifiable
   pendant l'entretien. Sans WebGL 2, ou sous 15 images par seconde pendant 3 s d'affilée après 2 s de mise en route
   (`feedFrame`, `src/lib/camera-background.ts`, testé), le fond est retiré avec un message et la caméra brute reprend.
   Images de fond : illustrations SVG faites pour le projet (`public/interview-backgrounds/`), sans personne.
6. **Salle** : couleurs de la marque indépendantes du modèle du site (anthracite, orange `--color-brand-orange`), en-tête
   avec l'organisation (lue sur l'entretien), le poste, « Enregistrement » et la durée ; préparation en deux colonnes
   (aperçu, jauge, choix de la caméra et du micro, fonds / bonjour, avatar, nombre de questions et durée, vérifications,
   case de consentement obligatoire avant « Commencer l'entretien ») ; salle façon visio (avatar en grand avec anneaux
   quand il parle, caméra du candidat en incrustation, question en sous-titre, déroulé à droite — catégorie seule pour
   les questions à venir —, barre de commandes). Mobile : une colonne, déroulé replié.

## Conséquences

- Mise en place : `npm run schema:push -- dev` (attribut `interviews.avatarId`) avant de choisir un autre avatar
  qu'Alex sur DEV ; production par un humain (`schema:check -- prod`, `schema:push -- prod` après sauvegarde), avant ou
  après le déploiement (sans l'attribut, seul Alex peut être choisi). Aucune variable d'environnement nouvelle.
- Coût : chaque « Écouter » non mis en cache et chaque phrase prennent une place des quotas des voix existants.
- Le flou et les fonds demandent un appareil récent ; un appareil lent revient à la caméra brute sans bloquer
  l'entretien. Un onglet en arrière-plan ralentit le canvas (une image par seconde) : l'enregistrement saccade alors.
- Retour arrière : retirer le choix du formulaire suffit (tout entretien revient à Alex) ; l'attribut peut rester.
