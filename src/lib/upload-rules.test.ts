import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { detectedExtension, isAllowedLinkedinUrl, sentBy, storedFileName, uploadKindFor, ownerPermission } from './upload-rules'

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)])

describe('uploadKindFor', () => {
  it('CV : le candidat seulement, bucket des CV par défaut', () => {
    assert.equal(uploadKindFor('candidate', null), 'cv')
    assert.equal(uploadKindFor('candidate', 'cvs'), 'cv')
    for (const role of ['recruiter', 'hunter', 'admin', '']) assert.equal(uploadKindFor(role, null), null, role)
  })
  it('images : le candidat (photo) et l\'admin (pages du site)', () => {
    assert.equal(uploadKindFor('candidate', 'logos'), 'image')
    assert.equal(uploadKindFor('admin', 'logos'), 'image')
    assert.equal(uploadKindFor('recruiter', 'logos'), null)
    assert.equal(uploadKindFor('hunter', 'logos'), null)
  })
  it('CV d\'un vivier : le recruteur et l\'admin', () => {
    assert.equal(uploadKindFor('recruiter', 'vivier'), 'vivier')
    assert.equal(uploadKindFor('admin', 'vivier'), 'vivier')
    assert.equal(uploadKindFor('candidate', 'vivier'), null)
    assert.equal(uploadKindFor('hunter', 'vivier'), null)
  })
  it('refuse tout autre bucket demandé', () => {
    assert.equal(uploadKindFor('admin', 'recordings'), null)
    assert.equal(uploadKindFor('candidate', ['logos']), null)
  })
})

describe('detectedExtension', () => {
  it('reconnaît les images et les CV par leurs premiers octets', () => {
    assert.equal(detectedExtension(bytes(0xff, 0xd8, 0xff, 0xe0), 'image'), 'jpg')
    assert.equal(detectedExtension(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image'), 'png')
    assert.equal(detectedExtension(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50), 'image'), 'webp')
    assert.equal(detectedExtension(new TextEncoder().encode('%PDF-1.7\n'), 'cv'), 'pdf')
    assert.equal(detectedExtension(bytes(0x50, 0x4b, 0x03, 0x04), 'cv'), 'docx')
    assert.equal(detectedExtension(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), 'cv'), 'doc')
    assert.equal(detectedExtension(new TextEncoder().encode('%PDF-1.7\n'), 'vivier'), 'pdf')
  })
  it('refuse une page HTML, un SVG ou un type d\'un autre usage', () => {
    assert.equal(detectedExtension(new TextEncoder().encode('<html><script>alert(1)</script>'), 'cv'), null)
    assert.equal(detectedExtension(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image'), null)
    assert.equal(detectedExtension(new TextEncoder().encode('%PDF-1.7\n'), 'image'), null)
    assert.equal(detectedExtension(bytes(0xff, 0xd8, 0xff), 'cv'), null)
    assert.equal(detectedExtension(new Uint8Array(), 'cv'), null)
  })
})

describe('storedFileName', () => {
  it('garde le nom, met l\'extension lue dans le fichier', () => {
    assert.equal(storedFileName('Mon CV 2026.pdf', 'pdf'), 'Mon CV 2026.pdf')
    assert.equal(storedFileName('cv.pdf', 'docx'), 'cv.docx')
    assert.equal(storedFileName('photo', 'jpg'), 'photo.jpg')
  })
  it('retire chemin et caractères de contrôle, borne la longueur, nomme un fichier sans nom', () => {
    assert.equal(storedFileName('C:\\Users\\x\\..\\cv.pdf', 'pdf'), 'cv.pdf')
    assert.equal(storedFileName('a\u0000b\u202Ec.pdf', 'pdf'), 'abc.pdf')
    assert.equal(storedFileName('x'.repeat(300) + '.pdf', 'pdf').length, 124)
    assert.equal(storedFileName('', 'pdf'), 'fichier.pdf')
    assert.equal(storedFileName('.pdf', 'pdf'), 'fichier.pdf')
  })
})

describe('sentBy', () => {
  it('reconnaît le compte qui a envoyé le fichier, et lui seul', () => {
    assert.equal(sentBy([ownerPermission('u1')], 'u1'), true)
    assert.equal(sentBy([ownerPermission('u1')], 'u2'), false)
    assert.equal(sentBy([], 'u1'), false)
    assert.equal(sentBy([ownerPermission('')], ''), false)
  })
})

describe('isAllowedLinkedinUrl', () => {
  it('page : linkedin.com et ses sous-domaines en https', () => {
    assert.equal(isAllowedLinkedinUrl('https://www.linkedin.com/in/profil-fictif', 'page'), true)
    assert.equal(isAllowedLinkedinUrl('https://linkedin.com/in/profil-fictif', 'page'), true)
    assert.equal(isAllowedLinkedinUrl('https://fr.linkedin.com/in/profil-fictif', 'page'), true)
  })
  it('refuse un faux domaine, http, un port, des identifiants', () => {
    assert.equal(isAllowedLinkedinUrl('https://linkedin.com.exemple.test/in/x', 'page'), false)
    assert.equal(isAllowedLinkedinUrl('https://evillinkedin.com/in/x', 'page'), false)
    assert.equal(isAllowedLinkedinUrl('http://www.linkedin.com/in/x', 'page'), false)
    assert.equal(isAllowedLinkedinUrl('https://www.linkedin.com:8443/in/x', 'page'), false)
    assert.equal(isAllowedLinkedinUrl('https://u:p@www.linkedin.com/in/x', 'page'), false)
    assert.equal(isAllowedLinkedinUrl('pas une adresse', 'page'), false)
  })
  it('image : seulement le CDN de LinkedIn, jamais une adresse interne', () => {
    assert.equal(isAllowedLinkedinUrl('https://media.licdn.com/dms/image/photo.jpg', 'image'), true)
    assert.equal(isAllowedLinkedinUrl('http://169.254.169.254/latest/meta-data/', 'image'), false)
    assert.equal(isAllowedLinkedinUrl('https://appwrite/v1/health', 'image'), false)
    assert.equal(isAllowedLinkedinUrl('https://www.linkedin.com/photo.jpg', 'image'), false)
  })
})
