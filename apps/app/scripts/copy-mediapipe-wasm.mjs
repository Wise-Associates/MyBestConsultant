// Fichiers WebAssembly de MediaPipe (fond de caméra de l'entretien vocal, ADR 0075) copiés de node_modules vers
// public/mediapipe/, d'où le navigateur les charge : servis par le site, sans CDN. Lancé avant `next dev` et `next build`
// (scripts predev / prebuild) ; public/mediapipe/ n'est pas versionné (15 Mo, toujours ceux de la version épinglée).
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const source = path.dirname(require.resolve('@mediapipe/tasks-vision/vision_wasm_internal.wasm'))
const target = path.join(process.cwd(), 'public', 'mediapipe')
mkdirSync(target, { recursive: true })
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  copyFileSync(path.join(source, file), path.join(target, file))
}
console.log(`[mediapipe] fichiers WebAssembly copiés dans ${path.relative(process.cwd(), target)}`)
