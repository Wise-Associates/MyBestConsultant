'use client'

import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Bookmark, History, LifeBuoy, Loader2, Maximize2, MessageCircle, Minimize2, Send, SquarePen, X } from 'lucide-react'
import type { AnswerPart } from '../core/links'
import { parseAnswer, type AnswerList } from '../core/rich-text'
import { MAX_MESSAGE_LENGTH } from '../core/rules'
import { NOT_FILED } from '../core/conversations'
import type { HandoffOutcome, LatestResult, OpenConversation, TurnResult } from '../core/turn'
import type { AnswerCards as Cards, DisplayedMessage, Filing } from '../core/types'
import styles from './assistant-chat.module.css'
import { DiscussionList } from './discussion-list'
import { clampOffset, isDrag, parseOffset, type LauncherOffset } from './launcher-position'
import { useDiscussions, type DiscussionActions } from './use-discussions'
import { readWide, saveWide, useSplitScreen } from './window-size'

// Fenêtre de l'assistant IA (bouton flottant + panneau). Portable : le site lui passe ses actions serveur (qui
// vérifient l'utilisateur) et la stylise par ses variables --assistant-* (assistant-chat.module.css).

export interface AssistantChatProps {
  /** Titre de l'en-tête. */
  title?: string
  /** Texte d'accueil d'une conversation vide (propre au site). */
  welcome: string
  /** Durée de conservation des conversations, annoncée dans l'en-tête (information des personnes, RGPD). */
  retentionDays: number
  /** Durée de conservation d'un message dans une discussion enregistrée, annoncée au même endroit. */
  savedRetentionMonths: number
  /** Origines du site (« https://www.exemple.fr ») : seuls leurs liens s'affichent comme des liens (core/links.ts). */
  linkOrigins?: string[]
  send(conversationId: string | null, text: string): Promise<TurnResult>
  loadLatest(): Promise<LatestResult>
  handoff(conversationId: string): Promise<HandoffOutcome>
  /** « Mes discussions » : liste, ouverture, enregistrement, groupes, suppression, recherche. */
  discussions: DiscussionActions
}

type Loading = 'idle' | 'loading' | 'ready' | 'error'
type Handoff = { step: 'idle' } | { step: 'confirm' } | { step: 'sending' } | { step: 'done'; url: string }

/** Le compteur n'apparaît qu'à l'approche de la limite. */
const COUNTER_FROM = Math.floor(MAX_MESSAGE_LENGTH * 0.8)

/** Place du bouton déplacé, gardée dans le navigateur (d'une page et d'une visite à l'autre). */
const POSITION_KEY = 'assistant-launcher-position'

/**
 * Décalages bornés à la fenêtre et sous la barre fixe du site : --assistant-top-inset, posée par le site hôte et héritée
 * (lue sur le bouton lui-même, déjà dans la page quand son ref est appelé).
 */
function bounded(el: HTMLElement | null, next: LauncherOffset): LauncherOffset {
  const topInset = el ? parseFloat(getComputedStyle(el).getPropertyValue('--assistant-top-inset')) || 0 : 0
  return clampOffset(next, { width: window.innerWidth, height: window.innerHeight }, topInset)
}

function applyOffset(el: HTMLElement | null, offset: LauncherOffset | null) {
  if (!el) return
  el.style.right = offset ? `${offset.right}px` : ''
  el.style.bottom = offset ? `${offset.bottom}px` : ''
}

function readSavedOffset(): LauncherOffset | null {
  try {
    return parseOffset(window.localStorage.getItem(POSITION_KEY))
  } catch {
    // Stockage du navigateur refusé : le bouton garde sa place par défaut.
    return null
  }
}

function saveOffset(offset: LauncherOffset | null) {
  if (!offset) return
  try {
    window.localStorage.setItem(POSITION_KEY, JSON.stringify(offset))
  } catch (err) {
    // Stockage refusé (navigation privée, quota) : la place vaut jusqu'au rechargement de la page.
    console.warn('[assistant] place du bouton non enregistrée', err instanceof Error ? err.message : String(err))
  }
}

/** Texte, gras et liens vers le site ; dans un nouvel onglet, pour garder la conversation. */
function AnswerParts({ parts }: { parts: AnswerPart[] }) {
  return parts.map((part, i) => {
    const content = part.href ? (
      <a href={part.href} target="_blank" rel="noopener noreferrer">
        {part.text}<span className={styles.srOnly}> (nouvel onglet)</span>
      </a>
    ) : part.text
    return part.bold ? <strong key={i}>{content}</strong> : <Fragment key={i}>{content}</Fragment>
  })
}

function AnswerItems({ list }: { list: AnswerList }) {
  const items = list.items.map((item, i) => (
    <li key={i}><AnswerParts parts={item.parts} />{item.sub && <AnswerItems list={item.sub} />}</li>
  ))
  return list.ordered ? <ol start={list.start}>{items}</ol> : <ul>{items}</ul>
}

/** Réponse mise en forme (core/rich-text.ts), en éléments React seulement : aucun HTML n'est lu dans le texte. */
function AnswerText({ text, origins }: { text: string; origins: string[] }) {
  const blocks = useMemo(() => parseAnswer(text, origins), [text, origins])
  return (
    <div className={styles.answer}>
      {blocks.map((block, i) => {
        if (block.kind === 'list') return <AnswerItems key={i} list={block} />
        return <p key={i} className={block.kind === 'heading' ? styles.answerHeading : undefined}><AnswerParts parts={block.parts} /></p>
      })}
    </div>
  )
}

/** Fiches nombreuses : textes repliés, pour garder la réponse et les noms sous les yeux. */
const OPEN_CARDS_MAX = 3

/** Fiches des éléments cités par la réponse, sous elle. */
function AnswerCards({ cards }: { cards: Cards }) {
  if (!cards) return <p className={styles.cardsError}>Les fiches des éléments cités n’ont pas pu être chargées. Rouvrez la discussion pour réessayer.</p>
  if (cards.length === 0) return null
  return (
    <ul className={styles.cards} aria-label="Fiches des éléments cités">
      {cards.map((card, i) => (
        <li key={i} className={styles.card}>
          <p className={styles.cardTitle}><span className={styles.cardLabel}>{card.label}</span> {card.title}</p>
          {card.facts.length > 0 && <p className={styles.cardFacts}>{card.facts.join(' · ')}</p>}
          {card.details && (
            <details className={styles.cardDetails} open={cards.length <= OPEN_CARDS_MAX}>
              <summary>{card.details.label}</summary>
              <p>{card.details.text}</p>
            </details>
          )}
          <p className={styles.cardLinks}>
            {card.links.map(link => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
                {link.label}<span className={styles.srOnly}> : {card.title} (nouvel onglet)</span>
              </a>
            ))}
          </p>
        </li>
      ))}
    </ul>
  )
}

const NO_ORIGINS: string[] = []

/** Un bouton de confirmation prend le focus quand il apparaît. */
const focusOnMount = (el: HTMLElement | null) => el?.focus()

export function AssistantChat({
  title = 'Assistant IA', welcome, retentionDays, savedRetentionMonths, linkOrigins = NO_ORIGINS, send, loadLatest, handoff, discussions: actions,
}: AssistantChatProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState<Loading>('idle')
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<DisplayedMessage[]>([])
  /** Les premiers messages de la discussion ne sont pas affichés (DISPLAY_TURNS). */
  const [omitted, setOmitted] = useState(false)
  /** Rangement lu à l'ouverture de la discussion ; la liste, une fois chargée, est plus à jour (`filing`). */
  const [openedFiling, setOpenedFiling] = useState<Filing>(NOT_FILED)
  const discussions = useDiscussions(actions)
  const [view, setView] = useState<'chat' | 'list'>('chat')
  const [wide, setWide] = useState(false)
  const [confirmUnsave, setConfirmUnsave] = useState(false)
  const [draft, setDraft] = useState('')
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [handoffState, setHandoffState] = useState<Handoff>({ step: 'idle' })
  // Un état simple, pas une transition : React retient toutes les transitions de la page, changements de page de Next.js
  // compris, tant qu'une transition asynchrone est en cours, et une réponse peut prendre deux minutes.
  const [sending, setSending] = useState(false)
  /** Fenêtre agrandie et écran assez large : la liste à côté de la discussion. */
  const split = useSplitScreen() && wide
  const showList = split || view === 'list'
  const showChat = split || view === 'chat'
  const panelId = useId()
  const titleId = useId()
  const launcherRef = useRef<HTMLButtonElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const lastMessageRef = useRef<HTMLDivElement>(null)
  /** Messages déjà montrés : après un envoi en échec, la réponse précédente n'est pas une nouvelle réponse. */
  const shownMessages = useRef<DisplayedMessage[] | null>(null)
  /** La discussion prend le focus à son retour à l'écran, au lieu de la saisie. */
  const focusLog = useRef(false)
  const confirmRef = useRef<HTMLButtonElement>(null)
  // Le bouton d'ouverture ne reprend le focus qu'après une fermeture, pas au premier affichage de la page.
  const wasOpen = useRef(false)
  const rootRef = useRef<HTMLDivElement>(null)
  // Bouton déplacé (glisser) : décalages depuis le coin bas droit, posés directement sur le bouton (pas d'état React :
  // aucun rendu à chaque mouvement) ; null = sa place par défaut (feuille de style). Relus du navigateur au premier
  // affichage du bouton, réappliqués à chaque fois qu'il réapparaît (fermeture du panneau).
  const position = useRef<LauncherOffset | null>(null)
  const positionRead = useRef(false)
  const drag = useRef<{ pointerId: number; x: number; y: number; start: LauncherOffset; moved: boolean } | null>(null)
  // Le clic qui suit un glisser n'ouvre pas la fenêtre.
  const skipClick = useRef(false)

  function placeLauncher(el: HTMLButtonElement | null) {
    launcherRef.current = el
    if (!el) return
    if (!positionRead.current) {
      positionRead.current = true
      const saved = readSavedOffset()
      position.current = saved && bounded(el, saved)
    }
    applyOffset(el, position.current)
  }

  // Fenêtre redimensionnée : le bouton déplacé reste entier à l'écran.
  useEffect(() => {
    const onResize = () => {
      if (!position.current) return
      position.current = bounded(launcherRef.current ?? rootRef.current, position.current)
      applyOffset(launcherRef.current, position.current)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  function onLauncherPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    drag.current = {
      pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false,
      start: { right: window.innerWidth - rect.right, bottom: window.innerHeight - rect.bottom },
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  /** Place du bouton pendant un glisser ; null tant que le pointeur n'a pas assez bougé (c'est alors un clic). */
  function draggedOffset(e: PointerEvent<HTMLButtonElement>): LauncherOffset | null {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return null
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && !isDrag(dx, dy)) return null
    d.moved = true
    return bounded(e.currentTarget, { right: d.start.right - dx, bottom: d.start.bottom - dy })
  }

  function onLauncherPointerMove(e: PointerEvent<HTMLButtonElement>) {
    const next = draggedOffset(e)
    if (!next) return
    position.current = next
    applyOffset(e.currentTarget, next)
  }

  function onLauncherPointerEnd(e: PointerEvent<HTMLButtonElement>) {
    const next = draggedOffset(e)
    const moved = drag.current?.moved ?? false
    drag.current = null
    if (!moved) return
    skipClick.current = true
    if (next) {
      position.current = next
      applyOffset(e.currentTarget, next)
    }
    saveOffset(position.current)
  }

  function onLauncherClick() {
    if (skipClick.current) { skipClick.current = false; return }
    openPanel()
  }

  async function load() {
    setLoading('loading')
    setError(null)
    try {
      const res = await loadLatest()
      if (!res.ok) { setError(res.error); setLoading('error'); return }
      if (res.conversation) show(res.conversation)
      setLoading('ready')
    } catch (err) {
      // Action serveur injoignable (réseau, déploiement en cours…).
      console.error('[assistant] chargement de la discussion en échec', err)
      setError('Impossible de charger la discussion : connexion interrompue ou délai dépassé. Réessayez.')
      setLoading('error')
    }
  }

  function show(conversation: OpenConversation) {
    setConversationId(conversation.conversationId)
    setMessages(conversation.messages)
    setOmitted(conversation.omitted)
    setOpenedFiling({ saved: conversation.saved, group: conversation.group })
  }

  /** Oublie ce qui concernait la discussion affichée jusqu'ici. */
  function clearNotices() {
    setError(null)
    setNotice(null)
    setConfirmUnsave(false)
    setHandoffState({ step: 'idle' })
    discussions.clearError()
  }

  function openPanel() {
    const isWide = readWide()
    setOpen(true)
    setWide(isWide)
    if (loading === 'idle') void load()
    if (isWide || view === 'list') void discussions.refresh()
  }

  function toggleWide() {
    if (!wide) void discussions.refresh()
    setView('chat')
    setWide(!wide)
    saveWide(!wide)
  }

  function toggleList() {
    if (view === 'chat') void discussions.refresh()
    setView(view === 'chat' ? 'list' : 'chat')
  }

  async function openDiscussion(id: string) {
    // Pendant l'ouverture, rien ne peut être envoyé dans la discussion affichée jusqu'ici ; en échec, elle le reste.
    const before = loading
    setLoading('loading')
    const conversation = await discussions.open(id)
    if (!conversation) { setLoading(before); return }
    setLoading('ready')
    clearNotices()
    show(conversation)
    // Une ancienne discussion se lit d'abord : pas de focus dans la saisie, qui ouvrirait le clavier d'un téléphone.
    focusLog.current = true
    setView('chat')
    if (split) { focusLog.current = false; logRef.current?.focus() }
  }

  async function setSaved(saved: boolean) {
    if (!conversationId) return
    setError(null)
    setNotice(null)
    setConfirmUnsave(false)
    if (!(await discussions.file(conversationId, { saved }))) return
    setNotice(saved
      ? `Discussion enregistrée : chaque message est gardé ${savedRetentionMonths} mois. Vous pouvez la ranger dans un groupe depuis « Mes discussions ».`
      : `Discussion retirée des enregistrées : ses messages sont supprimés après ${retentionDays} jours.`)
  }

  useEffect(() => {
    if (!open) { if (wasOpen.current) launcherRef.current?.focus(); return }
    wasOpen.current = true
    if (view === 'list') return
    if (focusLog.current) logRef.current?.focus()
    else textareaRef.current?.focus()
    focusLog.current = false
  }, [open, view])

  useEffect(() => {
    const log = logRef.current
    if (!log) { shownMessages.current = null; return }
    const last = pendingQuestion || shownMessages.current === messages ? null : lastMessageRef.current
    if (!pendingQuestion) shownMessages.current = messages
    // Une réponse plus haute que la fenêtre (avec ses fiches) se lit depuis son début, pas depuis sa dernière fiche.
    const isTall = !!last && last.offsetHeight > log.clientHeight
    log.scrollTo({ top: isTall ? log.scrollTop + last.getBoundingClientRect().top - log.getBoundingClientRect().top : log.scrollHeight })
  }, [messages, pendingQuestion, open, view, loading])

  // Le focus ne doit jamais retomber sur la page quand un bouton disparaît (sinon Échap ne ferme plus le panneau) :
  // la confirmation prend le focus, et il revient à la zone de saisie ensuite.
  useEffect(() => {
    if (handoffState.step === 'confirm') confirmRef.current?.focus()
    else if (handoffState.step === 'idle' || handoffState.step === 'done') textareaRef.current?.focus()
  }, [handoffState.step])

  // La zone de saisie grandit avec le texte (bornée par max-height en CSS) et revient à une ligne une fois vidée.
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  }, [draft, open, view])

  async function submit() {
    const text = draft.trim()
    // Pas d'envoi tant que la conversation n'est pas chargée (en cours ou en échec) : la conversation reprise
    // remplacerait celle que l'envoi aurait créée.
    if (!text || text.length > MAX_MESSAGE_LENGTH || sending || loading !== 'ready') return
    clearNotices()
    setPendingQuestion(text)
    setDraft('')
    // En cas d'échec, le texte revient dans la zone de saisie (sauf si une autre saisie a commencé entre-temps) :
    // l'utilisateur peut réessayer sans le retaper.
    const restoreDraft = () => setDraft(current => current || text)
    setSending(true)
    try {
      const res = await send(conversationId, text)
      if (res.ok) {
        setConversationId(res.conversationId)
        setMessages(m => [...m, { role: 'user', content: text }, { role: 'assistant', content: res.answer, cards: res.cards }])
        if (res.saved) discussions.refreshIfShown()
        else setNotice('Réponse affichée mais non enregistrée : elle ne sera ni reprise à la prochaine ouverture, ni transmise au support.')
      } else {
        if (res.code === 'not_found') forget()
        restoreDraft()
        setError(res.error)
      }
    } catch (err) {
      console.error('[assistant] envoi en échec', err)
      restoreDraft()
      setError('Votre message n’a pas pu être envoyé : connexion interrompue ou délai dépassé. Réessayez.')
    } finally {
      setPendingQuestion(null)
      setSending(false)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Entrée envoie, Maj+Entrée va à la ligne ; pas pendant la composition d'un caractère (saisie asiatique, accents).
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
  }

  /** Plus de discussion affichée : la prochaine question en commence une nouvelle. */
  function forget() {
    setConversationId(null)
    setMessages([])
    setOmitted(false)
    setOpenedFiling(NOT_FILED)
  }

  function newConversation() {
    forget()
    clearNotices()
    setView('chat')
    textareaRef.current?.focus()
  }

  async function confirmHandoff() {
    if (!conversationId) return
    setHandoffState({ step: 'sending' })
    setError(null)
    try {
      const res = await handoff(conversationId)
      if (res.ok) setHandoffState({ step: 'done', url: res.url })
      else { setHandoffState({ step: 'idle' }); setError(res.error) }
    } catch (err) {
      console.error('[assistant] transmission au support en échec', err)
      setHandoffState({ step: 'idle' })
      setError('La demande n’a pas pu être transmise : connexion interrompue ou délai dépassé. Réessayez.')
    }
  }

  const tooLong = draft.length > MAX_MESSAGE_LENGTH
  const stored = !!conversationId && messages.length > 0 && !sending && loading === 'ready'
  /** Le résultat attendu s'appliquera à la discussion affichée : elle ne change pas d'ici là. */
  const locked = sending || loading === 'loading' || handoffState.step === 'sending'
  const filing: Filing = discussions.conversations.find(c => c.id === conversationId) ?? openedFiling

  return (
    <div ref={rootRef} className={styles.root}>
      {!open && (
        // Bouton rond, icône seule (2026-12-10), déplaçable par glisser à la souris ou au doigt ; un appui sans
        // mouvement l'ouvre. Au clavier : Entrée ou Espace l'ouvrent, il reste à sa place.
        <button ref={placeLauncher} type="button" className={styles.launcher} aria-haspopup="dialog" title={title}
          onClick={onLauncherClick} onPointerDown={onLauncherPointerDown} onPointerMove={onLauncherPointerMove}
          onPointerUp={onLauncherPointerEnd} onPointerCancel={onLauncherPointerEnd}>
          <MessageCircle size={24} aria-hidden />
          {/* Nom du bouton pour les lecteurs d'écran (l'infobulle le montre au survol). */}
          <span className={styles.launcherLabel}>{title}</span>
        </button>
      )}

      {open && (
        <section id={panelId} className={`${styles.panel} ${wide ? styles.wide : ''}`} role="dialog" aria-modal={false} aria-labelledby={titleId}
          onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
          <header className={styles.header}>
            <h2 id={titleId} className={styles.headerTitle}>{title}</h2>
            <div className={styles.headerActions}>
              {!split && (
                <button type="button" className={styles.iconButton} onClick={toggleList} aria-pressed={view === 'list'} aria-label="Mes discussions" title="Mes discussions">
                  <History size={18} aria-hidden />
                </button>
              )}
              <button type="button" className={styles.iconButton} onClick={newConversation}
                disabled={locked || messages.length === 0} aria-label="Nouvelle discussion" title="Nouvelle discussion">
                <SquarePen size={18} aria-hidden />
              </button>
              <button type="button" className={`${styles.iconButton} ${styles.resize}`} onClick={toggleWide}
                aria-label={wide ? 'Réduire la fenêtre' : 'Agrandir la fenêtre'} title={wide ? 'Réduire la fenêtre' : 'Agrandir la fenêtre'}>
                {wide ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
              </button>
              <button type="button" className={styles.iconButton} onClick={() => setOpen(false)} aria-label="Fermer l’assistant" title="Fermer">
                <X size={20} aria-hidden />
              </button>
            </div>
            <p className={styles.headerNote}>
              Réponses générées par une IA, parfois inexactes. Discussions conservées {retentionDays} jours, ou {savedRetentionMonths} mois par message si vous les enregistrez. Ne partagez ni mot de passe ni données bancaires.
            </p>
          </header>

          <div className={styles.body}>
            {showList && (
              <div className={styles.side}>
                <DiscussionList discussions={discussions} currentId={conversationId} sending={sending} locked={locked} chatError={showChat ? null : error}
                  retentionDays={retentionDays} savedRetentionMonths={savedRetentionMonths} onOpen={id => void openDiscussion(id)}
                  onRemoved={id => { if (id === conversationId) { forget(); clearNotices() } }} onBack={split ? undefined : () => setView('chat')} />
              </div>
            )}
            {showChat && (
              <div className={styles.chat}>
                <div ref={logRef} className={styles.log} tabIndex={-1} role="log" aria-live="polite" aria-label="Discussion avec l’assistant">
                  {loading === 'loading' && (
                    <div className={styles.status}><Loader2 size={20} className={styles.spin} aria-hidden />Chargement de la discussion…</div>
                  )}
                  {loading === 'error' && (
                    <div className={styles.status}>
                      <button type="button" className={styles.primaryButton} onClick={() => void load()}>Réessayer</button>
                    </div>
                  )}
                  {loading === 'ready' && messages.length === 0 && !pendingQuestion && (
                    <p className={styles.empty}><span className={styles.emptyTitle}>Bonjour !</span>{welcome}</p>
                  )}
                  {loading !== 'loading' && omitted && <p className={styles.omitted}>Les premiers messages de cette discussion ne sont pas affichés.</p>}
                  {loading !== 'loading' && messages.map((m, i) => (
                    <div key={i} ref={i === messages.length - 1 ? lastMessageRef : undefined} className={styles.message}>
                      <div className={`${styles.bubble} ${m.role === 'user' ? styles.user : styles.assistant}`}>
                        <span className={styles.srOnly}>{m.role === 'user' ? 'Vous : ' : 'Assistant : '}</span>
                        {m.role === 'user' ? m.content : <AnswerText text={m.content} origins={linkOrigins} />}
                      </div>
                      {m.cards !== undefined && <AnswerCards cards={m.cards} />}
                    </div>
                  ))}
                  {pendingQuestion && (
                    <>
                      <p className={`${styles.bubble} ${styles.user} ${styles.pending}`}><span className={styles.srOnly}>Vous : </span>{pendingQuestion}</p>
                      <div className={styles.typing}>
                        <span className={styles.dot} /><span className={styles.dot} /><span className={styles.dot} />
                        <span className={styles.srOnly}>L’assistant rédige sa réponse…</span>
                      </div>
                    </>
                  )}
                </div>

                {error && <p className={styles.alert} role="alert">{error}</p>}
                {/* À côté de la discussion, la liste affiche elle-même ses erreurs. */}
                {!showList && discussions.error && <p className={styles.alert} role="alert">{discussions.error}</p>}
                {notice && <p className={styles.notice} role="status">{notice}</p>}

                {confirmUnsave && (
                  <div className={styles.notice}>
                    Ne plus garder cette discussion{filing.group ? `, et la retirer du groupe « ${filing.group} »` : ''} ? Ses messages de plus de {retentionDays} jours seront supprimés sous 24 heures.
                    <div className={styles.noticeActions}>
                      <button type="button" className={styles.textButton} onClick={() => { setConfirmUnsave(false); textareaRef.current?.focus() }}>Annuler</button>
                      <button type="button" ref={focusOnMount} className={styles.primaryButton} onClick={() => { void setSaved(false); textareaRef.current?.focus() }}>Retirer</button>
                    </div>
                  </div>
                )}

                {handoffState.step === 'confirm' && (
                  <div className={styles.notice}>
                    Cette discussion sera jointe à une demande de support, lue par notre équipe. Elle vous répondra dans votre espace Aide &amp; support.
                    <div className={styles.noticeActions}>
                      <button type="button" className={styles.textButton} onClick={() => setHandoffState({ step: 'idle' })}>Annuler</button>
                      <button ref={confirmRef} type="button" className={styles.primaryButton} onClick={() => void confirmHandoff()}>Transmettre</button>
                    </div>
                  </div>
                )}
                {handoffState.step === 'done' && (
                  <p className={styles.notice} role="status">
                    Demande transmise. Notre équipe vous répondra dans votre espace Aide &amp; support. <a href={handoffState.url}>Voir ma demande</a>
                  </p>
                )}

                <form className={styles.composer} onSubmit={e => { e.preventDefault(); submit() }}>
                  <div className={styles.inputRow}>
                    <label htmlFor={`${panelId}-input`} className={styles.srOnly}>Votre question</label>
                    <textarea id={`${panelId}-input`} ref={textareaRef} className={styles.textarea} rows={1} value={draft}
                      onChange={e => setDraft(e.target.value)} onKeyDown={onKeyDown} placeholder="Posez votre question…"
                      aria-invalid={tooLong} />
                    <button type="submit" className={styles.sendButton} disabled={sending || !draft.trim() || tooLong || loading !== 'ready'}
                      aria-label="Envoyer">
                      {sending ? <Loader2 size={18} className={styles.spin} aria-hidden /> : <Send size={18} aria-hidden />}
                    </button>
                  </div>
                  <div className={styles.composerMeta}>
                    <div className={styles.composerActions}>
                      {stored && (
                        <button type="button" className={styles.textButton} disabled={discussions.busy} title={filing.saved ? 'Retirer des discussions enregistrées' : undefined}
                          onClick={() => (filing.saved ? setConfirmUnsave(true) : void setSaved(true))}>
                          <Bookmark size={14} fill={filing.saved ? 'currentColor' : 'none'} aria-hidden />
                          {filing.saved ? 'Enregistrée' : 'Enregistrer'}
                        </button>
                      )}
                      {stored && handoffState.step !== 'done' && (
                        <button type="button" className={styles.textButton} onClick={() => setHandoffState({ step: 'confirm' })}
                          disabled={handoffState.step === 'sending'}>
                          {handoffState.step === 'sending' ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <LifeBuoy size={14} aria-hidden />}
                          Transmettre au support
                        </button>
                      )}
                    </div>
                    {draft.length >= COUNTER_FROM && (
                      <span className={`${styles.counter} ${tooLong ? styles.counterOver : ''}`}>{draft.length}/{MAX_MESSAGE_LENGTH}</span>
                    )}
                  </div>
                </form>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
