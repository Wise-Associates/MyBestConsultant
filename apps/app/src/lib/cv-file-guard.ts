import { assertPdfInflateBounded } from './pdf-inflate-guard'
import { MAX_UNCOMPRESSED_BYTES, zipFitsWithin } from './ao/extractors/office'

// CV lu sans décompression démesurée (revue de sécurité du 2026-12-09) : un PDF ou un .docx de 2 Mo peut se décompresser
// en plusieurs Go et faire tomber le serveur (mémoire du conteneur : 2 Go) quand pdf-parse ou mammoth le lisent. Mêmes
// bornes que les autres lecteurs (assertPdfInflateBounded, zipFitsWithin) ; vérifié à l'envoi et par chaque lecteur de CV.

/**
 * Vérifications en même temps dans le processus : chacune garde en mémoire ce qu'elle décompresse (jusqu'à environ
 * 128 Mo pour un PDF) ; au-delà, elles attendent leur tour (revue de sécurité du 2026-12-09 : 8 en parallèle prenaient
 * 1,8 Go, pour 2 Go par conteneur).
 */
const MAX_CONCURRENT_CHECKS = 2
let running = 0
const waiting: (() => void)[] = []

async function withCheckSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_CHECKS) await new Promise<void>(resolve => waiting.push(resolve))
  else running++
  try {
    return await task()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

/** Lève (message montrable) si le PDF ou le .docx se décompresse au-delà des bornes ; les autres formats passent. */
export async function assertCvBounded(buffer: Buffer): Promise<void> {
  if (buffer[0] === 0x25 && buffer[1] === 0x50) {
    await withCheckSlot(() => assertPdfInflateBounded(buffer))
    return
  }
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && !(await withCheckSlot(async () => zipFitsWithin(buffer, MAX_UNCOMPRESSED_BYTES)))) {
    throw new Error('Document Word illisible ou trop lourd une fois décompressé.')
  }
}
