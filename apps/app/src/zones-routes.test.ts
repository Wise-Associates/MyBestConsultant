import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { APP_PATHS, zoneOfPath } from '@mbc/core/zones'

// Les routes de cette application et les listes de packages/core/src/zones.ts doivent concorder (ADR 0068) : sinon les
// liens et les redirections de l'autre application enverraient vers une page absente, ou celle-ci vers l'autre.

/** Premiers segments des routes de src/app (groupes « (nom) » dépliés), sans les fichiers. */
function topLevelSegments(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(e =>
    /^\(.+\)$/.test(e.name) ? topLevelSegments(path.join(dir, e.name)) : [e.name])
}

const APP_DIR = path.join(process.cwd(), 'src/app')
const segments = topLevelSegments(APP_DIR)

describe('routes de apps/app et zones.ts', () => {
  it('chaque page de premier niveau est servie par cette application (ou les deux)', () => {
    for (const segment of segments.filter(s => s !== '[slug]')) {
      const zone = zoneOfPath('/' + segment)
      assert.ok(zone === 'app' || zone === 'both', `/${segment} : ${zone} selon zones.ts, ajouter le chemin à la liste de app`)
    }
  })

  it('chaque adresse que l’autre application y renvoie a sa route', () => {
    const ownPaths: readonly string[] = APP_PATHS
    for (const prefix of ownPaths.filter(p => p !== '/')) {
      assert.ok(segments.includes(prefix.slice(1)), `${prefix} renvoyé ici sans route dans apps/app/src/app`)
    }
  })
})
