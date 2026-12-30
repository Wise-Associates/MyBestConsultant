// Avatars de l'entretien vocal (/interview/<id>/v2, ADR 0075) : le recruteur choisit à la création de l'entretien qui
// pose les questions. Chaque avatar a son portrait et sa voix Google (gamme Chirp 3 HD, la plus naturelle) ; Alex,
// l'avatar d'origine, garde sa photo et la voix réglée par GOOGLE_TTS_VOICE. Liste fermée : le nom de la voix vient
// toujours d'ici, jamais d'une demande. Voix ElevenLabs, essayée avant celle de Google : une par avatar, dans
// ELEVENLABS_VOICES (elevenlabs-voice.ts, ADR 0094). Règles pures, testées dans interview-avatars.test.ts.

import { DEFAULT_GOOGLE_VOICE } from '@/lib/interview-voice-rules'

export const AVATAR_IDS = ['alex', 'claire', 'thomas', 'lea', 'nadia'] as const
export type AvatarId = (typeof AVATAR_IDS)[number]
export type AvatarGender = 'male' | 'female'

export interface InterviewAvatar {
  id: AvatarId
  name: string
  /** Image servie depuis /public. */
  portrait: string
  /** Voix Google ; null pour Alex, dont la voix est réglée par GOOGLE_TTS_VOICE. */
  googleVoice: string | null
  gender: AvatarGender
  /** Description courte de la voix, montrée au recruteur (deux lignes au plus dans une tuile de 140 px). */
  description: string
}

export const DEFAULT_AVATAR_ID: AvatarId = 'alex'

const AVATARS: Record<AvatarId, InterviewAvatar> = {
  alex: { id: 'alex', name: 'Alex', portrait: '/alex-recruiter.png', googleVoice: null, gender: 'male', description: 'Voix masculine posée' },
  claire: { id: 'claire', name: 'Claire', portrait: '/interview-avatars/claire.svg', googleVoice: 'fr-FR-Chirp3-HD-Aoede', gender: 'female', description: 'Voix féminine chaleureuse' },
  thomas: { id: 'thomas', name: 'Thomas', portrait: '/interview-avatars/thomas.svg', googleVoice: 'fr-FR-Chirp3-HD-Orus', gender: 'male', description: 'Voix masculine grave' },
  lea: { id: 'lea', name: 'Léa', portrait: '/interview-avatars/lea.svg', googleVoice: 'fr-FR-Chirp3-HD-Kore', gender: 'female', description: 'Voix féminine dynamique' },
  nadia: { id: 'nadia', name: 'Nadia', portrait: '/interview-avatars/nadia.svg', googleVoice: 'fr-FR-Chirp3-HD-Leda', gender: 'female', description: 'Voix féminine douce' },
}

export const INTERVIEW_AVATARS: readonly InterviewAvatar[] = AVATAR_IDS.map(id => AVATARS[id])

export function isAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && (AVATAR_IDS as readonly string[]).includes(value)
}

/**
 * Avatar enregistré sur l'entretien ; Alex pour un identifiant vide ou inconnu (entretien créé avant les avatars, ou
 * attribut absent du projet Appwrite) : une invitation déjà envoyée garde Alex.
 */
export function resolveAvatar(id: unknown): InterviewAvatar {
  return AVATARS[isAvatarId(id) ? id : DEFAULT_AVATAR_ID]
}

/**
 * Avatar dont la route de la voix lit une phrase : celui de l'entretien, sauf si la salle est passée à Alex parce que la
 * voix de l'avatar n'a pas pu être préparée avant « Commencer ». La demande ne peut que redescendre vers Alex, jamais
 * choisir une autre voix.
 */
export function speechAvatar(storedAvatarId: unknown, requested: 'alex' | undefined): InterviewAvatar {
  return requested === 'alex' ? AVATARS.alex : resolveAvatar(storedAvatarId)
}

/** Voix Google de l'avatar : la sienne, ou pour Alex celle réglée (GOOGLE_TTS_VOICE), sinon la voix par défaut. */
export function avatarGoogleVoice(avatar: InterviewAvatar, env: Record<string, string | undefined>): string {
  return avatar.googleVoice ?? (env.GOOGLE_TTS_VOICE?.trim() || DEFAULT_GOOGLE_VOICE)
}

/** Voix d'OpenAI (tts-1) qui prend le relais de Google, du même genre que l'avatar : « onyx » comme avant, « nova ». */
export function openAiVoiceFor(gender: AvatarGender): 'onyx' | 'nova' {
  return gender === 'female' ? 'nova' : 'onyx'
}

/** « Recruteur IA » / « Recruteuse IA ». */
export function avatarRole(avatar: Pick<InterviewAvatar, 'gender'>): string {
  return avatar.gender === 'female' ? 'Recruteuse IA' : 'Recruteur IA'
}

/** Phrase d'exemple que le recruteur écoute avant de choisir un avatar (« Écouter »). Toujours la même pour un avatar. */
export function avatarSampleLine(avatar: Pick<InterviewAvatar, 'name' | 'gender'>): string {
  const recruiter = avatar.gender === 'female' ? 'votre recruteuse' : 'votre recruteur'
  return `Bonjour, je suis ${avatar.name}, ${recruiter} pour ce poste. Je vais vous poser quelques questions : répondez simplement à voix haute.`
}
