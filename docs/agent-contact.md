# Agent de contact des candidats

L'agent écrit sur WhatsApp aux candidats bien notés d'un funnel, répond à leurs questions sur l'offre, propose un entretien
vidéo avec l'avatar et transmet les demandes de rappel. Décisions : `docs/adr/0084-agent-de-contact-des-candidats.md`.

## 1. Essayer sans rien envoyer (simulation)

1. Créer les collections : `npm run schema:push -- dev`. Attendre que leurs attributs soient « available » dans la console.
2. Définir les variables, puis relancer l'application :
   - `APPWRITE_COLLECTION_OUTREACH_CONVERSATIONS=outreach_conversations`
   - `APPWRITE_COLLECTION_OUTREACH_MESSAGES=outreach_messages`
   - `APPWRITE_COLLECTION_OUTREACH_STOPS=outreach_stops`
   - `CANDIDATE_OUTREACH_TENANTS=<identifiant de l'organisation>` (adresse de sa fiche, `/admin/tenants/<identifiant>`)
3. Ouvrir le funnel d'une offre en ligne → « Agent de contact ». Cocher un candidat, « Simuler », ouvrir la conversation et
   écrire à la place du candidat.

L'IA répond vraiment (ligne « Entretien IA » de Config IA) ; aucun message, e-mail ni entretien n'est créé.

## 2. Préparer WhatsApp (Meta)

1. Dans Meta Business, un compte vérifié et une application avec le produit WhatsApp.
2. Un numéro réservé à l'agent : il ne doit pas servir dans l'application WhatsApp d'un téléphone.
3. Un jeton d'accès permanent (utilisateur système), autorisé à envoyer des messages (`whatsapp_business_messaging`).
4. Un modèle de message en français, à faire approuver, avec exactement ce texte (`FIRST_MESSAGE`,
   `apps/app/src/lib/candidate-outreach/rules.ts`) :

   ```text
   Bonjour {{1}}, je suis {{2}}, l’assistant IA de {{3}}. Votre profil MyBestConsultant correspond à une offre : « {{4}} ».

   Souhaitez-vous en savoir plus ? Je peux répondre à vos questions, ou demander à un recruteur de vous appeler.

   Répondez STOP pour ne plus être contacté.
   ```

   Variables : prénom, prénom de l'avatar, organisation, intitulé de l'offre.
5. Webhook : `https://app.mybestconsultant.fr/api/whatsapp/webhook`, avec le jeton de vérification choisi, abonné au champ
   `messages`. Définir d'abord les variables ci-dessous : la vérification de Meta échoue sans elles.

| Variable | Valeur |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | jeton permanent |
| `WHATSAPP_PHONE_NUMBER_ID` | identifiant du numéro (pas le numéro lui-même) |
| `WHATSAPP_APP_SECRET` | secret de l'application Meta (signature des notifications) |
| `WHATSAPP_VERIFY_TOKEN` | texte aléatoire, le même que dans Meta |
| `WHATSAPP_TEMPLATE_NAME` | nom du modèle approuvé |
| `WHATSAPP_TEMPLATE_LANG` | langue du modèle, `fr` par défaut |

## 3. Passer aux envois réels

Avant : accord des candidats et politique de confidentialité validés (ADR 0084, « À décider avant les envois réels »).

1. Production, par un humain : sauvegarde, `npm run schema:check -- prod`, `npm run schema:push -- prod`, variables dans
   `/etc/mybestconsultant/app.env`, déploiement.
2. `CANDIDATE_OUTREACH_MODE=live`, puis relancer l'application. Le panneau affiche « Envois réels ».
3. Commencer par un candidat test : un compte à vous, avec votre propre numéro WhatsApp. Vérifier la réponse, puis STOP.

## Arrêter

- **Tout arrêter tout de suite** : retirer `CANDIDATE_OUTREACH_MODE` et relancer. Plus rien ne part, réponses de l'agent
  comprises ; les messages reçus restent enregistrés et STOP reste pris en compte.
- **Une organisation** : la retirer de `CANDIDATE_OUTREACH_TENANTS`. L'agent répond aux conversations ouvertes qu'il
  transmet la demande à un recruteur.
- **Ne pas retirer les trois variables de collection** tant qu'elles contiennent des conversations : leur suppression avec
  le compte du candidat et la purge des 90 jours en dépendent.

## Demandes d'arrêt

Un STOP est gardé sans limite de durée dans `outreach_stops`, sous forme d'empreinte du numéro : il reste valable si le
compte du candidat ou ses conversations sont supprimés. Un candidat qui change d'avis le demande au support : sa fiche
(`optedOutOfOutreach`) et le document de `outreach_stops` sont alors à corriger à la main dans la console.

## Limites

20 candidats par envoi ; par jour, 50 candidats contactés et 300 réponses de l'IA par organisation (500 et 3 000 pour
toutes) ; 12 réponses de l'IA par conversation, puis un recruteur prend la suite (`OUTREACH_LIMITS`).

## Dépannage

Journaux : `[agent de contact]`, sans numéro ni texte de message.

| Dans le panneau | Cause |
| --- | --- |
| « Envoi impossible » | WhatsApp a refusé le premier message (numéro sans WhatsApp, modèle non approuvé, compte limité) ; code d'erreur de Meta dans le journal et dans `outreach_messages.errorCode`. Le candidat peut être recontacté. |
| « Envoi non confirmé » | WhatsApp n'a pas répondu : le message a pu partir, il n'est pas renvoyé. |
| « Répondre vous-même » | L'agent ne sait pas répondre, une limite est atteinte, l'IA est en panne ou le candidat veut parler à une personne. |
| Aucune réponse reçue | Webhook non vérifié, non abonné à `messages`, ou `WHATSAPP_APP_SECRET` faux (réponses 401). |
