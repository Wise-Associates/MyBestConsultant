# 0084 — Agent de contact des candidats (WhatsApp, entretien vidéo avec l'avatar)

Date : 2026-12-22 — Statut : proposée

## Contexte

Demande : un agent qui contacte les candidats bien notés d'un funnel, répond à leurs messages, les appelle ou leur
propose une vidéo avec notre avatar. Jusqu'ici, le recruteur ouvrait WhatsApp à la main, candidat par candidat.

Contraintes vérifiées le 2026-12-22 :

- **WhatsApp** (règles de Meta) : écrire seulement à une personne qui a donné son numéro et son accord ; premier message
  = un modèle approuvé par Meta ; texte libre seulement dans les 24 h qui suivent un message de la personne ; arrêt
  respecté ; passage à un humain possible pendant une conversation automatique.
- **Données personnelles** : le recrutement fait partie des contrôles prioritaires de la CNIL en 2026.

## Décision

- **Bouton « Agent de contact » du funnel.** Le recruteur choisit le score minimum (75 par défaut, jamais sous 65),
  coche les candidats (20 au plus) et valide l'envoi. Rien ne part sans ce clic.
- **Qui peut être contacté** (`contactRefusal`) : candidat de l'organisation encore dans le funnel, noté, qui a rempli son
  numéro **WhatsApp** (c'est l'accord demandé dans son profil), en recherche, et qui n'a pas demandé l'arrêt. Un simple
  téléphone ne vaut pas accord. Un numéro en conversation depuis moins de 14 jours n'est pas recontacté pour une autre offre.
- **L'IA rédige, le code agit.** L'IA répond d'après la page publique de l'offre et choisit une intention ; le lien
  d'entretien, la demande de rappel et l'arrêt sont faits par le code. STOP est reconnu sans IA. L'IA ne note ni n'écarte
  personne. Elle se présente comme une IA dès le premier message.
- **Vidéo** : un candidat intéressé reçoit le lien d'un entretien vidéo mené par l'avatar choisi (ADR 0075), avec les
  questions par défaut de l'organisation. Sa carte ne change pas de colonne.
- **Appel** : l'agent note la demande de rappel et prévient le recruteur par e-mail. Pas d'appel téléphonique automatique.
- **Recruteur prévenu** : intérêt, rappel, question sans réponse, IA en panne, limite atteinte, message reçu après la fin
  de l'échange. Dès qu'il répond, l'agent se tait.
- **Simulation par défaut** : tout se passe dans l'application, aucun message n'est envoyé et le recruteur joue le
  candidat. Envois réels seulement avec `CANDIDATE_OUTREACH_MODE=live` et tous les réglages WhatsApp. Fonction ouverte
  organisation par organisation (`CANDIDATE_OUTREACH_TENANTS`).
- **API WhatsApp de Meta en direct**, sans intermédiaire ni nouvelle dépendance.
- **Données** : `outreach_conversations` et `outreach_messages`, sans permission client, supprimées 90 jours après le
  dernier message, et avec la candidature, l'offre, le compte du candidat ou l'organisation. `outreach_stops` garde sans
  limite l'empreinte (SHA-256, donc une donnée pseudonyme) des numéros qui ont écrit STOP : sans elle, un numéro serait
  recontacté depuis une autre fiche ou après la purge.

## Options écartées

- **Contact automatique dès qu'un score dépasse un seuil** : contacts non voulus, risque de signalement du numéro.
- **Appels téléphoniques par une IA** : demande un opérateur, un numéro, et un accord distinct du candidat. À rouvrir une
  fois l'opérateur choisi.
- **Vidéo d'un avatar aux lèvres animées** (HeyGen…) : service payant, et données du candidat chez un tiers de plus.

## Conséquences

- Meta doit approuver le premier message : changer `FIRST_MESSAGE` = refaire approuver le modèle.
- **À décider avant les envois réels** : les candidats inscrits avant le 2026-12-22 ont accepté d'être contactés par « les
  recruteurs » ; le texte du profil parle désormais aussi de « leur assistant IA ». Faire confirmer cet accord, et
  compléter la politique de confidentialité (Meta et le modèle d'IA reçoivent les messages).
- Un premier message sans réponse claire de WhatsApp (délai dépassé) n'est jamais renvoyé : « Envoi non confirmé ».
- Mise en place, exploitation et arrêt : `docs/agent-contact.md`.
