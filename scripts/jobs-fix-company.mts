#!/usr/bin/env -S npx tsx
// Entreprise des offres (jobs.companyName) qui est le nom d'une personne : jusqu'au 2026-12-08, « Publier un job » et
// l'import d'offres y écrivaient le prénom et le nom du recruteur, affichés ensuite comme entreprise sur /jobs, dans le
// titre des pages et le JSON-LD des offres (src/lib/job-company.ts). Ce script remplace ce nom par celui de
// l'organisation de l'offre (tenants.name), ou le retire si l'organisation n'a pas de nom utilisable.
// Seules sont touchées les offres dont l'entreprise est exactement le nom de leur auteur (postedBy) ou de leur recruteur
// affecté (recruiterId), sans casse ni accents, dans un ordre ou l'autre ; jamais une offre publiée depuis un appel
// d'offres (« ao… »), dont l'entreprise est le libellé choisi à la relecture.
// Avant d'écrire, sauvegarde jobs dans jobs_backup_JJMMAAAA (src/lib/appwrite/collection-backup.ts). Reprise sans
// risque : une offre corrigée n'a plus le nom d'une personne.
//
//   npm run jobs:fix-company -- .env.dev                    → affiche ce qui serait fait, ne modifie rien
//   npm run jobs:fix-company -- .env.dev --apply            → projet DEV
//   npm run jobs:fix-company -- .env --prod --apply         → production (à lancer par un humain, après le déploiement
//                                                              du code qui n'écrit plus le nom du recruteur)
//
// Chaque offre est relue juste avant d'être écrite : changée entre-temps, elle est gardée. Le fichier d'environnement
// fournit APPWRITE_* ; seuls des identifiants de documents sont affichés (ni nom de personne ni nom d'organisation).
// Retour arrière : companyName relu dans la sauvegarde, au même $id, pour les offres listées « mise(s) à jour ».
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Client, Databases, Query, type Models } from 'node-appwrite'
import { backupCollection, backupCollectionId, BackupStop } from '../src/lib/appwrite/collection-backup'
import { listAllDocuments } from '../src/lib/appwrite/list-all'
import { planJobCompany, type JobCompanyPlan, type PersonName } from '../src/lib/job-company'

const DEV_PROJECT_ID = 'bestconsultant-dev'
/** Identifiants par requête (Query.equal sur une liste). */
const BATCH = 100
const PARALLEL = 10
/** Identifiants affichés par cas. */
const SHOWN = 20

/** Lecture d'un fichier .env : fins de ligne Windows, guillemets simples ou doubles, commentaire en fin de valeur. */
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
if (!file || file.startsWith('--')) {
  console.error('Usage : npm run jobs:fix-company -- <fichier .env> [--apply] [--prod]')
  process.exit(1)
}
const apply = flags.includes('--apply')
const env = readEnv(file)
for (const name of ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY', 'APPWRITE_DB_ID']) {
  if (!env[name]) { console.error(`${name} manquant dans ${file}`); process.exit(1) }
}
// Garde sur le projet visé, pas sur le nom du fichier : une copie renommée du .env de production ne passe pas.
if (env.APPWRITE_PROJECT_ID !== DEV_PROJECT_ID && !flags.includes('--prod')) {
  console.error(`Projet ${env.APPWRITE_PROJECT_ID} : ce n'est pas le projet de développement, ajoutez --prod pour confirmer.`)
  process.exit(1)
}

const db = new Databases(new Client().setEndpoint(env.APPWRITE_ENDPOINT).setProject(env.APPWRITE_PROJECT_ID).setKey(env.APPWRITE_API_KEY))
const DB = env.APPWRITE_DB_ID
const JOBS = env.APPWRITE_COLLECTION_JOBS || 'jobs'
const USERS = env.APPWRITE_COLLECTION_USERS || 'users'
const TENANTS = env.APPWRITE_COLLECTION_TENANTS || 'tenants'
const codeOf = (err: unknown) => (err as { code?: number }).code
/** Arrêt prévu (message pour l'opérateur) : le script se termine en erreur, sans pile d'appels. */
class Stop extends Error {}

/** Production : confirmation en tapant l'identifiant du projet, comme npm run jobs:fill-recruiter. */
async function confirmProduction(): Promise<void> {
  if (env.APPWRITE_PROJECT_ID === DEV_PROJECT_ID) return
  console.log(`Écriture dans ${env.APPWRITE_ENDPOINT}, projet ${env.APPWRITE_PROJECT_ID}, base ${DB}.`)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question('Tapez l\'identifiant du projet pour confirmer : ')
  rl.close()
  if (answer.trim() !== env.APPWRITE_PROJECT_ID) throw new Stop('Confirmation incorrecte : rien n\'a été modifié.')
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/**
 * Noms des profils désignés par `values` : par document (users.$id), puis par compte Auth (users.userId, valeur
 * ancienne de jobs.recruiterId, ADR 0023).
 */
async function peopleOf(values: string[]): Promise<Map<string, PersonName>> {
  const found = new Map<string, PersonName>()
  const select = Query.select(['$id', 'userId', 'firstName', 'lastName'])
  for (const field of ['$id', 'userId'] as const) {
    const pending = values.filter(value => !found.has(value))
    for (let i = 0; i < pending.length; i += BATCH) {
      const page = await db.listDocuments(DB, USERS, [Query.equal(field, pending.slice(i, i + BATCH)), select, Query.limit(BATCH)])
      for (const doc of page.documents) {
        found.set(field === '$id' ? doc.$id : text(doc.userId), { firstName: text(doc.firstName), lastName: text(doc.lastName) })
      }
    }
  }
  return found
}

/** Noms des organisations (tenants.name) ; une organisation introuvable n'a pas d'entrée. */
async function organisationsOf(ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (let i = 0; i < ids.length; i += BATCH) {
    const page = await db.listDocuments(DB, TENANTS, [Query.equal('$id', ids.slice(i, i + BATCH)), Query.select(['$id', 'name']), Query.limit(BATCH)])
    for (const doc of page.documents) names.set(doc.$id, text(doc.name))
  }
  return names
}

const sample = (list: string[]) => `${list.slice(0, SHOWN).join(', ')}${list.length > SHOWN ? ', …' : ''}`

console.log(`Projet ${env.APPWRITE_PROJECT_ID}, base ${DB} — ${apply ? 'MISE À JOUR' : 'simulation (ajoutez --apply pour écrire)'}`)
let exitCode = 0
try {
  // 1. Offres avec une entreprise, personnes et organisations qu'elles désignent.
  const jobs = await listAllDocuments(db, DB, JOBS, [
    Query.isNotNull('companyName'), Query.select(['$id', 'tenantId', 'postedBy', 'recruiterId', 'companyName']),
  ])
  const people = await peopleOf([...new Set(jobs.flatMap(job => [text(job.postedBy), text(job.recruiterId)]).filter(Boolean))])
  const organisations = await organisationsOf([...new Set(jobs.map(job => text(job.tenantId)).filter(Boolean))])
  const planOf = (doc: Models.Document): JobCompanyPlan => planJobCompany(
    { id: doc.$id, companyName: text(doc.companyName) },
    [people.get(text(doc.postedBy)), people.get(text(doc.recruiterId))].filter((p): p is PersonName => !!p),
    organisations.get(text(doc.tenantId)) ?? '',
  )

  // 2. Décisions.
  const toName: string[] = []
  const toEmpty: string[] = []
  let tenders = 0
  for (const job of jobs) {
    const plan = planOf(job)
    if (plan.note === 'fix') (plan.companyName ? toName : toEmpty).push(job.$id)
    else if (plan.note === 'tender') tenders++
  }
  const writes = [...toName, ...toEmpty]
  const mark = apply ? '~' : '?'
  console.log(`${jobs.length} offre(s) avec une entreprise`)
  console.log(`${mark} ${toName.length} offre(s) dont l'entreprise est le nom d'une personne, à remplacer par le nom de l'organisation${toName.length ? ` : ${sample(toName)}` : ''}`)
  if (toEmpty.length) console.log(`${mark} ${toEmpty.length} offre(s) dont l'entreprise est le nom d'une personne, organisation sans nom utilisable : entreprise retirée : ${sample(toEmpty)}`)
  console.log(`= ${tenders} offre(s) publiée(s) depuis un appel d'offres, jamais touchée(s) ; ${jobs.length - writes.length - tenders} autre(s) gardée(s)`)

  // 3. Sauvegarde, puis écriture offre par offre, relue juste avant.
  if (!apply || writes.length === 0) {
    const backupId = backupCollectionId(JOBS, new Date())
    const report = await backupCollection(db, DB, JOBS, backupId, false)
    console.log(`? sauvegarde ${backupId} (${report.existed ? 'existe déjà' : 'à créer'}) : ${report.copied} offre(s) à copier`)
  } else {
    await confirmProduction()
    const backupId = backupCollectionId(JOBS, new Date())
    const report = await backupCollection(db, DB, JOBS, backupId, true)
    console.log(`+ sauvegarde ${backupId} ${report.existed ? 'complétée' : 'créée'} : ${report.copied} document(s) copié(s), ${report.kept} déjà sauvegardé(s)`)
    const unsaved = writes.filter(id => !report.savedIds.has(id))
    if (unsaved.length) throw new Stop(`${unsaved.length} offre(s) absente(s) de la sauvegarde ${backupId} : rien n'est modifié.`)

    const written: string[] = []
    for (let i = 0; i < writes.length; i += PARALLEL) {
      await Promise.all(writes.slice(i, i + PARALLEL).map(async id => {
        try {
          const plan = planOf(await db.getDocument(DB, JOBS, id))
          if (plan.note !== 'fix') return
          await db.updateDocument(DB, JOBS, id, { companyName: plan.companyName })
          written.push(id)
        } catch (err) {
          if (codeOf(err) !== 404) throw err
        }
      }))
    }
    // Liste complète : retour arrière = companyName relu dans la sauvegarde, au même $id.
    console.log(`~ ${written.length} offre(s) mise(s) à jour : ${written.join(', ')}`)
    if (writes.length > written.length) console.log(`= ${writes.length - written.length} offre(s) modifiée(s) ou supprimée(s) pendant le passage, gardée(s)`)
  }
  console.log(apply ? 'Terminé.' : 'Rien n\'a été modifié.')
} catch (err) {
  if (!(err instanceof Stop || err instanceof BackupStop)) throw err
  console.error(err.message)
  exitCode = 1
}
if (exitCode) process.exit(exitCode)
