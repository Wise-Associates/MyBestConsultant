# 0092 — Paiement, facturation et fin de l'essai gratuit

- Statut : accepté, essayé avec Stripe en mode test le 2026-12-30 (voir « Essais »)
- Date : 2026-12-30
- Complète l'ADR 0034 (formules, droits et Stripe) et remplace sa décision du 2026-11-13 sur la fin de l'essai

## Contexte

Demande de l'utilisateur du 2026-12-30 : finaliser l'accès par formule, avec toutes les pages liées au paiement, factures
comprises, avant de passer en production. État constaté :

- L'essai annoncé « 6 mois » ne se terminait jamais ; une formule résiliée ou impayée redonnait les droits de l'essai, donc
  ne plus payer coûtait peu.
- Aucune page de factures : un bouton ouvrait le portail Stripe, à régler à la main dans le tableau de bord, où un client
  aurait pu changer de formule en dehors de nos règles.
- Les factures ne portaient ni TVA, ni adresse, ni SIRET du client.
- Après un paiement, la page attendait le webhook sans rien dire, et une vérification de la banque qui quitte le site n'avait
  pas de page de retour.

## Décision

Choix de l'utilisateur (2026-12-30) :

1. **Essai terminé (6 mois) : fonctions payantes fermées** jusqu'au choix d'une formule. Organisations déjà au-delà à la mise
   en production : 30 jours de plus.
2. **Formule résiliée ou impayée : même fermeture.** Une résiliation prend effet à la fin du mois payé ; un paiement refusé ferme
   jusqu'à son règlement.
3. Dans les deux cas, **les offres en ligne, les comptes et les données restent**.
4. **TVA de 20 % comprise** dans les prix affichés : 99 € TTC = 82,50 € HT + 16,50 € de TVA.
5. **Toutes les pages** : Facturation, confirmation de paiement, échéance et résiliation, factures par organisation dans l'admin.

Mise en œuvre :

- **Une règle de fermeture**, `accessClosure` (`packages/core/src/plans.ts`), dans `entitlementsOf` : les contrôles des
  fonctions n'ont pas changé. Les quotas du jour restent ceux de l'essai, pour qu'un entretien déjà envoyé se termine.
- **`TRIAL_END_ENFORCED_SINCE`** date le début de l'application. Vide, aucun essai ne se termine : le code peut être déployé avant
  que l'équipe ait prévenu les organisations. Écarté : une date écrite dans le code, qu'un report de la mise en production
  aurait rendue fausse.
- **Durée de l'essai réglable par organisation** (demande du 2026-12-30) : nombre de mois dans `/admin/subscriptions`,
  « Modifier l'abonnement » ; vide, 6 mois. Enregistré dans `tenant_details.trialMonths` (`tenants` est pleine), noté au journal de
  l'admin. Les 30 jours après la mise en production restent un minimum : prolonger une ancienne organisation ne la ferme pas
  plus tôt. Écarté : une durée commune à toutes, qui aurait raccourci l'essai d'organisations inscrites avec la promesse de
  6 mois et obligé la page publique à suivre le réglage.
- **Rien de Stripe n'est copié en base.** `tenants` est à 16 attributs sur 16, et une copie des factures ou de l'adresse se
  désynchroniserait. En contrepartie, les pages Abonnement et Facturation dépendent de Stripe et le disent quand il ne répond pas.
- **TVA par un taux fixe « compris »** posé sur chaque abonnement. Écarté : Stripe Tax, payant et utile pour plusieurs pays.
  Conséquence : seules les entreprises établies en France peuvent s'abonner seules.
- **Coordonnées demandées avant le premier paiement** : une facture émise ne se corrige plus. SIRET facultatif (demande du
  2026-12-30) ; vide, la facture ne le porte pas. À revoir avant le 1er septembre 2027 : le SIREN du client devient alors une
  mention obligatoire des factures des PME (service-public.gouv.fr, fiche F31808).
- **Portail Stripe réduit au changement de carte**, avec des réglages créés par le code.
- **Page de confirmation** : elle relit Stripe et applique la même règle que le webhook, sans l'attendre.
- **Écrans de paiement rechargés en entier après une action** (résilier, reprendre, fermer la fenêtre après un paiement ou un
  changement de formule) : Next 16.2 reçoit bien la page à jour après `revalidatePath` ou `router.refresh()`, mais ne
  l'affiche pas une fois sur deux environ (défaut de React, github.com/facebook/react/issues/35399). Un client pouvait croire
  que sa résiliation n'avait pas eu lieu. Écarté : monter Next dans ce changement, qui touche toute l'application.
- **Garde-fous du paiement** (revue de sécurité du 2026-12-30) : un seul paiement préparé à la fois par organisation, pour que
  deux administrateurs n'ouvrent pas deux abonnements ; une formule en cours n'est changée que si la page l'a fait confirmer ; adresse e-mail vérifiée exigée avant de payer ; un abonnement résilié
  par le propriétaire n'est repris que par lui, même par un changement de formule ; « Réactiver » dans l'admin reprend l'état
  que Stripe donne, pas « Actif » d'office.

## Conséquences

- Un `schema:push` : l'attribut facultatif `tenant_details.trialMonths`. Sans lui tout fonctionne, sauf l'enregistrement d'une
  durée d'essai. Une variable : `TRIAL_END_ENFORCED_SINCE`.
- Un abonnement ouvert avant cette version n'a pas de TVA indiquée tant que sa formule ne change pas ;
  `npm run stripe:check` les compte.
- « Offrir un mois » dans l'admin reste une note : cela ne prolonge pas l'essai. Pour garder ouverte une organisation, allonger la
  durée de son essai ou lui donner une formule au statut « Actif » dans `/admin/subscriptions`.
- Import et comparaison de CV dans les viviers, et comparaison d'une offre à la base de candidats, ne sont pas fermés : ils
  n'étaient pas dans la liste décidée.
- Un changement pour une formule standard plus chère ouvre ses droits tout de suite ; la différence est sur la facture suivante.
- Après ses dernières relances (environ un mois), Stripe résilie l'abonnement impayé et laisse la facture ouverte chez lui : à
  annuler ou à recouvrer dans son tableau de bord.
- **Retour arrière** : vider `TRIAL_END_ENFORCED_SINCE` rouvre les essais dès que l'application est relancée, sans
  nouveau code. La fermeture des formules impayées et la TVA partent avec le code.

## Essais avec Stripe en mode test (2026-12-30)

Vrai Stripe (clés de test), entreprises fictives, base Appwrite simulée ; évènements de Stripe relayés à la main vers le webhook.

Ce qui a été corrigé grâce à ces essais :

- **Offre annuelle acceptée après une formule mensuelle** : Stripe ne facturait rien avant un an. L'offre sur mesure est
  maintenant facturée à l'acceptation, moins le reste de la formule précédente (`always_invoice`). Carte refusée : rien ne change.
- **Facture impayée d'un abonnement terminé** : elle proposait encore « Régler », pour un accès qui ne pouvait plus rouvrir. Elle
  s'affiche « Impayée, abonnement terminé », sans lien.
- **Inscription à « Link »** proposée par Stripe dans le formulaire de carte : retirée.
- **Écran resté sur l'ancien état** après une résiliation ou une reprise (23 fois sur 48) : page rechargée en entier, 48 fois sur
  48 correcte ensuite (2,3 s en médiane).

Ce qui est vérifié :

- Paiement accepté, carte refusée, vérification 3-D Secure échouée puis réussie, paiement abandonné puis repris. L'abonnement
  abandonné expire et sa facture est annulée par Stripe : rien à annuler dans notre code (son numéro de facture reste utilisé).
- Facture : 82,50 € HT + 16,50 € de TVA, coordonnées, SIRET et n° de TVA du client.
- Changement de formule, TVA comprise sur les lignes de crédit et sur les nouvelles, même pour un abonnement ouvert sans TVA.
- Résiliation, reprise, puis fin réelle de la période.
- Renouvellement refusé : accès fermé, puis rouvert dès que la facture est réglée ; la carte qui a payé remplace la carte refusée.
- Carte changée : SIRET gardé, nouvelle carte débitée au renouvellement suivant.
- Offre sur facture : Stripe laisse la facture en brouillon environ une heure, puis l'envoie ; échéance à 30 jours.
- Version de production de l'application : un seul appel au serveur à l'ouverture de la fenêtre de paiement.
- Deux administrateurs qui paient en même temps : un seul abonnement ouvert, l'autre est prévenu.
- Organisation à l'essai terminé qui paie : bandeau « accès fermé » retiré dès la confirmation.
- Application arrêtée pendant les évènements de Stripe : l'état est rattrapé quand ils sont renvoyés.
- Webhook : clé de signature fausse, signature absente, trop ancienne ou corps modifié, refusés (400). Clé fictive : voir ci-dessous.

Ce qui reste à vérifier sur l'environnement réel :

- Le webhook avec sa vraie clé de signature, et l'écriture dans le vrai Appwrite.
- Le virement sur la page de facture de Stripe : absent du compte de test, à activer (guide, partie 12).
- Les e-mails envoyés par Stripe (factures, échecs de paiement).

## Reste à fournir par l'entreprise

- `/legal` contient encore un SIRET fictif et un responsable à nommer ; aucune page de conditions générales de vente.
- Identité du vendeur, n° de TVA et mentions de retard de paiement sur les factures : réglages du compte Stripe.
