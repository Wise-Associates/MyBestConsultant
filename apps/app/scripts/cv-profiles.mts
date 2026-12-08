#!/usr/bin/env -S npx tsx
// Profils de CV extraits après coup (ADR 0069) : les CV exposés à l'API RAG — candidats inscrits par eux-mêmes qui
// acceptent d'être contactés, CV de tous les viviers (plateforme et organisations clientes, depuis le 2026-12-11) dont
// le profil a été créé — dont le profil n'a jamais été extrait (expériences, formation, langues) le sont par
// l'extraction habituelle (extractCvProfile, modèle par défaut de
// Config IA et sa chaîne de repli, 90 s par réponse). Compétences et résumé saisis par le candidat sont gardés
// (mergeBackfilledProfile). Idempotent : un profil déjà extrait n'est pas refait, même sans expérience.
//   npm run cv:profiles -- .env.dev                       → compte ce qui serait fait, aucun appel d'IA, ne modifie rien
//   npm run cv:profiles -- .env.dev --apply               → projet DEV
//   npm run cv:profiles -- .env.dev --apply --limit 20    → 20 CV au plus (essai, maîtrise du coût)
//   npm run cv:profiles -- .env --prod --apply            → production, par un humain, après une sauvegarde de la base
//                                                            (l'identifiant du projet est demandé après le plan)
// Affiche des comptes et des identifiants de documents (« écrit … » : de quoi restaurer depuis la sauvegarde), jamais le
// contenu d'un CV ni une valeur secrète. Code de sortie 1 dès qu'un CV a échoué ou que le script s'est arrêté.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'

const DEV_PROJECT_ID = 'bestconsultant-dev'
/** CV extraits en même temps : quelques appels simultanés, sous les limites de débit. */
const CONCURRENCY = 3
/** Échecs d'affilée avant l'arrêt : l'IA ne répond plus, inutile de payer d'autres essais. */
const MAX_CONSECUTIVE_FAILURES = 10
const AI_TIMEOUT_MS = 90_000

/** Lecture d'un fichier .env, comme scripts/cv-classify.mts. */
function readEnv(path: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const raw of readFileSync(path, 'utf-8').split('\n')) {
    const line = raw.replace(/\r$/, '')
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (!m) continue
    let value = m[2].trim()
    const quoted = value.match(/^(['"])(.*)\1$/)
    if (quoted) value = quoted[2]
    else value = value.replace(/\s+#.*$/, '')
    env[m[1]] = value
  }
  return env
}

const [file, ...flags] = process.argv.slice(2)
if (!file) {
  console.error('Usage : npm run cv:profiles -- <fichier .env> [--apply] [--prod] [--limit N]')
  process.exit(1)
}
const apply = flags.includes('--apply')
const limitAt = flags.indexOf('--limit')
const limit = limitAt >= 0 ? Number(flags[limitAt + 1]) : Infinity
if (!(limit > 0)) { console.error('--limit : nombre de CV attendu'); process.exit(1) }
const env = readEnv(file)
const required = [
  'APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY', 'APPWRITE_DB_ID', 'APPWRITE_COLLECTION_USERS',
  'APPWRITE_COLLECTION_VIVIER_CVS', 'APPWRITE_STORAGE_CVS', 'APPWRITE_STORAGE_VIVIER_CVS',
  ...(apply ? ['APPWRITE_COLLECTION_TEMPLATES_CONFIG'] : []),
]
const missing = required.filter(name => !env[name])
if (missing.length) {
  console.error(`Variables manquantes dans ${file} : ${missing.join(', ')}.`)
  console.error('Valeurs : celles du même projet (production : /etc/mybestconsultant/app.env sur le serveur).')
  process.exit(1)
}
// Garde sur le projet visé, pas sur le nom du fichier : une copie renommée du .env de production ne passe pas.
if (env.APPWRITE_PROJECT_ID !== DEV_PROJECT_ID && !flags.includes('--prod')) {
  console.error(`Projet ${env.APPWRITE_PROJECT_ID} : ce n'est pas le projet de développement, ajoutez --prod pour confirmer.`)
  process.exit(1)
}
// Les modules de l'application lisent leur configuration dans process.env, à leur chargement.
Object.assign(process.env, env)

const { AppwriteException, Query } = await import('node-appwrite')
const { createAdminClient } = await import('../../../packages/core/src/appwrite/client')
const { DB_ID, COLLECTIONS, BUCKETS } = await import('../../../packages/core/src/appwrite/config')
const { listAllDocuments } = await import('../../../packages/core/src/appwrite/list-all')
const { PLATFORM_TENANT_ID } = await import('../src/lib/ao/tenancy')
const { cvProfileJsonError } = await import('../src/lib/candidate-profile-input')
const { mergeBackfilledProfile, needsProfileExtraction, storedProfileUnreadable } = await import('../src/lib/cv-profile-backfill')
const { registeredCandidateIds } = await import('../src/lib/rag/registered-candidates')
const { mapLimit } = await import('../src/lib/concurrency')

const { databases, users } = createAdminClient()
type Label = 'candidat' | 'vivier'
type Item = { collection: string; bucket: string; id: string; label: Label }
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Le document est-il (encore) dans le périmètre ? Candidat : rôle candidat, contact accepté, un CV. CV du vivier : d'une
 * organisation (la plateforme comprise), avec un CV, profil créé (ni en file ni en échec : la file des profils et
 * « Analyser à nouveau » s'en chargent, ADR 0067). L'inscription du candidat est vérifiée une fois, au début.
 */
function inScope(label: Label, doc: Record<string, unknown>): boolean {
  if (!str(doc.cvFileId)) return false
  return label === 'candidat'
    ? doc.role === 'candidate' && doc.optedOutOfOutreach !== true
    : !!str(doc.tenantId) && !str(doc.profileStatus)
}

const [profiles, viviers] = await Promise.all([
  listAllDocuments(databases, DB_ID, COLLECTIONS.USERS, [Query.equal('role', 'candidate'), Query.select(['$id', 'userId', 'email', 'role', 'cvFileId', 'cvProfileJson', 'optedOutOfOutreach'])]),
  listAllDocuments(databases, DB_ID, COLLECTIONS.VIVIER_CVS, [Query.select(['$id', 'tenantId', 'cvFileId', 'cvProfileJson', 'profileStatus'])]),
])
const registered = await registeredCandidateIds(users, profiles)
const candidates = profiles.filter(d => inScope('candidat', d) && registered.has(d.$id))
const vivierCvs = viviers.filter(d => inScope('vivier', d))
const todo: Item[] = [
  ...candidates.filter(d => needsProfileExtraction(d.cvProfileJson))
    .map(d => ({ collection: COLLECTIONS.USERS, bucket: BUCKETS.CVS, id: d.$id, label: 'candidat' as const })),
  ...vivierCvs.filter(d => needsProfileExtraction(d.cvProfileJson))
    .map(d => ({ collection: COLLECTIONS.VIVIER_CVS, bucket: BUCKETS.VIVIER_CVS, id: d.$id, label: 'vivier' as const })),
]
const planned = todo.slice(0, Number.isFinite(limit) ? limit : todo.length)

const platformCount = vivierCvs.filter(d => d.tenantId === PLATFORM_TENANT_ID).length
console.log(`Projet ${env.APPWRITE_PROJECT_ID} — ${candidates.length} candidats inscrits avec CV (contact accepté), ${vivierCvs.length} CV des viviers (${platformCount} de la plateforme, ${vivierCvs.length - platformCount} des organisations clientes).`)
console.log(`Profils à extraire : ${todo.length}${planned.length < todo.length ? ` (${planned.length} avec --limit)` : ''} · déjà extraits : ${candidates.length + vivierCvs.length - todo.length}`)
console.log('(Un CV sans texte lisible — PDF scanné — reste dans « à extraire » : il est ignoré sans frais à chaque passage.)')
if (!apply) {
  console.log('Simulation : rien n\'est modifié, aucun appel d\'IA. Ajoutez --apply pour le faire.')
  process.exit(0)
}
if (env.APPWRITE_PROJECT_ID !== DEV_PROJECT_ID) {
  console.log(`Écriture dans ${env.APPWRITE_ENDPOINT}, projet ${env.APPWRITE_PROJECT_ID} : ${planned.length} appels d'IA au plus. Base sauvegardée ?`)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question('Tapez l\'identifiant du projet pour confirmer : ')
  rl.close()
  if (answer.trim() !== env.APPWRITE_PROJECT_ID) {
    console.error('Confirmation incorrecte : rien n\'a été modifié.')
    process.exit(1)
  }
}

const { extractCvProfile } = await import('../src/lib/cv-profile-extract')
const { readCvForScoring } = await import('../src/lib/sourcing-core')

const OUTCOME = {
  written: 'extrait avec expériences',
  writtenEmpty: 'extrait, aucune expérience dans le CV',
  scanned: 'CV sans texte lisible (PDF scanné), ignoré',
  changed: 'CV remplacé, profil complété ou document supprimé entre-temps, ignoré',
  outOfScope: 'sorti du périmètre entre-temps, ignoré',
  aiFailed: 'échec : IA sans réponse exploitable',
  tooLong: 'profil trop long, non enregistré',
  error: 'erreur',
} as const
type Outcome = (typeof OUTCOME)[keyof typeof OUTCOME]
const FAILURES = new Set<Outcome>([OUTCOME.aiFailed, OUTCOME.tooLong, OUTCOME.error])

/** Document relu (null s'il a été supprimé) : la liste du début peut avoir des heures. */
async function reread(item: Item) {
  return databases.getDocument(DB_ID, item.collection, item.id).catch(err => {
    if (err instanceof AppwriteException && err.code === 404) return null
    throw err
  })
}

async function processItem(item: Item): Promise<Outcome> {
  // Relu avant l'extraction : le CV à lire est celui du document maintenant, pas celui de la liste du début.
  const before = await reread(item)
  if (!before || !needsProfileExtraction(before.cvProfileJson)) return OUTCOME.changed
  if (!inScope(item.label, before)) return OUTCOME.outOfScope
  const fileId = str(before.cvFileId)
  // extractCvProfile rend null sans dire pourquoi : un CV sans texte (PDF scanné) s'arrête avant l'IA, sans frais, et
  // ne compte pas comme une panne ; sinon l'IA n'a pas répondu ou sa réponse était illisible.
  // Consommation de l'IA notée au nom de l'organisation du CV du vivier (ADR 0070).
  const profile = await extractCvProfile(fileId, item.bucket, item.label === 'vivier' ? str(before.tenantId) : '', { timeoutMs: AI_TIMEOUT_MS })
  if (!profile) return (await readCvForScoring(fileId, item.bucket)) ? OUTCOME.aiFailed : OUTCOME.scanned
  // Relu juste avant l'écriture : un CV remplacé (son profil serait celui de l'ancien) ou un profil complété entre-temps
  // n'est pas écrasé. Reste une fenêtre de quelques millisecondes : Appwrite 1.7 n'a pas d'écriture conditionnelle.
  const fresh = await reread(item)
  if (!fresh || str(fresh.cvFileId) !== fileId || !needsProfileExtraction(fresh.cvProfileJson)) return OUTCOME.changed
  if (!inScope(item.label, fresh)) return OUTCOME.outOfScope
  const merged = mergeBackfilledProfile(fresh.cvProfileJson, profile)
  if (cvProfileJsonError(merged)) return OUTCOME.tooLong
  if (storedProfileUnreadable(fresh.cvProfileJson)) console.warn(`profil illisible remplacé (${item.label} ${item.id})`)
  await databases.updateDocument(DB_ID, item.collection, item.id, { cvProfileJson: merged })
  return profile.experiences.length ? OUTCOME.written : OUTCOME.writtenEmpty
}

const counts = new Map<Outcome | 'non tenté (arrêt)', number>()
const count = (key: Outcome | 'non tenté (arrêt)') => counts.set(key, (counts.get(key) ?? 0) + 1)
let done = 0
let consecutiveFailures = 0
let stopped = false
await mapLimit(planned, CONCURRENCY, async item => {
  if (stopped) { count('non tenté (arrêt)'); return }
  let outcome: Outcome
  try {
    outcome = await processItem(item)
  } catch (err) {
    outcome = OUTCOME.error
    console.error(`Erreur (${item.label} ${item.id}) : ${(err instanceof Error ? err.message : String(err)).slice(0, 300)}`)
  }
  if (outcome === OUTCOME.written || outcome === OUTCOME.writtenEmpty) console.log(`écrit ${item.label} ${item.id}`)
  else if (outcome !== OUTCOME.error) console.warn(`${outcome} (${item.label} ${item.id})`)
  consecutiveFailures = outcome === OUTCOME.aiFailed || outcome === OUTCOME.error ? consecutiveFailures + 1 : 0
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES && !stopped) {
    stopped = true
    console.error(`${MAX_CONSECUTIVE_FAILURES} échecs d'affilée : arrêt. Vérifiez Config IA puis relancez (les profils extraits sont gardés).`)
  }
  count(outcome)
  if (++done % 10 === 0) console.log(`… ${done} / ${planned.length}`)
})
console.log('Terminé :', [...counts].map(([k, v]) => `${k} ${v}`).join(' · ') || 'rien à faire')
const failed = [...counts].some(([k]) => FAILURES.has(k as Outcome))
process.exit(stopped || failed ? 1 : 0)
