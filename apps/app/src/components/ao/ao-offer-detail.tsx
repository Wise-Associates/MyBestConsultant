'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { reasonWithoutCriteria } from '@/lib/criteria-scoring'
import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, Ban, Check, CircleStop, Copy, Download, ExternalLink, Eye, Loader2, Mail, Paperclip, Phone, RotateCcw, Send, ShieldAlert, Sparkles, Users, X } from 'lucide-react'
import { AO_CHANNEL_LABEL, type AoOfferRow } from '@/lib/ao/filters'
import { findIdentifiers, findNames } from '@/lib/ao/name-match'
import { PLAIN_EMAIL } from '@/lib/ao/origin'
import { pageFillText } from '@/lib/ao/source-page/page-fill'
import type { AoDashboardActions, AoDashboardPaths, PublicationDraft, PublicationMode, SourcedCandidate, SourcingResult } from '@/lib/ao/dashboard-types'
import type { AoContract, AoRemote } from '@/lib/ao/types'
import { STEP_PARAM, canOpenStep, clientNeedSummary, initialStep, stepFromParam, type AoStep, type AoStepState } from '@/lib/ao/offer-steps'
import { takeOpening } from '@/lib/ao/recruiter-opening'
import { RUBRIC_TITLES, TERM_LABELS, presentationProblem, writeRubrics, type OfferPresentation, type OfferRubrics } from '@/lib/ao/offer-rubrics'
import { addSkill, linkedInPostOf, removeSkill, splitSkills, type SocialPreview } from '@/lib/ao/publication-social'
import { SOCIAL_CONTEXT_MAX, type SocialEdits } from '@/lib/social-content'
import { Skeleton, SkeletonRegion } from '@mbc/ui/shared/skeleton'
import { startNavigationProgress } from '@mbc/ui/shared/navigation-progress'
import { AoDescription } from './ao-description'
import { AoOfferEssentials, AoOfferStepper } from './ao-offer-stepper'
import { ClientEmailLink, type ClientEmailProposal, type ClientEmailSetup } from './client-email'
import { CriteriaDrawer } from './criteria-editor'
import { criteriaSetProblem } from '@/lib/offer-criteria'
import { WorkBadge, type OfferPublication } from './offer-publications'
import { TrackingList } from './offer-tracking'
import type { TrackingStep } from '@/lib/ao/tracking'
import {
  BRAND, CONTRACT_LABEL, REMOTE_LABEL, STATUS_UI, control, fieldLabel, formatAmount, formatDay, optionStyle, primaryButton, secondaryButton,
} from '@/app/admin/candidats/labels'

interface Props {
  row: AoOfferRow
  actions: Pick<AoDashboardActions, 'setStatus' | 'sourcing' | 'stopTasks' | 'saveCriteria' | 'reviseCriteria' | 'suggestTitles'>
  paths: Pick<AoDashboardPaths, 'originalApi' | 'jobs'>
  /** E-mail au client rédigé par l'IA et envoyé depuis MBC (client-email.tsx) ; absent : adresses en liens « mailto: ». */
  clientEmail?: ClientEmailSetup
  /** Sous le formulaire de publication : ce que la publication déclenche dans cet espace. */
  publishNote: string
  /** Suivi de l'offre (validation, offre en ligne, LinkedIn, sourcing) et page où relancer une diffusion. */
  tracking: TrackingStep[]
  social: { href: string; label: string; jobParam?: string }
  /**
   * Préparation et publication de cette offre, tenues par la section AO (offer-publications.tsx) : elles continuent si
   * l'on passe à une autre offre ou revient à la liste, et la page rouverte les retrouve.
   */
  publication: OfferPublication
  /** Version gardée dans l'onglet relue ; avant (tout début de l'affichage), l'étape 4 l'attend. */
  draftsRestored: boolean
  /** anonymized : version anonymisée par l'IA ; raw : offre telle que reçue (à relire). */
  onPrepare: (mode: PublicationMode) => void
  /** Abandonne la préparation en cours (sa version, rédigée quand même par le serveur, est ignorée). */
  onStopPreparing: () => void
  onPublish: (draft: PublicationDraft, skillsText: string) => void
  onEdit: (patch: Pick<Partial<OfferPublication>, 'draft' | 'skillsText' | 'rubrics'>) => void
  onCancel: () => void
  /** Retour à la liste, offres précédente et suivante : dans la barre du haut, collée pendant le défilement. */
  navigation: ReactNode
  /** Offre suivante de la liste filtrée (« Plus tard », fin du parcours), sinon la liste. */
  nextHref: string | null
  listHref: string
  /** Dossier complet du client (ADR 0089) ; absent : fonction non ouverte à l'organisation, ou espace admin. */
  dossierHref?: string
  /** Bloc propre à l'espace, à l'étape 2 (recruteur affecté, côté recruteur). */
  assignment?: ReactNode
  /** Rubrique 1 : présentation de la société qui recrute ; null si elle n'a pas pu être lue. */
  presentation: OfferPresentation | null
  /** Hauteur des barres fixes de l'espace au-dessus du contenu (barre recruteur), où se colle la barre du haut. */
  stickyTop: number
}

const card = { background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' } as const
// Titres de carte : taille dans le style (la règle globale des titres de globals.css l'emporte sur les classes).
const cardTitle = { margin: 0, fontSize: 17, fontWeight: 700, lineHeight: 1.3, color: 'var(--admin-fg)' } as const
// Bouton de l'étape suivante (maquette) : anthracite ; l'orange reste réservé à « Publier l'offre ».
const darkButton = { ...secondaryButton, background: 'var(--admin-fg)', color: 'var(--admin-panel)', borderColor: 'var(--admin-fg)', fontWeight: 600 } as const
const warningBox = { color: '#b45309', background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.2)' } as const
const dangerBox = { color: '#b91c1c', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)' } as const

/** Réponse à « Que faites-vous de cet AO ? » (étape 2). */
type Decision = 'publish' | 'later' | 'ignore'

/** Champ de saisie qui a le focus : les touches 1 à 3 y écrivent, elles ne répondent pas à la question de l'étape 2. */
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}

/**
 * Page d'une offre AO (/admin/candidats/<id> ou /recruiter/parametres/boites-ao/<id>, ao-offer-page.tsx), en 5 étapes
 * (ADR 0083, règles : src/lib/ao/offer-steps.ts) : lire l'AO, décider, rédiger la version à publier, la vérifier, la
 * publier et suivre la publication. Une étape à la fois ; « L'essentiel » à droite.
 */
export function AoOfferDetail({ row, actions, paths, clientEmail, publishNote, tracking, social, publication, draftsRestored, onPrepare, onStopPreparing, onPublish, onEdit, onCancel, navigation, nextHref, listHref, dossierHref, assignment, presentation, stickyTop }: Props) {
  const router = useRouter()
  const { preview, draft, skillsText, running, rubrics } = publication
  const proposal: ClientEmailProposal | undefined = clientEmail && { ...clientEmail, offerId: row.$id }
  // Rubrique 1 : présentation manquante signalée, sans bloquer la publication (décision du 2026-12-18 : elle n'est pas
  // encore affichée sur l'offre publique).
  const presentationWarning = presentation ? presentationProblem(presentation) : null
  // Complétée dans un autre onglet : relue au retour sur la page, sans la recharger.
  const presentationMissing = !presentation || presentationWarning !== null
  useEffect(() => {
    if (!presentationMissing) return
    const reread = () => router.refresh()
    window.addEventListener('focus', reread)
    return () => window.removeEventListener('focus', reread)
  }, [presentationMissing, router])
  // Version non anonymisée : client et noms gardés volontairement, seules les coordonnées personnelles sont retirées.
  const raw = draft?.anonymized === false
  const preparingRaw = running === 'preparing' && publication.mode === 'raw'
  const [statusError, setStatusError] = useState('')
  // « Tout arrêter » : recherche de candidats en cours (étape 2), arrêt des tâches d'arrière-plan, compte rendu.
  const [sourcingComputing, setSourcingComputing] = useState(false)
  const stopSourcing = useRef<(() => void) | null>(null)
  const [stopping, setStopping] = useState(false)
  const [backgroundStopped, setBackgroundStopped] = useState(false)
  const [stopNotice, setStopNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [pending, start] = useTransition()
  const busy = pending || running !== null
  const error = statusError || publication.error
  // Critères de matching (ADR 0061) : la publication attend des critères valides (refusés aussi par le serveur).
  const criteriaProblem = draft?.criteria ? criteriaSetProblem(draft.criteria) : null
  const saveCriteria = actions.saveCriteria
  const reviseCriteria = actions.reviseCriteria
  const jobId = publication.jobId ?? row.jobId
  // Le serveur marque l'offre publiée avant de créer l'offre publique : pendant la publication, la page montre
  // l'opération en cours, pas encore le lien vers une offre qui n'existe peut-être pas.
  const published = running !== 'publishing' && (row.status === 'published' || jobId !== null)

  // Étapes : celle choisie si elle reste ouverte (une version abandonnée ferme l'étape 4, une publication terminée
  // ferme les étapes 3 et 4), sinon celle où en est l'offre.
  const stepState: AoStepState = {
    status: row.status, published, running, hasDraft: draft !== null, reviewed: !!draft?.reviewed,
    anonymized: draft ? draft.anonymized !== false : null,
  }
  // Gardée dans l'adresse : un rechargement de la page y revient (demande du 2026-12-18).
  const searchParams = useSearchParams()
  const [chosenStep, setChosenStep] = useState<AoStep>(() => stepFromParam(searchParams.get(STEP_PARAM)) ?? initialStep(stepState))
  const awaitingDraft = chosenStep === 4 && !draftsRestored && !published
  const step = canOpenStep(chosenStep, stepState) || awaitingDraft ? chosenStep : initialStep(stepState)
  const goTo = (next: AoStep) => {
    setChosenStep(next)
    const url = new URL(window.location.href)
    url.searchParams.set(STEP_PARAM, String(next))
    window.history.replaceState(null, '', url)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const nextOffer = nextHref ?? listHref
  const summary = useMemo(() => clientNeedSummary(row.description), [row.description])

  function changeStatus(status: 'to_review' | 'ignored') {
    setStatusError('')
    start(async () => {
      const res = await actions.setStatus(row.$id, status)
      if (res.error) setStatusError(res.error)
    })
  }

  // Étape 2 (maquette) : une réponse se sélectionne (clic ou touches 1 à 3, comme les questions de MBC Search), le
  // bouton du bas l'applique. Un AO ignoré arrive avec « Remettre à valider » sélectionné.
  const [decision, setDecision] = useState<Decision>(() => (row.status === 'ignored' ? 'ignore' : 'publish'))
  const decide = (choice: Decision) => {
    // « Publier une offre » mène à l'étape 3 sans rien lancer : la rédaction par l'IA coûte, elle ne part que sur le
    // choix de la version par l'utilisateur (demande du 2026-11-26).
    if (choice === 'publish') return goTo(3)
    // 3 : ignorer, ou remettre à valider un AO déjà ignoré (la même touche, la même place).
    if (choice === 'ignore') return changeStatus(row.status === 'ignored' ? 'to_review' : 'ignored')
    startNavigationProgress()
    router.push(nextOffer)
  }
  useEffect(() => {
    if (step !== 2 || published) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target)) return
      const choice = ({ '1': 'publish', '2': 'later', '3': 'ignore' } as const)[e.key as '1' | '2' | '3']
      if (!choice) return
      e.preventDefault()
      setDecision(choice)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, published])

  // Toute modification invalide la relecture : la version validée est toujours celle qui sera publiée.
  const edit = <K extends keyof PublicationDraft>(key: K, value: PublicationDraft[K]) => { if (draft) onEdit({ draft: { ...draft, [key]: value, reviewed: false } }) }
  // Rubriques 2 à 5 : gardées telles que saisies, la description publiée en est réécrite (offer-rubrics.ts).
  const editRubrics = (next: OfferRubrics) => { if (draft) onEdit({ rubrics: next, draft: { ...draft, description: writeRubrics(next), reviewed: false } }) }
  const editSkills = (value: string) => onEdit({ skillsText: value, ...(draft && { draft: { ...draft, reviewed: false } }) })
  // Textes du post LinkedIn (« Le projet », pôle) : relus et validés avec la version, comme le reste (ADR 0058).
  const editSocial = (patch: Partial<SocialEdits>) => { if (draft?.social) onEdit({ draft: { ...draft, social: { ...draft.social, ...patch }, reviewed: false } }) }
  // Autre version (anonymisée / telle que reçue) : la version en cours, peut-être modifiée, est remplacée.
  const switchMode = (mode: PublicationMode) => {
    // Version déjà choisie : « Rédiger à nouveau » la refait, pas un second clic sur sa carte.
    if (running || (draft && raw === (mode === 'raw'))) return
    if (draft && !window.confirm('Préparer l’autre version ? Celle-ci et vos modifications seront remplacées.')) return
    onPrepare(mode)
  }
  // « Rédiger à nouveau » : même version, préparée de nouveau (les modifications sont perdues).
  const redraft = () => {
    if (running || !draft) return
    if (!window.confirm('Rédiger à nouveau cette version ? Vos modifications seront perdues.')) return
    onPrepare(raw ? 'raw' : 'anonymized')
  }
  // Noms à masquer et références encore présents, champ par champ, recalculés à chaque modification.
  const risks = useMemo(() => {
    if (!draft || !preview) return []
    const fields: [string, string][] = [
      // L'ouverture « <organisation> recrute pour » nomme l'organisation qui publie : jamais signalée.
      ['titre', draft.title], ['entreprise affichée', draft.companyName], ['ville', draft.location], ['compétences', skillsText],
      ['description', takeOpening(draft.description, preview.recruiter).description],
      ['post LinkedIn, « Le projet »', draft.social?.context ?? ''],
      // Pas les critères de matching : jamais publiés ni anonymisés (décision du 2026-11-30, ADR 0061).
    ]
    // Version non anonymisée : client et références restent volontairement, seuls les noms de personnes sont signalés.
    const find = draft.anonymized === false ? findNames : findIdentifiers
    return fields.flatMap(([field, text]) => find(text, preview.watchNames).map(found => `« ${found} » (${field})`))
  }, [draft, preview, skillsText])
  const similarText = preview?.similarJobs.length
    ? `Offre similaire déjà en ligne : ${preview.similarJobs.map(j => `« ${j.title} » (${j.location})`).join(', ')}`
    : ''
  // Après la publication : diffusion LinkedIn et sourcing automatique encore en cours d'après le suivi.
  const backgroundRunning = !!actions.stopTasks && published && !backgroundStopped
    && tracking.some(s => (s.key === 'social' || s.key === 'sourcing') && s.tone === 'working')
  const stoppable = [
    running === 'preparing' && (preparingRaw ? 'la préparation de la version non anonymisée' : 'la rédaction de la version anonymisée'),
    sourcingComputing && 'la recherche de candidats',
    backgroundRunning && 'la diffusion LinkedIn et les e-mails aux candidats pas encore envoyés',
  ].filter((s): s is string => !!s)

  // Ce qui tourne dans le navigateur s'abandonne (une Server Action ne s'interrompt pas : le serveur finit la demande
  // en cours, son résultat est ignoré) ; les tâches d'arrière-plan de la publication s'arrêtent vraiment, avant d'atteindre
  // LinkedIn ou les candidats (publication-stop.ts).
  async function stopAll() {
    const done: string[] = []
    if (running === 'preparing') { onStopPreparing(); done.push('Rédaction arrêtée : sa version ne sera pas gardée.') }
    if (stopSourcing.current) { stopSourcing.current(); done.push('Recherche de candidats arrêtée : le calcul déjà demandé se termine sur le serveur, son résultat s’affichera à la prochaine ouverture.') }
    if (backgroundRunning && actions.stopTasks) {
      if (!window.confirm('Arrêter la diffusion LinkedIn pas encore envoyée et les e-mails automatiques aux candidats de cette offre ? Les e-mails arrêtés ne partiront pas plus tard ; la diffusion pourra être relancée.')) {
        if (done.length) setStopNotice({ tone: 'ok', text: done.join(' ') })
        return
      }
      setStopping(true)
      const res = await actions.stopTasks(row.$id).catch(() => ({ error: 'Arrêt impossible : connexion interrompue, réessayez.', message: undefined }))
      setStopping(false)
      if (res.error) return setStopNotice({ tone: 'error', text: [...done, res.error].join(' ') })
      setBackgroundStopped(true)
      if (res.message) done.push(res.message)
    }
    setStopNotice({ tone: 'ok', text: done.join(' ') })
  }
  // Page où relancer la diffusion : ouverte sur l'offre publique elle-même quand elle sait la montrer.
  const socialLink = social.jobParam && jobId
    ? { label: social.label, href: `${social.href}?${social.jobParam}=${encodeURIComponent(jobId)}` }
    : social
  const canPublish = !!draft && draft.reviewed && !busy && !criteriaProblem

  const errorBox = error && <p role="alert" className="text-sm m-0 p-3 rounded-lg" style={dangerBox}>{error}</p>
  // Étapes dont le bouton est en bas : l'erreur s'affiche à côté de lui, pas en haut de la page, hors de l'écran.
  const errorNearButton = (step === 2 && !published) || (step === 4 && draft !== null && preview !== null)
  // Candidats disponibles : à l'étape 2, puis avec le suivi une fois l'offre publiée.
  const showSourcing = !!actions.sourcing && step === (published ? 5 : 2)
  const showAssignment = !!assignment && step === 2

  return (
    <article aria-labelledby="ao-offer-title" className="@container space-y-5" style={{ color: 'var(--admin-fg)' }}>
      {/* Barre du haut, visible pendant tout le défilement : état, « Tout arrêter » quand quelque chose peut l'être,
          navigation (liste, offres précédente et suivante). Collée sous les barres fixes de l'espace (`stickyTop`). */}
      <div className="sticky z-10 -mx-4 sm:-mx-8 px-4 sm:px-8 py-3 flex items-center justify-between gap-3 flex-wrap"
        style={{ top: stickyTop, background: 'var(--admin-bg)', borderBottom: '1px solid var(--admin-line)' }}>
        <div className="flex items-center gap-2 ml-auto">
          {stoppable.length > 0 && (
            <button type="button" onClick={stopAll} disabled={stopping} title={`Arrêter ${stoppable.join(', ')}`}
              style={{ ...secondaryButton, padding: '8px 12px', color: '#b91c1c', borderColor: '#b91c1c55', opacity: stopping ? 0.7 : 1 }}>
              {stopping ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <CircleStop size={15} aria-hidden />}
              Tout arrêter
            </button>
          )}
          {navigation}
        </div>
        {/* Dans la barre : le compte rendu reste visible même si l'on a fait défiler la page. */}
        {stopNotice && (
          <div role="status" className="basis-full flex items-start gap-2 text-sm p-3 rounded-lg"
            style={stopNotice.tone === 'ok'
              ? { color: '#047857', background: 'rgba(4,120,87,0.06)', border: '1px solid rgba(4,120,87,0.2)' }
              : dangerBox}>
            <p className="flex-1">{stopNotice.text}</p>
            <button type="button" onClick={() => setStopNotice(null)} aria-label="Masquer ce message" className="shrink-0"><X size={14} aria-hidden /></button>
          </div>
        )}
      </div>

      {/* En-tête de la maquette : d'où vient l'AO, son intitulé, le client et le lieu ; l'état à droite. */}
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0" style={{ flex: '999 1 420px' }}>
          <p className="text-xs m-0 mb-1" style={{ color: 'var(--admin-fg-muted)' }}>
            Reçu le {formatDay(row.receivedAt)} de {row.senderName ? `${row.senderName} <${row.senderAddress}>` : row.senderAddress || 'expéditeur inconnu'}
            {row.forwardedBy ? ` · transféré par ${row.forwardedBy}` : ''}
            {row.subject ? ` · « ${row.subject} »` : ''}
            {` · ${AO_CHANNEL_LABEL[row.channel]}`}
            {row.sourceCount > 1 ? ` · reçu dans ${row.sourceCount} e-mails` : ''}
          </p>
          <h2 id="ao-offer-title" style={{ margin: 0, fontSize: 26, fontWeight: 300, lineHeight: 1.25, letterSpacing: '-0.01em', color: 'var(--admin-fg)', textWrap: 'balance' }}>{row.title}</h2>
          <p className="text-sm m-0 mt-1" style={{ color: 'var(--admin-fg-muted)' }}>{[row.companyName, row.location].filter(Boolean).join(' · ')}</p>
        </div>
        {running ? <WorkBadge work={running} /> : (
          <span className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full" style={{ color: STATUS_UI[published ? 'published' : row.status].color, background: 'var(--admin-panel-raised)' }}>
            {STATUS_UI[published ? 'published' : row.status].label}
          </span>
        )}
      </header>

      <AoOfferStepper current={step} state={stepState} onSelect={goTo} />

      {!errorNearButton && errorBox}

      {/* Largeur de la page, pas de l'écran (menu ouvert ou réduit) : « L'essentiel » passe à droite dès 54 rem. */}
      <div className="flex flex-col gap-5 @min-[54rem]:flex-row @min-[54rem]:items-start">
        <div className="min-w-0 space-y-4 @min-[54rem]:flex-[999_1_35rem]">

          {step === 1 && (
            <>
              <section className="rounded-2xl p-5" style={card}>
                <h3 style={{ ...cardTitle, marginBottom: 8 }}>Ce que demande le client</h3>
                {summary
                  ? <p className="m-0 text-[15px]" style={{ lineHeight: 1.6 }}>{summary}</p>
                  : <p className="m-0 text-sm" style={{ color: 'var(--admin-fg-muted)' }}>Pas de contexte dans l’AO : lisez le texte complet ci-dessous.</p>}
                {(row.skills.length > 0 || row.technologies.length > 0) && (
                  <div className="mt-4 space-y-3">
                    {row.skills.length > 0 && <Chips label="Compétences demandées" items={row.skills} />}
                    {row.technologies.length > 0 && <Chips label="Technologies" items={row.technologies} />}
                  </div>
                )}
              </section>
              <div className="grid md:grid-cols-2 gap-4 items-start">
                {/* key : une autre offre repart de zéro (e-mail proposé, fiche, recherche en attente). */}
                <ClientContact key={`contact-${row.$id}`} row={row} proposal={proposal} />
                {/* E-mail affiché : la carte prend toute la largeur, il serait illisible dans une demi-colonne. */}
                <section className="rounded-2xl p-5 min-w-0 md:has-[iframe]:col-span-2" style={card}>
                  <h3 style={{ ...cardTitle, marginBottom: 12 }}>Sources</h3>
                  <Originals emailId={row.emailId} attachments={row.attachments} originalApi={paths.originalApi} />
                  <SourcePage row={row} />
                  <FingerprintBadge fingerprint={row.fingerprint} />
                </section>
              </div>
              {/* Rien du client n'est montré ni cherché ici (demande du 2026-12-28) : tout est sur sa page, où la recherche part. */}
              {dossierHref && (
                <Link href={dossierHref} className="rounded-2xl p-5 min-w-0 flex items-center justify-between gap-4 no-underline border border-admin-line bg-admin-panel text-admin-fg hover:bg-admin-hover">
                  <span className="min-w-0">
                    <span className="block" style={cardTitle}>Dossier client complet</span>
                    <span className="block text-sm mt-1" style={{ color: 'var(--admin-fg-muted)' }}>Raison de l’appel d’offres, points de douleur des projets, contacts, histoire et groupe</span>
                  </span>
                  <ArrowRight size={18} aria-hidden className="shrink-0" />
                </Link>
              )}
              <details className="rounded-2xl px-5 py-4" style={card}>
                <summary className="cursor-pointer font-semibold text-sm">Texte complet de l’AO</summary>
                <div className="mt-4"><AoDescription text={row.description} /></div>
              </details>
              <StepFooter next={{ label: 'Continuer : qualifier l’AO', onClick: () => goTo(2) }} />
            </>
          )}

          {step === 2 && (
            <>
              {!published && presentationWarning && presentation && (
                <Notice tone="warning">{presentationWarning}{' '}
                  <a href={presentation.editHref} target="_blank" rel="noreferrer" className="underline font-semibold">Compléter la présentation</a>
                </Notice>
              )}
              <section className="rounded-2xl p-5" style={card}>
                <h3 style={cardTitle}>Que faites-vous de cet AO ?</h3>
                {published
                  ? <p className="text-sm mt-2" style={{ color: 'var(--admin-fg-muted)' }}>Offre publiée : le suivi est à l’étape 5.</p>
                  : (
                    <>
                      <p className="text-xs mt-1 mb-3" style={{ color: 'var(--admin-fg-muted)' }}>Touches 1 à 3 pour répondre.</p>
                      <div className="space-y-2">
                        <Choice keyHint="1" label="Publier une offre" help="Vous préparez la version à publier, puis vous la relisez" onClick={() => setDecision('publish')} selected={decision === 'publish'} disabled={pending} />
                        <Choice keyHint="2" label="Plus tard" help={nextHref ? 'L’AO reste à valider ; vous passez au suivant' : 'L’AO reste à valider ; retour à la liste'} onClick={() => setDecision('later')} selected={decision === 'later'} disabled={pending} />
                        {row.status === 'ignored'
                          ? <Choice keyHint="3" label="Remettre à valider" help="L’AO est ignoré : il revient dans la liste à valider" onClick={() => setDecision('ignore')} selected={decision === 'ignore'} disabled={pending} icon={<RotateCcw size={14} aria-hidden />} />
                          : <Choice keyHint="3" label="Ignorer" help="L’AO sort de la liste à valider ; vous pourrez le remettre" onClick={() => setDecision('ignore')} selected={decision === 'ignore'} disabled={pending} icon={<Ban size={14} aria-hidden />} />}
                      </div>
                    </>
                  )}
              </section>
            </>
          )}

          {step === 5 && (
            <>
              <p role="status" className="text-sm px-4 py-3 rounded-xl" style={{ color: '#065f46', background: 'rgba(4,120,87,0.06)', border: '1px solid rgba(4,120,87,0.2)' }}>
                <span className="font-semibold">Offre publiée.</span>
                {backgroundRunning && ' LinkedIn et les e-mails aux candidats partent en arrière-plan.'}
              </p>
              <section className="rounded-2xl p-5" style={card}>
                <div className="flex flex-wrap items-center gap-3 mb-1">
                  <h3 style={cardTitle}>Suivi de la publication</h3>
                  {/* Sans lien dans le suivi (offre introuvable, suivi illisible) : l'offre publiée reste accessible. */}
                  {!tracking.some(s => s.key === 'job' && s.url) && (
                    <a href={jobId ? `/jobs/${jobId}` : paths.jobs} target="_blank" rel="noreferrer" className="ml-auto text-sm underline">Voir l’offre publiée</a>
                  )}
                </div>
                <TrackingList steps={tracking} social={socialLink}
                  onShowCandidates={actions.sourcing ? () => document.getElementById('ao-offer-sourcing')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) : undefined} />
              </section>
            </>
          )}

          {/* Toujours monté, masqué hors de ses étapes : une recherche de candidats (une minute, par l'IA) reste « en
              cours » quand on change d'étape, et n'est pas relancée au retour. */}
          <div hidden={!showAssignment && !showSourcing} className={`grid gap-4 items-start ${showAssignment && showSourcing ? 'lg:grid-cols-2' : ''}`}>
            {showAssignment && (
              <section className="rounded-2xl p-5 min-w-0" style={card}>
                <h3 style={{ ...cardTitle, marginBottom: 12 }}>Qui s’en occupe ?</h3>
                {assignment}
              </section>
            )}
            {actions.sourcing && (
              <section hidden={!showSourcing} className="rounded-2xl p-5 min-w-0" style={card}>
                <Sourcing offerId={row.$id} sourcing={actions.sourcing} version={tracking.find(s => s.key === 'sourcing')?.text ?? ''}
                  onComputingChange={setSourcingComputing} stopRef={stopSourcing} />
              </section>
            )}
          </div>

          {step === 2 && (
            <>
              {errorNearButton && errorBox}
              <StepFooter back={() => goTo(1)} next={published ? { label: 'Voir le suivi', onClick: () => goTo(5) } : {
                label: decision === 'publish' ? 'Continuer : préparer l’offre'
                  : decision === 'later' ? (nextHref ? 'Garder à valider et passer au suivant' : 'Garder à valider')
                  : row.status === 'ignored' ? 'Remettre à valider' : 'Ignorer cet AO',
                onClick: () => decide(decision),
                disabled: pending,
              }} />
            </>
          )}

          {step === 3 && (
            <>
              <section className="rounded-2xl p-5 space-y-3" style={card}>
                <h3 style={{ ...cardTitle, marginBottom: 12 }}>Quelle version publier ?</h3>
                <div className="flex flex-wrap gap-2">
                  <ModeCard label="Anonymisée (recommandé)" help="L’IA retire le nom du client, les références et les coordonnées"
                    selected={draft ? !raw : running === 'preparing' && !preparingRaw} loading={running === 'preparing' && !preparingRaw}
                    disabled={busy} onClick={() => switchMode('anonymized')} />
                  <ModeCard label="Telle que reçue" help="Le client est nommé ; seules les coordonnées sont retirées"
                    selected={draft ? raw : preparingRaw} loading={preparingRaw} disabled={busy} onClick={() => switchMode('raw')} />
                </div>
                {!draft && !running && (
                  <p className="text-[13px] m-0" style={{ color: 'var(--admin-fg-muted)' }}>
                    Choisissez la version à préparer. La version anonymisée est rédigée par l’IA (une trentaine de secondes) ; celle telle que reçue, sans IA.
                  </p>
                )}
                {running === 'preparing' && (
                  <div className="flex flex-wrap items-center gap-3 text-sm" role="status" aria-live="polite">
                    <span style={{ color: 'var(--admin-fg-muted)' }}>
                      {preparingRaw ? 'Préparation de la version…' : 'L’IA rédige la version anonymisée : une trentaine de secondes. Rien n’est publié avant votre relecture.'}
                    </span>
                    <button type="button" onClick={onStopPreparing} style={{ ...secondaryButton, padding: '6px 12px', color: '#b91c1c', borderColor: '#b91c1c55' }}>
                      <CircleStop size={14} aria-hidden />Arrêter
                    </button>
                  </div>
                )}
                {/* Maquette : qui a rédigé, les noms retirés en étiquettes, « Rédiger à nouveau ». */}
                {draft && preview && !running && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px]" style={{ color: 'var(--admin-fg-muted)' }}>
                    {raw
                      ? <span>Offre telle que reçue, coordonnées retirées.</span>
                      : (
                        <>
                          <span className="inline-flex items-center gap-1">
                            {preview.rewrite === 'ai' && <Sparkles size={12} aria-hidden />}
                            {preview.rewrite === 'ai' ? 'Rédigée par l’IA.' : 'Préparée sans IA.'}
                          </span>
                          {preview.maskedNames.length > 0 && <span>Retirés :</span>}
                          {preview.maskedNames.map(n => (
                            <span key={n} className="px-2 py-0.5 rounded-full text-admin-fg" style={{ background: 'var(--admin-panel-raised)' }}>{n}</span>
                          ))}
                        </>
                      )}
                    <span className="ml-auto flex items-center gap-3">
                      <button type="button" onClick={onCancel} disabled={busy} className="underline" style={{ color: 'var(--admin-fg-muted)' }}>Abandonner</button>
                      <button type="button" onClick={() => redraft()} disabled={busy} style={{ ...secondaryButton, padding: '6px 12px' }}>
                        <RotateCcw size={14} aria-hidden />{raw ? 'Reprendre l’offre reçue' : 'Rédiger à nouveau'}
                      </button>
                    </span>
                  </div>
                )}
              </section>

              {draft && preview && (
                <>
                  {!raw && preview.maskedNames.length === 0 && (
                    <Notice tone="warning">Aucun nom de client connu pour cette offre : seuls les expéditeurs et l’interlocuteur du client sont masqués. Retirez vous-même tout nom du client.</Notice>
                  )}
                  {/* Les règles ne masquent que les noms connus : la personne qui relit doit le savoir. */}
                  {!raw && preview.maskedNames.length > 0 && (
                    <p className="text-[13px] m-0" style={{ color: 'var(--admin-fg-muted)' }}>
                      Les noms retirés ci-dessus, les expéditeurs extérieurs et l’interlocuteur du client sont aussi masqués à la publication. Tout autre nom du client (nom complet, sigle, nom d’usage) reste dans le texte : retirez-le.
                    </p>
                  )}
                  {raw && <Notice tone="warning">Version non anonymisée : le client, les noms et les références resteront visibles sur l’offre, dans le post LinkedIn et dans les e-mails aux candidats.</Notice>}
                  {preview.notice && <Notice tone="warning">L’IA n’a pas rédigé cette version ({preview.notice.replace(/\.$/, '')}) : le texte d’origine est repris tel quel. Relisez-le avec attention.</Notice>}
                  {/* Signalée avant d'écrire, et rappelée à la vérification. */}
                  {similarText && <Notice tone="warning">{similarText}. Vérifiez qu’il ne s’agit pas d’un doublon.</Notice>}
                  <div role="status" aria-live="polite">
                    {risks.length > 0 && (
                      <Notice tone="danger">
                        {raw ? `Noms de personnes encore présents : ${risks.join(', ')}.` : `Encore présents, à retirer : ${risks.join(', ')}. Ils identifient le client ou sa demande.`}
                      </Notice>
                    )}
                  </div>

                  {/* Figé pendant la publication : la version envoyée au serveur est celle qui a été validée. */}
                  <fieldset disabled={running === 'publishing'} className="min-w-0 p-0 border-0 space-y-4">
                    {/* Cartes de la maquette : intitulé et client, puis les 5 rubriques de l'offre (ADR 0083), compétences. */}
                    <section className="rounded-2xl p-5 grid sm:grid-cols-2 gap-4" style={card}>
                      <Field label="Intitulé du poste"><input value={draft.title} onChange={e => edit('title', e.target.value)} style={{ ...control, width: '100%' }} /></Field>
                      <Field label="Client présenté comme"><input value={draft.companyName} onChange={e => edit('companyName', e.target.value)} placeholder={raw ? 'Nom du client' : 'ex. un grand groupe bancaire'} style={{ ...control, width: '100%' }} /></Field>
                    </section>
                    <section className="rounded-2xl p-5" style={card}>
                      <RubricTitle n={1}>Présentation de la société</RubricTitle>
                      <PresentationBlock presentation={presentation} problem={presentationWarning} />
                    </section>
                    {rubrics && (
                      <>
                        <section className="rounded-2xl p-5" style={card}>
                          <RubricTitle n={2} htmlFor="ao-rubric-context">{RUBRIC_TITLES.context}</RubricTitle>
                          <textarea id="ao-rubric-context" value={rubrics.context} onChange={e => editRubrics({ ...rubrics, context: e.target.value })} rows={6}
                            style={{ ...control, width: '100%', height: 'auto', padding: 12, lineHeight: 1.55 }} />
                        </section>
                        <div className="grid lg:grid-cols-2 gap-4 items-start">
                          <section className="rounded-2xl p-5 min-w-0" style={card}>
                            <RubricTitle n={3}>{RUBRIC_TITLES.tasks}</RubricTitle>
                            <LinesEditor items={rubrics.tasks} label="Tâche ou livrable" onChange={tasks => editRubrics({ ...rubrics, tasks })} />
                          </section>
                          <section className="rounded-2xl p-5 min-w-0" style={card}>
                            <RubricTitle n={4}>{RUBRIC_TITLES.profile}</RubricTitle>
                            <LinesEditor items={rubrics.profile} label="Exigence" onChange={profile => editRubrics({ ...rubrics, profile })} />
                          </section>
                        </div>
                      </>
                    )}
                    <section className="rounded-2xl p-5" style={card}>
                      <RubricTitle n={5}>{RUBRIC_TITLES.terms}</RubricTitle>
                      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {rubrics && (['start', 'duration', 'engagement', 'experience'] as const).map(key => (
                          <Field key={key} label={TERM_LABELS[key]}>
                            <input value={rubrics.terms[key]} onChange={e => editRubrics({ ...rubrics, terms: { ...rubrics.terms, [key]: e.target.value } })}
                              style={{ ...control, width: '100%' }} />
                          </Field>
                        ))}
                        <Field label="Contrat">
                          <select value={draft.contractType} onChange={e => edit('contractType', e.target.value as AoContract)} style={{ ...control, width: '100%' }}>
                            {Object.entries(CONTRACT_LABEL).map(([k, v]) => <option key={k} value={k} style={optionStyle}>{v}</option>)}
                          </select>
                        </Field>
                        <Field label="TJM / salaire (€)">
                          <input type="number" min={0} inputMode="numeric" value={draft.salary ?? ''} onChange={e => edit('salary', e.target.value ? Math.round(Number(e.target.value)) : null)} style={{ ...control, width: '100%' }} />
                        </Field>
                        <Field label="Lieu"><input value={draft.location} onChange={e => edit('location', e.target.value)} style={{ ...control, width: '100%' }} /></Field>
                        <Field label="Télétravail">
                          <select value={draft.remote} onChange={e => edit('remote', e.target.value as AoRemote)} style={{ ...control, width: '100%' }}>
                            {Object.entries(REMOTE_LABEL).map(([k, v]) => <option key={k} value={k} style={optionStyle}>{v}</option>)}
                          </select>
                        </Field>
                      </div>
                      {/* Autres lignes de modalités lues dans l'AO (« Astreintes… ») : gardées et modifiables. */}
                      {rubrics && rubrics.terms.other.length > 0 && (
                        <div className="mt-4">
                          <p className="text-xs m-0 mb-1.5" style={{ color: 'var(--admin-fg-muted)' }}>Autres modalités</p>
                          <LinesEditor items={rubrics.terms.other} label="Modalité" onChange={other => editRubrics({ ...rubrics, terms: { ...rubrics.terms, other } })} />
                        </div>
                      )}
                      <p className="text-xs m-0 mt-3" style={{ color: 'var(--admin-fg-muted)' }}>Un champ laissé vide n’apparaît pas dans l’offre.</p>
                    </section>
                    <section className="rounded-2xl p-5" style={card}>
                      <h3 style={{ ...cardTitle, marginBottom: 10 }}>Compétences <span className="text-xs font-normal" style={{ color: 'var(--admin-fg-muted)' }}>(10 au plus)</span></h3>
                      <SkillsEditor value={skillsText} onChange={editSkills} />
                    </section>
                    {/* Jamais publiés : les modifier ne remet pas en cause la relecture de la version. Éditeur dans un panneau à droite. */}
                    {draft.criteria && (
                      <CriteriaDrawer tone="admin" criteria={draft.criteria} source={preview.criteriaSource} notice={preview.criteriaNotice}
                        onChange={criteria => onEdit({ draft: { ...draft, criteria } })}
                        save={saveCriteria && (criteria => saveCriteria(row.$id, criteria))}
                        revise={reviseCriteria && (input => reviseCriteria(row.$id, input))} suggestTitles={actions.suggestTitles}
                        className="rounded-2xl p-5" style={card} />
                    )}
                  </fieldset>
                </>
              )}
              <StepFooter back={() => goTo(2)} next={{ label: 'Continuer : publier l’offre', onClick: () => goTo(4), disabled: !draft || running === 'preparing' }} />
            </>
          )}

          {step === 4 && draft && preview && (
            <>
              <div className="grid md:grid-cols-2 gap-4">
                <section className="rounded-2xl p-5" style={card}>
                  <h3 style={{ ...cardTitle, marginBottom: 12 }}>Vérifications</h3>
                  <ul className="space-y-2.5 text-sm m-0 p-0 list-none">
                    <Check1 ok={risks.length === 0}>
                      {risks.length === 0
                        ? (raw ? 'Aucun nom de personne connu dans l’offre et le post' : 'Aucun nom connu du client ni référence dans l’offre et le post. Vérifiez à la lecture les autres noms (sigle, nom d’usage).')
                        : `Encore présents : ${risks.join(', ')}`}
                    </Check1>
                    {raw && <Check1 ok={false}>Le client est nommé dans l’offre et le post</Check1>}
                    {similarText && <Check1 ok={false}>{similarText}</Check1>}
                    {criteriaProblem && <Check1 ok={false}>Critères de matching à corriger (étape 3)</Check1>}
                    {presentationWarning && <Check1 ok={false}>{presentationWarning}</Check1>}
                  </ul>
                </section>
                <section className="rounded-2xl p-5" style={card}>
                  <h3 style={{ ...cardTitle, marginBottom: 12 }}>À la publication</h3>
                  <p className="text-sm m-0" style={{ color: 'var(--admin-fg-muted)' }}>{publishNote}</p>
                </section>
              </div>
              <PublicationPreviews draft={draft} skills={skillsText} social={preview.social} hiddenNames={preview.hiddenNames} onSocial={editSocial}
                presentation={presentationWarning ? null : presentation} frozen={running === 'publishing'} />
              <label className="flex items-start gap-3 p-4 rounded-xl cursor-pointer text-sm text-admin-fg" style={card}>
                <input type="checkbox" checked={draft.reviewed} disabled={running === 'publishing'} onChange={e => onEdit({ draft: { ...draft, reviewed: e.target.checked } })}
                  className="mt-0.5 h-4 w-4 shrink-0" style={{ accentColor: BRAND }} />
                <span>
                  <span className="font-semibold">J’ai relu l’offre et le post.</span>{' '}
                  <span style={{ color: 'var(--admin-fg-muted)' }}>
                    {raw ? 'Le client peut y être nommé ; ni coordonnée ni nom de personne à taire.' : 'Aucun nom de société, aucune référence ni coordonnée.'} Toute modification décoche cette case.
                  </span>
                </span>
              </label>
              {errorNearButton && errorBox}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button type="button" onClick={() => goTo(3)} disabled={running === 'publishing'} style={secondaryButton}><ArrowLeft size={15} aria-hidden />Retour</button>
                <span className="flex-1" />
                <span role="status" aria-live="polite" className="text-xs" style={{ color: 'var(--admin-fg-muted)' }}>
                  {running === 'publishing' ? 'Création de l’offre, diffusion et recherche de candidats : une minute ou plus.' : !draft.reviewed ? 'Cochez la case de relecture pour publier.' : criteriaProblem ? 'Corrigez les critères de matching (étape 3) pour publier.' : ''}
                </span>
                <button type="button" onClick={() => onPublish(draft, skillsText)} disabled={!canPublish}
                  style={{ ...primaryButton, opacity: canPublish ? 1 : 0.5, cursor: canPublish ? 'pointer' : 'not-allowed' }}>
                  {running === 'publishing' ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" /> : <Send size={15} />}
                  {running === 'publishing' ? 'Publication en cours…' : 'Publier l’offre'}
                </button>
              </div>
            </>
          )}

          {step === 5 && (
            <section className="rounded-2xl px-5 py-4 flex flex-wrap items-center gap-3" style={card}>
              <span className="flex-1 text-sm" style={{ color: 'var(--admin-fg-muted)' }}>{nextHref ? 'AO suivant de la liste' : 'Dernier AO de la liste'}</span>
              <Link href={nextOffer} onClick={() => startNavigationProgress()} style={{ ...darkButton, textDecoration: 'none' }}>
                {nextHref ? 'Lire l’AO suivant' : 'Retour à la liste'}<ArrowRight size={15} aria-hidden />
              </Link>
            </section>
          )}
        </div>

        {/* Écran étroit : avant le contenu tant qu'on lit et décide (montant, date limite), après quand on rédige. */}
        <aside aria-label="L’essentiel de l’AO" className={`min-w-0 space-y-4 @min-[54rem]:order-none @min-[54rem]:flex-[1_1_17.5rem] ${step <= 2 ? 'order-first' : ''}`}>
          <AoOfferEssentials row={row} />
        </aside>
      </div>
    </article>
  )
}

/** Boutons de bas d'étape : « Retour » à gauche, l'étape suivante à droite. */
function StepFooter({ back, next }: { back?: () => void; next?: { label: string; onClick: () => void; disabled?: boolean } }) {
  return (
    <div className="flex flex-wrap items-center gap-3 pt-1">
      {back && <button type="button" onClick={back} style={secondaryButton}><ArrowLeft size={15} aria-hidden />Retour</button>}
      <span className="flex-1" />
      {next && (
        <button type="button" onClick={next.onClick} disabled={next.disabled}
          style={{ ...darkButton, opacity: next.disabled ? 0.5 : 1, cursor: next.disabled ? 'not-allowed' : 'pointer' }}>
          {next.label}<ArrowRight size={15} aria-hidden />
        </button>
      )}
    </div>
  )
}

/** Réponse à la question de l'étape 2 : sélectionnée ici, appliquée par le bouton du bas. */
function Choice({ keyHint, label, help, onClick, disabled, selected, icon }: {
  keyHint: string; label: string; help: string; onClick: () => void; disabled?: boolean; selected?: boolean; icon?: ReactNode
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={!!selected}
      className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ background: selected ? 'var(--admin-panel-raised)' : 'var(--admin-panel)', border: `${selected ? 2 : 1}px solid ${selected ? 'var(--admin-fg)' : 'var(--admin-line-strong)'}`, color: 'var(--admin-fg)', opacity: disabled ? 0.6 : 1 }}>
      <kbd className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-[13px] font-semibold"
        style={selected
          ? { background: 'var(--admin-fg)', color: 'var(--admin-panel)', fontFamily: 'inherit' }
          : { border: '1px solid var(--admin-line-strong)', color: 'var(--admin-fg-muted)', fontFamily: 'inherit' }}>{keyHint}</kbd>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-semibold text-[15px]">{icon}{label}</span>
        <span className="block text-[13px]" style={{ color: 'var(--admin-fg-muted)' }}>{help}</span>
      </span>
    </button>
  )
}

/** Version à préparer (étape 3) : choisie, en préparation ou à choisir. */
function ModeCard({ label, help, selected, loading, disabled, onClick }: {
  label: string; help: string; selected: boolean; loading: boolean; disabled: boolean; onClick: () => void
}) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} disabled={disabled && !selected}
      className="flex-1 basis-60 px-4 py-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ background: 'var(--admin-panel)', border: `${selected ? 2 : 1}px solid ${selected ? 'var(--admin-fg)' : 'var(--admin-line-strong)'}`, color: 'var(--admin-fg)', cursor: disabled ? 'default' : 'pointer' }}>
      <span className="flex items-center gap-2 font-semibold text-[15px]">
        {loading ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : selected ? <Check size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        {label}
      </span>
      <span className="block text-[13px]" style={{ color: 'var(--admin-fg-muted)' }}>{help}</span>
    </button>
  )
}

function Notice({ tone, children }: { tone: 'warning' | 'danger'; children: ReactNode }) {
  const Icon = tone === 'danger' ? ShieldAlert : AlertTriangle
  return (
    <div className="flex gap-2 text-sm p-3 rounded-lg" style={tone === 'danger' ? dangerBox : warningBox}>
      <Icon size={16} className="shrink-0 mt-0.5" aria-hidden />
      <p className="m-0">{children}</p>
    </div>
  )
}

/** Ligne de la liste « Vérifications » : coche verte, ou point d'attention orange. */
function Check1({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold"
        style={ok ? { background: 'rgba(4,120,87,0.1)', color: '#047857' } : { background: 'rgba(180,83,9,0.1)', color: '#b45309' }}>
        {ok ? <Check size={12} strokeWidth={3} aria-label="Vérifié" /> : <span aria-label="À vérifier">!</span>}
      </span>
      <span>{children}</span>
    </li>
  )
}

function Chips({ label, items }: { label: string; items: string[] }) {
  return (
    <div>
      <p style={fieldLabel}>{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map(s => <span key={s} className="text-xs px-2 py-1 rounded-md" style={{ background: 'var(--admin-panel-raised)' }}>{s}</span>)}
      </div>
    </div>
  )
}

/** Titre d'une rubrique de l'offre (maquette) : son numéro dans une pastille, puis son nom. */
function RubricTitle({ n, htmlFor, children }: { n: number; htmlFor?: string; children: ReactNode }) {
  const text = <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--admin-fg)' }}>{children}</span>
  return (
    <div className="flex items-center gap-2.5 mb-3">
      <span aria-hidden className="shrink-0 w-[26px] h-[26px] rounded-full flex items-center justify-center text-[13px] font-bold"
        style={{ background: `${BRAND}1A`, color: '#9a3412' }}>{n}</span>
      {htmlFor ? <label htmlFor={htmlFor}>{text}</label> : <h3 style={{ margin: 0 }}>{text}</h3>}
    </div>
  )
}

/**
 * Liste modifiable ligne par ligne (rubriques 3 et 4, autres modalités) : × retire une ligne, « Ajouter une ligne » en
 * ajoute une vide. Les lignes vides ne sont pas publiées (writeRubrics).
 */
function LinesEditor({ items, label, onChange }: { items: string[]; label: string; onChange: (items: string[]) => void }) {
  return (
    <div className="space-y-1.5">
      {items.map((item, i) => (
        <div key={i} className="flex items-center gap-1.5">
          {/* Ligne longue (offre telle que reçue : un paragraphe entier) lisible en entier : la zone grandit avec le texte. */}
          <textarea aria-label={`${label} ${i + 1}`} value={item} onChange={e => onChange(items.map((v, j) => (j === i ? e.target.value : v)))}
            rows={Math.min(5, Math.max(1, Math.ceil(item.length / 42)))}
            style={{ ...control, width: '100%', height: 'auto', padding: '8px 12px', lineHeight: 1.45, resize: 'none' }} />
          <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Retirer la ligne ${i + 1}`}
            className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg" style={{ color: 'var(--admin-fg-muted)' }}>
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...items, ''])} className="text-[13px] font-semibold py-1.5" style={{ color: '#c2410c' }}>
        + Ajouter une ligne
      </button>
    </div>
  )
}

/**
 * Rubrique 1 : présentation de la société qui recrute, en lecture seule (marque employeur de l'organisation, ou
 * présentation de Wise Associates). La compléter ouvre sa page dans un nouvel onglet : celle-ci garde la version en
 * cours de rédaction.
 */
function PresentationBlock({ presentation, problem }: { presentation: OfferPresentation | null; problem: string | null }) {
  if (!presentation) {
    return <p className="text-sm m-0" style={{ color: '#b91c1c' }}>Présentation illisible pour le moment : rechargez la page dans quelques instants.</p>
  }
  const edit = (
    <a href={presentation.editHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-semibold underline" style={{ color: '#c2410c' }}>
      {problem ? 'Compléter la présentation' : 'Modifier la présentation'}<ExternalLink size={12} aria-hidden />
    </a>
  )
  if (problem) {
    return (
      <div className="space-y-2">
        <Notice tone="warning">{problem}</Notice>
        {edit}
      </div>
    )
  }
  const initials = presentation.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('')
  return (
    <div className="flex gap-3.5 items-start">
      {presentation.logoUrl
        // eslint-disable-next-line @next/next/no-img-element -- logo du bucket des logos (isLogoFileUrl), affiché tel quel
        ? <img src={presentation.logoUrl} alt={`Logo de ${presentation.name}`} className="shrink-0 w-14 h-14 rounded-xl object-contain" style={{ border: '1px solid var(--admin-line)', background: 'var(--admin-panel)' }} />
        : <span aria-hidden className="shrink-0 w-14 h-14 rounded-xl flex items-center justify-center font-bold" style={{ background: 'var(--admin-fg)', color: 'var(--admin-panel)' }}>{initials || '—'}</span>}
      <div className="min-w-0">
        <p className="m-0 font-semibold">{presentation.name}</p>
        <p className="m-0 mt-1 text-sm whitespace-pre-line" style={{ lineHeight: 1.55 }}>{presentation.about}</p>
        <div className="mt-2">{edit}</div>
      </div>
    </div>
  )
}

/**
 * Compétences en étiquettes (maquette) : × retire, « Ajouter… » ajoute à Entrée, à la virgule ou en quittant le champ.
 * Le texte saisi reste la source (séparé par des virgules), comme pour la publication.
 */
function SkillsEditor({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const [typed, setTyped] = useState('')
  const skills = splitSkills(value)
  const add = () => {
    if (!typed.trim()) return
    onChange(addSkill(value, typed))
    setTyped('')
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {skills.map((s, i) => (
        <span key={`${s}-${i}`} className="inline-flex items-center gap-0.5 pl-2.5 pr-1 py-1 rounded-full text-[13px] text-admin-fg" style={{ background: 'var(--admin-panel-raised)', border: '1px solid var(--admin-line)' }}>
          {s}
          <button type="button" onClick={() => onChange(removeSkill(value, i))} aria-label={`Retirer ${s}`}
            className="inline-flex items-center justify-center w-5 h-5 rounded-full" style={{ color: 'var(--admin-fg-muted)' }}>
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      {skills.length < 10 && (
        <input value={typed} onChange={e => setTyped(e.target.value)} onBlur={add} aria-label="Ajouter une compétence" placeholder="Ajouter…"
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() } }}
          className="text-[13px] px-3 rounded-full outline-none" style={{ height: 30, width: 140, background: 'var(--admin-panel)', border: '1px dashed var(--admin-line-strong)', color: 'var(--admin-fg)' }} />
      )}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs mb-1.5" style={{ color: 'var(--admin-fg-muted)' }}>{label}</span>
      {children}
    </label>
  )
}

/**
 * Ce que la publication mettra en ligne, mis à jour à chaque modification : l'offre publique et le post LinkedIn
 * (ADR 0058), dans deux onglets (demande du 2026-11-26 : côte à côte, ils étaient trop serrés), relus et validés
 * ensemble par la case « J'ai relu ».
 */
function PublicationPreviews({ draft, skills, social, hiddenNames, onSocial, presentation, frozen }: {
  draft: PublicationDraft; skills: string; social: SocialPreview; hiddenNames: string[][]; onSocial: (patch: Partial<SocialEdits>) => void
  presentation: OfferPresentation | null
  /** Publication en cours : la version envoyée est celle qui a été validée, plus rien ne se modifie. */
  frozen: boolean
}) {
  const [tab, setTab] = useState<PreviewTab>('offer')
  const tabRefs = useRef<Record<PreviewTab, HTMLButtonElement | null>>({ offer: null, linkedin: null })
  // Flèches gauche / droite entre les onglets (motif « tabs » de l'ARIA). Touche consommée : sur la page de l'offre, les
  // mêmes flèches passent à l'offre précédente ou suivante (ao-offer-page.tsx ignore une touche déjà traitée).
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    const next: PreviewTab = tab === 'offer' ? 'linkedin' : 'offer'
    setTab(next)
    tabRefs.current[next]?.focus()
  }
  return (
    <section aria-label="Aperçu de la publication" className="rounded-2xl p-5 min-w-0" style={card}>
      <div role="tablist" aria-label="Aperçu de la publication" onKeyDown={onKey} className="flex gap-1 mb-4" style={{ borderBottom: '1px solid var(--admin-line)' }}>
        {PREVIEW_TABS.map(t => (
          <button key={t.key} type="button" role="tab" id={`ao-preview-tab-${t.key}`} aria-controls={`ao-preview-panel-${t.key}`}
            aria-selected={tab === t.key} tabIndex={tab === t.key ? 0 : -1} ref={el => { tabRefs.current[t.key] = el }}
            onClick={() => setTab(t.key)}
            className="px-3.5 py-2.5 -mb-px text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ color: tab === t.key ? 'var(--admin-fg)' : 'var(--admin-fg-muted)', fontWeight: tab === t.key ? 600 : 500, borderBottom: `2px solid ${tab === t.key ? BRAND : 'transparent'}` }}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`ao-preview-panel-${tab}`} aria-labelledby={`ao-preview-tab-${tab}`}>
        {tab === 'offer'
          ? <PublicationPreviewCard draft={draft} skills={skills} presentation={presentation} />
          : <LinkedInPostPreview draft={draft} skills={skills} social={social} hiddenNames={hiddenNames} onSocial={onSocial} frozen={frozen} />}
      </div>
    </section>
  )
}

type PreviewTab = 'offer' | 'linkedin'

const PREVIEW_TABS: { key: PreviewTab; label: string }[] = [{ key: 'offer', label: 'Offre publique' }, { key: 'linkedin', label: 'Post LinkedIn' }]

/**
 * Post LinkedIn tel que la diffusion le publiera : version publiée (mêmes règles que la publication) et même code que la
 * diffusion (linkedInPostOf), avec les textes relus ici. Seuls « Le projet » et le pôle se modifient ; le reste suit
 * l'offre et les réglages (plateforme, marque employeur de l'organisation).
 */
function LinkedInPostPreview({ draft, skills, social, hiddenNames, onSocial, frozen }: {
  draft: PublicationDraft; skills: string; social: SocialPreview; hiddenNames: string[][]; onSocial: (patch: Partial<SocialEdits>) => void
  frozen: boolean
}) {
  const { settings } = social
  const copy = draft.social
  const post = useMemo(() => (settings && copy ? linkedInPostOf(draft, skills, settings, hiddenNames) : null), [draft, skills, settings, copy, hiddenNames])
  if (!settings || !copy) {
    return (
      <div className="flex gap-2 text-sm p-3 rounded-lg" style={{ color: 'var(--admin-fg-muted)', background: 'var(--admin-bg)', border: '1px solid var(--admin-line)' }}>
        <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden />
        <p>{social.off || 'Le post LinkedIn n’a pas été préparé avec cette version : s’il part, l’IA le rédigera à la publication.'}</p>
      </div>
    )
  }
  const projectId = 'ao-social-project'
  return (
    <div className="space-y-4">
      {social.notice && (
        <div className="flex gap-2 text-sm p-3 rounded-lg" style={{ color: '#b45309', background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.2)' }}>
          <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden />
          <p>« Le projet » et les hashtags ont été préparés sans IA ({social.notice}) : complétez « Le projet » si besoin.</p>
        </div>
      )}
      {/* Le post et ce qui s'y modifie : côte à côte quand la carte est assez large, sinon l'un sous l'autre. */}
      <div className="flex flex-wrap items-start gap-5">
        {post === null
          ? (
            <p className="min-w-0 flex-[3_1_30rem] text-sm p-3 rounded-lg" style={{ color: 'var(--admin-fg-muted)', background: 'var(--admin-bg)', border: '1px solid var(--admin-line)' }}>
              Complétez la version (titre, entreprise affichée, description de 20 caractères au moins) pour voir le post.
            </p>
          )
          : (
            <article aria-label="Post LinkedIn" className="min-w-0 flex-[3_1_30rem] rounded-xl p-5" style={{ background: 'var(--admin-bg)', border: '1px solid var(--admin-line)' }}>
              <p className="text-sm text-admin-fg whitespace-pre-wrap break-words" style={{ lineHeight: 1.55 }}>{post}</p>
            </article>
          )}
        <div className="min-w-0 flex-[2_1_20rem] space-y-4">
          <p className="text-xs" style={{ color: 'var(--admin-fg-muted)' }}>
            {post !== null && `${post.length.toLocaleString('fr-FR')} caractères sur 3 000 (limite de LinkedIn). Une offre trop longue est raccourcie section par section, avec un renvoi vers l’offre. `}
            {settings.fromPlatform
              ? 'Appel d’offres anonymisé : le contexte s’ouvre par « Wise Associates recrute pour… », sans la présentation de Wise Associates. Hashtags par défaut : réglages « Réseaux sociaux » de la plateforme.'
              : 'Appel d’offres anonymisé : le contexte s’ouvre par « <votre organisation> recrute pour… », sans la présentation de votre organisation.'}
            {' '}Les noms du client restés dans le texte sont masqués comme à la publication.
          </p>
          <label className="block" htmlFor={projectId}>
            <span style={{ ...fieldLabel, display: 'block' }}>Le projet (contexte du post)</span>
            <textarea id={projectId} value={copy.context} maxLength={SOCIAL_CONTEXT_MAX} rows={3} disabled={frozen}
              onChange={e => onSocial({ context: e.target.value })}
              placeholder="Vide : l’accroche de l’offre sert de projet."
              style={{ ...control, width: '100%', height: 'auto', padding: 12, lineHeight: 1.55 }} />
            <span className="block text-xs mt-1" style={{ color: 'var(--admin-fg-muted)' }}>{copy.context.length} / {SOCIAL_CONTEXT_MAX} caractères</span>
          </label>
        </div>
      </div>
    </div>
  )
}

/** Aperçu de l'offre telle qu'elle sera publiée, mis à jour à chaque modification : c'est ce qui est relu et validé. */
function PublicationPreviewCard({ draft, skills, presentation }: { draft: PublicationDraft; skills: string; presentation: OfferPresentation | null }) {
  const tags = splitSkills(skills)
  const facts = [CONTRACT_LABEL[draft.contractType], REMOTE_LABEL[draft.remote], draft.salary ? formatAmount(draft.salary, draft.contractType) : '']
    .filter(Boolean)
  return (
    <div>
      <article aria-label="Offre publique" className="space-y-4">
        <header className="space-y-1">
          <h4 className="text-lg font-bold text-admin-fg" style={{ textWrap: 'balance' }}>{draft.title || 'Titre de l’offre'}</h4>
          <p className="text-sm" style={{ color: 'var(--admin-fg-muted)' }}>{[draft.companyName, draft.location].filter(Boolean).join(' · ')}</p>
        </header>
        {facts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {facts.map(f => <span key={f} className="text-xs font-medium px-2.5 py-1 rounded-full text-admin-fg" style={{ background: `${BRAND}1A` }}>{f}</span>)}
          </div>
        )}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tags.map(t => <span key={t} className="text-xs px-2 py-1 rounded-md text-admin-fg" style={{ background: 'var(--admin-panel)', border: '1px solid var(--admin-line)' }}>{t}</span>)}
          </div>
        )}
        {/* Rubrique 1 : montrée ici (décision du 2026-11-26), publiée sur l'offre et le post avec la tranche 3 (ADR 0083). */}
        {presentation && (
          <section className="pt-4 space-y-1" style={{ borderTop: '1px solid var(--admin-line)' }}>
            <h5 className="m-0 text-sm font-semibold text-admin-fg">Présentation de la société</h5>
            <p className="m-0 max-w-4xl text-sm whitespace-pre-line" style={{ lineHeight: 1.55 }}>{presentation.about}</p>
            <p className="m-0 text-xs" style={{ color: 'var(--admin-fg-muted)' }}>Pas encore affichée sur l’offre publique : elle le sera avec la prochaine version.</p>
          </section>
        )}
        <div className="pt-4" style={{ borderTop: '1px solid var(--admin-line)' }}>
          <AoDescription text={draft.description} />
        </div>
      </article>
    </div>
  )
}

const contactLink = 'inline-flex items-center gap-1.5 hover:underline break-all'

/**
 * Interlocuteur du client lu dans l'e-mail (nom, fonction, e-mail, téléphone). Sans contact lu (offre plus ancienne,
 * tableau joint), l'expéditeur de l'e-mail d'origine, signalé comme tel.
 */
function ClientContact({ row, proposal }: { row: AoOfferRow; proposal?: ClientEmailProposal }) {
  // Veille : l'expéditeur est notre scanner, pas le client.
  const fallback = !row.contact && row.senderAddress && row.channel !== 'scraping'
    ? { name: row.senderName, role: '', email: row.senderAddress, phone: '' }
    : null
  const contact = row.contact ?? fallback
  return (
    <section className="rounded-2xl p-5 min-w-0" style={card}>
      <h3 style={cardTitle}>Interlocuteur du client</h3>
      <p className="text-xs m-0 mb-3" style={{ color: 'var(--admin-fg-muted)' }}>{fallback ? 'Expéditeur de l’e-mail · interne, jamais publié' : 'Interne, jamais publié'}</p>
      {contact
        ? (
          <div className="text-sm space-y-0.5">
            {contact.name && <p className="m-0 font-semibold">{contact.name}</p>}
            {contact.role && <p className="m-0" style={{ color: 'var(--admin-fg-muted)' }}>{contact.role}</p>}
            {/* Lien seulement pour une adresse simple : une adresse avec « ? » ou « % » pourrait ajouter un destinataire caché. */}
            {contact.email && (PLAIN_EMAIL.test(contact.email)
              ? <p className="m-0 pt-1"><ClientEmailLink email={contact.email} name={contact.name} proposal={proposal} /></p>
              : <p className="m-0 pt-1 break-all">{contact.email}</p>)}
            {contact.phone && <p className="m-0"><a href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`} className={contactLink}><Phone size={13} aria-hidden className="shrink-0" />{contact.phone}</a></p>}
          </div>
        )
        : <p className="text-sm m-0" style={{ color: 'var(--admin-fg-muted)' }}>Aucun interlocuteur lu dans l’e-mail.</p>}
    </section>
  )
}

/** Annonce d'origine de l'AO (lien) et ce que sa lecture par le serveur a complété (ADR 0031). */
function SourcePage({ row }: { row: AoOfferRow }) {
  if (!row.sourceUrl) return null
  return (
    <div className="mt-3">
      <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className={`${contactLink} text-sm font-medium`} title={row.sourceUrl}>
        <ExternalLink size={13} aria-hidden className="shrink-0" />Annonce d’origine · {hostOf(row.sourceUrl)}
      </a>
      {/* Ce qui a été complété, à vérifier avant de publier, ou pourquoi elle n'a pas été lue. Orange : des champs de
          l'offre ne viennent pas de l'e-mail. */}
      {row.pageFill && (
        <p className="m-0 mt-1 text-xs" style={{ color: row.pageFill.status === 'filled' ? '#b45309' : 'var(--admin-fg-muted)' }}
          title={`Le ${formatDay(row.pageFill.at)}`}>
          {pageFillText(row.pageFill)}
        </p>
      )}
    </div>
  )
}

/** Domaine du lien, plus lisible qu'une longue adresse (complète en infobulle). */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * E-mail d'origine et pièces jointes, relus dans la boîte au clic (vérification de l'authenticité : en-têtes, DKIM).
 * Téléchargés par fetch : une erreur (e-mail supprimé de la boîte…) s'affiche ici au lieu d'être enregistrée en fichier.
 * « Afficher l'e-mail » le montre dans la page, nettoyé et isolé (route `?vue=html`, email-view.ts) : chargé seulement
 * à la demande, chaque affichage relisant la boîte.
 */
function Originals({ emailId, attachments, originalApi }: { emailId: string; attachments: string[]; originalApi: string }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [viewing, setViewing] = useState(false)
  const [viewLoaded, setViewLoaded] = useState(false)
  const base = `${originalApi}/${encodeURIComponent(emailId)}`
  const viewUrl = `${base}?vue=html`
  const files: { key: string; label: string; url: string; filename: string; title?: string }[] = [
    { key: 'eml', label: 'E-mail d’origine (.eml)', url: base, filename: `ao-${emailId}.eml` },
    // Version nettoyée de « Afficher l'e-mail », lisible dans un navigateur sans logiciel de messagerie.
    { key: 'html', label: 'E-mail d’origine (.html)', url: `${base}?format=html`, filename: `ao-${emailId}.html`,
      title: 'Version lisible dans un navigateur : sans scripts ni images distantes' },
    ...attachments.map(name => ({ key: name, label: name, url: `${base}?attachment=${encodeURIComponent(name)}`, filename: name })),
  ]
  const download = async (file: (typeof files)[number]) => {
    setBusy(file.key)
    setError('')
    try {
      const res = await fetch(file.url)
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? `Téléchargement impossible (${res.status}).`)
        return
      }
      const url = URL.createObjectURL(await res.blob())
      const link = Object.assign(document.createElement('a'), { href: url, download: file.filename })
      link.click()
      URL.revokeObjectURL(url)
    } catch {
      setError('Téléchargement impossible : connexion interrompue, réessayez.')
    } finally {
      setBusy(null)
    }
  }
  return (
    <section>
      <p className="text-xs m-0 mb-2" style={{ color: 'var(--admin-fg-muted)' }}>Relus dans la boîte de réception à chaque ouverture.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => { setViewing(v => !v); setViewLoaded(false) }} aria-expanded={viewing} aria-controls="ao-original-view"
          style={{ ...secondaryButton, fontSize: 13 }}>
          <Mail size={14} aria-hidden />{viewing ? 'Masquer l’e-mail' : 'Afficher l’e-mail'}
        </button>
        {files.map(file => (
          <button key={file.key} type="button" onClick={() => download(file)} disabled={busy !== null} title={file.title} style={{ ...secondaryButton, fontSize: 13 }}>
            {busy === file.key ? <Loader2 size={14} className="animate-spin" /> : file.key === 'eml' || file.key === 'html' ? <Download size={14} /> : <Paperclip size={14} />}
            <span className="break-all text-left">{file.label}</span>
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm mt-2" style={{ color: '#b91c1c' }}>{error}</p>}
      {viewing && (
        <div id="ao-original-view" className="mt-3 space-y-2">
          <div className="flex items-center justify-between gap-3 flex-wrap text-xs" style={{ color: 'var(--admin-fg-muted)' }}>
            {/* Le contenu du cadre (e-mail ou message d'erreur) est illisible pour la page : seul le chargement est suivi. */}
            <span aria-live="polite">
              {viewLoaded ? 'Scripts désactivés et images distantes masquées dans cet affichage.' : 'Lecture de l’e-mail dans la boîte…'}
            </span>
            <a href={viewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
              <ExternalLink size={13} aria-hidden />Ouvrir dans un nouvel onglet
            </a>
          </div>
          <div className="relative">
            {/* Sandbox sans allow-scripts ni allow-same-origin : le contenu de l'expéditeur ne peut rien exécuter ni lire de la page. */}
            <iframe src={viewUrl} title="E-mail d’origine" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer"
              onLoad={() => setViewLoaded(true)} className="w-full rounded-lg"
              style={{ height: '70vh', minHeight: 360, border: '1px solid var(--admin-line)', background: '#fff' }} />
            {/* Pendant la lecture dans la boîte (plusieurs secondes) : l'e-mail en gris, en-tête puis texte. */}
            {!viewLoaded && (
              <div aria-hidden className="absolute inset-0 rounded-lg overflow-hidden" style={{ border: '1px solid var(--admin-line)', background: 'var(--admin-panel)' }}>
                <div className="px-5 py-4 space-y-2.5" style={{ background: 'var(--admin-bg)', borderBottom: '1px solid var(--admin-line)' }}>
                  {[56, 44, 36, 64].map((w, i) => (
                    <div key={i} className="flex gap-4"><Skeleton tone="admin" className="h-3 w-12" /><Skeleton tone="admin" className="h-3" style={{ width: `${w}%` }} /></div>
                  ))}
                </div>
                <div className="p-5 space-y-3">
                  <Skeleton tone="admin" className="h-5 w-1/2" />
                  {[100, 96, 92, 98, 70].map((w, i) => <Skeleton key={i} tone="admin" className="h-3.5" style={{ width: `${w}%` }} />)}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

const ORIGIN_LABEL: Record<SourcedCandidate['origin'], string> = { pool: 'Base candidats', vivier: 'Vivier', application: 'Candidature' }

/**
 * « Sourcing » : les 5 meilleurs candidats notés 65 ou plus, avec la raison donnée par l'IA. Le résultat enregistré est
 * lu à l'ouverture (matching de la publication, ou dernier calcul à la demande) : aucun appel d'IA tant qu'on ne clique
 * pas sur « Trouver des candidats » / « Recalculer » (un appel d'IA, environ une minute).
 */
function Sourcing({ offerId, sourcing, version, onComputingChange, stopRef }: {
  offerId: string
  sourcing: NonNullable<AoDashboardActions['sourcing']>
  /** État du sourcing dans le suivi de l'offre : le résultat est relu quand il change (fin du sourcing automatique). */
  version: string
  /** Recherche en cours ou non (« Tout arrêter » du panneau). */
  onComputingChange: (computing: boolean) => void
  /** Arrêt de la recherche en cours, pour « Tout arrêter » ; null quand rien ne tourne. */
  stopRef: RefObject<(() => void) | null>
}) {
  const [result, setResult] = useState<SourcingResult | null>(null)
  const [computing, setComputing] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [pending, startTransition] = useTransition()
  // Recherche abandonnée : une Server Action ne s'interrompt pas, sa réponse est ignorée grâce à ce numéro de lancement.
  const runs = useRef(0)
  // L'action change d'identité à chaque relecture de la page (suivi en cours : toutes les 15 s) : lue par une ref, pour
  // ne relire le résultat qu'à l'ouverture de l'offre et quand son suivi change, pas à chaque relecture.
  const sourcingRef = useRef(sourcing)
  useEffect(() => { sourcingRef.current = sourcing })
  useEffect(() => {
    startTransition(async () => setResult(await sourcingRef.current(offerId)))
  }, [offerId, version])
  // Hors transition : abandonnée, la recherche ne doit pas garder le bouton en attente jusqu'à la réponse du serveur.
  async function run() {
    const token = ++runs.current
    setStopped(false)
    setComputing(true)
    onComputingChange(true)
    const res = await sourcing(offerId, true).catch((): SourcingResult => ({ error: 'Recherche interrompue (connexion perdue) : réessayez.' }))
    if (runs.current !== token) return
    setResult(res)
    setComputing(false)
    onComputingChange(false)
  }
  function stop() {
    runs.current++
    setComputing(false)
    setStopped(true)
    onComputingChange(false)
  }
  useEffect(() => { stopRef.current = computing ? stop : null })
  const candidates = result?.candidates
  const computed = !!result?.computedAt
  return (
    <section id="ao-offer-sourcing" className="scroll-mt-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 style={cardTitle}>Candidats déjà disponibles</h3>
        <div className="flex items-center gap-2">
          <button type="button" onClick={run} disabled={pending || computing} style={{ ...secondaryButton, fontSize: 13, opacity: pending ? 0.6 : 1 }}>
            {computing ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
            {computing ? 'Analyse des CV…' : computed ? 'Recalculer' : 'Trouver des candidats'}
          </button>
          {computing && (
            <button type="button" onClick={stop} style={{ ...secondaryButton, fontSize: 13, color: '#b91c1c', borderColor: '#b91c1c55' }}>
              <CircleStop size={14} aria-hidden />Arrêter
            </button>
          )}
        </div>
      </div>
      <div aria-live="polite">
        {/* Relecture du dernier résultat (pas de calcul) : sa forme en gris. */}
        {pending && !computing && (
          <SkeletonRegion label="Lecture du sourcing enregistré…" className="mt-2 space-y-2">
            <Skeleton tone="admin" className="h-3 w-72 max-w-full" />
            {[0, 1].map(i => (
              <div key={i} className="flex items-start gap-3 p-3 rounded-lg" style={{ background: 'var(--admin-panel-raised)' }}>
                <Skeleton tone="admin" className="h-4 w-8 shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton tone="admin" className="h-3.5 w-40" />
                  <Skeleton tone="admin" className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </SkeletonRegion>
        )}
        {stopped && (
          <p className="text-xs mt-2" style={{ color: 'var(--admin-fg-muted)' }}>
            Recherche arrêtée : le calcul déjà demandé se termine sur le serveur ; son résultat s’affichera à la prochaine ouverture.
          </p>
        )}
        {result?.error && <p role="alert" className="text-sm mt-2" style={{ color: '#b91c1c' }}>{result.error}</p>}
        {result?.notice && <p className="text-xs mt-2" style={{ color: 'var(--admin-fg-muted)' }}>{result.notice}</p>}
        {result && !result.error && (
          <p className="text-xs mt-2" style={{ color: 'var(--admin-fg-muted)' }}>
            {!computed
              ? 'Pas encore calculé pour cette offre (calculé automatiquement à sa publication).'
              : `Calculé le ${formatDay(result.computedAt!)}${result.scanned ? ` sur ${result.scanned} CV` : ''} : ${candidates?.length ? `${candidates.length} candidat${candidates.length > 1 ? 's' : ''} noté${candidates.length > 1 ? 's' : ''} 65 ou plus (5 au plus).` : 'aucun candidat noté 65 ou plus.'}`}
          </p>
        )}
        {candidates && candidates.length > 0 && (
          <ul className="mt-2 space-y-2">
            {candidates.map(c => (
              <li key={c.id} className="flex items-start gap-3 p-3 rounded-lg" style={{ background: 'var(--admin-panel-raised)' }}>
                <span className="text-sm font-semibold w-10 text-right shrink-0" style={{ color: 'var(--admin-fg)', fontVariantNumeric: 'tabular-nums' }}>{c.score ?? '—'}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium" style={{ color: 'var(--admin-fg)' }}>
                    {c.name || 'Candidat sans nom'}
                    <span className="ml-2 text-xs font-normal" style={{ color: 'var(--admin-fg-muted)' }}>{ORIGIN_LABEL[c.origin]}</span>
                  </span>
                  <span className="block text-xs mt-0.5" style={{ color: 'var(--admin-fg-muted)' }}>{reasonWithoutCriteria(c.reason)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

/**
 * Empreinte de l'offre (fingerprint.ts) : ce qui fait son unicité. Deux e-mails donnant la même empreinte (mêmes mots du
 * titre, même client, même ville, même contrat, même organisation) sont fusionnés en une seule offre (« Sources »).
 * Affichée courte ; valeur complète en infobulle et copiée par le bouton.
 */
function FingerprintBadge({ fingerprint }: { fingerprint: string }) {
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fingerprint)
      setCopied('ok')
    } catch {
      // Presse-papiers refusé (contexte non sécurisé, permission) : la valeur reste lisible dans l'infobulle.
      setCopied('error')
    }
    setTimeout(() => setCopied(null), 2000)
  }
  return (
    <p className="inline-flex items-center gap-1.5 mt-2 text-xs px-2 py-1 rounded-md" style={{ background: 'var(--admin-panel-raised)', color: 'var(--admin-fg-muted)' }}
      title={`Empreinte d'unicité : ${fingerprint}\nCalculée à partir des mots du titre, du client, de la ville et du contrat ; deux e-mails de même empreinte sont fusionnés.`}>
      <span>ID :</span>
      <code className="font-mono" style={{ color: 'var(--admin-fg)' }}>{fingerprint.slice(0, 10)}</code>
      <button type="button" onClick={copy} aria-label="Copier l'identifiant complet" className="inline-flex items-center rounded focus-visible:ring-2" style={{ color: 'var(--admin-fg-muted)' }}>
        {copied === 'ok' ? <Check size={13} /> : <Copy size={13} />}
      </button>
      {copied && <span role="status" className="sr-only">{copied === 'ok' ? 'Identifiant copié' : 'Copie impossible'}</span>}
      {copied === 'error' && <span aria-hidden="true">copie impossible</span>}
    </p>
  )
}
