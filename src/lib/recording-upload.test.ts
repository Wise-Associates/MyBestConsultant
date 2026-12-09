import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RECORDING_CHUNK_BYTES as C, RECORDING_MAX_BYTES, chunkRanges, isRecordingStart, parseChunkRange, recordingFileId } from './recording-upload'

describe('chunkRanges', () => {
  it('découpe en morceaux pleins, le dernier plus court', () => {
    assert.deepEqual(chunkRanges(10), [{ start: 0, end: 9, total: 10 }])
    assert.deepEqual(chunkRanges(C), [{ start: 0, end: C - 1, total: C }])
    assert.deepEqual(chunkRanges(2 * C + 3).map(r => [r.start, r.end]), [[0, C - 1], [C, 2 * C - 1], [2 * C, 2 * C + 2]])
    assert.deepEqual(chunkRanges(0), [])
  })
  it('chaque morceau découpé est accepté par la vérification du serveur', () => {
    const total = 3 * C + 12345
    for (const r of chunkRanges(total)) assert.deepEqual(parseChunkRange(`bytes ${r.start}-${r.end}/${r.total}`, r.end - r.start + 1), r)
  })
})

describe('parseChunkRange', () => {
  it('refuse un en-tête absent ou mal formé', () => {
    assert.equal(parseChunkRange(null, 10), null)
    assert.equal(parseChunkRange('bytes 0-9', 10), null)
    assert.equal(parseChunkRange('bytes=0-9/10', 10), null)
    assert.equal(parseChunkRange('bytes -1-9/10', 10), null)
  })
  it('refuse un corps qui ne correspond pas, un morceau mal aligné ou trop court, un total trop grand', () => {
    assert.equal(parseChunkRange('bytes 0-9/10', 9), null)
    assert.equal(parseChunkRange(`bytes 1-${C}/${2 * C}`, C), null)
    assert.equal(parseChunkRange(`bytes 0-99/${2 * C}`, 100), null)
    assert.equal(parseChunkRange(`bytes 0-${C}/${2 * C}`, C + 1), null)
    assert.equal(parseChunkRange(`bytes 0-${C - 1}/${RECORDING_MAX_BYTES + 1}`, C), null)
    assert.equal(parseChunkRange('bytes 5-4/10', 0), null)
    assert.equal(parseChunkRange('bytes 0-10/10', 11), null)
  })
})

describe('recordingFileId', () => {
  it('un fichier par entretien, préfixé', () => {
    assert.equal(recordingFileId('6b19910a000654675989'), 'r6b19910a000654675989')
  })
  it('refuse un identifiant qui ne laisse pas la place du préfixe ou qui n\'est pas un identifiant Appwrite', () => {
    assert.equal(recordingFileId('a'.repeat(36)), null)
    assert.equal(recordingFileId('../users'), null)
    assert.equal(recordingFileId(''), null)
  })
})

describe('isRecordingStart', () => {
  it('reconnaît WebM et MP4', () => {
    assert.equal(isRecordingStart(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])), true)
    assert.equal(isRecordingStart(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70])), true)
  })
  it('refuse une page HTML, un SVG ou un fichier vide', () => {
    assert.equal(isRecordingStart(new TextEncoder().encode('<html><script>alert(1)</script>')), false)
    assert.equal(isRecordingStart(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), false)
    assert.equal(isRecordingStart(new Uint8Array()), false)
  })
})
