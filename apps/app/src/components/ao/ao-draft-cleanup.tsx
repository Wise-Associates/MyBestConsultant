'use client'

import { useEffect } from 'react'
import { DRAFTS_STORAGE_KEY } from '@/lib/ao/draft-storage'

/**
 * Déconnexion, depuis n'importe quelle page de l'espace : les versions à publier gardées dans l'onglet (draft-storage.ts)
 * nomment des clients et des personnes, elles ne restent pas après le compte. Monté par les layouts admin et recruteur.
 */
export function AoDraftCleanup() {
  useEffect(() => {
    const onSubmit = (e: SubmitEvent) => {
      if (!(e.target instanceof HTMLFormElement) || new URL(e.target.action).pathname !== '/api/auth/logout') return
      try {
        sessionStorage.removeItem(DRAFTS_STORAGE_KEY)
      } catch {
        // Stockage bloqué : rien n'y a été écrit (offer-publications.tsx).
      }
    }
    document.addEventListener('submit', onSubmit)
    return () => document.removeEventListener('submit', onSubmit)
  }, [])
  return null
}
