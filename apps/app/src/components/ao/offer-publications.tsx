'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import type { AoDashboardActions, PublicationDraft, PublicationMode, PublicationPreview } from '@/lib/ao/dashboard-types'
import { DRAFTS_STORAGE_KEY, parseDrafts, serializeDrafts } from '@/lib/ao/draft-storage'
import { splitSkills } from '@/lib/ao/publication-social'
import { readRubrics, withAoTerms, writeRubrics, type OfferRubrics, type TermKey } from '@/lib/ao/offer-rubrics'
import { withContextOpening } from '@/lib/ao/recruiter-opening'

// Préparation et publication d'une offre AO, tenues par la section AO (AoPublicationsProvider, dans le layout de la
// section : liste et pages des offres) et non par la page de l'offre : elles durent (rédaction par l'IA : une trentaine
// de secondes ; publication avec diffusion et sourcing : une minute ou plus) et continuent si l'on passe à l'offre
// suivante ou revient à la liste. La ligne affiche alors « Modifications en cours », et la page de l'offre rouverte
// retrouve l'opération, le brouillon ou son résultat. Page rechargée ou section quittée : le brouillon est gardé dans
// l'onglet (draft-storage.ts), pas l'opération en cours, que le serveur termine quand même (offre publiée visible au
// retour ; version dont la rédaction n'était pas finie à préparer de nouveau).

export type PublicationWork = 'preparing' | 'publishing'

export interface OfferPublication {
  /** Opération en cours sur le serveur, null sinon. */
  running: PublicationWork | null
  /** Version préparée (ou en préparation) : anonymisée, ou telle que reçue (« Publier sans anonymiser »). */
  mode: PublicationMode
  preview: PublicationPreview | null
  draft: PublicationDraft | null
  /** Compétences telles que saisies (séparées par des virgules), découpées à la publication. */
  skillsText: string
  /**
   * Rubriques 2 à 5 telles que saisies à l'étape « Rédiger » (ADR 0083) : lues une fois dans la version préparée, puis
   * réécrites dans sa description à chaque modification (offer-rubrics.ts).
   */
  rubrics: OfferRubrics | null
  error: string
  /** Offre publique créée par la publication. */
  jobId: string | null
}

export const IDLE_PUBLICATION: OfferPublication = { running: null, mode: 'anonymized', preview: null, draft: null, skillsText: '', rubrics: null, error: '', jobId: null }

/** Fin d'une opération : un message prévient si la page de l'offre n'est plus affichée. */
export interface PublicationOutcome {
  id: string
  title: string
  work: PublicationWork
  mode: PublicationMode
  error: string
}

function useOfferPublications(
  actions: Pick<AoDashboardActions, 'previewPublication' | 'publish'>,
  onSettled: (outcome: PublicationOutcome) => void,
) {
  const [byOffer, setByOffer] = useState<Record<string, OfferPublication>>({})
  // Brouillons gardés dans l'onglet, relus une fois après le premier affichage (le serveur ne les connaît pas) ; rien
  // n'est écrit avant, pour ne pas les effacer. Stockage bloqué (navigation privée) : perdus au rechargement, comme avant.
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      let saved: ReturnType<typeof parseDrafts> = {}
      try {
        saved = parseDrafts(sessionStorage.getItem(DRAFTS_STORAGE_KEY), Date.now())
      } catch (err) {
        console.warn('AO: brouillons de l’onglet illisibles', err instanceof Error ? err.name : err)
      }
      setByOffer(all => ({ ...Object.fromEntries(Object.entries(saved).map(([id, s]) => [id, { ...IDLE_PUBLICATION, ...s }])), ...all }))
      setRestored(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (!restored) return
    try {
      const text = serializeDrafts(byOffer, Date.now())
      if (text) sessionStorage.setItem(DRAFTS_STORAGE_KEY, text)
      else sessionStorage.removeItem(DRAFTS_STORAGE_KEY)
    } catch (err) {
      console.warn('AO: brouillons non gardés dans l’onglet', err instanceof Error ? err.name : err)
    }
  }, [byOffer, restored])
  const update = (id: string, patch: Partial<OfferPublication>) =>
    setByOffer(all => ({ ...all, [id]: { ...(all[id] ?? IDLE_PUBLICATION), ...patch } }))
  // Préparation abandonnée (« Arrêter ») : une Server Action ne s'interrompt pas, sa réponse arrive quand même et
  // est ignorée grâce à ce numéro de lancement.
  const preparations = useRef<Record<string, number>>({})

  /**
   * `aoTerms` : démarrage, durée, type de mission et expérience de l'AO, pour compléter « Objet et modalités ».
   * `recruiter` : organisation qui publie, en ouverture du contexte de la version anonymisée (withContextOpening).
   */
  async function prepare(id: string, title: string, mode: PublicationMode, { aoTerms = {}, recruiter = '' }: { aoTerms?: Partial<Record<TermKey, string>>; recruiter?: string } = {}) {
    const run = (preparations.current[id] ?? 0) + 1
    preparations.current[id] = run
    update(id, { running: 'preparing', mode, error: '' })
    let error = ''
    let preview: PublicationPreview | undefined
    try {
      const res = await actions.previewPublication(id, mode)
      if (res.preview) preview = res.preview
      else error = res.error ?? 'Aperçu impossible.'
    } catch (err) {
      console.error('AO: préparation de la publication interrompue', err instanceof Error ? err.message : String(err))
      error = 'Préparation interrompue (connexion perdue) : réessayez.'
    }
    if (preparations.current[id] !== run) return
    // Version reçue rangée dans les rubriques, et sa description réécrite d'après elles : ce qui est relu est ce qui part.
    const read = preview ? withAoTerms(readRubrics(preview.draft.description), aoTerms) : null
    // « Altrion recrute pour un grand groupe bancaire… » (demande de David) : version anonymisée seulement ; celle telle
    // que reçue garde le texte du client.
    const rubrics = read && mode === 'anonymized' ? { ...read, context: withContextOpening(read.context, recruiter) } : read
    update(id, {
      running: null, error,
      ...(preview && rubrics && {
        preview, rubrics, skillsText: preview.draft.skills.join(', '),
        draft: { ...preview.draft, description: writeRubrics(rubrics) },
      }),
    })
    onSettled({ id, title, work: 'preparing', mode, error })
  }

  /** Abandonne la préparation en cours : la rédaction déjà demandée se termine sur le serveur, sa version est ignorée. */
  function stopPreparing(id: string) {
    preparations.current[id] = (preparations.current[id] ?? 0) + 1
    update(id, { running: null, error: '' })
  }

  async function publish(id: string, title: string, draft: PublicationDraft, skillsText: string) {
    update(id, { running: 'publishing', error: '' })
    const skills = splitSkills(skillsText)
    let error = ''
    // Offre publiée avec un point à signaler (critères de matching non enregistrés) : affiché, sans être un échec.
    let notice = ''
    try {
      const res = await actions.publish(id, { ...draft, skills })
      if (res.jobId) {
        update(id, { jobId: res.jobId, preview: null, draft: null, rubrics: null })
        notice = res.notice ?? ''
      } else error = res.error ?? 'Publication impossible.'
    } catch (err) {
      console.error('AO: publication interrompue', err instanceof Error ? err.message : String(err))
      // La requête a pu aboutir sur le serveur : l'offre est peut-être publiée.
      error = 'Publication interrompue (connexion perdue) : rechargez la page pour voir si l\'offre a été publiée.'
    }
    update(id, { running: null, error: error || notice })
    onSettled({ id, title, work: 'publishing', mode: draft.anonymized ? 'anonymized' : 'raw', error })
  }

  return {
    of: (id: string): OfferPublication => byOffer[id] ?? IDLE_PUBLICATION,
    /** Les brouillons gardés dans l'onglet ont été relus. */
    restored,
    prepare,
    stopPreparing,
    publish,
    /** Modification du brouillon pendant la relecture. */
    edit: (id: string, patch: Pick<Partial<OfferPublication>, 'draft' | 'skillsText' | 'rubrics'>) => update(id, patch),
    cancel: (id: string) => update(id, { preview: null, draft: null, rubrics: null, error: '' }),
  }
}

const WORK_DETAIL: Record<PublicationWork, string> = {
  preparing: 'Préparation de la version à publier en cours',
  publishing: 'Publication en cours : création de l’offre, diffusion et recherche de candidats',
}

/** Statut affiché tant qu'une préparation ou une publication tourne (tableau et panneau). */
export function WorkBadge({ work }: { work: PublicationWork }) {
  return (
    <span title={WORK_DETAIL[work]} className="inline-flex items-center gap-1.5 whitespace-normal leading-tight text-xs font-medium px-2 py-1 rounded-md"
      style={{ color: '#1d4ed8', background: 'var(--admin-panel-raised)' }}>
      <Loader2 size={12} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
      Modifications en cours
    </span>
  )
}

type Notice = { tone: 'ok' | 'error'; text: string }

interface AoPublicationsValue extends ReturnType<typeof useOfferPublications> {
  /** Fin d'une opération sur une offre dont la page n'est pas affichée (gardée jusqu'à sa fermeture). */
  notice: Notice | null
  clearNotice(): void
  /** Offre affichée sur sa page : la fin de ses opérations s'y lit directement, sans message en plus. */
  setOpenOffer(id: string | null): void
}

const AoPublicationsContext = createContext<AoPublicationsValue | null>(null)

export function useAoPublications(): AoPublicationsValue {
  const value = useContext(AoPublicationsContext)
  if (!value) throw new Error('useAoPublications : AoPublicationsProvider absent du layout de la section AO.')
  return value
}

/**
 * Préparations et publications des offres de la section AO, gardées d'une page à l'autre de la section (liste, offre
 * précédente ou suivante). Les actions viennent de l'espace (admin ou recruteur) et vérifient elles-mêmes l'appelant.
 */
export function AoPublicationsProvider({ actions, children }: {
  actions: Pick<AoDashboardActions, 'previewPublication' | 'publish'>
  children: ReactNode
}) {
  const [notice, setNotice] = useState<Notice | null>(null)
  const openOffer = useRef<string | null>(null)
  const publications = useOfferPublications(actions, ({ id, title, work, mode, error }) => {
    if (openOffer.current === id) return
    if (error) return setNotice({ tone: 'error', text: `« ${title} » : ${error}` })
    const version = mode === 'raw' ? 'Version non anonymisée' : 'Version anonymisée'
    setNotice({
      tone: 'ok',
      text: work === 'preparing' ? `${version} de « ${title} » prête : ouvrez l'offre pour la relire et la publier.` : `Offre « ${title} » publiée.`,
    })
  })
  const clearNotice = useCallback(() => setNotice(null), [])
  const setOpenOffer = useCallback((id: string | null) => { openOffer.current = id }, [])
  const value: AoPublicationsValue = { ...publications, notice, clearNotice, setOpenOffer }
  return <AoPublicationsContext.Provider value={value}>{children}</AoPublicationsContext.Provider>
}
