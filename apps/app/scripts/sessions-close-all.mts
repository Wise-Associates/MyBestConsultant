#!/usr/bin/env -S npx tsx
// Ferme toutes les sessions Appwrite d'un projet (ADR 0068, mise en ligne de la séparation www / app). Avant la
// séparation, www posait la session sur son seul nom d'hôte ; après, www efface ces anciens cookies
// (apps/web/src/proxy.ts), mais le secret qu'ils portent reste valable chez Appwrite (jusqu'à un an) : une copie
// gardée dans un navigateur ouvrirait encore le compte. À lancer une fois, juste après le déploiement de la séparation :
// tout le monde se reconnecte (sur app.mybestconsultant.fr), ce qu'impose déjà le changement de domaine.
//
//   npm run sessions:close-all -- .env.dev                  → compte les comptes et leurs sessions, ne ferme rien
//   npm run sessions:close-all -- .env.dev --apply          → projet DEV
//   npm run sessions:close-all -- .env --prod --apply       → production (à lancer par un humain)
//
// Le fichier d'environnement fournit APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID et APPWRITE_API_KEY (droits users.read et
// users.write). N'affiche que des nombres : ni adresse, ni nom, ni identifiant. Reprise sans risque : un compte sans
// session est compté et passé.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Client, Query, Users, type Models } from 'node-appwrite'

const DEV_PROJECT_ID = 'bestconsultant-dev'
const PAGE = 100
const PARALLEL = 5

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
  console.error('Usage : npm run sessions:close-all -- <fichier .env> [--apply] [--prod]')
  process.exit(1)
}
const apply = flags.includes('--apply')
const env = readEnv(file)
for (const name of ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY']) {
  if (!env[name]) { console.error(`${name} manquante dans ${file}`); process.exit(1) }
}
// Garde sur le projet visé, pas sur le nom du fichier : une copie renommée du .env de production ne passe pas.
if (env.APPWRITE_PROJECT_ID !== DEV_PROJECT_ID && !flags.includes('--prod')) {
  console.error(`Projet ${env.APPWRITE_PROJECT_ID} : ce n'est pas le projet de développement, ajoutez --prod pour confirmer.`)
  process.exit(1)
}

const users = new Users(new Client().setEndpoint(env.APPWRITE_ENDPOINT).setProject(env.APPWRITE_PROJECT_ID).setKey(env.APPWRITE_API_KEY))

/** Production : confirmation en tapant l'identifiant du projet, comme npm run ao:index et schema:push. */
async function confirmProduction(): Promise<boolean> {
  if (env.APPWRITE_PROJECT_ID === DEV_PROJECT_ID) return true
  console.log(`Fermeture de toutes les sessions du projet ${env.APPWRITE_PROJECT_ID} (${env.APPWRITE_ENDPOINT}).`)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question('Tapez l\'identifiant du projet pour confirmer : ')
  rl.close()
  return answer.trim() === env.APPWRITE_PROJECT_ID
}

async function* allUsers(): AsyncGenerator<Models.User<Models.Preferences>> {
  let cursor: string | undefined
  for (;;) {
    const page = await users.list([Query.limit(PAGE), ...(cursor ? [Query.cursorAfter(cursor)] : [])])
    yield* page.users
    if (page.users.length < PAGE) return
    cursor = page.users[page.users.length - 1].$id
  }
}

async function main(): Promise<void> {
  console.log(`Projet ${env.APPWRITE_PROJECT_ID} — ${apply ? 'FERMETURE' : 'simulation (ajoutez --apply pour fermer)'}`)
  if (apply && !(await confirmProduction())) {
    console.error('Confirmation incorrecte : aucune session fermée.')
    process.exit(1)
  }
  let accounts = 0
  let withSessions = 0
  let sessions = 0
  let failed = 0
  let batch: Models.User<Models.Preferences>[] = []
  const handle = async (user: Models.User<Models.Preferences>) => {
    try {
      const { total } = await users.listSessions(user.$id)
      if (total === 0) return
      withSessions++
      sessions += total
      if (apply) await users.deleteSessions(user.$id)
    } catch (err) {
      // Compte supprimé entre-temps, droit manquant… : compté, le reste continue. Relancer reprend ce qui reste.
      failed++
      console.error('Compte non traité :', err instanceof Error ? err.message : err)
    }
  }
  for await (const user of allUsers()) {
    accounts++
    batch.push(user)
    if (batch.length === PARALLEL) { await Promise.all(batch.map(handle)); batch = [] }
  }
  await Promise.all(batch.map(handle))
  console.log(`${accounts} comptes, ${withSessions} avec des sessions, ${sessions} sessions ${apply ? 'fermées' : 'à fermer'}${failed ? `, ${failed} comptes en erreur (relancer)` : ''}.`)
  if (failed) process.exit(1)
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
