import { z } from 'zod'
import { ORGANISATION_NAME_MAX, parseSiret } from '@mbc/core/signup-organisation'

// Coordonnées de facturation d'une organisation (ADR 0092) : ce qu'une facture française doit dire du client (nom,
// adresse, SIRET et n° de TVA s'il les donne) et l'adresse e-mail qui la reçoit. Enregistrées chez Stripe seulement (client
// Stripe de l'organisation), qui les écrit sur les factures. France seulement : la TVA de 20 % appliquée par la
// plateforme n'est pas la bonne pour un client d'un autre pays. Règles pures, testées dans billing-details.test.ts.

export interface BillingDetails {
  name: string
  line1: string
  line2: string
  postalCode: string
  city: string
  /** 14 chiffres ; vide : non donné (facultatif, demande du 2026-12-30), les factures ne le portent pas. */
  siret: string
  /** « FR » suivi de 11 caractères ; vide : pas de n° de TVA (franchise en base…). */
  vatNumber: string
  email: string
}

export const EMPTY_BILLING_DETAILS: BillingDetails = { name: '', line1: '', line2: '', postalCode: '', city: '', siret: '', vatNumber: '', email: '' }

/** Nom du champ de la facture Stripe qui porte le SIRET. */
export const SIRET_FIELD = 'SIRET'

const line = (label: string, max: number) => z.string().trim().min(1, `${label} : champ obligatoire.`).max(max, `${label} : ${max} caractères au plus.`)

/** Clé d'un n° de TVA français à clé numérique : (12 + 3 × (SIREN mod 97)) mod 97. Une clé avec une lettre n'est pas vérifiable. */
function vatKeyOk(vat: string): boolean {
  const key = vat.slice(2, 4)
  if (!/^\d{2}$/.test(key)) return true
  return Number(key) === (12 + 3 * (Number(vat.slice(4)) % 97)) % 97
}

const schema = z.object({
  name: line('Nom de l’entreprise', ORGANISATION_NAME_MAX),
  line1: line('Adresse', 200),
  line2: z.string().trim().max(200, 'Complément d’adresse : 200 caractères au plus.'),
  postalCode: z.string().trim().regex(/^\d{5}$/, 'Code postal : 5 chiffres (adresse en France).'),
  city: line('Ville', 100),
  siret: z.string(),
  vatNumber: z.string(),
  email: z.string().trim().pipe(z.email('Adresse e-mail de facturation invalide.')),
})

/** Coordonnées saisies, contrôlées ; `error` : premier problème, à montrer tel quel. */
export function parseBillingDetails(raw: unknown): { details: BillingDetails } | { error: string } {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Coordonnées de facturation invalides.' }
  const siret = parseSiret(parsed.data.siret)
  if ('error' in siret) return siret
  const vatNumber = parsed.data.vatNumber.replace(/[\s.-]/g, '').toUpperCase()
  if (vatNumber) {
    if (!/^FR[0-9A-Z]{2}\d{9}$/.test(vatNumber) || !vatKeyOk(vatNumber)) return { error: 'N° de TVA invalide : « FR », 2 caractères, puis les 9 chiffres du SIREN.' }
    if (siret.siret && vatNumber.slice(4) !== siret.siret.slice(0, 9)) return { error: 'Le n° de TVA et le SIRET ne sont pas ceux de la même entreprise.' }
  }
  return { details: { ...parsed.data, siret: siret.siret, vatNumber } }
}

/** Ce que Stripe sait d'un client, réduit à ce qui est lu ici. */
export interface StripeCustomerFacts {
  name?: string | null
  email?: string | null
  address?: { line1?: string | null; line2?: string | null; postal_code?: string | null; city?: string | null } | null
  invoice_settings?: { custom_fields?: { name: string; value: string }[] | null } | null
  tax_ids?: { data: { type: string; value: string }[] } | null
}

/** Coordonnées enregistrées chez Stripe (champs vides s'ils manquent). */
export function billingDetailsOf(customer: StripeCustomerFacts): BillingDetails {
  const { address } = customer
  return {
    name: customer.name ?? '',
    line1: address?.line1 ?? '',
    line2: address?.line2 ?? '',
    postalCode: address?.postal_code ?? '',
    city: address?.city ?? '',
    siret: customer.invoice_settings?.custom_fields?.find(f => f.name === SIRET_FIELD)?.value ?? '',
    vatNumber: customer.tax_ids?.data.find(t => t.type === 'eu_vat')?.value ?? '',
    email: customer.email ?? '',
  }
}

/** Coordonnées suffisantes pour une facture : sinon elles sont demandées avant tout paiement. */
export function hasBillingDetails(details: BillingDetails): boolean {
  return 'details' in parseBillingDetails(details)
}

/**
 * Champs encore vides, préremplis avec ce que la plateforme sait de l'organisation ; rien d'enregistré n'est remplacé.
 * Coordonnées déjà suffisantes : rendues telles quelles, un SIRET laissé vide ne figure pas sur les factures.
 */
export function prefilledDetails(saved: BillingDetails, known: Partial<BillingDetails>): BillingDetails {
  if (hasBillingDetails(saved)) return saved
  const entries = Object.entries(saved) as [keyof BillingDetails, string][]
  return Object.fromEntries(entries.map(([key, value]) => [key, value || (known[key] ?? '')])) as unknown as BillingDetails
}
