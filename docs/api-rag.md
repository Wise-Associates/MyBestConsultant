# API RAG : lire et filtrer les CV, les appels d'offres et les offres

Pour les développeurs d'un système de Wise Associates qui lit ces données (moteur de matching, scripts).
Décisions : [ADR 0069](adr/0069-api-rag-des-cv.md) (CV), [ADR 0071](adr/0071-api-rag-des-ao-et-des-offres.md) (AO et offres),
[ADR 0082](adr/0082-filtres-de-l-api-rag.md) (filtres).

| Route | Contenu |
|---|---|
| `GET /api/rag/cvs` | CV sans identité : base candidats et viviers de toutes les organisations |
| `GET /api/rag/appels-offres` | appels d'offres de toutes les organisations |
| `GET /api/rag/offres` | offres publiques |

Accès : en-tête `Authorization: Bearer <RAG_API_TOKEN>`. **Ne jamais mettre ce jeton dans un navigateur** : il ouvre les
données de toutes les organisations. C'est à l'appelant de ne montrer à une organisation que ses CV de vivier
(`metadata.organisationId`) et ses AO (`organisationId`).

## Pages

`limite` : 1 à 100 documents par page, 50 par défaut. `curseur` : le `nextCursor` de la réponse précédente.
Une page peut être incomplète, ou même vide, avant la fin : **suivre `nextCursor` jusqu'à `null`**.

## Identifiants et adresses

- **`id`** : l'identifiant du document dans MyBestConsultant. Pour un CV, celui du profil du candidat ou du CV du vivier,
  selon `kind` ; il ne change pas quand le CV est remplacé. Depuis le 23/12/2026 (`formatVersion` 3 des CV) : avant,
  c'était « cv » suivi de 32 caractères. **Tous les CV ont donc changé d'identifiant : réindexer les CV en entier**, en
  levant pour ce seul passage la protection du lecteur contre les suppressions massives (ADR 0069, addendum du 2026-12-23).
- **`hash`** : l'empreinte du contenu. Quand elle change, relire le document. Ce n'est pas un identifiant.
- **`url`** : l'adresse à montrer à l'utilisateur pour ouvrir l'original.

| Route | `url` ouvre | Qui peut l'ouvrir |
|---|---|---|
| `cvs` | le fichier du CV (`/cv/candidate/<id>`, `/cv/vivier/<id>`) ; `null` si le profil n'a pas de fichier | connecté à MyBestConsultant : tout recruteur pour un candidat de la base, les recruteurs de l'organisation pour un CV de vivier |
| `appels-offres` | la page de l'appel d'offres dans MyBestConsultant | connecté : les recruteurs de l'organisation ; l'admin pour ceux de la plateforme |
| `offres` | la page publique de l'offre | tout le monde |

- **`sourceUrl`** (appels d'offres) : l'annonce ou l'avis d'origine, sur le site du client ou du diffuseur ; `null` si
  l'e-mail n'en cite pas, ou si l'adresse contient une coordonnée, le nom d'une personne ou un accès (`token=`, `key=`…).
  `url` mène alors à la page de l'appel d'offres, qui montre le lien.
- Une personne non connectée passe par la page de connexion, puis arrive sur l'original (connexion par e-mail et mot de
  passe ; après une connexion Google ou LinkedIn, elle arrive sur son tableau de bord et doit rouvrir le lien).
- **`url` ne sert pas à lire les fichiers par programme** : le jeton de l'API n'ouvre aucune de ces pages.

## Filtrer

Le nom d'un filtre est le chemin du champ dans la réponse. Sans filtre, rien ne change.

```bash
curl -G "https://app.mybestconsultant.fr/api/rag/cvs" -H "Authorization: Bearer $RAG_API_TOKEN" \
  --data-urlencode "metadata.skills.key=Power BI" \
  --data-urlencode "metadata.yearsOfExperience__gte=5" \
  --data-urlencode "metadata.city=Paris"
```

| Écriture | Sens | Champs |
|---|---|---|
| `champ=x` | égal | tous |
| `champ__ne=x` | aucune valeur égale à x (une valeur inconnue convient) | tous |
| `champ__contains=x` | contient | texte, identifiant, compétence |
| `champ__all=x&champ__all=y` | la liste contient x et y | texte, identifiant, compétence |
| `champ__gt`, `__gte`, `__lt`, `__lte` | >, ≥, <, ≤ (une valeur inconnue ne convient jamais) | nombre, date |
| `champ__exists=true` ou `false` | renseigné ou non | tous |

- **Plusieurs filtres** : tous doivent être remplis. **Le même filtre répété** : l'une des valeurs suffit
  (`metadata.city=Paris&metadata.city=Lyon`). Exception : `__ne` répété exclut toutes les valeurs données.
- **Même liste, même élément** : `metadata.skills.key=python&metadata.skills.months__gte=24` demande 24 mois de Python, pas
  d'une autre compétence. Pareil pour `chunks` : même expérience. Avec `__all`, chaque valeur doit remplir les autres
  conditions.
- **`__ne` et `__exists=false` portent sur toute la liste** : `metadata.skills.key__ne=java` veut dire « pas de Java du tout ».
- **Textes** : casse et accents ignorés. **Identifiants et empreintes** : comparés à l'identique. **Compétences** : « Power BI » et « PowerBI » sont la même.
- **Dates** : `2026`, `2026-12`, `2026-12-17` ou `2026-12-17T10:00:00Z` (UTC). Elles sont comparées à la précision la moins
  fine des deux : une expérience commencée en « 2018 » répond à `chunks.metadata.start=2018-06`.
- **Un « OU » entre deux champs n'existe pas** : faire deux demandes. Exemple, les CV visibles par une organisation :
  `metadata.organisationId=<id>`, puis `metadata.organisationId__exists=false` (base candidats).

### À savoir

- **Encoder les valeurs** : dans une adresse, « + » veut dire espace. Écrire `C%2B%2B` et `bac%2B5`, ou laisser faire `curl -G
  --data-urlencode` et les bibliothèques HTTP. `bac+5` non encodé ne trouve rien, sans erreur.
- **Garder les mêmes filtres** à chaque page, avec le `curseur`.
- **Ne jamais synchroniser un index avec des filtres** : les documents écartés passeraient pour supprimés. Une réponse filtrée
  porte `"filtered": true` : le vérifier avant de retirer quoi que ce soit.
- **Durée d'une compétence** (`metadata.skills.months`) : souvent inconnue, et toujours pour un poste en cours. Pour ces
  derniers, utiliser `metadata.skills.ongoingSince__lte`.
- **Temps de réponse** : une demande filtrée lit jusqu'à 10 fois `limite` documents, soit plusieurs secondes. Prévoir un délai
  d'attente de 60 secondes. Filtrer ne rend pas la lecture plus rapide ; pour des recherches fréquentes, interroger l'index.
- Par demande : 50 valeurs de filtre au plus, dont 10 avec `__all`. Par valeur : 200 caractères au plus.

## Champs

Une demande avec un champ inconnu répond 400 et donne la liste à jour.

**CV**

| Type | Champs |
|---|---|
| Identifiant | `id`, `url`, `hash`, `metadata.organisationId`, `chunks.id`, `chunks.hash` |
| Texte | `kind` (`candidate`, `vivier`), `metadata.roles`, `metadata.jobFamily`, `metadata.jobFamilyLabel`, `metadata.seniority` (`junior`, `confirme`, `senior`, `expert`), `metadata.sectors.key`, `metadata.sectors.label`, `metadata.clients`, `metadata.certifications`, `metadata.languages.name`, `metadata.languages.level`, `metadata.educationLevel`, `metadata.city`, `metadata.country`, `metadata.availability` |
| Compétence | `metadata.skills.label`, `metadata.skills.key` |
| Nombre | `metadata.yearsOfExperience`, `metadata.dailyRate`, `metadata.experienceCount`, `metadata.skills.months` |
| Date | `updatedAt`, `metadata.skills.lastUsed`, `metadata.skills.ongoingSince` |
| Vrai / faux | `metadata.openToWork`, `metadata.skills.ongoing` |
| Textes à vectoriser | `chunks.type` (`profile`, `experience`), `chunks.text` |
| … du profil | `chunks.metadata.jobFamily`, `chunks.metadata.seniority`, `chunks.metadata.sectors`, `chunks.metadata.skills` (compétence) |
| … d'une expérience | `chunks.metadata.title`, `chunks.metadata.company`, `chunks.metadata.skills` (compétence), `chunks.metadata.start` et `chunks.metadata.end` (dates), `chunks.metadata.months` (nombre), `chunks.metadata.ongoing` et `chunks.metadata.approximate` (vrai / faux) |

**Appels d'offres**

| Type | Champs |
|---|---|
| Identifiant | `id`, `url`, `sourceUrl`, `hash`, `organisationId`, `jobId`, `chunks.id`, `chunks.hash` |
| Texte | `kind`, `status` (`to_review`, `published`, `ignored`), `deadline` (texte d'origine), `metadata.title`, `metadata.client`, `metadata.citedClients`, `metadata.location`, `metadata.contractType`, `metadata.remote`, `metadata.engagement`, `metadata.duration`, `metadata.startDate` (texte libre), `metadata.experience`, `metadata.channel`, `metadata.criteria.alternativeTitles`, `metadata.criteria.criteria.name`, `metadata.criteria.criteria.labels.label` |
| Compétence | `metadata.skills`, `metadata.technologies` |
| Nombre | `metadata.amount`, `metadata.criteria.criteria.weight`, `metadata.criteria.criteria.labels.weight` |
| Date | `updatedAt`, `receivedAt`, `deadlineDate` |
| Vrai / faux | `metadata.criteria.criteria.labels.required` |
| Textes à vectoriser | `chunks.type` (`summary`, `section`), `chunks.text`, `chunks.metadata.section`, `chunks.metadata.title` |

**Offres publiques**

| Type | Champs |
|---|---|
| Identifiant | `id`, `url`, `hash`, `organisationId`, `aoId`, `chunks.id`, `chunks.hash` |
| Texte | `kind`, `metadata.title`, `metadata.company`, `metadata.location`, `metadata.contractType`, `metadata.remote` |
| Compétence | `metadata.skills` |
| Nombre | `metadata.amount` |
| Date | `updatedAt`, `createdAt`, `expiresAt` |
| Textes à vectoriser | comme les appels d'offres |

## Réponses d'erreur

| Code | Cause | Que faire |
|---|---|---|
| 400 | paramètre, filtre ou curseur invalide | corriger : le message dit quoi |
| 401 | jeton absent ou faux | vérifier l'en-tête |
| 409 | un document a été supprimé entre deux pages | recommencer depuis la première page |
| 500, 503 | lecture impossible, ou configuration | réessayer plus tard, **ne pas vider l'index** |
