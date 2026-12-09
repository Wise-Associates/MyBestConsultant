# 0074 — Envois de fichiers : tous par le serveur, plus aucun bucket ouvert à tous

- Statut : accepté
- Date : 2026-12-09

## Contexte

Revue des envois de fichiers (demande de l'utilisateur du 2026-12-09, après la revue de sécurité de l'ADR 0073) :

- `/api/upload` n'exigeait aucune session : n'importe qui déposait 10 Mo dans le bucket public des logos ou dans
  celui des CV. `saveCvFileId` acceptait n'importe quel identifiant de fichier, puis en extrayait le CV dans le profil
  de l'appelant (lecture du CV d'un autre).
- `fetchLinkedinPhoto` (Server Action) n'exigeait aucune session, acceptait tout hôte « contenant » linkedin.com et
  copiait l'image désignée par la page — n'importe quelle adresse, interne comprise — dans le bucket public des logos.
  `fetchPhotoFromCV` publiait n'importe quel contenu d'un .docx dans ce même bucket, sans limite.
- Les buckets `recordings` (500 Mo par fichier) et `vivier_cvs` avaient la permission `create("any")` : la salle
  d'entretien (candidat sans compte) et l'import du vivier (le navigateur n'a pas de session Appwrite) y envoyaient
  directement. N'importe qui pouvait donc y déposer des fichiers sans compte et remplir le disque.
  `attachRecordingToInterview` rattachait n'importe quel fichier à l'entretien du lien.
- Un PDF ou un .docx de 2 Mo qui se décompresse en plusieurs Go passait les contrôles et faisait tomber le serveur
  quand pdf-parse ou mammoth le lisaient (mémoire du conteneur : 2 Go).

## Décision

1. **Plus aucun envoi direct au stockage depuis le navigateur.** `src/lib/appwrite/browser-client.ts` est supprimé ;
   les deux buckets perdent `create("any")` (`appwrite.config.json`).
2. **`/api/upload`** : session, demande d'une page du site (`Sec-Fetch-Site`), taille annoncée exigée et bornée avant
   lecture, rôle autorisé par usage (`uploadKindFor`, `src/lib/upload-rules.ts`, testé) — CV du profil : candidat ;
   photo : candidat ; images des pages du site : admin ; CV d'un vivier : recruteur ou admin, à l'adresse vérifiée —,
   taille du bucket, type lu dans les octets (PDF / Word, JPEG / PNG / WebP), décompression bornée (`assertCvBounded`,
   `src/lib/cv-file-guard.ts` : 2 vérifications à la fois dans le processus, chacune gardant en mémoire ce qu'elle
   décompresse ; PDF à 2 couches de compression au plus, chaque couche comptée dans le total), quotas du jour pris
   **avant** ces vérifications (par compte ; plateforme, sans l'admin ; à part pour le vivier, un import comptant des
   centaines de CV), 4 envois à la fois par compte. Un CV (profil, vivier) porte la permission `read("user:<compte>")` comme marque de
   celui qui l'a envoyé (le bucket, sans `fileSecurity`, ne s'en sert pas pour l'accès ; vérifié sur DEV qu'elle est
   gardée) : `saveCvFileId` et `registerVivierCv` refusent un fichier sans la marque de l'appelant. `saveCvFileId` ne
   refait rien pour le CV déjà enregistré, refuse un fichier envoyé il y a plus de 15 min et prend une place sur un
   quota (10 par jour : chaque enregistrement fait extraire le profil par l'IA).
3. **Enregistrements d'entretien** : par morceaux de 4 Mo (sous les 12 Mo du proxy et les 4,5 Mo des requêtes de
   Vercel, preview) vers `POST /api/interview/<id>/recording`. Le lien de l'entretien sert de clé, comme pour les autres
   actions de la salle (entretien **commencé** ou terminé depuis moins de 2 h ; un lien jamais ouvert, sans limite de
   durée, n'envoie rien). **Un seul fichier par entretien** (`recordingFileId` : `r<entretien>`, nom fixé par le
   serveur), remplacé s'il est renvoyé : un lien n'occupe jamais plus d'un fichier de 500 Mo. Le premier morceau doit
   commencer comme un vrai enregistrement (WebM ou MP4, `isRecordingStart`) et prend une place sur le plafond de la
   session, de l'organisation (100 par jour) et de la plateforme (1 000) ; chaque morceau est vérifié
   (`parseChunkRange`, `src/lib/recording-upload.ts`, testé) puis déposé par l'API d'Appwrite (`appendRecordingChunk`,
   même protocole que son SDK) ; un dernier morceau renvoyé après une réponse perdue répond « complet ».
   `attachRecordingToInterview` n'accepte que ce fichier, complet. La salle réessaie un morceau deux fois sur une erreur
   passagère.
   **Lecture** (`/api/recording/<fichier>`, revue de sécurité du 2026-12-09) : l'identifiant venu de l'adresse était
   collé tel quel dans une requête faite avec la clé du serveur (« ..%2F » lisait n'importe quelle partie de l'API
   d'Appwrite), tout recruteur lisait tout enregistrement, et le type du fichier était repris tel quel. Désormais :
   identifiant Appwrite seul, enregistrement cité par un entretien de l'organisation du recruteur (l'admin : tous), type
   audio ou vidéo seulement (sinon téléchargé), `nosniff` et `sandbox`.
4. **Photos** : `fetchLinkedinPhoto` — candidat connecté, page `https://*.linkedin.com`, image `https://*.licdn.com`,
   aucune redirection, page et image bornées, image vérifiée par ses octets, quota. `fetchPhotoFromCV` — candidat
   connecté, quota, CV à décompression bornée, image vérifiée par ses octets.
5. **Lecteurs de CV** (`cvProfileTextFromBuffer`, `cvBufferText`) : `assertCvBounded` avant pdf-parse / mammoth, pour
   les fichiers déjà stockés et ceux venus d'autres chemins (candidatures).

## Conséquences

- **Mise en place, dans cet ordre, pour chaque projet (DEV puis production, production par un humain)** : 1. déployer
  ce code ; 2. seulement ensuite, dans la console Appwrite (Storage → bucket → Settings → Permissions), retirer
  « Any : Create » des buckets `recordings` et `vivier_cvs` (`schema:push` ne modifie jamais un bucket existant ;
  `schema:check` signale ces deux buckets, ligne « ! », tant que ce n'est pas fait). Dans l'autre ordre, l'ancien code
  ne peut plus envoyer d'enregistrement ni importer de CV.
- Un candidat qui a déjà ouvert la salle avec l'ancien code (onglet ouvert pendant le déploiement) envoie encore
  directement : refusé une fois la permission retirée. Faire l'étape 2 hors des heures d'entretiens.
- Retour arrière : remettre « Any : Create » sur les deux buckets, puis revenir sur le code.
- Le paquet npm `appwrite` (SDK du navigateur) n'est plus utilisé ; à retirer de `package.json` dans un changement à
  part.
- Non traités ici (revue de sécurité du 2026-12-09), à décider : purge des fichiers envoyés jamais rattachés
  (`cvs`, `vivier_cvs`, `recordings` : suppression automatique de données), adresse vérifiée pour créer un entretien
  IA ; antérieurs : `/api/cv/<fichier>` ouvert à tout recruteur pour tout CV, `applyToJob` qui croit le `tenantId` du
  navigateur, `/api/apply` sans contrôle des octets ni quota, fichiers de CV et photos d'un compte non supprimés avec
  lui.
