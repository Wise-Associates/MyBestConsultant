import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { assertCvBounded } from './cv-file-guard'

/** Archive zip d'un seul fichier `name` contenant `data` (compressé), tailles réelles écrites. */
function zipOf(name: string, data: Buffer): Buffer {
  const packed = deflateRawSync(data)
  const nameBytes = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8)
  local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10)
  central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28)
  const centralStart = local.length + nameBytes.length + packed.length
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + nameBytes.length, 12); end.writeUInt32LE(centralStart, 16)
  return Buffer.concat([local, nameBytes, packed, central, nameBytes, end])
}

describe('assertCvBounded', () => {
  it('laisse passer un .docx de taille normale et un texte', async () => {
    await assertCvBounded(zipOf('word/document.xml', Buffer.from('<w:document>CV fictif</w:document>')))
    await assertCvBounded(Buffer.from('CV fictif en texte'))
  })
  it('refuse un .docx qui se décompresse au-delà de 50 Mo, ou une archive illisible', async () => {
    await assert.rejects(assertCvBounded(zipOf('word/document.xml', Buffer.alloc(60 * 1024 * 1024))), /trop lourd/)
    await assert.rejects(assertCvBounded(Buffer.from('PK\u0003\u0004 archive abîmée')), /illisible/)
  })
})
