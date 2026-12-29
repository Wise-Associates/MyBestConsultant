# 0091 — Assistant IA : fiches des CV cités et recherche d'un CV par nom

- Statut : accepté
- Date : 2026-12-29
- Complète les ADR 0069 (CV sans identité dans l'API RAG) et 0086 (réponses de l'API)

## Contexte

Demandes de l'utilisateur du 2026-12-29 : « have profil details directly on assistant + cv link », puis « I want to be able to
search by profile name on assistant ». L'assistant répondait « CV 1 », sans nom : l'index qu'il lit n'en contient aucun
(ADR 0069). Un recruteur devait ouvrir chaque CV pour savoir de qui il s'agissait, et ne pouvait pas partir d'un nom.

## Décision

1. **Les noms restent dans MBC.** Écarté : ajouter le nom et le résumé à `GET /api/rag/cvs`. Le nom serait alors copié dans
   l'index du moteur de matching et envoyé au modèle à chaque question sur des CV, et il faudrait réindexer tous les CV.
2. **Fiches sous la réponse** : MBC relève les liens de CV que son serveur a écrits dans la réponse, relit ces CV dans sa base et
   affiche nom, métier, séniorité, années d'expérience, ville, résumé et deux liens. Recruteurs seulement, avec les droits de la page du
   CV (`cvFileHref`).
3. **Fiches relues à chaque affichage, jamais enregistrées** : une discussion peut rester 12 mois (ADR 0088). Un nom enregistré avec
   elle survivrait à la suppression du CV ou au refus d'être contacté. En contrepartie, chaque ouverture d'une discussion lit les
   CV cités, 100 au plus (les réponses les plus récentes d'abord ; au-delà, les liens restent, sans fiche).
4. **Résumé de l'analyse du CV actuel seulement** : si le fichier a été remplacé depuis, la fiche dit que le résumé n'est pas
   encore disponible.
5. **Recherche par nom** : l'assistant envoie le nom à une nouvelle route, `POST /api/rag/personnes`, qui rend au plus 5
   identifiants de CV, sans nom. Il lit ensuite leur contenu dans son index, comme pour toute recherche.
6. **Même périmètre que l'index** : les viviers de l'organisation, et les candidats inscrits par eux-mêmes qui acceptent d'être
   contactés. L'organisation est celle de la session ; le modèle ne la choisit jamais.
7. **Un jeton pour cette seule route** (`RAG_PERSONNES_TOKEN`) : volé, il permet de savoir si une personne a un CV et d'obtenir son
   identifiant, pas de lire la base. `RAG_API_TOKEN` ne permet pas l'inverse, relier un nom à un CV.
8. **Le nom n'est dans aucun journal de MBC ni de l'assistant** : requête POST entre les deux, et erreurs d'Appwrite réduites à leur
   code, car leur message peut recopier la requête.
9. **Limites** : 20 recherches par minute et par organisation, 60 en tout ; 500 noms lus au plus dans chaque collection. Au-delà
   (« li » est aussi dans « Julie »), l'assistant demande le prénom et le nom entiers.

## Conséquences

- **Le fournisseur du modèle reçoit le nom écrit par le recruteur, avec les extraits du CV de cette personne.** Avant, il recevait des
  extraits sans nom. À ajouter à la politique de confidentialité et au registre des traitements avant de régler
  `RAG_PERSONNES_TOKEN` (responsable du traitement). Les fiches, elles, ne changent rien pour lui.
- La question du recruteur, donc le nom qu'il a écrit, est gardée avec la discussion (30 jours, ou 12 mois si elle est
  enregistrée), comme toute question. La suppression du CV ne l'efface pas : même limite que l'ADR 0086.
- **Mise en production, dans cet ordre, par un humain** :
  1. `RAG_PERSONNES_TOKEN` dans `/etc/mybestconsultant/app.env` (jamais dans `web.env`), puis déployer MBC. Les fiches marchent dès
     ce moment, sans l'assistant. L'accueil annonce la recherche par nom : enchaîner avec l'étape 2, ou n'ajouter la
     variable qu'à ce moment-là.
  2. Serveur de l'assistant : `MBC_URL` et `MBC_PERSONNES_JETON` (même valeur), réinstallation de son script, déploiement
     (`docs/deploiement-vps.md` du dépôt `mbc-assistant`, « Activer la recherche d'un CV par nom »).
- **Retour arrière** : retirer `RAG_PERSONNES_TOKEN` coupe la recherche par nom (l'assistant répond qu'elle est indisponible). Les
  fiches partent avec le code. Aucune donnée ni structure Appwrite à défaire.
- **Entre MBC et Appwrite, le nom est dans l'adresse de la requête** : `node-appwrite` lit toujours en GET, comme pour la recherche
  dans les viviers. À vérifier sur le serveur Appwrite : si les journaux d'accès de son serveur web sont actifs, ils contiennent ces noms.
- Un CV sans fichier n'a pas de lien dans la réponse, donc pas de fiche.
- Un nom mal orthographié peut ne rien trouver : la base compare des lettres, pas des sons.
- Un CV déposé il y a peu est trouvé par son nom avant d'être dans l'index : l'assistant dit qu'il n'est pas encore analysé.
- **Pas encore essayé** : la vraie base Appwrite (testé avec un faux serveur), et le choix de l'outil par un vrai modèle.
