# 0094 — Voix ElevenLabs dans l'entretien vocal

- Statut : accepté ; essayé avec le vrai service le 2026-12-30 (15 voix françaises), pas encore dans un entretien complet
- Date : 2026-12-30
- Modifie : [ADR 0052](0052-voix-de-l-entretien-vocal-google-et-preparee.md) (ordre des voix) et
  [ADR 0075](0075-avatars-et-fond-de-camera-de-l-entretien-vocal.md) (voix des avatars)

## Contexte

Demande de l'utilisateur du 2026-12-30 : une voix plus professionnelle pour l'entretien, avec ElevenLabs. Les avatars
parlaient avec une voix Google (Chirp 3 HD), sinon OpenAI, sinon celle du navigateur.

Relevé dans la documentation d'ElevenLabs le 2026-12-30 :

- Leurs voix « Default » disparaissent le 2026-12-31 : aucun identifiant ne peut être écrit dans le code.
- L'auteur d'une voix de la bibliothèque peut la retirer, sur-le-champ s'il n'a pas fixé de préavis. Les voix marquées ∞
  restent disponibles.
- Les modèles récents (v3, v4) lisent un texte entre crochets comme une consigne de jeu.
- Usage commercial et voix de la bibliothèque par l'API : formules payantes seulement.

## Décision

1. **Ordre des voix** (`src/lib/interview-voice.ts`) : ElevenLabs, sinon Google, sinon OpenAI, sinon le navigateur. Tout
   refus d'ElevenLabs est journalisé (`[entretien] voix ElevenLabs indisponible`) et le relais est pris : un entretien ne
   s'arrête jamais pour une voix.
2. **Une voix par avatar**, choisie par nous dans `ELEVENLABS_VOICES` (`alex:<id>,claire:<id>,…`). Un avatar absent garde sa
   voix Google ; avatar oublié ou entrée illisible : une ligne dans le journal au premier usage. L'identifiant de la voix
   ne vient jamais d'une demande.
3. **Modèle** `eleven_multilingual_v2` (lecture posée ; `ELEVENLABS_MODEL` pour en essayer un autre, sans toucher au
   code). La langue `fr` est imposée aux modèles qui l'acceptent. Crochets retirés du texte. Stabilité, vitesse et style :
   réglés sur la voix dans ElevenLabs, pas ici.
4. **Service saturé (429)** : un second essai après une seconde, pour ne pas changer de voix au milieu d'un entretien.
5. **Délai de 12 s** : la toute première phrase d'une voix prend 7 à 9 s, le temps qu'ElevenLabs la prépare, les suivantes
   environ 1 s (mesuré le 2026-12-30 ; avec 8 s, 5 voix sur 15 passaient au relais). « Écouter » sur chaque avatar après un
   changement de voix évite cette attente au premier candidat.
6. **Crédits épuisés (402) : relais quand même**, à la différence du quota de Google (ADR 0052). C'est le cas ordinaire
   d'une formule prépayée en fin de mois ; le candidat entendrait sinon la voix du navigateur. La dépense reste bornée par
   les quotas des voix, inchangés (session, 600 phrases par organisation et 6 000 pour toutes, par jour).
7. **Contrôles de la route inchangés** : aucun texte libre, entretien en cours seulement, quotas (ADR 0052).
8. **« Écouter »** n'est plus gardé par le navigateur, et sa réponse porte `X-Voice-Provider`, comme la route de
   l'entretien : une voix changée s'entend dès le redémarrage de l'application.
9. **Ancienne salle** (`/interview/<id>`, invitations d'avant le 2026-11-21) inchangée : elle lit le texte que le
   navigateur lui envoie, ce qui ne doit pas être ouvert à une voix payante de plus.

## Conséquences

- **Coût** : 0,08 $ les 1 000 caractères (tarif public du 2026-12-30), soit environ 0,25 $ pour un entretien de 3 000
  caractères.
- **Données personnelles** : le texte dit (questions, et nom du candidat dans l'accueil et le mot de la fin) part chez
  ElevenLabs, aux États-Unis, qui le garde dans l'historique du compte. Leur accord de sous-traitance (DPA) couvre les
  formules en libre-service ; hébergement en Europe et absence de conservation : formule Enterprise seulement. L'écran
  d'accueil de l'entretien cite ElevenLabs. **Avant la production** : couper « Improve the models for everyone » (menu
  « Data use » du compte), et ajouter ElevenLabs à la politique de confidentialité et au registre des traitements.
- **Mise en place** :
  1. Compte ElevenLabs payant ; dans la bibliothèque, choisir une voix française par avatar (Alex et Thomas masculines ;
     Claire, Léa et Nadia féminines), ∞ de préférence. L'identifiant suffit : inutile d'ajouter la voix au compte.
  2. Clé d'API limitée à « Text to Speech », avec une limite de crédits.
  3. `ELEVENLABS_API_KEY` et `ELEVENLABS_VOICES` dans le fichier local, la portée Preview de Vercel et, pour la production,
     `/etc/mybestconsultant/app.env` (un humain) ; relancer l'application.
  4. « Nouvel entretien » → « Écouter » sur chaque avatar : en-tête `X-Voice-Provider: elevenlabs` dans les outils du
     navigateur, et rien dans le journal.
- Garder la clé Google : sans elle, le relais est la voix d'OpenAI.
- **Retour arrière** : retirer `ELEVENLABS_API_KEY` et relancer.
