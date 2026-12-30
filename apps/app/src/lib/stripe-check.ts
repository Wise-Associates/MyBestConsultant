import { formatDateFr } from '@mbc/core/format-date'
import { TRIAL_GRACE_DAYS } from '@mbc/core/plans'

// Ce qui doit être réglé chez Stripe et dans l'environnement avant d'encaisser (ADR 0092) : règles pures de
// `npm run stripe:check`, testées dans stripe-check.test.ts. Le script lit, ces règles jugent ; rien n'est modifié.

export type KeyMode = 'test' | 'live'

/** Évènements que le webhook applique (src/app/api/stripe/webhook/route.ts). */
export const WEBHOOK_EVENTS = [
  'invoice.payment_succeeded', 'invoice.payment_failed', 'invoice.overdue', 'customer.subscription.updated', 'customer.subscription.deleted',
] as const

export interface StripeFacts {
  /** Le fichier d'environnement vise la base de production. */
  production: boolean
  secretMode: KeyMode | null
  publicMode: KeyMode | null
  webhookSecretSet: boolean
  appUrl: string
  webhooks: { url: string; enabled: boolean; events: string[] }[]
  chargesEnabled: boolean
  /** Le compte a un n° de TVA par défaut sur ses factures. */
  hasAccountTaxId: boolean
  openSubscriptions: number
  subscriptionsWithoutVat: number
  trialEnforcedSince: Date | null | 'invalid'
}

export interface CheckLine { level: 'ok' | 'warn' | 'error'; text: string }

/** Mode d'une clé Stripe (sk_, rk_, pk_) ; null si elle est absente ou d'une autre forme. */
export function keyMode(key: string | undefined): KeyMode | null {
  const mode = /^(?:sk|rk|pk)_(test|live)_/.exec(key ?? '')?.[1]
  return mode === 'test' || mode === 'live' ? mode : null
}

function keyLines(f: StripeFacts): CheckLine[] {
  const missing = [f.secretMode ? '' : 'STRIPE_SECRET_KEY', f.publicMode ? '' : 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY'].filter(Boolean)
  if (missing.length > 0) return [{ level: 'error', text: `Clé absente ou illisible : ${missing.join(', ')}.` }]
  if (f.secretMode !== f.publicMode) return [{ level: 'error', text: 'La clé secrète et la clé publique ne sont pas du même mode (test ou réel) : le formulaire de carte échouera.' }]
  if (f.production && f.secretMode === 'test') return [{ level: 'error', text: 'Base de production avec une clé de test : aucun paiement ne serait encaissé.' }]
  if (!f.production && f.secretMode === 'live') return [{ level: 'error', text: 'Base de développement avec une clé réelle : de vraies cartes seraient débitées.' }]
  return [{ level: 'ok', text: `Clés Stripe ${f.secretMode === 'live' ? 'réelles' : 'de test'}.` }]
}

function webhookLines(f: StripeFacts): CheckLine[] {
  const secret: CheckLine[] = f.webhookSecretSet ? [] : [{ level: 'error', text: 'STRIPE_WEBHOOK_SECRET absent : chaque évènement de Stripe serait refusé.' }]
  const url = `${f.appUrl}/api/stripe/webhook`
  // En local, Stripe n'atteint pas le poste : les évènements y arrivent par la CLI de Stripe, sans webhook enregistré.
  if (!f.production && !f.appUrl.startsWith('https://')) return [...secret, { level: 'ok', text: 'Adresse locale : pas de webhook à enregistrer chez Stripe.' }]
  const hook = f.webhooks.find(w => w.url === url)
  if (!hook) return [...secret, { level: 'error', text: `Aucun webhook vers ${url} : renouvellements, échecs et résiliations ne seraient pas appliqués.` }]
  if (!hook.enabled) return [...secret, { level: 'error', text: `Webhook ${url} désactivé.` }]
  const absent = hook.events.includes('*') ? [] : WEBHOOK_EVENTS.filter(e => !hook.events.includes(e))
  return [...secret, absent.length > 0
    ? { level: 'error', text: `Webhook sans ${absent.length > 1 ? 'les évènements' : 'l\'évènement'} ${absent.join(', ')}.` }
    : { level: 'ok', text: `Webhook ${url} complet.` }]
}

function trialLine(since: StripeFacts['trialEnforcedSince'], now: Date): CheckLine {
  if (since === 'invalid') return { level: 'error', text: 'TRIAL_END_ENFORCED_SINCE illisible (AAAA-MM-JJ attendu) : la fin d\'essai ne serait pas appliquée.' }
  if (!since) return { level: 'warn', text: 'TRIAL_END_ENFORCED_SINCE vide : aucun essai gratuit ne se termine.' }
  const firstClosure = new Date(since.getTime() + TRIAL_GRACE_DAYS * 86_400_000)
  return firstClosure <= now
    ? { level: 'warn', text: `TRIAL_END_ENFORCED_SINCE est passé depuis plus longtemps que le délai de ${TRIAL_GRACE_DAYS} jours : les essais de plus de 6 mois se ferment tout de suite.` }
    : { level: 'ok', text: `Fin d'essai appliquée : premières fermetures le ${formatDateFr(firstClosure.toISOString())}.` }
}

/** Constat de chaque point, dans l'ordre à corriger. `error` : ne pas encaisser ainsi ; `warn` : à décider ou compléter. */
export function checkStripe(f: StripeFacts, now: Date): CheckLine[] {
  return [
    ...keyLines(f),
    ...webhookLines(f),
    f.chargesEnabled ? { level: 'ok', text: 'Compte Stripe autorisé à encaisser.' } : { level: f.production ? 'error' : 'warn', text: 'Compte Stripe pas encore autorisé à encaisser : terminez son activation.' },
    f.hasAccountTaxId ? { level: 'ok', text: 'N° de TVA de l\'entreprise présent sur les factures.' } : { level: 'warn', text: 'Pas de n° de TVA par défaut sur les factures : obligatoire si l\'entreprise facture la TVA (Stripe → Paramètres → Facturation → Factures).' },
    f.subscriptionsWithoutVat === 0 ? { level: 'ok', text: `${f.openSubscriptions} abonnement(s) en cours, TVA indiquée sur tous.` } : { level: 'warn', text: `${f.subscriptionsWithoutVat} abonnement(s) en cours sur ${f.openSubscriptions} sans TVA indiquée : ouverts avant l'ADR 0092.` },
    trialLine(f.trialEnforcedSince, now),
  ]
}
