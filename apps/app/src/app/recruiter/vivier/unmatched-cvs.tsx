'use client'

import { useRef, useState } from 'react'
import { CheckCircle2, AlertCircle, Loader2, RefreshCw, SearchX } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { primaryButton, secondaryButton } from '@/app/admin/candidats/labels'
import { VIVIER_MATCH_MIN_SCORE, matchingOffers, newOffersFor } from '@/lib/vivier-matching'
import { getUnmatchedVivierCvs, syncVivierCvMatching, type VivierCv } from './actions'

// Vivier général : bouton et fenêtre des CV qui ne correspondent à aucune offre ouverte. « Synchroniser » les compare,
// un par un, aux offres ouvertes publiées depuis leur dernière comparaison. La boucle appartient à ce composant, monté
// tant que le vivier a des CV : elle continue si la fenêtre est fermée, et le bouton affiche alors la progression.
// La page est paginée (ADR 0084) : le nombre vient du serveur, la liste est lue à l'ouverture de la fenêtre.
export function UnmatchedCvs({ count, openOffers, onUpdated, onFinished }: {
  /** CV au profil créé et sans offre correspondante, comptés par le serveur sur tout le vivier. */
  count: number
  openOffers: { $id: string; title: string }[]
  /** CV comparé de nouveau : la page le met à jour s'il y est affiché. */
  onUpdated: (cv: VivierCv) => void
  /** Synchronisation finie : la page relit ses chiffres. */
  onFinished: () => void
}) {
  const [open, setOpen] = useState(false)
  // Liste lue à l'ouverture (null : pas encore lue, ou à relire).
  const [cvs, setCvs] = useState<VivierCv[] | null>(null)
  // La liste est bornée aux plus récents (UNMATCHED_LIST_MAX) : d'autres restent à comparer ensuite.
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [stopping, setStopping] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const stopRef = useRef(false)

  async function show() {
    setOpen(true)
    if (progress || loading) return
    setLoading(true)
    setLoadError('')
    try {
      const res = await getUnmatchedVivierCvs()
      if (res.cvs) { setCvs(res.cvs); setMore(!!res.more) }
      else setLoadError(res.error ?? 'Liste indisponible pour le moment.')
    } catch {
      setLoadError('Le serveur ne répond pas : vérifiez votre connexion puis réessayez.')
    } finally {
      setLoading(false)
    }
  }

  const rows = (cvs ?? []).map(cv => ({ cv, fresh: newOffersFor(cv.offerScores, openOffers).length }))
  const toSync = rows.filter(r => r.fresh > 0).map(r => r.cv)

  async function sync() {
    const openIds = new Set(openOffers.map(o => o.$id))
    const targets = toSync
    stopRef.current = false
    setStopping(false)
    setResult(null)
    setProgress({ done: 0, total: targets.length })
    let done = 0
    let found = 0
    let error = ''
    try {
      for (const cv of targets) {
        if (stopRef.current) break
        const res = await syncVivierCvMatching(cv.$id)
        const updated = res.cv
        if (updated) {
          onUpdated(updated)
          const matched = matchingOffers(updated.offerScores, openIds).length > 0
          if (matched) found++
          // Correspond désormais à une offre : il sort de la liste.
          setCvs(list => list && (matched ? list.filter(c => c.$id !== updated.$id) : list.map(c => (c.$id === updated.$id ? updated : c))))
        }
        done++
        setProgress({ done, total: targets.length })
        // Refus (adresse non vérifiée, quota du jour) ou IA indisponible : les CV suivants échoueraient de même.
        if (res.error) { error = res.error; break }
      }
    } catch (e) {
      // Appel interrompu (réseau, délai dépassé, site redéployé) : la boucle s'arrête, l'erreur est affichée.
      console.error('Vivier : synchronisation interrompue', e)
      error = 'La synchronisation a été interrompue (connexion ou serveur indisponible). Rechargez la page puis réessayez.'
    } finally {
      setProgress(null)
      setStopping(false)
      onFinished()
    }
    const summary = found > 0
      ? `${found} CV correspond${found > 1 ? 'ent' : ''} désormais à une offre.`
      : 'Aucun CV comparé ne correspond aux nouvelles offres.'
    if (error) setResult({ ok: false, text: done > 1 ? `${error} ${summary}` : error })
    else setResult({ ok: true, text: done < targets.length ? `Synchronisation arrêtée. ${summary}` : summary })
  }

  function stop() {
    stopRef.current = true
    setStopping(true)
  }

  const nothingToSync = toSync.length === 0

  return (
    <>
      <button type="button" onClick={() => void show()} disabled={count === 0 && !progress}
        className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
        style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)', color: '#92400e' }}>
        {progress ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <SearchX className="h-4 w-4" aria-hidden />}
        {/* Liste lue : son nombre fait foi (le serveur compte aussi un très vieux CV sans profil). */}
        {progress ? `Synchronisation ${progress.done}/${progress.total}` : `Sans offre correspondante (${cvs && !more ? cvs.length : count})`}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="admin-light sm:max-w-130 max-h-[90vh] overflow-y-auto" style={{ background: 'var(--admin-panel)' }}>
          <DialogHeader>
            <DialogTitle className="text-admin-fg" style={{ fontSize: '1.05rem' }}>CV sans offre correspondante</DialogTitle>
            <DialogDescription style={{ color: 'var(--admin-fg-muted)' }}>
              Aucune de vos offres ouvertes n&apos;atteint {VIVIER_MATCH_MIN_SCORE}/100 pour ces CV. « Synchroniser » les compare aux
              offres publiées depuis leur dernière comparaison.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <p role="status" className="flex items-center gap-2 text-sm text-admin-fg-muted"><Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden />Lecture des CV…</p>
          ) : loadError ? (
            <p role="alert" className="text-sm" style={{ color: '#b91c1c' }}>{loadError}</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-admin-fg-muted">Tous vos CV correspondent à au moins une offre ouverte.</p>
          ) : (
            <ul className="divide-y divide-admin-line rounded-lg border border-admin-line">
              {rows.map(({ cv, fresh }) => (
                <li key={cv.$id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-admin-fg">{cv.candidateName || cv.fileName}</p>
                    {cv.title && <p className="truncate text-xs text-admin-fg-muted">{cv.title}</p>}
                  </div>
                  <span className="shrink-0 text-xs font-semibold" style={{ color: fresh > 0 ? '#b45309' : 'var(--admin-fg-muted)' }}>
                    {fresh > 0 ? `${fresh} nouvelle${fresh > 1 ? 's' : ''} offre${fresh > 1 ? 's' : ''}` : 'À jour'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {more && !loading && (
            <p className="text-xs text-admin-fg-muted">Les {cvs?.length ?? 0} CV les plus récents sont listés : synchronisez-les, puis rouvrez la fenêtre pour les suivants.</p>
          )}

          <div aria-live="polite">
            {progress && (
              <p className="flex items-center gap-2 text-sm text-admin-fg">
                <Loader2 size={15} className="animate-spin shrink-0" aria-hidden />
                {stopping ? 'Arrêt après le CV en cours…' : `Comparaison du CV ${Math.min(progress.done + 1, progress.total)} sur ${progress.total}…`}
              </p>
            )}
            {result && (
              <p className="flex items-start gap-2 text-sm" style={{ color: result.ok ? '#047857' : '#b91c1c' }}>
                {result.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden /> : <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />}
                {result.text}
              </p>
            )}
          </div>

          <DialogFooter>
            {progress ? (
              <button type="button" onClick={stop} disabled={stopping} style={{ ...secondaryButton, justifyContent: 'center' }}>Arrêter</button>
            ) : (
              <button type="button" onClick={() => setOpen(false)} style={{ ...secondaryButton, justifyContent: 'center' }}>Fermer</button>
            )}
            <button type="button" onClick={sync} disabled={!!progress || nothingToSync || loading}
              style={{ ...primaryButton, justifyContent: 'center', opacity: progress || nothingToSync || loading ? 0.6 : 1 }}>
              {progress ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RefreshCw size={15} aria-hidden />}
              {nothingToSync ? 'Aucune nouvelle offre' : `Synchroniser (${toSync.length} CV)`}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
