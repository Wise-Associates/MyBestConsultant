'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { CvTemplateManager } from '@/components/cv-export/cv-template-manager'
import { deleteRecruiterCvTemplate, getRecruiterCvTemplateState, saveRecruiterCvTemplate } from '@/app/recruiter/cvtheque/actions'

// « Modèle CV » du menu de l'organisation (bas du menu du recruteur et rubrique « Compte » des écrans étroits ; demande
// du 2026-12-10 — avant : en-tête puis bloc d'import du vivier) : la même fenêtre que la CV Thèque (CvTemplateManager).
// Son état est lu à l'ouverture d'un menu (une lecture par ouverture, pas à chaque page) et relu après un dépôt ou un
// retrait : la fenêtre n'appartient à aucune page que le serveur rafraîchirait.

type TemplateState = Exclude<Awaited<ReturnType<typeof getRecruiterCvTemplateState>>, { error: string }>

export interface CvTemplateMenu {
  /** Ouverture d'un menu : lit l'état s'il ne l'est pas encore, pour que la fenêtre s'ouvre sans attendre. */
  prefetch: () => void
  /** Clic sur « Modèle CV » : ouvre la fenêtre une fois l'état lu ; false si la lecture a échoué (message dans `error`). */
  open: () => Promise<boolean>
  loading: boolean
  error: string
}

export function useCvTemplateMenu(): { menu: CvTemplateMenu; dialog: ReactNode } {
  const [state, setState] = useState<TemplateState | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // Une seule lecture à la fois : l'ouverture du menu et le clic peuvent la demander presque ensemble.
  const inflight = useRef<Promise<TemplateState | null> | null>(null)

  const load = useCallback((): Promise<TemplateState | null> => {
    inflight.current ??= (async () => {
      setLoading(true)
      setError('')
      try {
        const res = await getRecruiterCvTemplateState()
        if ('error' in res) {
          setError(res.error)
          return null
        }
        setState(res)
        return res
      } catch (err) {
        console.error('[cv-export] état du modèle CV non lu', err instanceof Error ? err.message : String(err))
        setError('Modèle CV illisible : connexion interrompue, réessayez.')
        return null
      } finally {
        setLoading(false)
        inflight.current = null
      }
    })()
    return inflight.current
  }, [])

  const menu: CvTemplateMenu = {
    prefetch: () => { if (!state) void load() },
    open: async () => {
      // État déjà lu : la fenêtre s'ouvre tout de suite et il est relu derrière (un collègue a pu changer le modèle).
      if (state) {
        setIsOpen(true)
        void load()
        return true
      }
      const loaded = await load()
      if (loaded) setIsOpen(true)
      return loaded !== null
    },
    loading,
    error,
  }

  const dialog = state && (
    <CvTemplateManager kind="organisation" template={state.template} storage={state.storage} uploadDenied={state.uploadDenied}
      open={isOpen} onOpenChange={setIsOpen}
      save={async formData => {
        const res = await saveRecruiterCvTemplate(formData)
        if (!res.error) await load()
        return res
      }}
      remove={async () => {
        const res = await deleteRecruiterCvTemplate()
        if (!res.error) await load()
        return res
      }} />
  )

  return { menu, dialog }
}
