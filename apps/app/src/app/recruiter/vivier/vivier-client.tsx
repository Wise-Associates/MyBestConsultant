'use client'

import { reasonWithoutCriteria } from '@/lib/criteria-scoring'
import { useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  AlertCircle, Brain, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, FileDown, FileText, FolderOpen, Loader2, Mail, Maximize2, Phone, RefreshCw, Search, Sparkles, Trash2, Upload, Users,
} from 'lucide-react'
import { postFormWithProgress } from '@/lib/upload-client'
import { CandidateAvatar } from '@/components/shared/candidate-avatar'
import { CandidateProfileModal } from '@/app/recruiter/cvtheque/candidate-profile-modal'
import type { CvThequeCandidate } from '@/app/recruiter/cvtheque/actions'
import { matchingOffers, newOffersFor } from '@/lib/vivier-matching'
import { DEFAULT_VIVIER_FILTERS, VIVIER_PAGE_SIZE, VIVIER_SEARCH_MAX, isDefaultVivierView, pageWindow, unreadImports, vivierFiltersToParams, type VivierFilters } from '@/lib/vivier-page'
import type { VivierPageData } from '@/lib/vivier-page-store'
import { EsnExportDialog } from '@/components/cv-export/esn-export-dialog'
import type { CvExportAccess } from '@/lib/cv-export/recruiter'
import {
  deleteVivierCv, getVivierCvExportVersions, getVivierCvsState, reanalyseVivierCv, registerVivierCv, startVivierProfiles, type VivierCv,
} from './actions'
import { UnmatchedCvs } from './unmatched-cvs'
import { canChangeVivierCv, vivierOwnerLabel, type VivierViewer } from '@/lib/vivier-access'
import { isAwaitingProfile, mergePolledCvs, pollTargets, profileStage } from '@/lib/vivier-profile-queue'

type UploadStatus = 'uploading' | 'error'
interface UploadItem { key: string; name: string; pct: number; status: UploadStatus; error?: string }

// Import en deux temps (ADR 0067) : les fichiers sont envoyés et enregistrés, 4 à la fois, sans attendre l'IA ; les
// profils sont créés ensuite par la file du serveur, dont la page relit l'état toutes les POLL_MS.
const UPLOAD_CONCURRENCY = 4
const POLL_MS = 5_000
// Rien n'a bougé pendant ce nombre de tours (30 s) alors que des CV attendent : la page redemande un passage de la file
// (passage fini avant les derniers CV, preview sans cron ; un passage déjà en cours rend la demande sans effet).
const STALL_TICKS = 6
const MAX_SIZE = 10 * 1024 * 1024
// Profils en attente ailleurs que sur la page affichée (autre page, collègue) : la page est relue toutes les 30 s, pour
// que leur nombre et la liste avancent (et que la file soit relancée par la page, comme à son ouverture).
const AWAITING_REFRESH_MS = 30_000
// Recherche envoyée au serveur 300 ms après la dernière frappe.
const SEARCH_DELAY_MS = 300
const NO_CVS: VivierCv[] = []

// Un CV du vivier n'a pas de compte candidat : on le présente comme une fiche de la CVthèque.
function toCandidate(cv: VivierCv): CvThequeCandidate {
  return {
    $id: cv.$id, name: cv.candidateName, email: cv.candidateEmail, phone: cv.candidatePhone, whatsapp: '', city: '', mobilityRadiusKm: null,
    jobFamily: null,
    skills: cv.skills, experienceSummary: cv.experienceSummary, experiences: cv.experiences, education: cv.education, languages: cv.languages,
    yearsOfExperience: cv.yearsOfExperience, cvFileId: cv.cvFileId, photoUrl: '', openToWork: false, desiredSector: [],
    desiredRoles: cv.title ? [cv.title] : [], createdAt: cv.createdAt,
  }
}

const scoreColor = (n: number) => (n >= 75 ? '#10b981' : n >= 50 ? '#f59e0b' : '#ef4444')

type OpenOffer = { $id: string; title: string }
const NO_OFFERS: OpenOffer[] = []

/**
 * Score et raison affichés : ceux de l'offre du vivier ; au vivier général, ceux de l'offre filtrée, sinon de la meilleure.
 * `offerScoreOf` : score de l'offre filtrée lu par le serveur (le CV ne garde sur lui que ses 10 meilleurs).
 */
function displayedMatch(cv: VivierCv, offerFilter: string, openIds: Set<string>, offerScoreOf: Record<string, number> = {}): { score: number | null; reason: string } {
  if (cv.jobId !== null) return { score: cv.matchScore, reason: cv.matchReason }
  const s = offerFilter ? cv.offerScores.find(x => x.jobId === offerFilter) : matchingOffers(cv.offerScores, openIds)[0]
  return { score: s?.score ?? (offerFilter ? offerScoreOf[cv.$id] ?? null : null), reason: s?.reason ?? '' }
}

/**
 * Vivier d'une offre (`jobId`), ou vivier général (`jobId` null) : CV comparés aux `openOffers` de l'organisation. Une
 * page de CV lue par le serveur (`data`, ADR 0084) : filtres, tri et page dans l'adresse, appliqués par le serveur.
 */
export function VivierClient({ jobId, data, viewer, openOffers = NO_OFFERS, cvExport = null, cvExportError }: {
  jobId: string | null
  /** Page lue par le serveur ; null : lecture impossible (message affiché). */
  data: VivierPageData | null
  /** Recruteur connecté et ses droits sur les CV partagés de l'organisation (ADR 0066) ; revérifiés par le serveur. */
  viewer: VivierViewer
  /** Vivier général : offres ouvertes de l'organisation, la plus récente d'abord. */
  openOffers?: OpenOffer[]
  /** « Format ESN » dans le modèle de l'organisation, comme dans la CV Thèque (ADR 0016) ; null : pas de bouton. */
  cvExport?: CvExportAccess | null
  cvExportError?: string
}) {
  const general = jobId === null
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const filters = data?.filters ?? DEFAULT_VIVIER_FILTERS
  const ownerNames = data?.ownerNames ?? null
  const loadError = data ? '' : 'Vivier illisible pour le moment : rechargez la page dans quelques instants.'
  // CV de la page, tels que le serveur les donne ; remplacés à chaque nouvelle page (changement de page, de filtre,
  // relecture), modifiés sur place par les actions des cartes.
  const serverCvs = data?.cvs ?? NO_CVS
  const [pageCvs, setPageCvs] = useState(serverCvs)
  const [seenCvs, setSeenCvs] = useState(serverCvs)
  if (serverCvs !== seenCvs) {
    setSeenCvs(serverCvs)
    setPageCvs(serverCvs)
  }
  // CV importés depuis cette page : en tête de la vue par défaut avant que le serveur les compte, et suivis par le compte
  // rendu de l'import.
  const [imported, setImported] = useState<VivierCv[]>([])
  const [navigating, startNavigation] = useTransition()
  const [uploads, setUploads] = useState<UploadItem[]>([])
  // CV enregistrés par le dernier import de cette page : son compte rendu (profils créés, échecs).
  const [batchIds, setBatchIds] = useState<string[]>([])
  // Recherche saisie ; envoyée au serveur après SEARCH_DELAY_MS (`typedQuery` non nul : frappe en attente).
  const [query, setQuery] = useState(filters.q)
  const [typedQuery, setTypedQuery] = useState<string | null>(null)
  const [seenQuery, setSeenQuery] = useState(filters.q)
  if (filters.q !== seenQuery) {
    setSeenQuery(filters.q)
    if (typedQuery === null) setQuery(filters.q)
  }
  const [openCv, setOpenCv] = useState<VivierCv | null>(null)
  const [exportFor, setExportFor] = useState<VivierCv | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [notice, setNotice] = useState('')
  // Vivier général : CV importé mais pas comparé aux offres (adresse non vérifiée, quota du jour, IA indisponible).
  const [matchNotice, setMatchNotice] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  /**
   * Nouvelle adresse de la page (filtres appliqués par le serveur) ; tout changement de filtre repart de la page 1. Pendant
   * un chargement, les menus sont bloqués et la recherche attend : chaque demande part des filtres de la page affichée.
   */
  function navigate(patch: Partial<VivierFilters>, mode: 'push' | 'replace' = 'push') {
    const next: VivierFilters = { ...filters, page: 1, ...patch }
    const search = vivierFiltersToParams(next, searchParams.toString()).toString()
    startNavigation(() => router[mode](search ? `${pathname}?${search}` : pathname, { scroll: false }))
  }
  function goToPage(page: number) {
    navigate({ page })
    gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  // Recherche : envoyée au serveur une fois la frappe finie, sans entrée dans l'historique.
  const sendQuery = useEffectEvent((q: string) => navigate({ q: q.replace(/\s+/g, ' ').trim() }, 'replace'))
  // Pendant un chargement, la recherche attend : partie des anciens filtres, elle effacerait le filtre demandé entre-temps.
  useEffect(() => {
    if (typedQuery === null || navigating) return
    const timer = window.setTimeout(() => {
      setTypedQuery(null)
      sendQuery(typedQuery)
    }, SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [typedQuery, navigating])

  const patchUpload = (key: string, p: Partial<UploadItem>) => setUploads(u => u.map(x => (x.key === key ? { ...x, ...p } : x)))

  /**
   * Envoie le fichier puis enregistre le CV (profil en file) ; renvoie son identifiant, null en cas d'échec, 'stop' si le
   * serveur refuse tout import (adresse non vérifiée, quota du jour atteint) : inutile d'envoyer les fichiers suivants.
   */
  async function importOne(file: File, key: string): Promise<string | null | 'stop'> {
    if (file.size > MAX_SIZE) { patchUpload(key, { status: 'error', error: 'Fichier trop volumineux (10 Mo maximum)' }); return null }
    try {
      // Par le serveur (ADR 0074) : le bucket n'accepte plus d'envoi direct du navigateur.
      const form = new FormData()
      form.append('file', file)
      form.append('bucket', 'vivier')
      const sent = await postFormWithProgress('/api/upload', form, pct => patchUpload(key, { pct }))
      const fileId = sent.data.fileId
      if (!sent.ok || typeof fileId !== 'string') {
        patchUpload(key, { status: 'error', error: typeof sent.data.error === 'string' ? sent.data.error : 'Envoi impossible' })
        // Refus de l'envoi lui-même (adresse non vérifiée, quota) : les fichiers suivants le seraient aussi.
        return sent.status === 403 || sent.status === 429 ? 'stop' : null
      }
      const res = await registerVivierCv(jobId, fileId, file.name)
      const cv = res.cv
      if (!cv) { patchUpload(key, { status: 'error', error: res.error ?? 'Import impossible' }); return res.stop ? 'stop' : null }
      setUploads(u => u.filter(x => x.key !== key))
      setImported(prev => [cv, ...prev.filter(c => c.$id !== cv.$id)])
      return cv.$id
    } catch (e) {
      patchUpload(key, { status: 'error', error: e instanceof Error ? e.message : String(e) })
      return null
    }
  }

  // Envoi de plusieurs CV, UPLOAD_CONCURRENCY à la fois, puis création des profils par la file du serveur : elle continue
  // si la page est quittée.
  async function handleFiles(files: FileList | File[] | null) {
    const list = files ? Array.from(files) : []
    if (list.length === 0) return
    // Compte rendu remis à zéro seulement si l'import précédent est fini : sinon le nouveau s'y ajoute.
    setNotice(''); setMatchNotice(''); if (batch.waiting === 0) setBatchIds([])
    // Les CV importés s'affichent en tête de la vue par défaut (première page, sans filtre, plus récents d'abord).
    if (!isDefaultVivierView(filters)) navigate(DEFAULT_VIVIER_FILTERS)
    const items = list.map((f, i) => ({ file: f, key: `${Date.now()}-${i}-${f.name}` }))
    setUploads(u => [...u, ...items.map(({ file, key }) => ({ key, name: file.name, pct: 0, status: 'uploading' as const }))])
    const registered: string[] = []
    let next = 0
    let refused = false
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, items.length) }, async () => {
      while (next < items.length && !refused) {
        const it = items[next++]
        const id = await importOne(it.file, it.key)
        if (id === 'stop') refused = true
        else if (id) { registered.push(id); setBatchIds(b => [...b, id]) }
      }
    }))
    // Import refusé par le serveur : les fichiers pas encore envoyés ne le sont pas (le message est sur le fichier refusé).
    if (refused && next < items.length) {
      const left = new Set(items.slice(next).map(it => it.key))
      setUploads(u => u.filter(x => !left.has(x.key)))
      setNotice(`${items.length - next} CV non envoyé${items.length - next > 1 ? 's' : ''} : import arrêté (voir le message sur le fichier refusé).`)
    }
    if (registered.length === 0) return
    try {
      const res = await startVivierProfiles()
      // Lancement refusé : les CV restent en file, repris par le passage suivant (page rouverte ou serveur).
      if (res.error) setNotice(`${res.error} Les profils seront créés au prochain passage.`)
    } catch {
      setNotice('Le serveur ne répond pas : les profils seront créés au prochain passage.')
    }
  }

  async function remove(cv: VivierCv) {
    if (!window.confirm(`Supprimer le CV de ${cv.candidateName || cv.fileName} du vivier ?`)) return
    setBusyId(cv.$id)
    const res = await deleteVivierCv(jobId, cv.$id)
    setBusyId(null)
    if (res.error) { setNotice(res.error); return }
    const others = (list: VivierCv[]) => list.filter(c => c.$id !== cv.$id)
    setPageCvs(others)
    setImported(others)
    // Chiffres du vivier et page complétée par le CV suivant.
    router.refresh()
  }

  async function reanalyse(cv: VivierCv) {
    setBusyId(cv.$id); setNotice('')
    const res = await reanalyseVivierCv(jobId, cv.$id)
    setBusyId(null)
    if (res.error || !res.cv) { setNotice(res.error ?? 'Analyse impossible'); return }
    const updated = res.cv
    replaceCv(updated)
    if (res.notice) setMatchNotice(res.notice)
  }

  function replaceCv(updated: VivierCv) {
    const swap = (list: VivierCv[]) => list.map(c => (c.$id === updated.$id ? updated : c))
    setPageCvs(swap)
    setImported(swap)
  }

  const openIds = useMemo(() => new Set(openOffers.map(o => o.$id)), [openOffers])
  const offerTitles = useMemo(() => new Map(openOffers.map(o => [o.$id, o.title])), [openOffers])
  // CV affichés : ceux de la page ; à la vue par défaut, ceux importés depuis la page d'abord (le serveur ne les compte
  // qu'à la relecture suivante).
  // Seuls ceux que le serveur n'avait pas encore lus s'ajoutent (les autres sont déjà comptés, et rangés à leur page).
  const unread = useMemo(() => unreadImports(imported, data ? data.newestAt : null), [imported, data])
  const shown = useMemo(() => {
    if (!isDefaultVivierView(filters)) return pageCvs
    const onPage = new Set(pageCvs.map(cv => cv.$id))
    return [...unread.filter(cv => !onPage.has(cv.$id)), ...pageCvs]
  }, [filters, pageCvs, unread])
  const hasFilters = !!(filters.q || filters.offer || filters.importer)

  const busyUploads = uploads.filter(u => u.status !== 'error').length

  // CV dont le profil est en file ou en cours (ADR 0067) : leur état est relu tant qu'il en reste, la page ouverte ; les
  // plus anciens d'abord (ordre de la file), CV supprimés ailleurs retirés (pollTargets, mergePolledCvs).
  const watched = useMemo(() => [...shown, ...imported.filter(cv => !shown.some(s => s.$id === cv.$id))], [shown, imported])
  const awaitingHere = useMemo(() => watched.filter(cv => isAwaitingProfile(profileStage(cv.profileStatus, cv.profileReady))).length, [watched])
  const pollKey = useMemo(() => pollTargets(watched).join(','), [watched])
  const stall = useRef({ key: '', ticks: 0 })
  useEffect(() => {
    if (!pollKey) return
    const ids = pollKey.split(',')
    let stopped = false
    const timer = window.setInterval(async () => {
      try {
        const res = await getVivierCvsState(ids)
        if (stopped) return
        if (!res.cvs) { console.warn('[vivier] état des profils non relu :', res.error); return } // relu au tour suivant
        const polled = res.cvs
        const state = polled.map(cv => `${cv.$id}:${cv.profileStatus ?? ''}`).join(',')
        stall.current = state === stall.current.key ? { key: state, ticks: stall.current.ticks + 1 } : { key: state, ticks: 0 }
        if (stall.current.ticks >= STALL_TICKS) {
          stall.current.ticks = 0
          startVivierProfiles().catch(e => console.warn('[vivier] relance de la file impossible :', e instanceof Error ? e.message : String(e)))
        }
        setPageCvs(prev => mergePolledCvs(prev, polled, ids))
        setImported(prev => mergePolledCvs(prev, polled, ids))
      } catch (e) {
        console.warn('[vivier] état des profils non relu :', e instanceof Error ? e.message : String(e))
      }
    }, POLL_MS)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [pollKey])

  // Compte rendu du dernier import de la page : profils créés, en cours, en échec (calcul léger, refait à chaque rendu :
  // handleFiles le lit aussi).
  const batchStages = batchIds.map(id => imported.find(cv => cv.$id === id)).filter((cv): cv is VivierCv => !!cv).map(cv => profileStage(cv.profileStatus, cv.profileReady))
  const batch = {
    total: batchStages.length,
    waiting: batchStages.filter(isAwaitingProfile).length,
    ready: batchStages.filter(st => st === 'ready').length,
    failed: batchStages.filter(st => st === 'failed').length,
  }

  // Chiffres du vivier (tous les CV, en attente, sans offre…) relus par le serveur : quand les profils suivis par la page
  // sont tous créés, et toutes les 30 s tant que d'autres attendent ailleurs (autre page, collègue).
  const previousAwaiting = useRef(awaitingHere)
  useEffect(() => {
    if (awaitingHere === 0 && previousAwaiting.current > 0) router.refresh()
    previousAwaiting.current = awaitingHere
  }, [awaitingHere, router])
  const awaitingElsewhere = (data?.awaiting ?? 0) > 0 && awaitingHere === 0
  useEffect(() => {
    if (!awaitingElsewhere) return
    const timer = window.setInterval(() => router.refresh(), AWAITING_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [awaitingElsewhere, router])

  // Compte rendu du dernier import : dans la zone d'import du vivier d'une offre, sur la page au vivier général (sa fenêtre
  // d'import se ferme une fois les CV envoyés).
  const batchSummary = busyUploads === 0 && batch.total > 0 ? (batch.waiting > 0 ? (
    <div role="status" className="flex items-center gap-2.5 p-3.5 rounded-2xl text-sm" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
      <Loader2 className="h-4 w-4 animate-spin shrink-0" style={{ color: '#E8A33D' }} aria-hidden />
      <span>{batch.total} CV importé{batch.total > 1 ? 's' : ''} · profils créés : {batch.total - batch.waiting} / {batch.total}. La création continue si vous quittez la page.</span>
    </div>
  ) : (
    <div role="status" className="flex items-center gap-2.5 p-3.5 rounded-2xl text-sm" style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.25)', color: '#047857' }}>
      <CheckCircle2 className="h-4 w-4 shrink-0" />
      <span>
        {batch.ready} profil{batch.ready > 1 ? 's' : ''} créé{batch.ready > 1 ? 's' : ''} et ajouté{batch.ready > 1 ? 's' : ''} au vivier.
        {batch.failed > 0 && ` ${batch.failed} n’${batch.failed > 1 ? 'ont' : 'a'} pas pu être créé${batch.failed > 1 ? 's' : ''} : « Analyser à nouveau » sur la fiche.`}
      </span>
    </div>
  )) : null

  // Fichiers en cours d'envoi ou refusés : sous la zone d'import (vivier d'une offre) ou sous le bloc d'import (vivier général).
  const uploadRows = uploads.map(u => (
    <div key={u.key} className="p-3.5 rounded-2xl flex items-center gap-3" style={{ background: 'var(--color-surface)', border: `1px solid ${u.status === 'error' ? 'rgba(239,68,68,0.3)' : 'var(--color-border)'}` }}>
      {u.status === 'error' ? <AlertCircle className="h-4 w-4 shrink-0" style={{ color: '#ef4444' }} /> : <Loader2 className="h-4 w-4 animate-spin shrink-0" style={{ color: '#E8A33D' }} />}
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold truncate" style={{ color: 'var(--color-text)' }}>{u.name}</p>
        {u.status === 'uploading' && (
          <>
            <div className="h-1.5 rounded-full mt-1.5" style={{ background: 'rgba(0,0,0,0.08)' }}><div className="h-full rounded-full transition-all" style={{ width: `${u.pct}%`, background: '#E8A33D' }} /></div>
            <p className="text-[11px] mt-1" style={{ color: 'var(--color-text-muted)' }}>Envoi du CV… {u.pct} %</p>
          </>
        )}
        {u.status === 'error' && <p className="text-xs mt-0.5" style={{ color: '#dc2626' }}>{u.error}</p>}
      </div>
      {u.status === 'error' && <button type="button" onClick={() => setUploads(x => x.filter(i => i.key !== u.key))} className="text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>Fermer</button>}
    </div>
  ))

  // Zone d'import du vivier d'une offre, en haut de sa page (le vivier général a son bloc d'import, importCard).
  const importPanel = (
    <>
      <div
        onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files) }}
        onClick={() => inputRef.current?.click()}
        role="button" tabIndex={0} aria-label="Choisir des CV à importer"
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click() } }}
        className="rounded-3xl p-8 text-center cursor-pointer transition-all hover:-translate-y-0.5"
        style={{ background: dragging ? 'rgba(232,163,61,0.08)' : 'var(--color-surface)', border: `2px dashed ${dragging ? '#E8A33D' : 'var(--color-border)'}` }}>
        <input ref={inputRef} type="file" multiple accept=".pdf,.doc,.docx" className="hidden" onChange={e => { handleFiles(e.target.files); e.target.value = '' }} />
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-3" style={{ background: 'rgba(232,163,61,0.14)' }}><Upload className="h-6 w-6" style={{ color: '#E8A33D' }} /></div>
        <p className="font-bold" style={{ color: 'var(--color-text)' }}>Glissez vos CV ici, ou cliquez pour parcourir</p>
        <p className="text-xs mt-1.5" style={{ color: 'var(--color-text-muted)' }}>PDF, DOC, DOCX — plusieurs fichiers à la fois, 10 Mo max chacun</p>
        <p className="text-xs mt-1 flex items-center justify-center gap-1.5" style={{ color: '#b8862f' }}>
          <Sparkles className="h-3.5 w-3.5" />
          Les CV sont importés d’abord ; leurs profils sont créés ensuite en arrière-plan
        </p>
      </div>

      {(uploads.length > 0 || batchSummary) && (
        <div className="space-y-2">
          {batchSummary}
          {uploadRows}
        </div>
      )}
    </>
  )


  // Vivier général : l'import en tête de page, bien visible (demande du 2026-12-10, maquette « Viviers — redesign » ;
  // avant : un bouton et une fenêtre) — zone de dépôt, bouton « Importer des CV » et chiffres du vivier (le modèle CV est
  // dans le menu de l'organisation, en bas du menu du recruteur : cv-template-menu.tsx). La zone
  // n'est pas elle-même un bouton (elle en contient) : au clavier, « Importer des CV » ouvre le choix des fichiers.
  // Une seule couleur d'accent, la couleur principale du thème (règle « trop de couleurs ») : bouton, icône et zone.
  const openCount = openOffers.length
  // Tous les CV du vivier (lus par le serveur), plus ceux importés depuis la page qu'il ne compte pas encore.
  const allCount = (data?.all ?? 0) + unread.length
  const unmatchedCount = data?.unmatched ?? 0
  const importCard = general ? (
    <section aria-labelledby="vivier-import-title" className="rounded-2xl p-2 flex flex-col xl:flex-row gap-2"
      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
      <div onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files) }}
        className="flex-1 min-w-0 rounded-xl px-5 py-6 sm:px-8 sm:py-7 flex flex-wrap items-center gap-5 sm:gap-7 transition-colors"
        style={{
          background: `color-mix(in srgb, var(--color-primary) ${dragging ? 12 : 6}%, var(--color-surface))`,
          border: `2px ${dragging ? 'solid' : 'dashed'} color-mix(in srgb, var(--color-primary) ${dragging ? 80 : 45}%, transparent)`,
        }}>
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center shrink-0" style={{ background: 'var(--color-primary)' }}>
          <Upload className="h-7 w-7" style={{ color: 'var(--color-primary-fg)' }} aria-hidden />
        </div>
        <div className="flex-1 basis-64 min-w-0 space-y-1.5">
          <h2 id="vivier-import-title" style={{ color: 'var(--color-text)', fontSize: '1.375rem', fontWeight: 700, lineHeight: 1.25 }}>
            {dragging ? 'Déposez vos CV ici' : 'Ajoutez des CV à votre vivier'}
          </h2>
          <p className="text-sm leading-relaxed max-w-2xl" style={{ color: 'var(--color-text-muted)' }}>
            Glissez-déposez vos fichiers ici, ou importez-les depuis votre ordinateur : PDF, DOC ou DOCX, plusieurs à la fois,
            10 Mo au plus chacun. Les profils sont créés en arrière-plan, {openCount > 0
              ? `puis comparés par l’IA à vos ${openCount} offre${openCount > 1 ? 's' : ''} ouverte${openCount > 1 ? 's' : ''}.`
              : 'puis comparés à vos offres une fois publiées (« Sans offre correspondante ») : aucune offre ouverte pour l’instant.'}
          </p>
        </div>
        <div className="flex flex-col items-stretch gap-2 w-full sm:w-auto shrink-0">
          <input ref={inputRef} type="file" multiple accept=".pdf,.doc,.docx" className="hidden" onChange={e => { handleFiles(e.target.files); e.target.value = '' }} />
          <button type="button" onClick={() => inputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2.5 rounded-xl px-7 py-4 text-base font-bold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ background: 'var(--color-primary)', color: 'var(--color-primary-fg)' }}>
            {busyUploads > 0 ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Upload className="h-5 w-5" aria-hidden />}
            {busyUploads > 0 ? `Import en cours (${busyUploads})` : 'Importer des CV'}
          </button>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 xl:w-80 shrink-0">
        {[
          { label: `profil${allCount > 1 ? 's' : ''} dans le vivier`, value: allCount, accent: false },
          { label: 'sans offre correspondante', value: unmatchedCount, accent: unmatchedCount > 0 },
          { label: `offre${openCount > 1 ? 's' : ''} ouverte${openCount > 1 ? 's' : ''}`, value: openCount, accent: false },
        ].map(f => (
          <div key={f.label} className="rounded-xl p-4 flex flex-col-reverse justify-center gap-1" style={{ background: 'var(--color-background)' }}>
            <dt className="text-xs leading-snug" style={{ color: 'var(--color-text-muted)' }}>{f.label}</dt>
            <dd className="text-2xl font-bold tabular-nums" style={{ color: f.accent ? 'var(--hero-accent)' : 'var(--color-text)' }}>{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  ) : null

  const matchNoticeBox = matchNotice ? (
    <div role="status" className="flex items-start gap-3 p-4 rounded-2xl" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)' }}>
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" style={{ color: '#b45309' }} /><p className="text-sm" style={{ color: '#92400e' }}>{matchNotice}</p>
    </div>
  ) : null

  return (
    // @container : au vivier général, la grille des cartes suit la largeur disponible (page en pleine largeur, menu
    // ouvert ou réduit), pas celle de l'écran.
    <div className="space-y-6 @container">
      {!general && importPanel}

      {importCard}
      {general && uploads.length > 0 && <div className="space-y-2">{uploadRows}</div>}

      {matchNoticeBox}

      {general && batchSummary}

      {/* CV en attente qui ne viennent pas d'un import en cours sur cette page (collègue, page rouverte). */}
      {Math.max(data?.awaiting ?? 0, awaitingHere) > 0 && batch.waiting === 0 && (
        <div role="status" className="flex items-center gap-2.5 p-3.5 rounded-2xl text-sm" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
          <Loader2 className="h-4 w-4 animate-spin shrink-0" style={{ color: '#E8A33D' }} aria-hidden />
          <span>Création des profils en cours : {Math.max(data?.awaiting ?? 0, awaitingHere)} CV en attente. Elle continue sur le serveur si vous quittez la page.</span>
        </div>
      )}

      {cvExportError && (
        <div role="status" className="flex items-center gap-3 p-4 rounded-2xl" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)' }}>
          <AlertCircle className="h-4 w-4 shrink-0" style={{ color: '#b45309' }} /><p className="text-sm" style={{ color: '#b45309' }}>{cvExportError}</p>
        </div>
      )}

      {(loadError || notice) && (
        <div className="flex items-center gap-3 p-4 rounded-2xl" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)' }}>
          <AlertCircle className="h-4 w-4 shrink-0" style={{ color: '#ef4444' }} /><p className="text-sm" style={{ color: '#dc2626' }}>{loadError || notice}</p>
        </div>
      )}

      {/* Barre d'outils : filtres appliqués par le serveur, sur tout le vivier (ADR 0084). */}
      {allCount > 0 && (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p role="status" aria-live="polite" className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
            {navigating ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" style={{ color: '#E8A33D' }} aria-hidden /> : <Users className="h-4 w-4" style={{ color: '#E8A33D' }} aria-hidden />}
            {hasFilters
              ? `${data?.total ?? 0} profil${(data?.total ?? 0) > 1 ? 's' : ''} sur ${allCount}`
              : `${allCount} profil${allCount > 1 ? 's' : ''} dans le vivier`}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            {general && <UnmatchedCvs count={unmatchedCount} openOffers={openOffers} onUpdated={replaceCv} onFinished={() => router.refresh()} />}
            {general && openOffers.length > 0 && (
              <select value={filters.offer} onChange={e => navigate({ offer: e.target.value })} disabled={navigating} aria-label="Filtrer par offre" className="rounded-xl px-3 py-2 text-sm outline-none max-w-[240px]" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                <option value="">Toutes les offres</option>
                {openOffers.map(o => <option key={o.$id} value={o.$id}>{o.title} ({data?.offerCounts[o.$id] ?? 0})</option>)}
              </select>
            )}
            {/* Plusieurs recruteurs ont importé des CV : filtre par vivier d'origine. */}
            {(data?.importers.length ?? 0) > 2 && (
              <select value={filters.importer} onChange={e => navigate({ importer: e.target.value })} disabled={navigating} aria-label="Importé par" className="rounded-xl px-3 py-2 text-sm outline-none max-w-[220px]" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                {data?.importers.map(o => <option key={o.value || 'tous'} value={o.value}>{o.value ? `Importé par : ${o.label}` : 'Tous les viviers'} ({o.count})</option>)}
              </select>
            )}
            <div className="flex items-center gap-2 rounded-xl px-3 py-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <Search className="h-4 w-4" style={{ color: 'var(--color-text-muted)' }} aria-hidden />
              <input value={query} onChange={e => { setQuery(e.target.value); setTypedQuery(e.target.value) }} maxLength={VIVIER_SEARCH_MAX} aria-label="Rechercher dans le vivier"
                placeholder="Nom, compétence, poste…" className="bg-transparent outline-none text-sm w-44" style={{ color: 'var(--color-text)' }} />
            </div>
            <select value={filters.sort} onChange={e => navigate({ sort: e.target.value === 'score' ? 'score' : 'recent' })} disabled={navigating} aria-label="Trier" className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
              <option value="recent">Plus récents</option><option value="score">Meilleur matching</option>
            </select>
          </div>
        </div>
      )}

      {/* Cartes de profils */}
      {allCount === 0 && uploads.length === 0 && !loadError ? (
        <div className="text-center py-16">
          <FileText className="h-10 w-10 mx-auto mb-3 opacity-30" style={{ color: 'var(--color-text)' }} />
          <p style={{ color: 'var(--color-text-muted)' }}>
            {general ? 'Aucun CV dans le vivier général. « Importer des CV » : chacun est comparé à vos offres ouvertes.' : 'Aucun CV importé pour l’instant. Déposez un CV : son profil apparaît ici.'}
          </p>
        </div>
      ) : (
        // Vivier général en pleine largeur : 3 colonnes dès 1 024 px disponibles ; vivier d'une offre inchangé (2 colonnes).
        <div ref={gridRef} aria-busy={navigating}
          className={`grid gap-4 scroll-mt-28 transition-opacity ${navigating ? 'opacity-60' : ''} ${general ? '@2xl:grid-cols-2 @5xl:grid-cols-3' : 'md:grid-cols-2'}`}>
          {shown.map(cv => {
            const working = busyId === cv.$id
            const changeable = canChangeVivierCv(viewer, cv)
            const stage = profileStage(cv.profileStatus, cv.profileReady)
            const match = displayedMatch(cv, filters.offer, openIds, data?.offerScoreOf)
            const matches = general ? matchingOffers(cv.offerScores, openIds) : []
            const notCompared = general ? newOffersFor(cv.offerScores, openOffers).length : 0
            return (
              <div key={cv.$id} onClick={() => cv.profileReady && setOpenCv(cv)}
                className="rounded-3xl p-5 flex flex-col gap-3 transition-all duration-300 hover:-translate-y-1"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: '0 10px 30px -10px rgba(11,29,81,0.14)', cursor: cv.profileReady ? 'pointer' : 'default' }}>
                <div className="flex items-start gap-3.5">
                  {/* En-tête des cartes (demande du 2026-12-10) : icône de profil (les CV du vivier n'ont pas de photo), intitulé et
                      expérience dans la couleur du texte, plus en orange. */}
                  <CandidateAvatar initials={(cv.candidateName || '?')[0]?.toUpperCase() ?? '?'} size={52} bgColor="var(--color-surface)" placeholder="icon" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold text-base truncate" title={cv.candidateName || undefined} style={{ color: 'var(--color-text)' }}>{cv.candidateName || '—'}</p>
                      {match.score != null && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${scoreColor(match.score)}18`, color: scoreColor(match.score) }}><Brain className="h-3 w-3" />{match.score}/100</span>
                      )}
                    </div>
                    {cv.title && <p className="text-sm font-semibold truncate" title={cv.title} style={{ color: 'var(--color-text)' }}>{cv.title}</p>}
                    <div className="flex items-center gap-3 flex-wrap text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>
                      {cv.yearsOfExperience != null && <span className="font-semibold" style={{ color: 'var(--color-text)' }}>{cv.yearsOfExperience} an{cv.yearsOfExperience > 1 ? 's' : ''} d&apos;expérience</span>}
                      {cv.candidateEmail && <span className="flex items-center gap-1 min-w-0"><Mail className="h-3 w-3 shrink-0" /><span className="truncate">{cv.candidateEmail}</span></span>}
                      {cv.candidatePhone && <span className="flex items-center gap-1"><Phone className="h-3 w-3" />{cv.candidatePhone}</span>}
                    </div>
                  </div>
                </div>

                {/* Vivier d'origine du CV, toujours affiché : les viviers sont partagés par l'organisation (ADR 0066). */}
                <span className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{ background: 'color-mix(in srgb, var(--color-text) 6%, transparent)', color: 'var(--color-text-muted)' }}>
                  <FolderOpen className="h-3 w-3" aria-hidden />{vivierOwnerLabel(cv.recruiterId, viewer.profileId, ownerNames)}
                </span>

                {cv.profileReady ? (
                  <>
                    {cv.experienceSummary && <p className="text-sm leading-relaxed line-clamp-3" style={{ color: 'var(--color-text)' }}>{cv.experienceSummary}</p>}
                    {cv.skills.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {cv.skills.slice(0, 8).map(s => <span key={s} className="px-2.5 py-1 rounded-full text-[11px] font-semibold" style={{ background: 'rgba(232,163,61,0.1)', color: 'var(--color-primary)' }}>{s}</span>)}
                        {cv.skills.length > 8 && <span className="px-2 py-1 text-[11px] font-semibold" style={{ color: 'var(--color-text-muted)' }}>+{cv.skills.length - 8}</span>}
                      </div>
                    )}
                    {general && (matches.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--color-text-muted)' }}>Correspond à</span>
                        {matches.slice(0, 3).map(m => (
                          // Détail de l'offre publiée, dans un nouvel onglet et sans ouvrir le profil de la carte : l'import et la
                          // synchronisation des CV tournent dans cette page et s'arrêteraient si on la quittait.
                          <a key={m.jobId} href={`/jobs/${m.jobId}`} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                            title={`Voir le détail de l’offre « ${offerTitles.get(m.jobId)} » (nouvel onglet)`}
                            className="inline-flex items-center gap-1 max-w-full px-2.5 py-1 rounded-full text-[11px] font-semibold no-underline transition-opacity hover:opacity-80 hover:underline"
                            style={{ background: `${scoreColor(m.score)}18`, color: scoreColor(m.score) }}>
                            <span className="truncate max-w-[180px]">{offerTitles.get(m.jobId)}</span>· {m.score}
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" aria-hidden />
                            <span className="sr-only">(nouvel onglet)</span>
                          </a>
                        ))}
                        {matches.length > 3 && <span className="text-[11px] font-semibold" style={{ color: 'var(--color-text-muted)' }}>+{matches.length - 3}</span>}
                      </div>
                    ) : (
                      <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                        {notCompared > 0
                          ? `Pas encore comparé à ${notCompared} offre${notCompared > 1 ? 's' : ''} : synchronisez depuis « Sans offre correspondante ».`
                          : 'Aucune offre ouverte ne correspond à ce profil pour l’instant.'}
                      </p>
                    ))}
                    {/* Score noté sur les critères de l'offre (ADR 0061) : la phrase de l'IA, sans les lettres du résumé. */}
                    {reasonWithoutCriteria(match.reason) && <p className="text-xs italic line-clamp-2" style={{ color: 'var(--color-text-muted)' }}>« {reasonWithoutCriteria(match.reason)} »</p>}
                  </>
                ) : isAwaitingProfile(stage) ? (
                  <div role="status" className="rounded-xl p-3 text-xs flex items-center gap-2" style={{ background: 'color-mix(in srgb, var(--color-text) 4%, transparent)', border: '1px solid var(--color-border)', color: 'var(--color-text-muted)' }}>
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" style={{ color: '#E8A33D' }} aria-hidden />
                    <p>{stage === 'working' ? 'Création du profil par l’IA…' : 'Profil en attente de création : le CV est bien enregistré.'}</p>
                  </div>
                ) : (
                  <div className="rounded-xl p-3 text-xs flex items-start gap-2" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)', color: '#92400e' }}>
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Le profil n’a pas pu être créé automatiquement.</p>
                      <p className="mt-0.5">{changeable ? 'Le CV est bien enregistré. Relancez l’analyse pour créer la fiche.' : 'Le CV est bien enregistré. Le recruteur qui l’a importé peut relancer l’analyse.'}</p>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap mt-auto pt-1" onClick={e => e.stopPropagation()}>
                  {cv.profileReady && (
                    <button type="button" onClick={() => setOpenCv(cv)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-opacity hover:opacity-90" style={{ background: 'var(--color-text)', color: 'var(--color-surface)' }}><Maximize2 className="h-3.5 w-3.5" />Profil complet</button>
                  )}
                  {stage === 'failed' && changeable && (
                    <button type="button" onClick={() => reanalyse(cv)} disabled={working} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold disabled:opacity-60" style={{ background: 'var(--color-primary)', color: 'white' }}>
                      {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}Analyser à nouveau
                    </button>
                  )}
                  {cv.cvFileId && (
                    <a href={`/api/vivier-cv/${cv.cvFileId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold no-underline transition-opacity hover:opacity-90" style={{ background: 'rgba(11,29,81,0.06)', color: 'var(--color-primary)' }}><ExternalLink className="h-3.5 w-3.5" />Voir le CV</a>
                  )}
                  {/* Profil créé seulement : son nom sert au contrôle d'anonymisation de l'export. */}
                  {cvExport?.template && cv.cvFileId && cv.profileReady && (
                    <button type="button" onClick={() => setExportFor(cv)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-opacity hover:opacity-90"
                      style={{
                        background: 'color-mix(in srgb, var(--color-primary) 10%, transparent)', color: 'var(--color-primary)',
                        border: '1px solid color-mix(in srgb, var(--color-primary) 25%, transparent)',
                      }}>
                      <FileDown className="h-3.5 w-3.5" />CV format cabinet
                    </button>
                  )}
                  {cv.candidateEmail && <a href={`mailto:${cv.candidateEmail}`} aria-label="Écrire au candidat" className="p-2 rounded-xl" style={{ background: 'rgba(59,130,246,0.08)', color: '#2563eb' }}><Mail className="h-4 w-4" /></a>}
                  {cv.candidatePhone && <a href={`tel:${cv.candidatePhone}`} aria-label="Appeler le candidat" className="p-2 rounded-xl" style={{ background: 'rgba(16,185,129,0.08)', color: '#10b981' }}><Phone className="h-4 w-4" /></a>}
                  {changeable && <button type="button" onClick={() => remove(cv)} disabled={working} aria-label="Supprimer" className="ml-auto p-2 rounded-xl disabled:opacity-40" style={{ background: 'rgba(239,68,68,0.08)', color: '#ef4444' }}><Trash2 className="h-4 w-4" /></button>}
                </div>
              </div>
            )
          })}
          {shown.length === 0 && !loadError && (
            <p className="text-sm py-8 text-center col-span-full" style={{ color: 'var(--color-text-muted)' }}>
              {filters.q ? `Aucun profil ne correspond à « ${filters.q} ».` : filters.offer ? 'Aucun CV du vivier ne correspond à cette offre.' : 'Aucun CV de ce vivier.'}
            </p>
          )}
        </div>
      )}

      {data && data.pageCount > 1 && <VivierPagination page={data.page} pageCount={data.pageCount} total={data.total} disabled={navigating} onPage={goToPage} />}

      {cvExport?.template && (
        // key : choix et compte rendu remis à zéro pour chaque CV
        <EsnExportDialog key={exportFor?.$id ?? 'none'} candidate={exportFor && { id: exportFor.$id, name: exportFor.candidateName || exportFor.fileName }}
          onClose={() => setExportFor(null)} endpoint="/api/recruiter/vivier/cv-export" loadVersions={getVivierCvExportVersions}
          esn={cvExport.template.esn} generationDenied={cvExport.generationDenied} quotaLimited />
      )}

      {openCv && <CandidateProfileModal candidate={toCandidate(openCv)} vivier matchScore={displayedMatch(openCv, filters.offer, openIds, data?.offerScoreOf).score} onClose={() => setOpenCv(null)} />}
    </div>
  )
}

/** Pages du vivier : « Précédente », numéros (première, dernière, voisines de l'actuelle), « Suivante ». */
function VivierPagination({ page, pageCount, total, disabled, onPage }: {
  page: number; pageCount: number; total: number; disabled: boolean; onPage: (page: number) => void
}) {
  const button = 'inline-flex items-center justify-center gap-1 min-w-10 h-10 px-3 rounded-xl text-sm font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2'
  const idle = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }
  const first = (page - 1) * VIVIER_PAGE_SIZE + 1
  return (
    <nav aria-label="Pages du vivier" className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
      <p className="text-xs tabular-nums" style={{ color: 'var(--color-text-muted)' }}>
        Profils {first} à {Math.min(page * VIVIER_PAGE_SIZE, total)} sur {total}
      </p>
      <ul className="flex items-center gap-1.5 flex-wrap justify-center m-0 p-0 list-none">
        <li>
          <button type="button" onClick={() => onPage(page - 1)} disabled={disabled || page <= 1} className={button} style={idle}>
            <ChevronLeft className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">Précédente</span><span className="sr-only sm:hidden">Page précédente</span>
          </button>
        </li>
        {pageWindow(page, pageCount).map((p, i) => (
          <li key={p === 'gap' ? `gap-${i}` : p}>
            {p === 'gap'
              ? <span aria-hidden className="px-1 text-sm" style={{ color: 'var(--color-text-muted)' }}>…</span>
              : (
                <button type="button" onClick={() => onPage(p)} disabled={disabled} aria-current={p === page ? 'page' : undefined} aria-label={`Page ${p}`}
                  className={`${button} tabular-nums`}
                  style={p === page ? { background: 'var(--color-primary)', border: '1px solid var(--color-primary)', color: 'var(--color-primary-fg)' } : idle}>
                  {p}
                </button>
              )}
          </li>
        ))}
        <li>
          <button type="button" onClick={() => onPage(page + 1)} disabled={disabled || page >= pageCount} className={button} style={idle}>
            <span className="hidden sm:inline">Suivante</span><span className="sr-only sm:hidden">Page suivante</span><ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </li>
      </ul>
    </nav>
  )
}
