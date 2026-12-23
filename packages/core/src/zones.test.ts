import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { crossZoneRedirects, encodePathSegment, hrefIn, originOf, zoneHref, zoneOfPath, zoneUrlsFromEnv, type ZoneUrls } from './zones'

const urls: ZoneUrls = { web: 'https://www.example.test', app: 'https://app.example.test' }

describe('zoneOfPath : application qui sert une adresse', () => {
  it('espaces connectés, connexion, API et liens des e-mails : app', () => {
    for (const path of ['/login', '/register', '/recruiter', '/recruiter/vivier', '/admin/candidats/abc', '/api/cron/x',
      '/interview/abc', '/repondre/xyz', '/desabonnement/t', '/cv/jeton', '/verify-email/confirm', '/reset-password', '/rejoindre/abc']) {
      assert.equal(zoneOfPath(path), 'app', path)
    }
  })

  it('site public et pages construites dans l’admin : web', () => {
    for (const path of ['/', '/blog', '/blog/un-article', '/entreprises/acme', '/contact', '/abonnement', '/qui-sommes-nous']) {
      assert.equal(zoneOfPath(path), 'web', path)
    }
  })

  it('offres : les deux', () => {
    for (const path of ['/jobs', '/jobs/abc123']) assert.equal(zoneOfPath(path), 'both', path)
  })

  it('un préfixe ne vaut que pour un segment entier', () => {
    assert.equal(zoneOfPath('/loginx'), 'web')
    assert.equal(zoneOfPath('/administration'), 'web')
    assert.equal(zoneOfPath('/jobsearch'), 'web')
  })
})

describe('zoneHref : lien rendu dans une application', () => {
  it('adresse de l’autre application : complète, paramètres gardés', () => {
    assert.equal(zoneHref('/login?redirect=/jobs/a', 'web', urls), 'https://app.example.test/login?redirect=/jobs/a')
    assert.equal(zoneHref('/blog#haut', 'app', urls), 'https://www.example.test/blog#haut')
    assert.equal(zoneHref('/', 'app', urls), 'https://www.example.test/')
  })

  it('même application ou offres : relatif', () => {
    assert.equal(zoneHref('/recruiter/profil', 'app', urls), '/recruiter/profil')
    assert.equal(zoneHref('/entreprises', 'web', urls), '/entreprises')
    assert.equal(zoneHref('/jobs/abc?x=1', 'web', urls), '/jobs/abc?x=1')
    assert.equal(zoneHref('/jobs', 'app', urls), '/jobs')
  })

  it('« /\\ » (lu « // » par les navigateurs) : jamais préfixé d’une autre origine, inchangé dans sa zone', () => {
    // Valeur écrite par l'admin dans la configuration du site : même rendu qu'avant la séparation sur www, et sur app
    // une adresse de www (l'origine reste fixe).
    assert.equal(zoneHref('/\\exemple.test', 'web', urls), '/\\exemple.test')
    assert.equal(zoneHref('/\\exemple.test', 'app', urls), 'https://www.example.test/\\exemple.test')
  })

  it('liens externes, ancres et adresses sans schéma inchangés', () => {
    for (const href of ['https://calendly.com/x', 'mailto:a@example.test', '#contenu', '//cdn.example.test/a.png', 'tel:+33100000000']) {
      assert.equal(zoneHref(href, 'web', urls), href)
    }
  })
})

describe('hrefIn et originOf', () => {
  it('hrefIn : relatif dans la même application, complet sinon', () => {
    assert.equal(hrefIn('app', '/jobs/a?postuler=1', 'app', urls), '/jobs/a?postuler=1')
    assert.equal(hrefIn('app', '/jobs/a?postuler=1', 'web', urls), 'https://app.example.test/jobs/a?postuler=1')
  })

  it('originOf : sans chemin ni barre finale', () => {
    assert.equal(originOf('https://www.example.test/'), 'https://www.example.test')
    assert.equal(originOf('http://localhost:3001/x'), 'http://localhost:3001')
    assert.throws(() => originOf('pas une url'))
  })
})

describe('zoneUrlsFromEnv : adresses exigées au démarrage', () => {
  it('origines lues, chemin et barre finale retirés', () => {
    assert.deepEqual(zoneUrlsFromEnv({ NEXT_PUBLIC_WEB_URL: 'https://www.example.test/', NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }),
      { web: 'https://www.example.test', app: 'http://localhost:3000' })
  })

  it('absente, invalide, autre schéma ou identique : refus', () => {
    assert.throws(() => zoneUrlsFromEnv({ NEXT_PUBLIC_APP_URL: 'https://app.example.test' }), /NEXT_PUBLIC_WEB_URL manquante/)
    assert.throws(() => zoneUrlsFromEnv({ NEXT_PUBLIC_WEB_URL: 'www.example.test', NEXT_PUBLIC_APP_URL: 'https://app.example.test' }), /pas une URL/)
    assert.throws(() => zoneUrlsFromEnv({ NEXT_PUBLIC_WEB_URL: 'javascript:alert(1)', NEXT_PUBLIC_APP_URL: 'https://app.example.test' }), /https/)
    assert.throws(() => zoneUrlsFromEnv({ NEXT_PUBLIC_WEB_URL: 'https://x.test', NEXT_PUBLIC_APP_URL: 'https://x.test/' }), /doivent différer/)
  })
})

describe('crossZoneRedirects', () => {
  it('www renvoie les adresses d’app, chemin et sous-chemins', () => {
    const r = crossZoneRedirects('web', urls, true)
    assert.ok(r.some(x => x.source === '/login' && x.destination === 'https://app.example.test/login' && x.permanent))
    assert.ok(r.some(x => x.source === '/recruiter/:path*' && x.destination === 'https://app.example.test/recruiter/:path*'))
    assert.ok(!r.some(x => x.source.startsWith('/jobs')), 'les offres restent sur www')
  })

  it('aucune boucle : une adresse renvoyée par une application ne l’est jamais par l’autre, ni les offres', () => {
    const fromWeb = new Set(crossZoneRedirects('web', urls, true).map(r => r.source))
    const fromApp = crossZoneRedirects('app', urls, true).map(r => r.source)
    for (const source of fromApp) assert.ok(!fromWeb.has(source), source)
    for (const source of [...fromWeb, ...fromApp]) assert.ok(!source.startsWith('/jobs'), source)
  })

  it('app renvoie le site public, accueil compris', () => {
    const r = crossZoneRedirects('app', urls, false)
    assert.ok(r.some(x => x.source === '/' && x.destination === 'https://www.example.test/' && !x.permanent))
    assert.ok(r.some(x => x.source === '/blog/:path*' && x.destination === 'https://www.example.test/blog/:path*'))
    assert.ok(!r.some(x => x.source.startsWith('/jobs') || x.source.startsWith('/login')))
  })
})

describe('encodePathSegment', () => {
  it('encodé une seule fois, que le segment arrive encodé ou non', () => {
    assert.equal(encodePathSegment('caf%C3%A9'), 'caf%C3%A9')
    assert.equal(encodePathSegment('café'), 'caf%C3%A9')
    assert.equal(encodePathSegment('a%20b'), 'a%20b')
    assert.equal(encodePathSegment('qui-sommes-nous'), 'qui-sommes-nous')
  })

  it('caractères qui changeraient l’adresse encodés, « % » isolé gardé', () => {
    assert.equal(encodePathSegment('a?b#c'), 'a%3Fb%23c')
    assert.equal(encodePathSegment('100%'), '100%25')
  })
})
