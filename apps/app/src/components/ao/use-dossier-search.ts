import { useEffect, useRef, useState } from 'react'
import type { ClientDossierResponse } from '@/lib/ao/client-dossier/rules'

// Recherche payante du dossier d'un client d'AO (ADR 0089) : le dossier enregistré est relu à l'ouverture (GET, sans frais) ;
// sans dossier, la recherche (POST) part seule si le serveur le permet (`auto`).

/** Recherche déjà en cours (autre onglet, collègue, connexion coupée) : dossier relu toutes les 5 s. */
const POLL_MS = 5_000
/** Le serveur s'arrête avant cinq minutes ; une recherche lancée ailleurs est suivie un peu plus longtemps. */
const POLL_TRIES = 66
const OFFLINE = 'Connexion interrompue : réessayez.'

const hasResult = (res: ClientDossierResponse) => !!res.dossier || !!res.noClient

export function useDossierSearch(url: string) {
  const [answer, setAnswer] = useState<ClientDossierResponse>({})
  const [phase, setPhase] = useState<'reading' | 'searching' | 'idle'>('reading')
  // Page quittée : les réponses encore en route sont ignorées (le serveur finit et enregistre la recherche).
  const left = useRef(false)

  /** null : pas de réponse lisible (connexion coupée, délai d'un serveur intermédiaire). */
  async function ask(init?: RequestInit, query = ''): Promise<ClientDossierResponse | null> {
    try {
      const res = await fetch(url + query, { ...init, cache: 'no-store' })
      return (await res.json()) as ClientDossierResponse
    } catch {
      return null
    }
  }

  async function search(refresh: boolean) {
    setPhase('searching')
    const sent = await ask({ method: 'POST' }, refresh ? '?refaire=1' : '')
    if (sent) return settle(sent)
    // Coupée en route : le serveur termine la recherche. On la suit si elle est en cours, sans en payer une seconde.
    const read = await ask()
    return settle(read?.running ? read : { ...read, auto: false, error: OFFLINE })
  }

  /** Affiche la réponse ; recherche en cours : attend sa fin en relisant (sans en lancer une seconde, payante). */
  async function settle(first: ClientDossierResponse) {
    let res = first
    for (let i = 0; res.running && i < POLL_TRIES && !left.current; i++) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      res = await ask() ?? res
    }
    if (left.current) return
    const stuck = res.running ? 'Une recherche est déjà en cours pour cette offre : rechargez la page dans un instant.' : undefined
    const failed = first.running && !hasResult(res) && !res.denied ? 'La recherche en cours n’a pas abouti : réessayez.' : undefined
    // Résultat précédent gardé à l'écran si une nouvelle recherche échoue.
    setAnswer(prev => ({ ...(hasResult(res) ? {} : prev), ...res, error: res.error ?? stuck ?? failed }))
    setPhase('idle')
  }

  // Lues par une ref : l'effet d'ouverture ne part qu'une fois par offre.
  const latest = useRef({ ask, search, settle })
  useEffect(() => { latest.current = { ask, search, settle } })

  useEffect(() => {
    left.current = false
    let gone = false
    void latest.current.ask().then(read => {
      if (gone) return
      const res: ClientDossierResponse = read ?? { error: OFFLINE }
      setAnswer(res)
      if (res.auto) void latest.current.search(false)
      else if (res.running) {
        setPhase('searching')
        void latest.current.settle(res)
      } else setPhase('idle')
    })
    return () => { gone = true; left.current = true }
  }, [])

  return { answer, phase, search }
}
