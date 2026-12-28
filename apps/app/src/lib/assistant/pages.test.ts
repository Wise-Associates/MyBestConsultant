import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { assistantKnowledge } from './knowledge'
import { ASSISTANT_PAGES, withPageLinks } from './pages'

const APP = 'https://app.exemple.fr'
const SITES = { app: APP, web: 'https://www.exemple.fr' }
const VIVIER = `${APP}/recruiter/vivier`

describe('assistant : pages citées par leur adresse', () => {
  it('ne connaît que des pages qui existent', () => {
    for (const [zone, pages] of Object.entries(ASSISTANT_PAGES)) {
      const root = path.join(process.cwd(), '..', zone, 'src', 'app')
      const routes = new Set(readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter(file => path.basename(file) === 'page.tsx')
        // Les groupes de routes (« (public) ») n'apparaissent pas dans l'adresse.
        .map(file => `/${path.dirname(file).split(path.sep).filter(part => !part.startsWith('(')).join('/')}`))
      for (const page of pages) assert.ok(routes.has(page), `${zone} ${page}`)
    }
  })

  it('connaît toutes les pages que l\'aide donne à ouvrir', () => {
    // Connexion et inscription : l'utilisateur de l'assistant est déjà connecté.
    const signedOut = new Set(['/login', '/register', '/reset-password', '/verify-email'])
    const known = new Set<string>(Object.values(ASSISTANT_PAGES).flat())
    const help = assistantKnowledge('candidate', 30) + assistantKnowledge('recruiter', 30)
    const cited = [...help.matchAll(/(?<=[\s(])\/[a-z][a-z/-]*[a-z](?![a-z/-])/g)].map(m => m[0]).filter(page => !signedOut.has(page))
    assert.ok(cited.length > 10)
    assert.deepEqual(cited.filter(page => !known.has(page)), [])
  })

  it('fait du nom de la page un lien, ou de son adresse quand elle est seule', () => {
    for (const [text, expected] of [
      ['ouvrez « Viviers » (/recruiter/vivier), puis', `ouvrez [« Viviers »](${VIVIER}), puis`],
      ['ouvrez **Viviers** (/recruiter/vivier).', `ouvrez **[Viviers](${VIVIER})**.`],
      ['ouvrez **« Viviers »** (`/recruiter/vivier`).', `ouvrez **[« Viviers »](${VIVIER})**.`],
      ['ouvrez « **Viviers** » (/recruiter/vivier).', `ouvrez [« Viviers »](${VIVIER}).`],
      ['open “Viviers” (/recruiter/vivier)', `open [“Viviers”](${VIVIER})`],
      ['ouvrez [Viviers] (/recruiter/vivier)', `ouvrez [Viviers](${VIVIER})`],
      ['Adresse : /recruiter/vivier.', `Adresse : [/recruiter/vivier](${VIVIER}).`],
      ['Voir `/recruiter/vivier`', `Voir [/recruiter/vivier](${VIVIER})`],
      ['l\'annuaire /entreprises et les offres (/jobs)', `l'annuaire [/entreprises](https://www.exemple.fr/entreprises) et les offres ([/jobs](${APP}/jobs))`],
      ['Un CV **C1** (/recruiter/vivier)', `Un CV **C1** ([/recruiter/vivier](${VIVIER}))`],
      ['Un CV [C1] (/recruiter/vivier)', `Un CV [C1] ([/recruiter/vivier](${VIVIER}))`],
    ]) assert.equal(withPageLinks(text, SITES), expected, text)
  })

  it('laisse en texte une page inconnue, une adresse complète ou des paramètres', () => {
    for (const text of [
      '« Piège » (/recruiter/inconnue)', '/recruiter/vivier?supprimer=1', '/recruiter/vivier/65f0', '/recruiter/vivier#x', '/recruiter/viviers', '/admin/ia', 'société/contact', 'CV/jobs', '/jobs/65f0', '/login',
      'https://pirate.example/recruiter/vivier', '//pirate.example/recruiter/vivier', '« Voir » (https://pirate.example/recruiter/vivier)',
    ]) assert.equal(withPageLinks(text, SITES), text)
  })

  it('reste rapide sur un long texte hostile', () => {
    const started = performance.now()
    for (const text of ['/recruiter/'.repeat(3000), '« '.repeat(12_000), '**a'.repeat(9000), '['.repeat(24_000), `/recruiter/${'a-'.repeat(12_000)}?`, '" '.repeat(12_000)]) withPageLinks(text, SITES)
    assert.ok(performance.now() - started < 500)
  })
})
