#!/usr/bin/env node
// `next dev | build | start` de l'application avec les fichiers .env* de la racine du dépôt (monorepo, ADR 0068 ;
// root-env.mjs). Les arguments sont transmis tels quels : npm run dev -- -p 3001
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { loadRootEnv } from './root-env.mjs'

const [command, ...args] = process.argv.slice(2)
if (!['dev', 'build', 'start'].includes(command)) {
  console.error('Usage, depuis le dossier d\'une application : node ../../scripts/next.mjs <dev|build|start> [arguments de next]')
  process.exit(2)
}

const files = loadRootEnv(command === 'dev')
if (files.length > 0) console.log(`- Environnement (racine du dépôt) : ${files.join(', ')}`)

const require = createRequire(import.meta.url)
const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), command, ...args], { stdio: 'inherit' })

// Ctrl+C atteint aussi Next : on attend qu'il s'arrête pour rendre la main avec son code de sortie.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
