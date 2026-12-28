# 0086. Assistant IA : réponses par l'API de l'assistant

Date : 2026-12-24. Statut : accepté (demande de l'utilisateur : « change me the chatbot of MyBestConsultant using the
assistant api » ; plan validé par l'utilisateur). Remplace la partie « réponses » de l'ADR 0007 ; le module portable, les
quotas, la conservation et la transmission au support ne changent pas.

## Contexte

L'assistant des espaces candidat et recruteur ne répondait qu'à partir d'un contenu d'aide écrit dans le code
(`src/lib/assistant/knowledge.ts`), envoyé en entier au modèle de Config IA. Il ne savait ni chercher une offre, ni
trouver ou compter des CV.

Le dépôt `mbc-assistant` fournit une API qui le fait (contrat : son `docs/api.md`) : `POST /v1/reponses` cherche dans
l'aide, les offres et, pour un recruteur, les CV et les appels d'offres, puis rédige une réponse avec ses références.
Elle est hébergée sur le VPS `wise-rag`, avec l'index des CV (API RAG, ADR 0069 et 0071). Elle fait confiance à
l'appelant sur l'identité de l'utilisateur : qui possède le jeton peut se déclarer recruteur de n'importe quelle
organisation.

## Décision

- **Deux variables** : `ASSISTANT_API_URL` et `ASSISTANT_API_TOKEN`. Remplies toutes les deux, l'API répond à toutes les
  questions ; sinon, l'assistant reste celui de l'ADR 0007 (contenu d'aide, modèle de Config IA). Une seule des deux :
  ancien assistant, avec un avertissement dans les journaux.
- **Appel par le serveur seulement** (`src/lib/assistant/api.ts`, appelé par `host.ts`). L'identifiant, le rôle et
  l'organisation viennent de la session, jamais du navigateur ; l'organisation n'est envoyée que pour un recruteur. Le
  jeton ne va ni au navigateur ni dans les journaux. Adresse en https (http seulement vers la machine elle-même, pour les
  essais), aucune redirection suivie. Ni le nom ni l'e-mail de l'utilisateur ne partent ; le texte de ses questions, si.
- **Aucun repli en cas de panne** : l'utilisateur voit une erreur, et sa question reste dans le champ. Revenir sans le
  dire à l'ancien modèle donnerait, à la même question, « 12 CV » un jour et « je n'ai pas accès aux CV » le lendemain,
  et enverrait les conversations à un fournisseur qui n'est pas celui choisi (même raison que le « sans repli » de l'ADR
  0007).
- **Envoi d'un message par une route** (`POST /api/assistant`) et non plus par une Server Action : une réponse enchaîne
  plusieurs recherches et plusieurs appels au modèle, et le navigateur exécute les Server Actions une par une ; toutes
  les autres actions de la page auraient attendu. Pour la même raison, la fenêtre note l'envoi en cours dans un état
  simple et non dans une transition React, qui retenait aussi les changements de page (vérifié dans un navigateur). La
  route refuse les demandes venues d'un autre site (`Sec-Fetch-Site`) et plus de 16 000 octets ; l'utilisateur, la
  conversation, la saisie et les quotas sont vérifiés par `runTurn`, comme avant. Lire la dernière conversation et la
  transmettre au support restent des Server Actions, courtes.
- **Délai de 120 s**, puis une erreur. L'API peut finir son calcul après ce délai : la réponse est perdue, son coût non.
  Ses réglages d'origine permettent davantage : `(AGENT_MAX_TOURS + 1) × LLM_TIMEOUT`, soit 300 s, plus les recherches
  (son `docs/api.md`, « Délais »). Ce pire cas suppose un modèle très lent à chaque tour. Si le délai est souvent
  atteint (`timeout` dans « Consommation IA »), abaisser ces deux réglages dans le dépôt `mbc-assistant` (son
  `deploy/compose.yml` ne les transmet pas encore) plutôt qu'allonger l'attente ici.
- **Références affichées en liens** : « CV 1 », « Offre 1 », dans un nouvel onglet. Un lien n'est affiché que s'il mène
  à l'une de nos deux adresses (app et www), à l'écriture puis de nouveau à l'affichage ; une adresse d'un autre site
  est écartée, avec un avertissement dans les journaux. Un lien écrit par le modèle lui-même (le texte d'un CV peut le
  lui souffler) reste du texte. Un CV sans fichier garde son libellé (« CV 2 »), sans lien ; les références de l'aide et
  des comptages, qui n'ouvrent rien, sont retirées. Les pages visées revérifient la session et les droits : le lien ne
  donne aucun accès.
- **Aucun changement de base** : les liens sont dans le texte enregistré (`assistant_turns.answer`), sous la forme
  `[CV 1](https://…)`. L'historique renvoyé à l'API n'en garde que le libellé (« CV 1 » ; modifié le 2026-12-28, voir
  l'addendum).
- **Consommation** (ADR 0070) : chaque appel est noté (`assistant-api`, modèle, durée, résultat), **sans jetons ni
  coût**, que l'API ne donne pas.

## Conséquences

- Une fois l'API réglée, la ligne « Assistant IA » de Config IA et `knowledge.ts` ne servent plus à l'assistant : le
  modèle se choisit dans les réglages de l'API, et l'aide se modifie dans le dépôt `mbc-assistant`. Une page ou un
  libellé qui change se met à jour **aux deux endroits** tant que l'ancien mode existe.
- « Consommation IA » compte les questions sans leur coût : fixer un plafond de dépense sur la clé d'IA de l'API, chez le
  fournisseur. Les quotas (30 messages par utilisateur, 1 000 pour la plateforme et par jour) s'appliquent toujours.
- Des extraits de CV partent chez le fournisseur du modèle de l'API pour rédiger la réponse. Les conversations d'un
  recruteur peuvent donc citer des candidats, ce qui n'arrivait pas avant. **La suppression du compte d'un candidat ne
  les atteint pas** : elles restent 30 jours au plus dans `assistant_turns` (12 mois par message si le recruteur enregistre
  la discussion, ADR 0088) et, si le recruteur les transmet au support,
  dans le ticket (sans règle de suppression à ce jour) et dans l'e-mail de notification du support (ses 1 500 premiers
  caractères). Durée de conservation des tickets à fixer avant la mise en service.
- L'assistant dépend d'un serveur de plus (`wise-rag`) : arrêté, il affiche une erreur ; le reste du site n'est pas
  touché.
- **Production seulement.** Le proxy de `wise-rag` n'accepte que le serveur de production de MyBestConsultant, et
  l'index contient les vrais CV : tout compte recruteur de DEV lirait ceux des candidats inscrits, et un compte portant
  l'identifiant d'une vraie organisation, ceux de cette organisation. Ne jamais régler l'API de production sur DEV, une
  preview ou un poste ; en local, lancer l'API du dépôt `mbc-assistant` avec des données fictives.

## Mise en service (un humain, dans cet ordre)

1. Le responsable du traitement valide l'envoi d'extraits de CV au fournisseur du modèle (contrat de sous-traitance),
   fixe la durée de conservation des tickets du support et met à jour la politique de confidentialité (assistant,
   fournisseur, durées).
2. L'API est déployée sur `wise-rag` et répond (dépôt `mbc-assistant`), avec un plafond de dépense sur sa clé d'IA.
3. Ce code est en production, sans les variables : rien ne change pour les utilisateurs.
4. Sauf si l'assistant est déjà affiché : `ASSISTANT_ENABLED=true` et sa collection (ADR 0007).
5. `ASSISTANT_API_URL` et `ASSISTANT_API_TOKEN` dans `/etc/mybestconsultant/app.env` (jamais dans `web.env`), puis
   redéploiement : elles sont lues au démarrage.
6. Essai avec un compte recruteur et un compte candidat : une question d'aide, une recherche de CV (refusée au candidat),
   un lien ouvert.

**Retour arrière** : retirer les deux variables et redéployer. Les conversations enregistrées restent lisibles, avec
leurs liens ; les échanges auxquels l'API a répondu ne sont pas envoyés au modèle de Config IA (`withoutApiExchanges`).

## Addendum du 2026-12-28 : mise en forme et liens

Retour de l'utilisateur sur la production : les références s'affichaient sans lien, les adresses de pages
(« /recruiter/vivier ») en texte, et les listes sans mise en forme.

- **Mise en forme** : la fenêtre affiche les paragraphes, les titres, les listes (un niveau d'imbrication), le gras et les
  liens d'une réponse (`src/assistant/core/rich-text.ts`, testé). Règles écrites dans le module plutôt qu'une bibliothèque
  Markdown : il en faut très peu, la sortie est faite d'éléments React (aucun HTML du texte n'est lu), et la règle « seuls
  les liens de nos deux sites s'ouvrent » reste à un seul endroit. Tableaux et blocs de code ne sont pas mis en forme ; les
  consignes de l'API demandent au modèle de ne pas en écrire. Le texte est enregistré avec ses marques (`**`, `##`), retirées
  de la conversation transmise au support, qui affiche du texte brut.
- **Pages du site** : une page citée par son adresse devient un lien, sur son nom quand il la précède (« Viviers »).
  Listes fermées (`src/lib/assistant/pages.ts`, app et www ; un test vérifie que chaque page existe) : une adresse inventée
  ou soufflée par un CV reste du texte. **Nouvelle page citée dans l'aide : l'ajouter à ces listes** (vérifié pour
  `knowledge.ts`, pas pour l'aide du dépôt `mbc-assistant`).
- **Historique** : il garde le libellé des références (« CV 4 ») sans leur adresse ; sans lui, le modèle ne pouvait pas
  comprendre « donnez-moi le lien du CV 4 ».
- **Répétitions** (« CV 1, … CV 1 ») : réglées par les consignes du modèle (dépôt `mbc-assistant`), pas ici. Retirer une
  référence du texte changerait le sens de certaines phrases (« choisissez CV 1 »).
- **Référence sans lien** : c'est que l'API n'a pas donné d'adresse. Normal pour un CV sans fichier ; si cela touche toutes
  les réponses, l'index lu par l'API a été rempli avant que MyBestConsultant ne donne les adresses (2026-12-23). Journal :
  « CV ou offres cités sans adresse ». Vérifier que `/etc/mbc-assistant/assistant.env` et
  `/etc/matching-cv-offres/matching.env` nomment les mêmes collections Qdrant, et que la synchronisation de matching passe
  (son `docs/deploiement-vps.md`).
