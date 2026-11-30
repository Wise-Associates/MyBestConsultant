import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isAllowedLogoUrl, sniffLogoFormat, logoDataUri } from './og-logo'

const endpoint = 'https://appwrite.exemple.test/v1'
const logo = 'https://appwrite.exemple.test/v1/storage/buckets/logos/files/abc/view?project=demo'

describe("logo de l'image d'aperçu des liens", () => {
  it("ne télécharge que sur l'Appwrite du site, en HTTPS", () => {
    assert.equal(isAllowedLogoUrl(logo, endpoint), true)
    assert.equal(isAllowedLogoUrl('https://autre.exemple.test/logo.png', endpoint), false, 'autre domaine')
    assert.equal(isAllowedLogoUrl('http://appwrite.exemple.test/v1/logo.png', endpoint), false, 'HTTP')
    assert.equal(isAllowedLogoUrl('https://appwrite.exemple.test:8443/v1/logo.png', endpoint), false, 'autre port')
    assert.equal(isAllowedLogoUrl('https://appwrite.exemple.test.evil.test/logo.png', endpoint), false, 'suffixe')
    assert.equal(isAllowedLogoUrl('https://user:pw@appwrite.exemple.test/v1/logo.png', endpoint), false, 'identifiants')
    assert.equal(isAllowedLogoUrl('/logo.svg', endpoint), false, 'adresse relative')
    assert.equal(isAllowedLogoUrl('', endpoint), false)
    assert.equal(isAllowedLogoUrl(logo, undefined), false, 'Appwrite non configuré')
  })

  it("reconnaît le format d'après les premiers octets", () => {
    assert.equal(sniffLogoFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png')
    assert.equal(sniffLogoFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg')
    assert.equal(sniffLogoFormat(new TextEncoder().encode('GIF89a')), 'gif')
    assert.equal(sniffLogoFormat(new TextEncoder().encode('﻿<?xml version="1.0"?>\n<!-- logo -->\n<svg viewBox="0 0 10 10"></svg>')), 'svg')
    assert.equal(sniffLogoFormat(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), null, 'WebP : non dessinable')
    assert.equal(sniffLogoFormat(new TextEncoder().encode('<html><body><svg></svg></body></html>')), null, 'page HTML')
    assert.equal(sniffLogoFormat(new Uint8Array()), null)
  })

  it('encode le logo en data URI avec son type', () => {
    assert.equal(logoDataUri(new TextEncoder().encode('<svg/>'), 'svg'), 'data:image/svg+xml;base64,PHN2Zy8+')
  })
})
