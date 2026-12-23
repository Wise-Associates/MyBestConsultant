import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { authReturnPath } from '../dashboard-routes'
import { personNames } from './offer-rag'
import { aoPageUrl, cvFileHref, cvLinkUrl, jobPageUrl, originalAdUrl, type CvLinkSource } from './rag-links'

const URLS = { web: 'https://www.example.test', app: 'https://app.example.test' }
const AO_ID = '6a1b2c3d4e5f60718293a4b5'
const CV_ID = '6a1b2c3d4e5f60718293'

describe('adresses des documents', () => {
  it('envoie un AO vers la page de son organisation : admin pour la plateforme, espace recruteur sinon', () => {
    assert.equal(aoPageUrl(AO_ID, 'admin', URLS), `https://app.example.test/admin/candidats/${AO_ID}`)
    assert.equal(aoPageUrl(AO_ID, 'org1', URLS), `https://app.example.test/recruiter/parametres/boites-ao/${AO_ID}`)
  })

  it('envoie une offre vers sa page publique, sur www', () => {
    assert.equal(jobPageUrl('ao' + AO_ID, URLS), `https://www.example.test/jobs/ao${AO_ID}`)
  })

  it('ramène sur l\'adresse demandée après connexion, pour chaque lien vers une page protégée', () => {
    for (const url of [cvLinkUrl('candidate', CV_ID, URLS), cvLinkUrl('vivier', CV_ID, URLS), aoPageUrl(AO_ID, 'admin', URLS), aoPageUrl(AO_ID, 'org1', URLS)]) {
      const path = new URL(url).pathname
      assert.equal(authReturnPath(path), path)
    }
  })
})

describe('originalAdUrl', () => {
  it('garde l\'adresse de l\'annonce telle quelle, paramètres compris', () => {
    const url = 'https://www.exemple.fr/offres/123?ref=AO-42&page=2'
    assert.equal(originalAdUrl(url, personNames(['Jeanne Durand'], [])), url)
  })

  it('rend null sans adresse, ou pour ce qui n\'est pas une adresse web', () => {
    for (const raw of ['', 'exemple.fr/offre', 'javascript:alert(1)', 'data:text/html,x', 'mailto:rh@exemple.fr', 'ftp://exemple.fr/a']) {
      assert.equal(originalAdUrl(raw, []), null, raw)
    }
  })

  it('écarte une adresse qui porte un e-mail ou un identifiant de connexion, même encodés', () => {
    for (const raw of ['https://exemple.fr/o/1?email=jeanne.durand@banque.fr', 'https://exemple.fr/o/1?email=jeanne%40banque.fr',
      'https://exemple.fr/o/1?email=jeanne%2540banque.fr', 'https://jeanne:secret@exemple.fr/o/1']) {
      assert.equal(originalAdUrl(raw, []), null, raw)
    }
  })

  it('écarte la page d\'une personne connue (expéditeur, interlocuteur), pas un simple mot de son nom', () => {
    assert.equal(originalAdUrl('https://www.linkedin.com/in/jeanne-durand', personNames(['Jeanne Durand'], [])), null)
    assert.equal(originalAdUrl('https://calendly.com/Durand%20Jeanne/30min', personNames(['Jeanne Durand'], [])), null)
    assert.equal(originalAdUrl('https://exemple.fr/offres/saint-martin', personNames(['Paul Martin'], [])), 'https://exemple.fr/offres/saint-martin')
  })

  it('écarte un téléphone, une page personnelle ou un nom écrit autrement (revue de sécurité du 2026-12-23)', () => {
    const people = personNames(['Jeanne Durand', 'Jérôme Lefort'], [])
    for (const raw of ['https://wa.me/33612345678', 'https://exemple.fr/o/1?tel=0612345678', 'https://exemple.fr/o/1?tel=%2B33612345678',
      'https://www.linkedin.com/in/jdurand', 'https://calendly.com/jdurand/30min', 'https://exemple.fr/in/jeannedurand',
      'https://exemple.fr/in/J%C3%A9r%C3%B4me-Lefort?r=100%', 'https://exemple.fr/in/Jeanne%2520Durand', 'https://exemple.fr/?e=jeanne%EF%BC%A0banque.fr']) {
      assert.equal(originalAdUrl(raw, people), null, raw)
    }
  })

  it('écarte une adresse qui porte un accès : jeton, signature, session', () => {
    for (const raw of ['https://portail.client.fr/ao/42?token=SECRET', 'https://portail.client.fr/ao/42?id=1&sig=abc', 'https://portail.client.fr/ao/42;jsessionid=ABC',
      'https://portail.client.fr/ao/42#access_token=abc']) {
      assert.equal(originalAdUrl(raw, []), null, raw)
    }
  })

  it('garde les annonces ordinaires malgré un nom court, une référence ou une offre LinkedIn', () => {
    for (const url of ['https://www.linkedin.com/jobs/view/4012345678', 'https://exemple.fr/offres/brilliant-data', 'https://www.boamp.fr/avis/detail/26-105130']) {
      assert.equal(originalAdUrl(url, personNames(['Li An'], [])), url)
    }
  })

  it('rend une adresse sans guillemet ni chevron, et reste rapide sur une adresse hostile', () => {
    assert.doesNotMatch(originalAdUrl('https://exemple.fr/"><script>x</script>', []) ?? '', /["<>]/)
    const start = performance.now()
    originalAdUrl(`https://exemple.fr/?q=${'%25'.repeat(20000)}${'a.'.repeat(20000)}`, personNames(['Jeanne Durand'], []))
    assert.ok(performance.now() - start < 1000)
  })

  it('garde une adresse mal encodée, sans lever', () => {
    assert.equal(originalAdUrl('https://exemple.fr/o/100%', personNames(['Jeanne Durand'], [])), 'https://exemple.fr/o/100%')
  })
})

describe('cvFileHref : qui ouvre le CV d\'un lien', () => {
  const candidate: CvLinkSource = { kind: 'candidate', role: 'candidate', optedOut: false, fileId: 'file1' }
  const vivier: CvLinkSource = { kind: 'vivier', tenantId: 'org1', fileId: 'file2' }

  it('ouvre le CV d\'un candidat à tout recruteur et à l\'admin', () => {
    assert.equal(cvFileHref({ role: 'recruiter', tenantId: 'org2' }, candidate), '/api/cv/file1')
    assert.equal(cvFileHref({ role: 'admin', tenantId: 'admin' }, candidate), '/api/cv/file1')
  })

  it('n\'ouvre le CV d\'un vivier qu\'à son organisation', () => {
    assert.equal(cvFileHref({ role: 'recruiter', tenantId: 'org1' }, vivier), '/api/vivier-cv/file2')
    assert.equal(cvFileHref({ role: 'recruiter', tenantId: 'org2' }, vivier), null)
    assert.equal(cvFileHref({ role: 'admin', tenantId: 'admin' }, vivier), null)
    assert.equal(cvFileHref({ role: 'admin', tenantId: 'admin' }, { ...vivier, tenantId: 'admin' }), '/api/vivier-cv/file2')
  })

  it('refuse un CV sans organisation à un compte sans organisation', () => {
    assert.equal(cvFileHref({ role: 'recruiter', tenantId: '' }, { ...vivier, tenantId: '' }), null)
    assert.equal(cvFileHref({ role: 'recruiter' }, { ...vivier, tenantId: '' }), null)
  })

  it('refuse un candidat, un chasseur, un rôle inconnu', () => {
    for (const role of ['candidate', 'hunter', '', undefined]) {
      assert.equal(cvFileHref({ role, tenantId: 'org1' }, candidate), null, String(role))
      assert.equal(cvFileHref({ role, tenantId: 'org1' }, vivier), null, String(role))
    }
  })

  it('n\'ouvre plus le CV d\'une personne qui refuse d\'être contactée, d\'un profil de chasseur, ni un CV sans fichier', () => {
    const recruiter = { role: 'recruiter', tenantId: 'org1' }
    assert.equal(cvFileHref(recruiter, { ...candidate, optedOut: true }), null)
    assert.equal(cvFileHref(recruiter, { ...candidate, role: 'hunter' }), null)
    assert.equal(cvFileHref(recruiter, { ...candidate, fileId: '' }), null)
    assert.equal(cvFileHref(recruiter, { ...vivier, fileId: '' }), null)
  })
})
