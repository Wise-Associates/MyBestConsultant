'use client'

// Configuration d'un entretien IA : candidat, poste, CV, nombre de questions, format et avatar (ADR 0075). Écran de
// /recruiter/interviews/new, repris tel quel par la fenêtre « Entretien IA » du pipeline (demande du 2026-11-21, ADR 0054).

import { useEffect, useRef, useState } from 'react'
import { Loader2, Square, Volume2 } from 'lucide-react'
import { INTERVIEW_AVATARS, avatarRole, type AvatarId } from '@/lib/interview-avatars'

export interface InterviewConfig {
  candidateName: string
  candidateEmail: string
  jobTitle: string
  jobDescription: string
  /** Compétences séparées par des virgules. */
  jobSkills: string
  cvSummary: string
  questionCount: number
}

export type InterviewMediaMode = 'audio' | 'video'

/** Compétences de la configuration, une par élément. */
export const skillsOf = (config: Pick<InterviewConfig, 'jobSkills'>) => config.jobSkills.split(',').map(s => s.trim()).filter(Boolean)

const inputStyle = {
  background: 'rgba(11,29,81,0.03)', border: '1.5px solid var(--color-border)',
  color: 'var(--color-text)',
} as const

const labelClass = 'text-xs font-semibold uppercase tracking-widest mb-2 block'

export function InterviewConfigForm({ value, onChange, mediaMode, onMediaModeChange, avatarId, onAvatarChange, readOnly = [] }: {
  value: InterviewConfig
  onChange: (key: keyof InterviewConfig, next: string | number) => void
  /** Format de l'entretien ; absent : pas de choix (pipeline, toujours en vidéo). */
  mediaMode?: InterviewMediaMode
  onMediaModeChange?: (mode: InterviewMediaMode) => void
  /** Avatar qui mène l'entretien vocal ; absent : pas de choix (Alex). */
  avatarId?: AvatarId
  onAvatarChange?: (id: AvatarId) => void
  /** Champs affichés sans modification possible : dans le pipeline, le candidat et le poste viennent de la candidature. */
  readOnly?: readonly ('candidateName' | 'candidateEmail' | 'jobTitle')[]
}) {
  return (
    <div className="space-y-5 p-6 rounded-3xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: '0 10px 30px -10px rgba(11,29,81,0.14)' }}>
      {[
        { label: 'Nom du candidat', key: 'candidateName' as const, placeholder: 'Jean Dupont' },
        { label: 'Email du candidat', key: 'candidateEmail' as const, placeholder: 'jean@exemple.fr' },
        { label: 'Titre du poste', key: 'jobTitle' as const, placeholder: 'Développeur React Senior' },
      ].map(({ label, key, placeholder }) => (
        <div key={key}>
          <label htmlFor={`interview-${key}`} className={labelClass} style={{ color: 'var(--color-text-muted)' }}>{label}</label>
          <input id={`interview-${key}`} value={value[key]} onChange={e => onChange(key, e.target.value)} placeholder={placeholder}
            readOnly={readOnly.includes(key)}
            className="w-full px-4 py-3 rounded-xl text-sm focus:outline-none read-only:opacity-70 read-only:cursor-default"
            style={inputStyle} />
        </div>
      ))}

      <div>
        <label htmlFor="interview-jobSkills" className={labelClass} style={{ color: 'var(--color-text-muted)' }}>Compétences requises</label>
        <input id="interview-jobSkills" value={value.jobSkills} onChange={e => onChange('jobSkills', e.target.value)} placeholder="React, TypeScript, Node.js, AWS (séparées par virgules)"
          className="w-full px-4 py-3 rounded-xl text-sm focus:outline-none"
          style={inputStyle} />
      </div>

      <div>
        <label htmlFor="interview-jobDescription" className={labelClass} style={{ color: 'var(--color-text-muted)' }}>Description du poste</label>
        <textarea id="interview-jobDescription" value={value.jobDescription} onChange={e => onChange('jobDescription', e.target.value)}
          placeholder="Description du rôle, responsabilités, contexte…" rows={3}
          className="w-full px-4 py-3 rounded-xl text-sm focus:outline-none resize-none"
          style={inputStyle} />
      </div>

      <div>
        <label htmlFor="interview-cvSummary" className={labelClass} style={{ color: 'var(--color-text-muted)' }}>Résumé du CV (optionnel)</label>
        <textarea id="interview-cvSummary" value={value.cvSummary} onChange={e => onChange('cvSummary', e.target.value)}
          placeholder="Parcours, expériences clés, formations…" rows={3}
          className="w-full px-4 py-3 rounded-xl text-sm focus:outline-none resize-none"
          style={inputStyle} />
      </div>

      <div>
        <label htmlFor="interview-questionCount" className={labelClass} style={{ color: 'var(--color-text-muted)' }}>
          Nombre de questions : <span style={{ color: 'var(--color-text)' }}>{value.questionCount}</span>
          <span className="normal-case tracking-normal font-normal"> (questions par défaut comprises)</span>
        </label>
        <input id="interview-questionCount" type="range" min={4} max={15} value={value.questionCount} onChange={e => onChange('questionCount', Number(e.target.value))}
          className="w-full accent-violet-600" />
      </div>

      {mediaMode && onMediaModeChange && <div>
        <span className={labelClass} style={{ color: 'var(--color-text-muted)' }}>Format de l&apos;entretien</span>
        <div className="flex gap-2" role="group" aria-label="Format de l'entretien">
          {([
            { key: 'audio' as const, label: 'Audio', desc: 'Voix uniquement' },
            { key: 'video' as const, label: 'Vidéo', desc: 'Caméra activée' },
          ]).map(opt => (
            <button key={opt.key} type="button" onClick={() => onMediaModeChange(opt.key)} aria-pressed={mediaMode === opt.key}
              className="flex-1 px-4 py-3 rounded-xl text-left transition-all"
              style={mediaMode === opt.key
                ? { background: 'rgba(124,58,237,0.12)', border: '1.5px solid #7c3aed' }
                : { background: 'rgba(11,29,81,0.03)', border: '1.5px solid var(--color-border)' }}>
              <span className="block text-sm font-semibold" style={{ color: mediaMode === opt.key ? '#7c3aed' : 'var(--color-text)' }}>{opt.label}</span>
              <span className="block text-xs mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{opt.desc}</span>
            </button>
          ))}
        </div>
      </div>}

      {avatarId && onAvatarChange && <AvatarPicker value={avatarId} onChange={onAvatarChange} />}
    </div>
  )
}

/**
 * Choix de l'avatar (ADR 0075) : portrait, prénom, voix, et « Écouter » qui lit sa phrase d'exemple par la route des
 * recruteurs (quota des voix de l'organisation ; un seul exemple joué à la fois).
 */
function AvatarPicker({ value, onChange }: { value: AvatarId; onChange: (id: AvatarId) => void }) {
  const [playing, setPlaying] = useState<{ id: AvatarId; state: 'loading' | 'playing' } | null>(null)
  const [error, setError] = useState('')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const requestRef = useRef(0)

  function stop() {
    requestRef.current++
    audioRef.current?.pause()
    if (audioRef.current?.src) URL.revokeObjectURL(audioRef.current.src)
    audioRef.current = null
    setPlaying(null)
  }

  // Fenêtre fermée ou page quittée pendant l'écoute : plus de son.
  useEffect(() => () => {
    requestRef.current++
    audioRef.current?.pause()
  }, [])

  async function listen(id: AvatarId) {
    if (playing?.id === id) { stop(); return }
    stop()
    setError('')
    const request = ++requestRef.current
    setPlaying({ id, state: 'loading' })
    try {
      const res = await fetch(`/api/recruiter/interview-avatars/${id}/sample`)
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: unknown } | null
        throw new Error(typeof body?.error === 'string' ? body.error : 'Voix indisponible pour le moment')
      }
      const url = URL.createObjectURL(await res.blob())
      if (request !== requestRef.current) { URL.revokeObjectURL(url); return }
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onended = () => { if (request === requestRef.current) stop() }
      await audio.play()
      setPlaying({ id, state: 'playing' })
    } catch (err) {
      if (request !== requestRef.current) return
      console.error('Exemple de voix impossible :', err)
      setError(err instanceof Error ? err.message : 'Voix indisponible pour le moment')
      stop()
    }
  }

  return (
    <fieldset>
      <legend className={labelClass} style={{ color: 'var(--color-text-muted)' }}>Avatar de l&apos;entretien</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Avatar de l'entretien">
        {INTERVIEW_AVATARS.map(avatar => {
          const selected = avatar.id === value
          const state = playing?.id === avatar.id ? playing.state : null
          return (
            <div key={avatar.id} className="relative flex items-center gap-3 rounded-xl p-3 transition-colors"
              style={selected
                ? { background: 'color-mix(in srgb, var(--color-primary) 8%, transparent)', border: '1.5px solid var(--color-primary)' }
                : { background: 'rgba(11,29,81,0.03)', border: '1.5px solid var(--color-border)' }}>
              <input type="radio" name="interview-avatar" id={`interview-avatar-${avatar.id}`} value={avatar.id} checked={selected}
                onChange={() => onChange(avatar.id)} className="sr-only peer" />
              {/* eslint-disable-next-line @next/next/no-img-element -- petites images fixes de /public, SVG compris */}
              <img src={avatar.portrait} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-full object-cover" style={{ objectPosition: 'center top' }} />
              <label htmlFor={`interview-avatar-${avatar.id}`} className="min-w-0 flex-1 cursor-pointer after:absolute after:inset-0 after:rounded-xl peer-focus-visible:after:outline peer-focus-visible:after:outline-2 peer-focus-visible:after:outline-offset-2"
                style={{ outlineColor: 'var(--color-primary)' }}>
                <span className="block text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{avatar.name} · {avatarRole(avatar)}</span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{avatar.description}</span>
              </label>
              <button type="button" onClick={() => listen(avatar.id)} aria-label={state ? `Arrêter l’écoute de ${avatar.name}` : `Écouter la voix de ${avatar.name}`}
                className="relative z-10 flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                {state === 'loading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  : state === 'playing' ? <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                <span className="hidden sm:inline">{state ? 'Arrêter' : 'Écouter'}</span>
              </button>
            </div>
          )
        })}
      </div>
      {error && <p role="alert" className="mt-2 text-xs" style={{ color: '#b45309' }}>{error}</p>}
    </fieldset>
  )
}
