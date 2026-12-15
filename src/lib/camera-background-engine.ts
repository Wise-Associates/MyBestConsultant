import type { ImageSegmenter } from '@mediapipe/tasks-vision'
import { backgroundOption, coverRect, feedFrame, startFpsWatch, type BackgroundEffect, type BackgroundId, type FpsWatch } from '@/lib/camera-background'

// Fond de caméra de l'entretien vocal (ADR 0075), dans le navigateur seulement. La caméra est dessinée dans un canvas,
// image par image ; avec un fond, MediaPipe (Image Segmenter, modèle « selfie segmenter ») donne pour chaque pixel la
// probabilité qu'il soit la personne, et le canvas garde la personne devant le fond choisi. Le flux du canvas
// (captureStream) sert à l'aperçu ET à l'enregistrement : le recruteur voit le même fond que le candidat. Rien ne quitte
// l'appareil ; MediaPipe et son modèle sont servis par le site (public/mediapipe, public/models). Règles pures :
// camera-background.ts.

const WASM_BASE = '/mediapipe'
const MODEL_URL = '/models/selfie_segmenter.tflite'
const FRAME_MS = 33

export interface CameraCompositor {
  /** Flux vidéo traité (aperçu et enregistrement), ou le flux brut de la caméra si le canvas ne peut pas être filmé. */
  stream: MediaStream
  /** Change le fond ; refusé (message) si le fond ne peut pas être appliqué sur cet appareil. */
  setBackground(id: BackgroundId): Promise<string | null>
  stop(): void
}

/** Message montré au candidat quand le fond est retiré ; la caméra brute continue. */
export const BACKGROUND_UNAVAILABLE = 'Le fond n’est pas disponible sur cet appareil : votre caméra s’affiche telle quelle.'
export const BACKGROUND_TOO_SLOW = 'Le fond ralentissait votre vidéo : il a été retiré, votre caméra s’affiche telle quelle.'

function hasWebGl2(): boolean {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'))
  } catch {
    // Accès au contexte refusé (navigateur verrouillé) : traité comme absent.
    return false
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`image de fond illisible : ${src}`))
    img.src = src
  })
}

/**
 * Compositeur de la piste vidéo de `camera`. `onFallback` : le fond a été retiré en cours de route (cadence trop basse,
 * erreur de MediaPipe), avec le message à montrer.
 */
export async function createCompositor(camera: MediaStreamTrack, onFallback: (message: string) => void): Promise<CameraCompositor> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = new MediaStream([camera])
  await video.play()

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const settings = camera.getSettings()
  canvas.width = settings.width ?? 640
  canvas.height = settings.height ?? 480
  if (!ctx || typeof canvas.captureStream !== 'function') {
    // Pas de canvas filmable (navigateur ancien) : la caméra brute, sans fond possible.
    return {
      stream: new MediaStream([camera]),
      setBackground: async id => (id === 'none' ? null : BACKGROUND_UNAVAILABLE),
      stop: () => { video.srcObject = null },
    }
  }

  // Masque de la personne, à la taille du modèle (256 × 256), agrandi avec lissage sur le canvas : bords adoucis.
  const maskCanvas = document.createElement('canvas')
  const maskCtx = maskCanvas.getContext('2d')
  const small = document.createElement('canvas')
  const smallCtx = small.getContext('2d')
  let maskData: ImageData | null = null

  let segmenter: ImageSegmenter | null = null
  let loadingSegmenter: Promise<ImageSegmenter> | null = null
  let effect: BackgroundEffect = { kind: 'none' }
  let backgroundImage: HTMLImageElement | null = null
  let watch: FpsWatch = startFpsWatch(performance.now())
  let stopped = false
  let lastVideoTime = -1

  async function loadSegmenter(): Promise<ImageSegmenter> {
    loadingSegmenter ??= (async () => {
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision')
      const fileset = await FilesetResolver.forVisionTasks(WASM_BASE)
      return ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      })
    })()
    // Chargement en échec : pas gardé, un autre choix de fond réessaie.
    loadingSegmenter.catch(() => { loadingSegmenter = null })
    return loadingSegmenter
  }

  function fallBack(message: string) {
    effect = { kind: 'none' }
    onFallback(message)
  }

  function drawBackground(w: number, h: number) {
    if (!ctx) return
    if (effect.kind === 'color') {
      ctx.fillStyle = effect.color
      ctx.fillRect(0, 0, w, h)
    } else if (effect.kind === 'image' && backgroundImage) {
      const r = coverRect(backgroundImage.naturalWidth || w, backgroundImage.naturalHeight || h, w, h)
      ctx.drawImage(backgroundImage, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h)
    } else if (effect.kind === 'blur' && smallCtx) {
      // Flou par réduction puis agrandissement lissé : marche partout, Safari compris (pas de ctx.filter).
      small.width = Math.max(1, Math.round(w * effect.scale))
      small.height = Math.max(1, Math.round(h * effect.scale))
      smallCtx.imageSmoothingEnabled = true
      smallCtx.drawImage(video, 0, 0, small.width, small.height)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(small, 0, 0, w, h)
    }
  }

  function drawFrame() {
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    if (effect.kind === 'none' || !segmenter || !maskCtx || video.readyState < 2) {
      ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(video, 0, 0, w, h)
      return
    }
    // Une segmentation par nouvelle image de la caméra seulement (timestamps croissants exigés par MediaPipe).
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime
      const result = segmenter.segmentForVideo(video, performance.now())
      try {
        const mask = result.confidenceMasks?.[0]
        if (mask) {
          const values = mask.getAsFloat32Array()
          if (maskCanvas.width !== mask.width || maskCanvas.height !== mask.height || !maskData) {
            maskCanvas.width = mask.width
            maskCanvas.height = mask.height
            maskData = maskCtx.createImageData(mask.width, mask.height)
          }
          const pixels = maskData.data
          for (let i = 0; i < values.length; i++) {
            pixels[i * 4 + 3] = Math.round(values[i] * 255)
          }
          maskCtx.putImageData(maskData, 0, 0)
        }
      } finally {
        result.close()
      }
    }
    ctx.save()
    ctx.clearRect(0, 0, w, h)
    ctx.imageSmoothingEnabled = true
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(maskCanvas, 0, 0, w, h)
    // La personne : l'image de la caméra là où le masque est opaque.
    ctx.globalCompositeOperation = 'source-in'
    ctx.drawImage(video, 0, 0, w, h)
    // Le fond derrière elle.
    ctx.globalCompositeOperation = 'destination-over'
    drawBackground(w, h)
    ctx.restore()
  }

  // setInterval plutôt que requestAnimationFrame : il continue (ralenti) si l'onglet passe en arrière-plan, et
  // l'enregistrement ne se fige pas.
  const timer = setInterval(() => {
    if (stopped) return
    try {
      drawFrame()
    } catch (err) {
      console.error('Fond de caméra en échec, caméra brute à la place :', err)
      fallBack(BACKGROUND_UNAVAILABLE)
      return
    }
    if (effect.kind === 'none' || document.visibilityState !== 'visible') {
      watch = startFpsWatch(performance.now())
      return
    }
    const step = feedFrame(watch, performance.now())
    watch = step.watch
    if (step.tooSlow) fallBack(BACKGROUND_TOO_SLOW)
  }, FRAME_MS)

  const stream = canvas.captureStream(Math.round(1000 / FRAME_MS))

  return {
    stream,
    async setBackground(id) {
      const next = backgroundOption(id).effect
      if (next.kind === 'none') {
        effect = next
        return null
      }
      if (!hasWebGl2()) return BACKGROUND_UNAVAILABLE
      try {
        segmenter = await loadSegmenter()
        backgroundImage = next.kind === 'image' ? await loadImage(next.src) : null
      } catch (err) {
        console.error('Fond de caméra indisponible :', err)
        return BACKGROUND_UNAVAILABLE
      }
      if (stopped) return null
      watch = startFpsWatch(performance.now())
      effect = next
      return null
    },
    stop() {
      stopped = true
      clearInterval(timer)
      stream.getTracks().forEach(t => t.stop())
      video.srcObject = null
      segmenter?.close()
    },
  }
}
