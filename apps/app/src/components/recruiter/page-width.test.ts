import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PAGE_WIDTH } from './page-width'

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const PAGES = join(SRC, 'app', 'recruiter')
// Pas des pages : une fenêtre, et un écran d'import que plus aucune route n'affiche (seule sa carte d'offre sert encore).
const NOT_PAGES = [join('dashboard', 'job-applications-modal.tsx'), join('import', 'import-client.tsx')]

/** Conteneur centré, plafonné et muni de ses marges : une page qui n'occupe pas toute la largeur. */
const isCappedContainer = (classes: string) =>
  /(^|\s)mx-auto(\s|$)/.test(classes) && /(^|\s)max-w-(?!none|full)/.test(classes) && /(^|\s)(sm:|lg:)?px?-\d/.test(classes)

const cappedIn = (source: string) => (source.match(/["'`][^"'`\n]*mx-auto[^"'`\n]*["'`]/g) ?? []).map(s => s.slice(1, -1)).filter(isCappedContainer)

describe('PAGE_WIDTH', () => {
  it('garde une classe « max-w- » pour les marges des bandeaux (globals.css), sans limiter la largeur', () => {
    assert.match(PAGE_WIDTH, /(^|\s)max-w-none(\s|$)/)
    assert.doesNotMatch(PAGE_WIDTH, /mx-auto/)
  })

  it('reconnaît un conteneur plafonné, pas un texte centré', () => {
    assert.equal(cappedIn('<div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">').length, 1)
    assert.equal(cappedIn('<div className="mx-auto w-full max-w-[1400px] px-4">').length, 1)
    assert.equal(cappedIn('<p className="text-xs max-w-sm mx-auto">').length, 0)
  })

  it('aucune page de l’espace recruteur ni forme de chargement n’est centrée et plafonnée', () => {
    const files = readdirSync(PAGES, { recursive: true, encoding: 'utf8' })
      .filter(f => f.endsWith('.tsx') && !NOT_PAGES.includes(f)).map(f => join(PAGES, f))
    assert.ok(files.length > 50, 'dossier des pages introuvable')
    files.push(join(SRC, 'components', 'recruiter', 'page-skeletons.tsx'), join(SRC, 'components', 'recruiter', 'recruitment-header.tsx'))
    const capped = files.flatMap(f => cappedIn(readFileSync(f, 'utf8')).map(c => `${f.slice(SRC.length)} : ${c}`))
    assert.deepEqual(capped, [])
  })
})
