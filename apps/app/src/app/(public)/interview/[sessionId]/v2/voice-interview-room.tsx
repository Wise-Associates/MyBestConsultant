'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { AlertTriangle, Camera, Check, CheckCircle2, Circle, ImageIcon, Loader2, Mic, Video } from 'lucide-react'
import {
  attachRecordingToInterview, reportRecordingFailure, saveInterviewProgress,
} from '../actions'
import { interviewCompleted, transcribeInterviewAnswer } from './actions'
import { LegalLinks } from '@/components/shared/legal-links'
import { uploadRecording } from '@/lib/upload-client'
import { TURN_RULES, fallbackVoiceIndex, feedLevel, lineText, startTurn, type SpeechLine } from '@/lib/voice-turn'
import { avatarRole, resolveAvatar, type InterviewAvatar } from '@/lib/interview-avatars'
import {
  BACKGROUND_OPTIONS, BACKGROUND_STORAGE_KEY, parseBackgroundChoice, type BackgroundId,
} from '@/lib/camera-background'
import { createCompositor, type CameraCompositor } from '@/lib/camera-background-engine'
import type { InterviewQuestion, TranscriptEntry } from '@/app/recruiter/interviews/actions'

// Entretien vocal sans clic (ADR 0035, 0075). Le candidat prépare caméra, micro et fond, accepte l'enregistrement, clique
// sur « Commencer », puis n'a plus rien à faire : l'avatar choisi par le recruteur pose chaque question à voix haute
// (route /api/interview/<id>/speech, ADR 0052 : la voix d'une question est préparée pendant la précédente, et son texte
// s'affiche quand elle commence), le navigateur écoute la réponse et détecte sa fin par le silence
// (src/lib/voice-turn.ts), puis passe aussitôt à la question suivante : la réponse, gardée dans le navigateur, est
// transcrite en arrière-plan (transcribeInterviewAnswer) et la retranscription n'est enregistrée qu'à la fin (ADR 0053).
// Un enregistrement continu (micro + voix de l'avatar + caméra avec son fond) est envoyé à la fin, comme dans la salle
// actuelle. Seule exception au « sans clic » : si le micro n'enregistre pas, la réponse s'écrit.

const CAT_LABELS: Record<InterviewQuestion['category'], string> = {
  intro: 'Introduction', technical: 'Technique', behavioral: 'Comportemental', motivation: 'Motivation', closing: 'Clôture',
}
const NO_ANSWER = '(Pas de réponse)'
// Réponse dont la transcription a échoué deux fois : le recruteur l'écoute dans l'enregistrement de l'entretien.
const UNTRANSCRIBED = '(Réponse orale non transcrite : voir l’enregistrement de l’entretien)'
// Débits de l'enregistrement continu : le bucket des enregistrements refuse les fichiers trop lourds (voir la salle actuelle).
const RECORDING_AUDIO_BPS = 32_000
const RECORDING_VIDEO_BPS = 80_000
// Délais au-delà desquels l'entretien continue sans attendre (une action bloquée ne doit jamais le figer) : voix de
// l'avatar (sinon voix du navigateur), transcriptions encore en cours à la fin, relance du contexte audio.
const SPEECH_TIMEOUT_MS = 20_000
// Nouvel essai d'une voix en échec ou trop lente, avant la voix du navigateur (dont le timbre diffère de celle de l'avatar).
const SPEECH_RETRY_TIMEOUT_MS = 12_000
const TRANSCRIPTION_WAIT_MS = 90_000
const RESUME_TIMEOUT_MS = 1_500
// Niveau du micro (RMS) à partir duquel l'écran de préparation considère qu'il capte la voix.
const MIC_HEARD_LEVEL = 0.03

const ALEX = resolveAvatar('alex')
// Couleurs de la marque (AGENTS.md › Design System) : anthracite et orange, indépendants du modèle du site choisi par
// l'organisation — une salle de visioconférence reste sombre quel que soit le thème, comme la salle précédente.
const PAGE_BG = '#1F1F21'
const ACCENT = 'var(--color-brand-orange, #F97316)'
// L'onde du micro est dessinée dans un canvas, qui ne lit pas les variables CSS : l'orange de la marque, en clair.
const WAVE_COLOR = '#F97316'

/** `saving` : entretien fini, enregistrement en cours d'envoi puis écran de fin (selon `upload`). */
type Stage = 'setup' | 'ready' | 'running' | 'saving'
type Activity = 'speaking' | 'listening' | 'thinking' | 'typing'
/** Réponse du candidat : texte (écrite, ou absence de réponse), ou transcription encore en cours en arrière-plan. */
type Answer = { text: string } | { pending: Promise<string> }
/** Tour de la retranscription, gardé dans le navigateur jusqu'à la fin de l'entretien. */
type Turn = { role: TranscriptEntry['role']; timestamp: string; content: string | Promise<string> }
type Captured = { kind: 'audio'; blob: Blob } | { kind: 'silence' } | { kind: 'unavailable'; reason: string }
/** Voix d'une phrase : MP3 reçu, ou la cause de l'échec (le navigateur lit alors avec sa propre voix). */
type PreparedSpeech = { bytes: ArrayBuffer } | { error: string }

interface Props {
  sessionId: string
  candidateName: string
  jobTitle: string
  organisationName: string
  /** Avatar enregistré sur l'entretien (identifiant inconnu ou absent : Alex). */
  avatarId: string
  questions: InterviewQuestion[]
  mediaMode: 'audio' | 'video'
}

/** Premiers mots d'une question, pour le déroulé (le texte complet est sous la scène). */
function shortLabel(text: string): string {
  const words = text.trim().split(/\s+/)
  return words.length <= 6 ? words.join(' ') : `${words.slice(0, 6).join(' ')}…`
}

function storedBackground(): BackgroundId {
  if (typeof window === 'undefined') return 'none'
  try {
    return parseBackgroundChoice(window.localStorage.getItem(BACKGROUND_STORAGE_KEY))
  } catch (err) {
    console.warn('Choix du fond illisible :', err)
    return 'none'
  }
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function rms(samples: Float32Array<ArrayBuffer>): number {
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

/**
 * Onde du micro (entretien audio, demande du 2026-11-21) : le signal tel qu'il arrive, en vert quand il y a de la voix.
 * Dessinée dans un canvas à chaque image, par la même boucle que la jauge (pas de setState).
 */
function drawWave(canvas: HTMLCanvasElement, samples: Float32Array<ArrayBuffer>, level: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const ratio = window.devicePixelRatio || 1
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!width || !height) return
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.strokeStyle = level > 0.02 ? WAVE_COLOR : 'rgba(255,255,255,0.35)'
  ctx.beginPath()
  const step = samples.length / width
  for (let x = 0; x < width; x++) {
    // Voix courante entre 0,05 et 0,3 : amplifiée pour être visible, bornée au cadre.
    const v = Math.max(-1, Math.min(1, samples[Math.floor(x * step)] * 3))
    const y = height / 2 + v * height * 0.45
    if (x === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.stroke()
}

function isRunning(ctx: AudioContext): boolean {
  return ctx.state === 'running'
}

/** `promise`, ou `fallback()` si elle n'a pas répondu dans `ms` (elle continue en arrière-plan, son résultat est ignoré). */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback()), ms) })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

function firstSupported(types: string[]): string {
  return types.find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) ?? ''
}

function deviceErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'L’accès au micro a été refusé. Autorisez-le pour ce site (icône à gauche ou à droite de la barre d’adresse), puis réessayez.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Aucun micro n’a été trouvé. Branchez un micro ou un casque, puis réessayez.'
  if (name === 'NotReadableError') return 'Votre micro est utilisé par une autre application. Fermez-la, puis réessayez.'
  return 'Le micro n’a pas pu être activé. Réessayez, ou utilisez Google Chrome, Microsoft Edge, Firefox ou Safari à jour.'
}

export function VoiceInterviewRoom({ sessionId, candidateName, jobTitle, organisationName, avatarId, questions, mediaMode }: Props) {
  const chosenAvatar = resolveAvatar(avatarId)
  const [stage, setStage] = useState<Stage>('setup')
  const [activity, setActivity] = useState<Activity>('speaking')
  const [deviceError, setDeviceError] = useState<string | null>(null)
  const [enabling, setEnabling] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [hasVideo, setHasVideo] = useState(false)
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null)
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [cameraId, setCameraId] = useState('')
  const [micId, setMicId] = useState('')
  const [micHeard, setMicHeard] = useState(false)
  // Fond gardé dans le navigateur lors d'un entretien précédent, appliqué une fois la caméra ouverte (le sélecteur n'est
  // affiché qu'après : pas d'écart avec le rendu du serveur).
  const [backgroundId, setBackgroundId] = useState<BackgroundId>(storedBackground)
  const [backgroundBusy, setBackgroundBusy] = useState(false)
  const [backgroundMessage, setBackgroundMessage] = useState<string | null>(null)
  const [avatar, setAvatar] = useState<InterviewAvatar>(chosenAvatar)
  const [voiceState, setVoiceState] = useState<'idle' | 'pending' | 'ready' | 'failed'>('idle')
  const [consent, setConsent] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [qIndex, setQIndex] = useState(0)
  const [prompt, setPrompt] = useState('')
  const [spokenLine, setSpokenLine] = useState('')
  const [candidateSpeaking, setCandidateSpeaking] = useState(false)
  const [typedReason, setTypedReason] = useState<string | null>(null)
  const [typedText, setTypedText] = useState('')
  const [upload, setUpload] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle')
  const [finalized, setFinalized] = useState<'pending' | 'ok' | 'failed'>('pending')
  const [uploadPct, setUploadPct] = useState(0)

  const streamRef = useRef<MediaStream | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const compositorRef = useRef<CameraCompositor | null>(null)
  const backgroundRef = useRef<BackgroundId>(backgroundId)
  const ctxRef = useRef<AudioContext | null>(null)
  const levelAnalyserRef = useRef<AnalyserNode | null>(null)
  const destRef = useRef<MediaStreamAudioDestinationNode | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recorderChunksRef = useRef<Blob[]>([])
  const turnsRef = useRef<Turn[]>([])
  const stoppedRef = useRef(false)
  const startedRef = useRef(false)
  const finishAnswerRef = useRef<(() => void) | null>(null)
  const typedResolveRef = useRef<((text: string) => void) | null>(null)
  const meterRef = useRef<HTMLDivElement | null>(null)
  const liveMeterRef = useRef<HTMLDivElement | null>(null)
  const waveRef = useRef<HTMLCanvasElement | null>(null)
  const speakingRef = useRef(false)
  const micHeardRef = useRef(false)
  // Avatar qui parle (Alex si la voix de l'avatar choisi n'a pas pu être préparée avant le début) et passage à Alex
  // annoncé au serveur : lus par les fonctions asynchrones de l'entretien, qui ne voient pas l'état React à jour.
  const speakerRef = useRef<InterviewAvatar>(chosenAvatar)
  const voiceAlexRef = useRef(false)
  // Voix préparées à l'avance (ADR 0052), par phrase : MP3 reçu, ou la cause de l'échec.
  const speechRef = useRef(new Map<string, Promise<PreparedSpeech>>())
  const reportedRef = useRef(new Set<string>())
  // Bruit de fond le plus bas mesuré depuis l'écran de test du micro : donné à chaque écoute, pour qu'un candidat qui
  // répond dès la fin de la question ne fasse pas prendre sa voix pour du bruit de fond (voice-turn.ts).
  const noiseFloorRef = useRef<number | null>(null)

  useEffect(() => { backgroundRef.current = backgroundId }, [backgroundId])

  // Page quittée : plus rien ne doit parler, écouter ni enregistrer. (Remis à false au montage : en mode strict, React
  // démonte puis remonte une fois le composant en développement.)
  useEffect(() => {
    stoppedRef.current = false
    return () => {
      stoppedRef.current = true
      finishAnswerRef.current?.()
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
      compositorRef.current?.stop()
      streamRef.current?.getTracks().forEach(t => t.stop())
      ctxRef.current?.close().catch(err => console.error('Fermeture du contexte audio impossible :', err))
    }
  }, [])

  // Prévient avant de fermer l'onglet pendant l'entretien ou l'enregistrement de sa fin, plus une fois tout terminé.
  const busy = stage === 'running'
    || (stage === 'saving' && (upload === 'idle' || upload === 'uploading' || finalized === 'pending'))
  useEffect(() => {
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  // Durée de l'entretien affichée dans l'en-tête.
  useEffect(() => {
    if (stage !== 'running' || startedAt === null) return
    const timer = setInterval(() => setElapsed(Date.now() - startedAt), 1000)
    return () => clearInterval(timer)
  }, [stage, startedAt])

  // Jauge du micro (vidéo) ou onde (audio) : mise à jour directe du DOM (60 fois par seconde, un setState serait trop coûteux).
  useEffect(() => {
    if (stage !== 'ready' && stage !== 'running') return
    const analyser = levelAnalyserRef.current
    if (!analyser) return
    const buf = new Float32Array(analyser.fftSize)
    let raf = 0
    const tick = () => {
      analyser.getFloatTimeDomainData(buf)
      const level = rms(buf)
      // Un zéro exact est un micro pas encore prêt (premières images), pas un bruit de fond.
      if (level > 0) noiseFloorRef.current = noiseFloorRef.current === null ? level : Math.min(noiseFloorRef.current, level)
      if (!micHeardRef.current && level >= MIC_HEARD_LEVEL) {
        micHeardRef.current = true
        setMicHeard(true)
      }
      const width = `${Math.min(100, Math.round(level * 900))}%`
      if (meterRef.current) meterRef.current.style.width = width
      if (liveMeterRef.current) liveMeterRef.current.style.width = width
      if (waveRef.current) drawWave(waveRef.current, buf, level)
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [stage])

  function reportOnce(reason: string) {
    const key = reason.slice(0, 80)
    if (reportedRef.current.has(key)) return
    reportedRef.current.add(key)
    reportRecordingFailure(sessionId, `entretien vocal : ${reason}`)
      .catch(err => console.error('Signalement de la panne impossible :', err))
  }

  // ── Appareils (clic : le contexte audio ne démarre que pendant un geste de l'utilisateur sur Safari) ──
  async function enableDevices() {
    setDeviceError(null)
    setEnabling(true)
    const Ctor = window.AudioContext
      || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    const ctx = ctxRef.current ?? new Ctor()
    ctxRef.current = ctx
    const resuming = ctx.resume()
    const ok = await acquireDevices(cameraId, micId)
    await resuming.catch(err => console.error('Contexte audio non démarré :', err))
    setEnabling(false)
    if (!ok) return
    setStage('ready')
    // Voix de la première question préparée pendant que le candidat vérifie son micro, avant « Commencer » ; si elle
    // échoue pour un autre avatar qu'Alex, la salle passe à Alex pour tout l'entretien (ADR 0075).
    if (questions.length > 0) void checkFirstVoice()
    // Chrome charge la liste de ses voix après la première demande : prête si la voix du navigateur doit servir.
    window.speechSynthesis?.getVoices()
  }

  /**
   * Ouvre le micro et la caméra choisis (ceux par défaut au premier appel), branche le micro sur la mesure du niveau et
   * sur l'enregistrement, et la caméra sur le fond (camera-background-engine.ts). Rappelée quand le candidat change
   * d'appareil, avant le début de l'entretien seulement. false si le micro reste indisponible (message affiché).
   */
  async function acquireDevices(cameraDeviceId: string, micDeviceId: string): Promise<boolean> {
    const ctx = ctxRef.current
    if (!ctx) return false
    const audio: MediaTrackConstraints = {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      ...(micDeviceId ? { deviceId: { exact: micDeviceId } } : {}),
    }
    const videoConstraints: MediaTrackConstraints = {
      width: { ideal: 640 }, height: { ideal: 480 },
      ...(cameraDeviceId ? { deviceId: { exact: cameraDeviceId } } : {}),
    }
    // L'appareil précédent est libéré avant d'en ouvrir un autre (certaines caméras refusent deux ouvertures).
    compositorRef.current?.stop()
    compositorRef.current = null
    streamRef.current?.getTracks().forEach(t => t.stop())
    sourceRef.current?.disconnect()
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: mediaMode === 'video' ? videoConstraints : false })
    } catch (err) {
      if (mediaMode === 'video') {
        // Caméra refusée ou absente : l'entretien se passe en audio plutôt que de bloquer, comme dans la salle actuelle.
        console.error('Caméra indisponible, entretien en audio seul :', err)
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio })
        } catch (audioErr) {
          err = audioErr
        }
      }
      if (!stream) {
        console.error('Micro indisponible :', err)
        reportOnce(`micro refusé ou absent : ${err instanceof Error ? `${err.name} ${err.message}` : String(err)}`)
        setDeviceError(deviceErrorMessage(err))
        return false
      }
    }
    streamRef.current = stream
    const source = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
    const analyser = levelAnalyserRef.current ?? ctx.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    // Même destination d'un appareil à l'autre : l'enregistrement garde sa piste audio.
    const dest = destRef.current ?? ctx.createMediaStreamDestination()
    source.connect(dest)
    sourceRef.current = source
    levelAnalyserRef.current = analyser
    destRef.current = dest

    const camera = stream.getVideoTracks()[0]
    setHasVideo(Boolean(camera))
    setPreviewStream(null)
    if (camera) {
      try {
        const compositor = await createCompositor(camera, message => {
          setBackgroundId('none')
          setBackgroundMessage(message)
          reportOnce(`fond de caméra retiré : ${message}`)
        })
        compositorRef.current = compositor
        setPreviewStream(compositor.stream)
        if (backgroundRef.current !== 'none') void applyBackground(backgroundRef.current)
      } catch (err) {
        // Canvas impossible : l'aperçu et l'enregistrement prennent la caméra brute.
        console.error('Traitement de la caméra impossible, caméra brute :', err)
        setPreviewStream(new MediaStream([camera]))
      }
    }
    // Noms des appareils lisibles une fois l'accès accordé.
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      setCameras(devices.filter(d => d.kind === 'videoinput' && d.deviceId))
      setMics(devices.filter(d => d.kind === 'audioinput' && d.deviceId))
    } catch (err) {
      console.error('Liste des appareils illisible :', err)
    }
    setCameraId(camera?.getSettings().deviceId ?? '')
    setMicId(stream.getAudioTracks()[0]?.getSettings().deviceId ?? '')
    return true
  }

  async function switchDevice(kind: 'camera' | 'mic', deviceId: string) {
    setDeviceError(null)
    setSwitching(true)
    await acquireDevices(kind === 'camera' ? deviceId : cameraId, kind === 'mic' ? deviceId : micId)
    setSwitching(false)
  }

  /** Fond choisi par le candidat, gardé dans son navigateur ; refusé sur cet appareil : message, caméra brute. */
  async function applyBackground(id: BackgroundId) {
    setBackgroundId(id)
    setBackgroundMessage(null)
    try {
      window.localStorage.setItem(BACKGROUND_STORAGE_KEY, id)
    } catch (err) {
      // Stockage bloqué (navigation privée) : le choix vaut pour cet entretien seulement.
      console.warn('Choix du fond non gardé :', err)
    }
    const compositor = compositorRef.current
    if (!compositor) return
    setBackgroundBusy(true)
    const refused = await compositor.setBackground(id)
    setBackgroundBusy(false)
    if (refused) {
      setBackgroundId('none')
      setBackgroundMessage(refused)
    }
  }

  /** Voix de la première question, préparée avant « Commencer » ; en échec pour un autre avatar, passage à Alex. */
  async function checkFirstVoice() {
    setVoiceState('pending')
    let prepared = await prepareSpeech({ kind: 'question', index: 0 })
    if ('error' in prepared && chosenAvatar.id !== 'alex' && !startedRef.current) {
      // Le visage ne change jamais pendant l'entretien : seulement avant son début (ADR 0075).
      reportOnce(`voix de l'avatar ${chosenAvatar.id} indisponible avant le début (${prepared.error}) : entretien mené par Alex`)
      voiceAlexRef.current = true
      speakerRef.current = ALEX
      setAvatar(ALEX)
      speechRef.current.clear()
      prepared = await prepareSpeech({ kind: 'question', index: 0 })
    }
    setVoiceState('error' in prepared ? 'failed' : 'ready')
  }

  function attachPreview(el: HTMLVideoElement | null) {
    if (el && previewStream && el.srcObject !== previewStream) el.srcObject = previewStream
  }

  // ── Voix de l'avatar ──
  /**
   * Contexte audio en marche (lecture de la voix de l'avatar, mesure du micro). Borné : hors d'un geste ou pendant une
   * interruption audio (appel, Siri), Safari peut laisser resume() en attente sans fin.
   */
  async function audioRunning(): Promise<boolean> {
    const ctx = ctxRef.current
    if (!ctx) return false
    if (isRunning(ctx)) return true
    const resumed = ctx.resume().then(() => true, err => { console.error('Contexte audio non relancé :', err); return false })
    // État relu après l'attente (une fonction : TypeScript garderait sinon l'état lu avant).
    return (await withTimeout(resumed, RESUME_TIMEOUT_MS, () => false)) && isRunning(ctx)
  }

  function playBuffer(ctx: AudioContext, buffer: AudioBuffer): Promise<void> {
    return new Promise(resolve => {
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.connect(ctx.destination)
      if (destRef.current) src.connect(destRef.current)
      // Filet : un contexte resté suspendu ne finirait jamais la lecture, l'entretien resterait figé.
      const safety = setTimeout(() => resolve(), buffer.duration * 1000 + 3000)
      src.onended = () => { clearTimeout(safety); resolve() }
      src.start()
    })
  }

  function speakWithBrowser(text: string): Promise<void> {
    return new Promise(resolve => {
      const readingMs = Math.max(2500, text.length * 70)
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
      if (!synth) { setTimeout(resolve, readingMs); return }
      // Chrome oublie parfois la fin d'une longue phrase (onend jamais appelé) : le délai de lecture sert de filet.
      const safety = setTimeout(() => { synth.cancel(); resolve() }, readingMs + 4000)
      const utt = new SpeechSynthesisUtterance(text)
      utt.lang = 'fr-FR'
      // Voix française du genre de l'avatar si le navigateur en a une ; sinon sa voix française par défaut.
      const voices = synth.getVoices()
      const match = fallbackVoiceIndex(voices, speakerRef.current.gender)
      if (match >= 0) utt.voice = voices[match]
      const done = () => { clearTimeout(safety); resolve() }
      utt.onend = done
      utt.onerror = done
      synth.cancel()
      synth.speak(utt)
    })
  }

  /**
   * Demande la voix de `line` sans l’attendre (une seule fois par phrase) : appelée pour la question suivante pendant
   * que le candidat répond, la voix est prête quand vient son tour. Par fetch et non par une Server Action, que le
   * navigateur exécuterait une par une (la transcription de la réponse attendrait derrière).
   */
  function prepareSpeech(line: SpeechLine): Promise<PreparedSpeech> {
    const cache = speechRef.current
    // Salle passée à Alex avant le début (ADR 0075) : chaque demande le dit, le serveur n'accepte que ce passage.
    const key = JSON.stringify(voiceAlexRef.current ? { ...line, voice: 'alex' } : line)
    let pending = cache.get(key)
    if (!pending) {
      // La phrase est désignée (question n, fin, relance) et construite par le serveur : aucun texte n'est envoyé.
      pending = fetch(`/api/interview/${encodeURIComponent(sessionId)}/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: key,
      }).then(
        async (res): Promise<PreparedSpeech> => (res.ok ? { bytes: await res.arrayBuffer() } : { error: `voix refusée (${res.status})` }),
        (err: unknown): PreparedSpeech => ({ error: `voix injoignable : ${err instanceof Error ? err.message : String(err)}` }),
      ).then(result => {
        // Échec non gardé : une voix préparée à l'avance qui a échoué est redemandée quand vient son tour.
        if ('error' in result && cache.get(key) === pending) cache.delete(key)
        return result
      })
      cache.set(key, pending)
    }
    return pending
  }

  /**
   * L'avatar dit `line`. Pendant l’attente de sa voix, « <avatar> réfléchit… » ; `onStart` (texte de la question, compteur)
   * s'applique quand elle commence, pour que le texte n'apparaisse pas avant la voix.
   */
  async function say(line: SpeechLine, onStart?: () => void): Promise<void> {
    setActivity('thinking')
    const text = textOf(line)
    const key = JSON.stringify(voiceAlexRef.current ? { ...line, voice: 'alex' } : line)
    let prepared = await withTimeout(prepareSpeech(line), SPEECH_TIMEOUT_MS, () => ({ error: 'voix trop lente à générer' }))
    if ('error' in prepared && !stoppedRef.current) {
      // Un nouvel essai plutôt que la voix du navigateur tout de suite : elle n'a pas le timbre de l'avatar.
      console.warn('Voix de l’avatar en échec, nouvel essai :', prepared.error)
      speechRef.current.delete(key)
      prepared = await withTimeout(prepareSpeech(line), SPEECH_RETRY_TIMEOUT_MS, () => ({ error: 'voix trop lente à générer (nouvel essai)' }))
    }
    // Phrase dite une fois : retirée pour libérer sa mémoire (une relance redemandée plus tard est générée de nouveau).
    speechRef.current.delete(key)
    if (stoppedRef.current) return
    const start = () => {
      onStart?.()
      setSpokenLine(text)
      setActivity('speaking')
    }
    const ctx = ctxRef.current
    let failure = 'error' in prepared ? prepared.error : 'lecture impossible'
    if ('bytes' in prepared && ctx) {
      try {
        // Copie : decodeAudioData vide le tampon qu'on lui donne.
        const buffer = await ctx.decodeAudioData(prepared.bytes.slice(0))
        if (await audioRunning()) {
          start()
          await playBuffer(ctx, buffer)
          return
        }
        failure = 'contexte audio suspendu'
      } catch (err) {
        // Page quittée pendant le décodage (contexte fermé) : rien à signaler ni à dire.
        if (stoppedRef.current) return
        console.error('Voix de l’avatar illisible, voix du navigateur à la place :', err)
      }
    }
    console.error('Voix de l’avatar indisponible, voix du navigateur à la place :', failure)
    reportOnce(`voix de l'avatar ${speakerRef.current.id} indisponible : ${failure}`)
    start()
    await speakWithBrowser(text)
  }

  /** Tours déjà connus (les réponses encore en transcription n'y sont pas) : l'entretien est noté « en cours ». */
  function saveProgress() {
    const known = turnsRef.current.flatMap(t => (typeof t.content === 'string' ? [{ ...t, content: t.content }] : []))
    saveInterviewProgress(sessionId, known, 'in_progress')
      .catch(err => console.error('Progression de l’entretien non enregistrée :', err))
  }

  /** Texte de `line`, calculé comme par la route de la voix (lineText) : affiché, et lu par le navigateur en secours. */
  function textOf(line: SpeechLine): string {
    return lineText(line, { questions: questions.map(q => q.text), candidateName, speaker: speakerRef.current }) ?? ''
  }

  function addTurn(role: TranscriptEntry['role'], content: string | Promise<string>) {
    turnsRef.current = [...turnsRef.current, { role, content, timestamp: new Date().toISOString() }]
  }

  // ── Écoute d'une réponse ──
  function captureAnswer(): Promise<Captured> {
    return new Promise(resolve => {
      const stream = streamRef.current
      const analyser = levelAnalyserRef.current
      if (!stream || !analyser) { resolve({ kind: 'unavailable', reason: 'micro non initialisé' }); return }
      const chunks: Blob[] = []
      let rec: MediaRecorder
      try {
        const mimeType = firstSupported(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'])
        rec = new MediaRecorder(new MediaStream(stream.getAudioTracks()), { audioBitsPerSecond: 32_000, ...(mimeType ? { mimeType } : {}) })
        rec.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data) }
        // Dans le try : start() lève aussi (piste du micro arrêtée, Safari), et la réponse doit alors pouvoir s'écrire.
        rec.start()
      } catch (err) {
        resolve({ kind: 'unavailable', reason: `enregistrement de la réponse impossible : ${err instanceof Error ? err.message : String(err)}` })
        return
      }
      let state = startTurn(performance.now(), noiseFloorRef.current)
      let settled = false
      const buf = new Float32Array(analyser.fftSize)
      const setSpeaking = (value: boolean) => {
        if (speakingRef.current === value) return
        speakingRef.current = value
        setCandidateSpeaking(value)
      }
      const finish = (kind: 'audio' | 'silence') => {
        if (settled) return
        settled = true
        clearInterval(timer)
        finishAnswerRef.current = null
        setSpeaking(false)
        rec.onstop = () => resolve(kind === 'audio' ? { kind, blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) } : { kind })
        if (rec.state === 'inactive') rec.onstop(new Event('stop'))
        else rec.stop()
      }
      rec.onerror = ev => {
        if (settled) return
        settled = true
        clearInterval(timer)
        finishAnswerRef.current = null
        setSpeaking(false)
        resolve({ kind: 'unavailable', reason: `enregistrement de la réponse interrompu : ${String((ev as Event & { error?: unknown }).error ?? 'erreur')}` })
      }
      // setInterval plutôt que requestAnimationFrame : il continue (ralenti) si l'onglet passe en arrière-plan.
      const timer = setInterval(() => {
        if (stoppedRef.current) { finish('silence'); return }
        analyser.getFloatTimeDomainData(buf)
        const step = feedLevel(state, rms(buf), performance.now())
        state = step.state
        setSpeaking(state.speaking)
        if (step.event === 'end-of-answer' || step.event === 'max-length') finish('audio')
        else if (step.event === 'no-answer') finish('silence')
      }, 50)
      finishAnswerRef.current = () => finish('audio')
      setActivity('listening')
    })
  }

  function askTypedAnswer(reason: string): Promise<string> {
    setTypedText('')
    setTypedReason(reason)
    setActivity('typing')
    return new Promise(resolve => {
      typedResolveRef.current = text => {
        typedResolveRef.current = null
        setTypedReason(null)
        resolve(text)
      }
    })
  }

  /**
   * Transcription d'une réponse en arrière-plan, pendant que l'entretien continue (ADR 0053) ; un second essai en cas
   * d'échec, puis UNTRANSCRIBED (la réponse reste dans l'enregistrement de l'entretien). Ne rejette jamais.
   */
  async function transcribeInBackground(blob: Blob, questionId: string): Promise<string> {
    let failure = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      const form = new FormData()
      form.append('audio', blob)
      form.append('questionId', questionId)
      try {
        const res = await transcribeInterviewAnswer(sessionId, form)
        // Transcription vide : un bruit a été pris pour de la parole, traité comme une absence de réponse.
        if ('text' in res) return res.text || NO_ANSWER
        failure = res.error
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err)
      }
      console.error('Transcription de la réponse impossible :', failure)
    }
    reportOnce(`transcription impossible : ${failure}`)
    return UNTRANSCRIBED
  }

  /**
   * Réponse du candidat à la question `questionId`, sans attendre sa transcription (lancée en arrière-plan) ; absence de
   * réponse après une relance orale : NO_ANSWER.
   */
  async function listenForAnswer(questionId: string): Promise<Answer> {
    for (let attempt = 0; attempt < 2; attempt++) {
      // Contexte audio suspendu : la mesure du micro ne lirait que du silence et la réponse serait perdue.
      const captured: Captured = (await audioRunning())
        ? await captureAnswer()
        : { kind: 'unavailable', reason: 'contexte audio suspendu pendant l’écoute' }
      if (stoppedRef.current) return { text: NO_ANSWER }
      if (captured.kind === 'unavailable') {
        reportOnce(captured.reason)
        return { text: await askTypedAnswer('Votre réponse orale n’a pas pu être enregistrée. Écrivez-la ci-dessous pour continuer.') }
      }
      if (captured.kind === 'audio') return { pending: transcribeInBackground(captured.blob, questionId) }
      if (attempt === 0) await say({ kind: 'reprompt' })
    }
    return { text: NO_ANSWER }
  }

  // ── Déroulé de l'entretien ──
  async function runInterview() {
    for (let i = 0; i < questions.length; i++) {
      if (stoppedRef.current) return
      const q = questions[i]
      addTurn('interviewer', q.text)
      // Voix de la question suivante (ou du mot de la fin) préparée pendant celle-ci et la réponse du candidat.
      void prepareSpeech(i + 1 < questions.length ? { kind: 'question', index: i + 1 } : { kind: 'closing' })
      // Entretien noté « en cours » une seule fois, pendant la première question (le recruteur voit qu'il a commencé) ;
      // la retranscription n'est enregistrée qu'à la fin (completeInterview) : un enregistrement par question ralentissait
      // l'entretien (les actions passent une par une, essai du 2026-11-20).
      if (i === 0) saveProgress()
      await say({ kind: 'question', index: i }, () => {
        setQIndex(i)
        setPrompt(q.text)
      })
      if (stoppedRef.current) return

      // Question suivante tout de suite : la transcription de cette réponse continue en arrière-plan (ADR 0053).
      const answer = await listenForAnswer(q.id)
      addTurn('candidate', 'text' in answer ? answer.text : answer.pending)
    }
    if (stoppedRef.current) return
    await finishInterview()
  }

  async function finishInterview() {
    await say({ kind: 'closing' }, () => setPrompt(''))
    setStage('saving')
    stopAndUploadRecording()
    // Retranscription complète : les transcriptions encore en cours sont attendues (bornées), puis enregistrées une fois.
    const transcript = await settledTranscript()
    // Après la voix : l'analyse lancée par la fin de l'entretien est longue, et les actions passent une par une. La fin
    // passe avant le rattachement de l'enregistrement (comme la salle actuelle) : c'est elle qui déclenche l'analyse et
    // prévient le recruteur ; un enregistrement non rattaché se retrouve par son nom de fichier.
    setFinalized((await completeInterview(transcript)) ? 'ok' : 'failed')
  }

  /** Retranscription de l'entretien, une fois les transcriptions d'arrière-plan finies (ou abandonnées après 90 s). */
  async function settledTranscript(): Promise<TranscriptEntry[]> {
    return Promise.all(turnsRef.current.map(async turn => ({
      role: turn.role,
      timestamp: turn.timestamp,
      content: typeof turn.content === 'string'
        ? turn.content
        : await withTimeout(turn.content, TRANSCRIPTION_WAIT_MS, () => {
          reportOnce('transcription trop lente à la fin de l’entretien')
          return UNTRANSCRIBED
        }),
    })))
  }

  /** Enregistre la fin de l'entretien et vérifie qu'elle a été prise en compte ; un second essai si besoin. */
  async function completeInterview(transcript: TranscriptEntry[]): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await saveInterviewProgress(sessionId, transcript, 'completed')
      } catch (err) {
        console.error('Fin de l’entretien non enregistrée :', err)
      }
      try {
        const state = await interviewCompleted(sessionId)
        if ('completed' in state && state.completed) return true
        if ('error' in state) console.error('État de l’entretien illisible :', state.error)
      } catch (err) {
        console.error('État de l’entretien illisible :', err)
      }
    }
    reportOnce('fin de l’entretien refusée ou non enregistrée')
    return false
  }

  // ── Enregistrement continu (micro + voix de l'avatar + caméra avec son fond), envoyé à la fin comme dans la salle actuelle ──
  function startRecording() {
    const stream = streamRef.current
    const dest = destRef.current
    if (!stream || !dest) return
    try {
      // Caméra avec le fond choisi (canvas) : le recruteur voit ce que le candidat voit.
      const video = (compositorRef.current?.stream ?? stream).getVideoTracks()
      const mimeType = firstSupported(video.length
        ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
        : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'])
      const options: MediaRecorderOptions = { audioBitsPerSecond: RECORDING_AUDIO_BPS }
      if (mimeType) options.mimeType = mimeType
      if (video.length) options.videoBitsPerSecond = RECORDING_VIDEO_BPS
      const mr = new MediaRecorder(new MediaStream([...dest.stream.getAudioTracks(), ...video]), options)
      recorderChunksRef.current = []
      mr.ondataavailable = e => { if (e.data.size > 0) recorderChunksRef.current.push(e.data) }
      mr.start(2000)
      recorderRef.current = mr
    } catch (err) {
      console.error('Enregistrement de l’entretien impossible :', err)
      reportOnce(`MediaRecorder n'a pas pu démarrer : ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  function stopAndUploadRecording() {
    const mr = recorderRef.current
    recorderRef.current = null
    if (!mr || mr.state === 'inactive') { setUpload('error'); return }
    const isVideo = mr.mimeType.startsWith('video/')
    mr.onstop = () => {
      const blob = new Blob(recorderChunksRef.current, { type: mr.mimeType || (isVideo ? 'video/webm' : 'audio/webm') })
      recorderChunksRef.current = []
      compositorRef.current?.stop()
      streamRef.current?.getTracks().forEach(t => t.stop())
      if (blob.size <= 500) {
        reportOnce(`enregistrement quasi vide (${blob.size} octets)`)
        setUpload('error')
        return
      }
      setUpload('uploading')
      setUploadPct(0)
      // Par le serveur, en morceaux (ADR 0074) : le bucket n'accepte plus d'envoi direct du navigateur.
      uploadRecording(sessionId, blob, setUploadPct)
        .then(async fileId => {
          // Fichier envoyé : reste à le rattacher à l'entretien (appel léger, réessayé comme dans la salle actuelle).
          let lastError = ''
          for (let attempt = 0; attempt < 4; attempt++) {
            try {
              const res = await attachRecordingToInterview(sessionId, fileId, isVideo ? 'video' : 'audio')
              if (!res.error) { setUpload('done'); return }
              lastError = res.error
            } catch (err) {
              lastError = err instanceof Error ? err.message : String(err)
            }
            if (attempt < 3) await new Promise(r => setTimeout(r, 1500 * (attempt + 1)))
          }
          console.error('Rattachement de l’enregistrement impossible :', lastError)
          reportOnce(`rattachement rejeté après plusieurs tentatives : ${lastError}`)
          setUpload('error')
        })
        .catch(err => {
          console.error('Envoi de l’enregistrement impossible :', err)
          reportOnce(`envoi de l'enregistrement impossible : ${err instanceof Error ? err.message : String(err)}`)
          setUpload('error')
        })
    }
    mr.stop()
  }

  function begin() {
    const ctx = ctxRef.current
    // Dans le clic : relance le contexte audio s'il s'est suspendu entre-temps (navigateurs stricts sur la lecture).
    if (ctx && ctx.state !== 'running') ctx.resume().catch(err => console.error('Contexte audio non relancé :', err))
    startedRef.current = true
    startRecording()
    setStartedAt(Date.now())
    setStage('running')
    runInterview().catch(err => {
      console.error('Entretien vocal interrompu :', err)
      reportOnce(`entretien interrompu : ${err instanceof Error ? err.message : String(err)}`)
      setDeviceError('L’entretien a été interrompu par une erreur. Rechargez la page pour le reprendre depuis le début.')
    })
  }

  function submitTyped() {
    const text = typedText.trim()
    if (text) typedResolveRef.current?.(text)
  }

  // ── Écrans ──
  const role = avatarRole(avatar)
  const minutes = Math.max(5, Math.round(questions.length * 1.5))
  const header = (
    <header className="vr-header">
      <div className="vr-header-inner">
        <div style={{ minWidth: 0 }}>
          <p className="vr-eyebrow">{organisationName}</p>
          <p className="vr-header-title">Entretien · {jobTitle}</p>
        </div>
        {stage === 'running' && (
          <div className="vr-rec" aria-label={`Enregistrement en cours, ${formatElapsed(elapsed)}`}>
            <span data-vr-motion className="vr-rec-dot" aria-hidden="true" />
            <span>Enregistrement</span>
            <span className="vr-timer" aria-hidden="true">{formatElapsed(elapsed)}</span>
          </div>
        )}
      </div>
    </header>
  )

  if (stage === 'setup' || stage === 'ready') {
    const checks = [
      {
        ok: mediaMode === 'audio' ? stage === 'ready' : hasVideo,
        label: mediaMode === 'audio' ? 'Entretien audio : pas de caméra' : hasVideo ? 'Caméra détectée' : stage === 'ready' ? 'Caméra indisponible : entretien en audio' : 'Caméra détectée',
      },
      { ok: micHeard, label: micHeard ? 'Le micro capte votre voix' : 'Dites quelques mots pour tester le micro' },
      {
        ok: voiceState === 'ready',
        label: voiceState === 'ready' ? `Voix de ${avatar.name} prête`
          : voiceState === 'failed' ? `Voix de ${avatar.name} indisponible : celle du navigateur prendra le relais`
          : voiceState === 'pending' ? `Préparation de la voix de ${avatar.name}…` : `Voix de ${avatar.name}`,
      },
    ]
    return (
      <div className="vr-page">
        {header}
        <main className="vr-setup">
          <section className="vr-setup-media" aria-label="Votre caméra et votre micro">
            <div className="vr-preview">
              {stage === 'ready' && hasVideo ? (
                <video ref={attachPreview} autoPlay muted playsInline aria-label="Aperçu de votre caméra" className="vr-preview-video" />
              ) : stage === 'ready' ? (
                <canvas ref={waveRef} aria-hidden="true" style={{ display: 'block', width: '86%', height: '40%' }} />
              ) : (
                <div className="vr-preview-empty">
                  {mediaMode === 'video' ? <Camera aria-hidden="true" style={{ width: 32, height: 32 }} /> : <Mic aria-hidden="true" style={{ width: 32, height: 32 }} />}
                  <p>{mediaMode === 'video' ? 'Votre caméra s’affichera ici.' : 'L’onde de votre voix s’affichera ici.'}</p>
                </div>
              )}
              {stage === 'ready' && (
                <div className="vr-meter" aria-hidden="true"><div ref={meterRef} className="vr-meter-fill" /></div>
              )}
              {switching && <div className="vr-preview-busy"><Loader2 data-vr-motion style={{ width: 22, height: 22, animation: 'vr-spin 1s linear infinite' }} aria-hidden="true" /></div>}
            </div>

            {stage === 'setup' ? (
              <button type="button" onClick={enableDevices} disabled={enabling} className="vr-btn vr-btn-primary">
                {enabling ? <Loader2 data-vr-motion style={{ width: 18, height: 18, animation: 'vr-spin 1s linear infinite' }} aria-hidden="true" /> : mediaMode === 'video' ? <Video style={{ width: 18, height: 18 }} aria-hidden="true" /> : <Mic style={{ width: 18, height: 18 }} aria-hidden="true" />}
                {mediaMode === 'video' ? 'Activer la caméra et le micro' : 'Activer le micro'}
              </button>
            ) : (
              <div className="vr-devices">
                {hasVideo && cameras.length > 0 && (
                  <label className="vr-field">
                    <span>Caméra</span>
                    <select value={cameraId} disabled={switching} onChange={e => void switchDevice('camera', e.target.value)}>
                      {cameras.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Caméra ${i + 1}`}</option>)}
                    </select>
                  </label>
                )}
                {mics.length > 0 && (
                  <label className="vr-field">
                    <span>Micro</span>
                    <select value={micId} disabled={switching} onChange={e => void switchDevice('mic', e.target.value)}>
                      {mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Micro ${i + 1}`}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}

            {stage === 'ready' && hasVideo && <BackgroundPicker value={backgroundId} busy={backgroundBusy} onChange={id => void applyBackground(id)} />}
            {backgroundMessage && <p role="status" className="vr-note">{backgroundMessage}</p>}
          </section>

          <section className="vr-setup-info" aria-labelledby="vr-hello">
            <h1 id="vr-hello" className="vr-hello">Bonjour {candidateName}</h1>
            <div className="vr-avatar-card">
              <AvatarPortrait avatar={avatar} speaking={false} size={56} />
              <div>
                <p className="vr-avatar-name">{avatar.name} · {role}</p>
                <p className="vr-muted">{avatar.gender === 'female' ? 'Elle' : 'Il'} vous posera les questions à voix haute ; répondez simplement en parlant.</p>
              </div>
            </div>
            <ul className="vr-facts">
              <li><strong>{questions.length}</strong> questions</li>
              <li>≈ <strong>{minutes}</strong> min</li>
              <li>{mediaMode === 'video' ? 'Vidéo' : 'Audio'}</li>
            </ul>
            <ul className="vr-checks" aria-label="Vérifications">
              {checks.map(c => (
                <li key={c.label} className={c.ok ? 'is-ok' : ''}>
                  {c.ok ? <CheckCircle2 aria-hidden="true" /> : <Circle aria-hidden="true" />}
                  <span>{c.label}</span>
                </li>
              ))}
            </ul>
            <p className="vr-muted">
              Installez-vous dans un endroit calme ; un casque évite l’écho. Après {TURN_RULES.endSilenceMs / 1000} secondes de
              silence, votre réponse est considérée comme terminée. Gardez cette page ouverte jusqu’à la fin.
            </p>
            <label className="vr-consent">
              <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
              <span>
                J’accepte que l’entretien soit enregistré ({mediaMode === 'video' ? 'audio et vidéo' : 'audio'}) et transmis au recruteur.
                Mes réponses orales sont envoyées à notre sous-traitant OpenAI pour être transcrites, et la voix de {avatar.name} est
                produite par un service de synthèse vocale (ElevenLabs, Google ou OpenAI). Le fond de caméra est calculé sur mon appareil.
              </span>
            </label>

            {deviceError && (
              <div role="alert" className="vr-alert">
                <p>{deviceError}</p>
                <a href={`/interview/${sessionId}${mediaMode === 'audio' ? '?mode=audio' : '?mode=video'}`}>Passer à l’entretien avec réponses écrites</a>
              </div>
            )}

            <button type="button" onClick={begin} disabled={stage !== 'ready' || !consent} className="vr-btn vr-btn-primary">
              Commencer l’entretien
            </button>
            {stage === 'ready' && !consent && <p className="vr-muted" style={{ textAlign: 'center' }}>Cochez la case ci-dessus pour commencer.</p>}
            <LegalLinks tone="dark" />
          </section>
        </main>
        <style>{STYLES}</style>
      </div>
    )
  }

  if (stage === 'saving') {
    // L'écran de fin n'annonce rien avant que la fin soit enregistrée et l'enregistrement envoyé (en succès ou non).
    const sending = upload === 'idle' || upload === 'uploading' || finalized === 'pending'
    return (
      <div className="vr-page">
        {header}
        <main className="vr-end" aria-live="polite">
          {sending ? (<>
            <div style={{ position: 'relative', width: 120, height: 120, margin: '0 auto 2rem' }}>
              <svg viewBox="0 0 36 36" style={{ width: 120, height: 120, transform: 'rotate(-90deg)' }} aria-hidden="true">
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="2" />
                <circle cx="18" cy="18" r="15.9" fill="none" strokeWidth="2" style={{ stroke: ACCENT }} strokeDasharray={`${uploadPct} 100`} strokeLinecap="round" />
              </svg>
              <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: 'white' }}>{uploadPct}%</span>
            </div>
            <h1 className="vr-end-title">Envoi de votre entretien…</h1>
            <p className="vr-muted">Merci {candidateName}. Ne fermez pas cette page, la sauvegarde se termine.</p>
          </>) : (<>
            <div className={`vr-end-icon ${finalized === 'ok' ? 'is-ok' : 'is-warn'}`}>
              {finalized === 'ok' ? <CheckCircle2 aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
            </div>
            <h1 className="vr-end-title">Entretien terminé</h1>
            {finalized === 'ok' ? (
              <p className="vr-muted">
                Merci {candidateName} pour votre temps. Vos réponses ont été enregistrées ; le recruteur vous contactera prochainement.
              </p>
            ) : (
              <p role="alert" className="vr-warn-text">
                Merci {candidateName}. La fin de votre entretien n’a pas pu être enregistrée : prévenez le recruteur qui
                vous a invité, en lui indiquant que l’entretien est allé jusqu’au bout.
              </p>
            )}
            {upload === 'error' && (
              <p className="vr-warn-text" style={{ marginTop: '1.25rem', fontSize: '0.8rem' }}>
                L’enregistrement audio{hasVideo ? '/vidéo' : ''} n’a pas pu être sauvegardé{finalized === 'ok' ? ' — vos réponses restent enregistrées' : ''}.
              </p>
            )}
          </>)}
        </main>
        <style>{STYLES}</style>
      </div>
    )
  }

  // ── Entretien en cours ──
  const status = activity === 'speaking' ? `${avatar.name} parle…`
    : activity === 'listening' ? (candidateSpeaking ? 'Je vous écoute…' : 'À vous — répondez à voix haute')
    : activity === 'thinking' ? `${avatar.name} prépare la question…`
    : 'Écrivez votre réponse'
  const current = questions[qIndex]
  const steps = (
    <ol className="vr-steps">
      {questions.map((q, i) => {
        const state = i < qIndex ? 'done' : i === qIndex ? 'current' : 'next'
        return (
          <li key={q.id} className={`vr-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="vr-step-mark" aria-hidden="true">{state === 'done' ? <Check /> : i + 1}</span>
            <span className="vr-step-text">
              <span className="vr-step-cat">{CAT_LABELS[q.category] ?? 'Question'}</span>
              {state !== 'next' && <span className="vr-step-label">{shortLabel(q.text)}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )

  return (
    <div className="vr-page">
      {header}
      <main className="vr-live">
        <div className="vr-live-main">
          <div className={`vr-stage${activity === 'speaking' ? ' is-speaking' : ''}`}>
            <AvatarPortrait avatar={avatar} speaking={activity === 'speaking'} size={176} />
            <span className="vr-chip">{avatar.name} · {role}</span>
            <div className={`vr-pip${candidateSpeaking ? ' is-speaking' : ''}`}>
              {hasVideo ? (
                <video ref={attachPreview} autoPlay muted playsInline aria-label="Votre caméra" className="vr-preview-video" />
              ) : (
                // Entretien audio : l'onde de la voix, sans caméra.
                <canvas ref={waveRef} aria-hidden="true" style={{ display: 'block', width: '86%', height: '50%' }} />
              )}
              <span className="vr-chip vr-chip-small">Vous</span>
            </div>
          </div>

          <div aria-live="polite" className="vr-status">
            <span data-vr-motion className={`vr-status-dot is-${activity}`} aria-hidden="true" />
            <p>{status}</p>
            {activity === 'thinking' && <Loader2 data-vr-motion style={{ width: 14, height: 14, animation: 'vr-spin 1s linear infinite' }} aria-hidden="true" />}
          </div>

          {prompt && current && (
            <section aria-label="Question en cours" className="vr-caption">
              <p className="vr-caption-meta">{CAT_LABELS[current.category] ?? 'Question'} · Question {qIndex + 1} sur {questions.length}</p>
              <p className="vr-caption-text">{prompt}</p>
            </section>
          )}
          {activity === 'speaking' && spokenLine && spokenLine !== prompt && (
            <p className="vr-muted" style={{ textAlign: 'center', fontStyle: 'italic' }}>« {spokenLine} »</p>
          )}

          {activity === 'typing' && typedReason && (
            <form onSubmit={e => { e.preventDefault(); submitTyped() }} className="vr-typed">
              <p role="alert" className="vr-warn-text" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <AlertTriangle style={{ width: 16, height: 16, flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                {typedReason}
              </p>
              <label htmlFor="vr-typed" className="vr-muted">Votre réponse</label>
              <textarea id="vr-typed" value={typedText} onChange={e => setTypedText(e.target.value)} rows={5} autoFocus maxLength={8000} />
              <button type="submit" disabled={!typedText.trim()} className="vr-btn vr-btn-primary" style={{ alignSelf: 'flex-end', width: 'auto' }}>
                Envoyer et continuer
              </button>
            </form>
          )}

          {deviceError && <div role="alert" className="vr-alert"><p>{deviceError}</p></div>}

          <div className="vr-controls" role="group" aria-label="Commandes">
            <div className="vr-control-mic">
              <Mic aria-hidden="true" style={{ width: 16, height: 16 }} />
              <span>Micro actif</span>
              <span className="vr-meter vr-meter-inline" aria-hidden="true"><span ref={liveMeterRef} className="vr-meter-fill" /></span>
            </div>
            {hasVideo && (
              <label className="vr-field vr-field-inline">
                <ImageIcon aria-hidden="true" style={{ width: 16, height: 16 }} />
                <span className="sr-only">Fond de caméra</span>
                <select value={backgroundId} disabled={backgroundBusy} onChange={e => void applyBackground(e.target.value as BackgroundId)} aria-label="Fond de caméra">
                  {BACKGROUND_OPTIONS.map(o => <option key={o.id} value={o.id}>Fond : {o.label}</option>)}
                </select>
              </label>
            )}
            {activity === 'listening' && candidateSpeaking && (
              <button type="button" onClick={() => finishAnswerRef.current?.()} className="vr-btn vr-btn-primary vr-btn-small">
                J’ai terminé ma réponse
              </button>
            )}
          </div>
          {activity === 'listening' && (
            <p className="vr-muted" style={{ textAlign: 'center', fontSize: '0.78rem' }}>
              {avatar.name} passe à la suite après {TURN_RULES.endSilenceMs / 1000} secondes de silence.
            </p>
          )}
          {backgroundMessage && <p role="status" className="vr-note" style={{ textAlign: 'center' }}>{backgroundMessage}</p>}
        </div>

        <aside className="vr-rail" aria-label="Déroulé de l'entretien">
          <p className="vr-rail-title">Déroulé</p>
          {steps}
        </aside>
        <details className="vr-rail-mobile">
          <summary>Déroulé · question {qIndex + 1} sur {questions.length}</summary>
          {steps}
        </details>
      </main>
      <style>{STYLES}</style>
    </div>
  )
}

function BackgroundPicker({ value, busy, onChange }: { value: BackgroundId; busy: boolean; onChange: (id: BackgroundId) => void }) {
  return (
    <fieldset className="vr-bg">
      <legend>Fond de caméra {busy && <Loader2 data-vr-motion style={{ width: 12, height: 12, display: 'inline', animation: 'vr-spin 1s linear infinite' }} aria-hidden="true" />}</legend>
      <div className="vr-bg-grid">
        {BACKGROUND_OPTIONS.map(o => (
          <label key={o.id} className={`vr-bg-item${value === o.id ? ' is-selected' : ''}`}>
            <input type="radio" name="vr-background" value={o.id} checked={value === o.id} disabled={busy} onChange={() => onChange(o.id)} className="sr-only" />
            <span className="vr-bg-thumb" aria-hidden="true" style={
              o.effect.kind === 'image' ? { backgroundImage: `url(${o.effect.src})` }
                : o.effect.kind === 'color' ? { background: o.effect.color }
                : o.effect.kind === 'blur' ? { background: 'linear-gradient(135deg,#8a94a6,#c9ced6)', filter: `blur(${o.id === 'blur-strong' ? 3 : 1.5}px)` }
                : { background: 'repeating-linear-gradient(45deg,rgba(255,255,255,0.08) 0 6px,transparent 6px 12px)' }
            } />
            <span className="vr-bg-label">{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function AvatarPortrait({ avatar, speaking, size }: { avatar: InterviewAvatar; speaking: boolean; size: number }) {
  return (
    <div style={{ position: 'relative', width: size, height: size, margin: '0 auto', flexShrink: 0 }}>
      {speaking && (<>
        <div data-vr-motion style={{ position: 'absolute', inset: -16, borderRadius: '50%', border: `2px solid ${ACCENT}`, opacity: 0.45, animation: 'vr-ring 1.6s ease-out infinite' }} />
        <div data-vr-motion style={{ position: 'absolute', inset: -7, borderRadius: '50%', border: `2px solid ${ACCENT}`, opacity: 0.7, animation: 'vr-ring 1.6s ease-out infinite 0.3s' }} />
      </>)}
      <div style={{ position: 'relative', width: size, height: size, borderRadius: '50%', overflow: 'hidden', background: '#3A3A3D', border: `3px solid ${speaking ? ACCENT : 'rgba(255,255,255,0.18)'}`, transition: 'border-color 0.3s' }}>
        <Image src={avatar.portrait} alt={`${avatar.name}, ${avatarRole(avatar).toLowerCase()}`} fill sizes={`${size}px`} unoptimized={avatar.portrait.endsWith('.svg')}
          style={{ objectFit: 'cover', objectPosition: 'center top' }} priority />
      </div>
    </div>
  )
}

const STYLES = `
  .vr-page { min-height: 100vh; background: ${PAGE_BG}; color: white; font-family: var(--font-body, 'Inter', system-ui, sans-serif); }
  .vr-header { border-bottom: 1px solid rgba(255,255,255,0.08); padding: 0.75rem 1rem; }
  .vr-header-inner { max-width: 1200px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .vr-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: ${ACCENT}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .vr-header-title { font-size: 0.9rem; font-weight: 600; color: rgba(255,255,255,0.85); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .vr-rec { display: flex; align-items: center; gap: 0.45rem; font-size: 12px; font-weight: 600; color: rgba(255,255,255,0.85); white-space: nowrap; }
  .vr-rec-dot { width: 9px; height: 9px; border-radius: 50%; background: #ef4444; animation: vr-pulse 1.4s infinite; }
  .vr-timer { font-variant-numeric: tabular-nums; color: rgba(255,255,255,0.6); }
  .vr-muted { color: rgba(255,255,255,0.62); font-size: 0.85rem; line-height: 1.65; }
  .vr-note { color: #fcd34d; font-size: 0.8rem; line-height: 1.55; }
  .vr-warn-text { color: #fcd34d; font-size: 0.88rem; line-height: 1.65; }
  .vr-btn { display: flex; width: 100%; align-items: center; justify-content: center; gap: 0.6rem; padding: 0.95rem 1.4rem; border-radius: 14px; font-weight: 700; font-size: 1rem; border: none; cursor: pointer; }
  .vr-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .vr-btn:focus-visible, .vr-field select:focus-visible, .vr-consent input:focus-visible, .vr-bg-item:focus-within, .vr-rail-mobile summary:focus-visible { outline: 2px solid ${ACCENT}; outline-offset: 2px; }
  .vr-btn-primary { background: white; color: #2C2C2E; }
  .vr-btn-small { width: auto; padding: 0.55rem 1rem; font-size: 0.85rem; border-radius: 12px; }
  .vr-alert { padding: 0.85rem 1rem; border-radius: 12px; background: rgba(245,158,11,0.1); border: 1px solid rgba(245,158,11,0.3); color: #fcd34d; font-size: 0.85rem; line-height: 1.6; }
  .vr-alert a { display: inline-block; margin-top: 0.4rem; color: white; text-decoration: underline; }

  .vr-setup { max-width: 1200px; margin: 0 auto; padding: 1.5rem 1rem 3rem; display: grid; gap: 1.5rem; }
  .vr-setup-media, .vr-setup-info { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
  .vr-preview { position: relative; aspect-ratio: 4 / 3; border-radius: 18px; overflow: hidden; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.1); display: flex; align-items: center; justify-content: center; }
  .vr-preview-video { width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); background: #0b0f1a; }
  .vr-preview-empty { text-align: center; color: rgba(255,255,255,0.5); display: flex; flex-direction: column; align-items: center; gap: 0.6rem; font-size: 0.85rem; padding: 1rem; }
  .vr-preview-busy { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.45); }
  .vr-meter { position: absolute; left: 12px; right: 12px; bottom: 10px; height: 5px; border-radius: 5px; background: rgba(255,255,255,0.15); overflow: hidden; }
  .vr-meter-fill { display: block; width: 0%; height: 100%; background: ${ACCENT}; transition: width 80ms linear; }
  .vr-devices { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
  .vr-field { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.75rem; color: rgba(255,255,255,0.6); min-width: 0; }
  .vr-field select { width: 100%; padding: 0.6rem 0.7rem; border-radius: 10px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); color: white; font-size: 0.85rem; }
  .vr-field select option { color: #111; }
  .vr-bg { border: none; padding: 0; margin: 0; }
  .vr-bg legend { font-size: 0.75rem; color: rgba(255,255,255,0.6); margin-bottom: 0.5rem; }
  .vr-bg-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  .vr-bg-item { display: flex; flex-direction: column; gap: 0.3rem; cursor: pointer; border-radius: 10px; padding: 4px; border: 2px solid transparent; }
  .vr-bg-item.is-selected { border-color: ${ACCENT}; }
  .vr-bg-thumb { display: block; aspect-ratio: 16 / 10; border-radius: 7px; background-size: cover; background-position: center; border: 1px solid rgba(255,255,255,0.12); }
  .vr-bg-label { font-size: 0.72rem; color: rgba(255,255,255,0.8); text-align: center; }
  .vr-hello { font-size: 1.75rem !important; font-weight: 300 !important; line-height: 1.2; color: white; margin: 0; }
  .vr-avatar-card { display: flex; align-items: center; gap: 0.9rem; padding: 0.9rem 1rem; border-radius: 16px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); }
  .vr-avatar-name { font-weight: 700; font-size: 0.95rem; margin-bottom: 0.15rem; }
  .vr-facts { display: flex; flex-wrap: wrap; gap: 0.5rem; list-style: none; padding: 0; margin: 0; }
  .vr-facts li { font-size: 0.8rem; padding: 0.35rem 0.75rem; border-radius: 999px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); color: rgba(255,255,255,0.8); }
  .vr-checks { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.45rem; }
  .vr-checks li { display: flex; gap: 0.55rem; align-items: center; font-size: 0.85rem; color: rgba(255,255,255,0.6); }
  .vr-checks li svg { width: 18px; height: 18px; flex-shrink: 0; }
  .vr-checks li.is-ok { color: white; }
  .vr-checks li.is-ok svg { color: #34d399; }
  .vr-consent { display: flex; gap: 0.65rem; align-items: flex-start; font-size: 0.8rem; line-height: 1.6; color: rgba(255,255,255,0.75); padding: 0.85rem 1rem; border-radius: 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); cursor: pointer; }
  .vr-consent input { width: 18px; height: 18px; margin-top: 2px; flex-shrink: 0; accent-color: ${ACCENT}; }

  .vr-live { max-width: 1200px; margin: 0 auto; padding: 1.25rem 1rem 2.5rem; display: grid; gap: 1.25rem; }
  .vr-live-main { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
  .vr-stage { position: relative; aspect-ratio: 16 / 10; border-radius: 22px; background: radial-gradient(circle at 50% 40%, rgba(255,255,255,0.08), rgba(0,0,0,0.25)); border: 1px solid rgba(255,255,255,0.1); display: flex; align-items: center; justify-content: center; transition: border-color 0.3s; }
  .vr-stage.is-speaking { border-color: color-mix(in srgb, ${ACCENT} 60%, transparent); }
  .vr-chip { position: absolute; top: 12px; left: 12px; font-size: 12px; font-weight: 700; color: white; background: rgba(0,0,0,0.5); padding: 4px 10px; border-radius: 999px; }
  .vr-chip-small { top: 8px; left: 8px; font-size: 11px; padding: 2px 8px; }
  .vr-pip { position: absolute; right: 12px; bottom: 12px; width: 32%; max-width: 260px; aspect-ratio: 4 / 3; border-radius: 14px; overflow: hidden; background: #0b0f1a; border: 2px solid rgba(255,255,255,0.15); display: flex; align-items: center; justify-content: center; transition: border-color 0.2s; }
  .vr-pip.is-speaking { border-color: #34d399; }
  .vr-status { display: flex; align-items: center; justify-content: center; gap: 0.5rem; font-size: 0.85rem; font-weight: 600; color: rgba(255,255,255,0.85); }
  .vr-status-dot { width: 8px; height: 8px; border-radius: 50%; background: ${ACCENT}; animation: vr-pulse 1.2s infinite; }
  .vr-status-dot.is-listening { background: #34d399; }
  .vr-status-dot.is-typing { background: #f59e0b; }
  .vr-caption { border-radius: 18px; padding: 1.1rem 1.3rem; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); }
  .vr-caption-meta { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${ACCENT}; margin-bottom: 0.45rem; }
  .vr-caption-text { font-size: 1.05rem; line-height: 1.65; color: rgba(255,255,255,0.95); }
  .vr-typed { display: flex; flex-direction: column; gap: 0.7rem; padding: 1rem; border-radius: 16px; background: rgba(245,158,11,0.07); border: 1px solid rgba(245,158,11,0.25); }
  .vr-typed textarea { width: 100%; padding: 0.85rem 1rem; border-radius: 12px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.15); color: white; font-size: 0.9rem; line-height: 1.6; resize: vertical; font-family: inherit; box-sizing: border-box; }
  .vr-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.75rem; padding: 0.7rem; border-radius: 16px; background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.08); }
  .vr-control-mic { display: flex; align-items: center; gap: 0.45rem; font-size: 0.8rem; color: rgba(255,255,255,0.8); }
  .vr-meter-inline { position: static; display: inline-block; width: 56px; }
  .vr-field-inline { flex-direction: row; align-items: center; gap: 0.4rem; color: rgba(255,255,255,0.8); }
  .vr-field-inline select { width: auto; padding: 0.45rem 0.6rem; }
  .vr-rail { display: none; }
  .vr-rail-title { font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(255,255,255,0.55); margin-bottom: 0.75rem; }
  .vr-rail-mobile { border-radius: 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); padding: 0.75rem 1rem; }
  .vr-rail-mobile summary { cursor: pointer; font-size: 0.85rem; font-weight: 600; }
  .vr-rail-mobile .vr-steps { margin-top: 0.75rem; }
  .vr-steps { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.35rem; }
  .vr-step { display: flex; gap: 0.6rem; align-items: flex-start; padding: 0.5rem 0.55rem; border-radius: 10px; font-size: 0.8rem; color: rgba(255,255,255,0.5); }
  .vr-step.is-current { background: rgba(255,255,255,0.07); color: white; }
  .vr-step.is-done { color: rgba(255,255,255,0.72); }
  .vr-step-mark { width: 22px; height: 22px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; border: 1px solid rgba(255,255,255,0.25); }
  .vr-step-mark svg { width: 13px; height: 13px; }
  .vr-step.is-done .vr-step-mark { background: rgba(52,211,153,0.15); border-color: rgba(52,211,153,0.5); color: #34d399; }
  .vr-step.is-current .vr-step-mark { background: ${ACCENT}; border-color: ${ACCENT}; color: white; }
  .vr-step-text { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; }
  .vr-step-cat { font-weight: 600; }
  .vr-step-label { font-size: 0.75rem; opacity: 0.8; overflow-wrap: anywhere; }

  .vr-end { max-width: 480px; margin: 0 auto; padding: 4rem 1rem; text-align: center; }
  .vr-end-title { font-size: 1.6rem !important; font-weight: 300 !important; margin: 0 0 0.75rem; color: white; }
  .vr-end-icon { width: 80px; height: 80px; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 2rem; }
  .vr-end-icon svg { width: 36px; height: 36px; }
  .vr-end-icon.is-ok { background: rgba(52,211,153,0.12); border: 2px solid rgba(52,211,153,0.35); color: #34d399; }
  .vr-end-icon.is-warn { background: rgba(245,158,11,0.12); border: 2px solid rgba(245,158,11,0.35); color: #fcd34d; }

  @media (min-width: 900px) {
    .vr-setup { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); align-items: start; padding-top: 2.5rem; gap: 2.5rem; }
    .vr-bg-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  }
  @media (min-width: 1024px) {
    .vr-live { grid-template-columns: minmax(0, 1fr) 280px; align-items: start; }
    .vr-rail { display: block; position: sticky; top: 1rem; border-radius: 18px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); padding: 1rem; }
    .vr-rail-mobile { display: none; }
  }
  @media (max-width: 599px) {
    .vr-stage { aspect-ratio: 4 / 5; }
    .vr-pip { width: 38%; }
    .vr-hello { font-size: 1.45rem !important; }
  }
  @keyframes vr-ring { 0%{transform:scale(1);opacity:.6} 100%{transform:scale(1.45);opacity:0} }
  @keyframes vr-pulse { 0%,100%{opacity:1} 50%{opacity:.35} }
  @keyframes vr-spin { from{transform:rotate(0)} to{transform:rotate(360deg)} }
  @media (prefers-reduced-motion: reduce) { [data-vr-motion] { animation: none !important } }
`
