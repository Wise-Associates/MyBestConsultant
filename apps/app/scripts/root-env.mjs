// Fichiers .env* de la racine du dépôt (monorepo, ADR 0068) : les variables locales (Appwrite, clés…) y restent, pour
// toutes les applications du dépôt. Next ne lit que les fichiers du dossier de l'application (apps/app) et garde en
// mémoire le premier jeu lu : ils sont donc chargés ici, dans le processus qui lance Next, avant son démarrage. Une
// variable déjà définie (Vercel, image Docker, app.env du VPS, CI) n'est jamais remplacée ; sans fichier, rien ne change.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import nextEnv from '@next/env'

/** Racine du dépôt : apps/app/scripts → ../../.. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** Charge les fichiers .env* de la racine dans process.env ; renvoie leurs noms (jamais leur contenu). */
export function loadRootEnv(dev) {
  const { loadedEnvFiles } = nextEnv.loadEnvConfig(REPO_ROOT, dev, { info: () => {}, error: console.error })
  return loadedEnvFiles.map(file => file.path)
}
