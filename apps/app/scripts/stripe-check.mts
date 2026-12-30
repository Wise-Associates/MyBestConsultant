#!/usr/bin/env -S npx tsx
// Vérifie le compte Stripe et les variables d'un environnement avant d'encaisser (ADR 0092). LECTURE SEULE : ne crée ni ne
// modifie rien chez Stripe, n'affiche ni clé, ni client, ni montant.
//
//   npm run stripe:check -- .env                            → développement (clés de test)
//   npm run stripe:check -- <fichier env de production>     → production (à lancer par un humain)
//
// Code de sortie 1 si un point empêche d'encaisser correctement. Règles : src/lib/stripe-check.ts (testées).
import { parseEnv } from 'node:util'
import { readFileSync } from 'node:fs'
import Stripe from 'stripe'
import { checkStripe, keyMode, type StripeFacts } from '../src/lib/stripe-check'
import { parseTrialEnforcedSince } from '../src/lib/trial-policy'

const DEV_PROJECT_ID = 'bestconsultant-dev'

const file = process.argv[2]
if (!file) {
  console.error('Usage : npm run stripe:check -- <fichier .env>')
  process.exit(1)
}
const env = parseEnv(readFileSync(file, 'utf-8'))
const secret = env.STRIPE_SECRET_KEY ?? ''
if (!keyMode(secret)) {
  console.error(`✗ STRIPE_SECRET_KEY absente ou illisible dans ${file} : rien d'autre ne peut être vérifié.`)
  process.exit(1)
}

const stripe = new Stripe(secret, { timeout: 20_000, maxNetworkRetries: 1 })

/** Abonnements en cours, et ceux dont les factures n'indiquent aucune TVA. */
async function countSubscriptions(): Promise<{ open: number; withoutVat: number }> {
  let open = 0
  let withoutVat = 0
  for await (const sub of stripe.subscriptions.list({ status: 'active', limit: 100 })) {
    open++
    if (!sub.default_tax_rates?.length) withoutVat++
  }
  return { open, withoutVat }
}

try {
  const [account, webhooks, subscriptions] = await Promise.all([
    stripe.accounts.retrieveCurrent(), stripe.webhookEndpoints.list({ limit: 100 }), countSubscriptions(),
  ])
  const facts: StripeFacts = {
    production: env.APPWRITE_PROJECT_ID !== DEV_PROJECT_ID,
    secretMode: keyMode(secret),
    publicMode: keyMode(env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY),
    webhookSecretSet: !!env.STRIPE_WEBHOOK_SECRET,
    appUrl: (env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, ''),
    webhooks: webhooks.data.map(w => ({ url: w.url, enabled: w.status === 'enabled', events: w.enabled_events })),
    chargesEnabled: account.charges_enabled ?? false,
    hasAccountTaxId: (account.settings?.invoices?.default_account_tax_ids ?? []).length > 0,
    openSubscriptions: subscriptions.open,
    subscriptionsWithoutVat: subscriptions.withoutVat,
    trialEnforcedSince: parseTrialEnforcedSince(env.TRIAL_END_ENFORCED_SINCE),
  }
  const lines = checkStripe(facts, new Date())
  for (const { level, text } of lines) console.log(`${level === 'ok' ? '✓' : level === 'warn' ? '!' : '✗'} ${text}`)
  process.exit(lines.some(l => l.level === 'error') ? 1 : 0)
} catch (err) {
  // Type et code seulement : le message de Stripe peut citer une partie de la clé.
  const e = err as { type?: string; code?: string; statusCode?: number }
  console.error('✗ Stripe illisible :', e.type ?? 'erreur', e.code ?? '', e.statusCode ?? '')
  process.exit(1)
}
