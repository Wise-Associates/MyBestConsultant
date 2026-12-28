'use client'

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowLeft, Bookmark, ChevronDown, ChevronRight, Ellipsis, Folder, Loader2, Search } from 'lucide-react'
import { MAX_GROUP_NAME_LENGTH, MAX_SEARCH_LENGTH, groupKey, groupsOf, inGroup } from '../core/conversations'
import type { ConversationSummary } from '../core/types'
import chat from './assistant-chat.module.css'
import styles from './discussion-list.module.css'
import type { Discussions } from './use-discussions'

// « Mes discussions » : recherche, groupes, discussions enregistrées, discussions récentes. À côté de la discussion dans la
// fenêtre agrandie, à sa place sinon.

interface DiscussionListProps {
  discussions: Discussions
  currentId: string | null
  /** Une réponse est attendue : la liste dit pourquoi elle est verrouillée. */
  sending: boolean
  /** Réponse, ouverture ou transmission en cours : ni ouvrir une discussion, ni supprimer celle qui est affichée. */
  locked: boolean
  /** Échec dans la discussion, que la liste recouvre. */
  chatError: string | null
  retentionDays: number
  savedRetentionMonths: number
  onOpen(id: string): void
  onRemoved(id: string): void
  /** Absent quand la liste est à côté de la discussion. */
  onBack?: () => void
}

/** Ligne dont les options sont ouvertes : une seule à la fois. */
type Editing =
  | { kind: 'discussion'; id: string; step: 'menu' | 'move' | 'unsave' | 'delete' }
  | { kind: 'group'; name: string; step: 'menu' | 'rename' | 'delete' }

const NEW_GROUP = '\u0000new'
const DAY = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`

/** Le premier champ ou bouton d'un formulaire qui s'ouvre prend le focus : le bouton d'avant n'est plus affiché. */
const focusOnMount = (el: HTMLElement | null) => el?.focus()
/** Options ouvertes en bas de la liste : visibles en entier, boutons compris. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' })

export function DiscussionList({ discussions, currentId, sending, locked, chatError, retentionDays, savedRetentionMonths, onOpen, onRemoved, onBack }: DiscussionListProps) {
  const { status, conversations, found, busy, error } = discussions
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Editing | null>(null)
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const rootRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const groups = groupsOf(conversations)

  /** Referme les options ; le focus revient à leur bouton, ou à la liste si la ligne a disparu. */
  function stopEditing() {
    const target = editing && optionsId(editing.kind, editing.kind === 'group' ? editing.name : editing.id)
    setEditing(null)
    requestAnimationFrame(() => (target && document.getElementById(target) || rootRef.current)?.focus())
  }

  const optionsId = (kind: Editing['kind'], key: string) => `${id}-${kind}-${encodeURIComponent(key)}`

  function onKeyDown(e: KeyboardEvent) {
    // Échap referme d'abord les options ouvertes, ensuite seulement la fenêtre.
    if (e.key === 'Escape' && editing) { e.stopPropagation(); stopEditing() }
  }

  function onSearch(e: FormEvent) {
    e.preventDefault()
    if (!query.trim()) { discussions.clearSearch(); return }
    setEditing(null)
    void discussions.search(query)
  }

  async function after(action: Promise<boolean>, done?: () => void) {
    if (!(await action)) return
    done?.()
    stopEditing()
  }

  const optionsButton = (kind: Editing['kind'], key: string, label: string) => {
    const open = editing?.kind === kind && (editing.kind === 'group' ? editing.name : editing.id) === key
    return (
      <button type="button" id={optionsId(kind, key)} className={styles.options} aria-expanded={open} aria-label={`Options : ${label}`} title="Options"
        disabled={busy} onClick={() => (open ? stopEditing() : setEditing(kind === 'group' ? { kind, name: key, step: 'menu' } : { kind, id: key, step: 'menu' }))}>
        <Ellipsis size={18} aria-hidden />
      </button>
    )
  }

  const confirmation = (question: string, label: string, action: () => void, blocked = false) => (
    <div ref={reveal} className={styles.edit}>
      <p className={styles.question}>{question}</p>
      <div className={styles.editActions}>
        <button type="button" className={chat.textButton} onClick={stopEditing}>Annuler</button>
        <button type="button" ref={focusOnMount} className={chat.primaryButton} disabled={busy || blocked} onClick={action}>{label}</button>
      </div>
    </div>
  )

  function discussionOptions(c: ConversationSummary): ReactNode {
    if (editing?.kind !== 'discussion' || editing.id !== c.id) return null
    const step = (next: typeof editing.step) => setEditing({ kind: 'discussion', id: c.id, step: next })
    if (editing.step === 'move') {
      return <MoveForm groups={groups} current={c.group} busy={busy} onCancel={stopEditing}
        onMove={group => void after(discussions.file(c.id, { saved: true, group }))} />
    }
    if (editing.step === 'unsave') {
      return confirmation(`Ne plus garder cette discussion${c.group ? `, et la retirer du groupe « ${c.group} »` : ''} ? Ses messages de plus de ${retentionDays} jours seront supprimés sous 24 heures.`,
        'Retirer', () => void after(discussions.file(c.id, { saved: false, group: null })))
    }
    if (editing.step === 'delete') {
      return confirmation('Supprimer définitivement cette discussion ?', 'Supprimer', () => void after(discussions.remove(c.id), () => onRemoved(c.id)), locked && c.id === currentId)
    }
    return (
      <div ref={reveal} className={styles.menu}>
        <button type="button" ref={focusOnMount} className={chat.textButton} disabled={busy}
          onClick={() => (c.saved ? step('unsave') : void after(discussions.file(c.id, { saved: true })))}>
          {c.saved ? 'Retirer des enregistrées' : 'Enregistrer'}
        </button>
        <button type="button" className={chat.textButton} disabled={busy} onClick={() => step('move')}>Ranger dans un groupe</button>
        <button type="button" className={chat.textButton} disabled={busy || (locked && c.id === currentId)} onClick={() => step('delete')}>Supprimer</button>
      </div>
    )
  }

  const row = (c: ConversationSummary, excerpt?: string) => (
    <li key={c.id} className={styles.item}>
      <div className={`${styles.line} ${c.id === currentId ? styles.current : ''}`}>
        <button type="button" className={styles.open} aria-current={c.id === currentId || undefined} disabled={locked || busy} onClick={() => onOpen(c.id)}>
          <span className={styles.title}>{c.title}</span>
          {excerpt && excerpt !== c.title && <span className={styles.excerpt}>{excerpt}</span>}
          <span className={styles.meta}>
            {c.saved && <Bookmark size={12} fill="currentColor" aria-label="Enregistrée" />}
            {DAY.format(new Date(c.lastAt))}{excerpt && c.group ? ` · ${c.group}` : ''}
          </span>
        </button>
        {optionsButton('discussion', c.id, c.title)}
      </div>
      {discussionOptions(c)}
    </li>
  )

  const section = (title: string, note: string | null, items: ConversationSummary[]) => items.length > 0 && (
    <section className={styles.section} aria-label={title}>
      <h3 className={styles.sectionTitle}>{title}</h3>
      {note && <p className={styles.note}>{note}</p>}
      <ul className={styles.items}>{items.map(c => row(c))}</ul>
    </section>
  )

  function groupSection(name: string) {
    const items = conversations.filter(c => inGroup(c, name))
    const isClosed = closed.has(groupKey(name))
    const toggle = () => setClosed(current => {
      const next = new Set(current)
      if (!next.delete(groupKey(name))) next.add(groupKey(name))
      return next
    })
    const step = editing?.kind === 'group' && editing.name === name ? editing.step : null
    return (
      <section key={groupKey(name)} className={styles.section} aria-label={`Groupe ${name}`}>
        <div className={styles.groupHeader}>
          <h3 className={styles.sectionTitle}>
            <button type="button" className={styles.toggle} aria-expanded={!isClosed} onClick={toggle}>
              {isClosed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              <Folder size={14} aria-hidden /><span className={styles.groupName}>{name}</span>
              <span className={styles.count}>{items.length}<span className={chat.srOnly}> {items.length > 1 ? 'discussions' : 'discussion'}</span></span>
            </button>
          </h3>
          {optionsButton('group', name, `groupe ${name}`)}
        </div>
        {step === 'menu' && (
          <div className={styles.menu}>
            <button type="button" ref={focusOnMount} className={chat.textButton} disabled={busy} onClick={() => setEditing({ kind: 'group', name, step: 'rename' })}>Renommer</button>
            <button type="button" className={chat.textButton} disabled={busy} onClick={() => setEditing({ kind: 'group', name, step: 'delete' })}>Supprimer le groupe</button>
          </div>
        )}
        {step === 'rename' && (
          <RenameForm name={name} groups={groups} busy={busy} onCancel={stopEditing} onRename={next => void after(discussions.changeGroup(name, next))} />
        )}
        {step === 'delete' && confirmation(`Supprimer le groupe « ${name} » ? ${items.length > 1 ? 'Ses discussions restent enregistrées' : 'Sa discussion reste enregistrée'}.`,
          'Supprimer le groupe', () => void after(discussions.changeGroup(name, null)))}
        {!isClosed && <ul className={`${styles.items} ${styles.grouped}`}>{items.map(c => row(c))}</ul>}
      </section>
    )
  }

  const hits = found?.hits.flatMap(hit => { const c = conversations.find(x => x.id === hit.id); return c ? [{ c, excerpt: hit.excerpt }] : [] }) ?? []

  return (
    <div ref={rootRef} className={styles.root} tabIndex={-1} role="region" aria-label="Mes discussions" onKeyDown={onKeyDown}>
      <div className={styles.top}>
        {onBack && (
          <button type="button" className={`${chat.textButton} ${styles.back}`} onClick={onBack}><ArrowLeft size={14} aria-hidden />Retour à la discussion</button>
        )}
        <form role="search" className={styles.search} onSubmit={onSearch}>
          <label htmlFor={`${id}-search`} className={chat.srOnly}>Chercher dans mes discussions</label>
          <input id={`${id}-search`} type="search" className={styles.input} value={query} maxLength={MAX_SEARCH_LENGTH} placeholder="Chercher un mot…"
            onChange={e => { setQuery(e.target.value); if (!e.target.value) discussions.clearSearch() }} />
          <button type="submit" className={styles.searchButton} disabled={busy || !query.trim()} aria-label="Chercher">
            {busy ? <Loader2 size={16} className={chat.spin} aria-hidden /> : <Search size={16} aria-hidden />}
          </button>
        </form>
      </div>

      <div className={styles.scroll}>
        {error && <p className={`${chat.alert} ${styles.alert}`} role="alert">{error}</p>}
        {chatError && <p className={`${chat.alert} ${styles.alert}`} role="alert">{chatError}</p>}
        {sending && <p className={styles.note}>Réponse en cours : vous pourrez ouvrir une autre discussion dès qu’elle sera arrivée.</p>}
        {status === 'loading' && <div className={chat.status}><Loader2 size={20} className={chat.spin} aria-hidden />Chargement de vos discussions…</div>}
        {status === 'error' && <div className={chat.status}><button type="button" className={chat.primaryButton} onClick={() => void discussions.refresh()}>Réessayer</button></div>}
        {status === 'ready' && found && (
          <section className={styles.section} aria-label="Résultats de la recherche">
            <div className={styles.groupHeader}>
              <p className={styles.sectionTitle} role="status">
                {hits.length === 0 ? `Aucune discussion ne contient « ${found.text} ».` : `${plural(hits.length, 'discussion')} pour « ${found.text} »`}
              </p>
              <button type="button" className={chat.textButton} onClick={() => { setQuery(''); discussions.clearSearch() }}>Effacer</button>
            </div>
            <ul className={styles.items}>{hits.map(({ c, excerpt }) => row(c, excerpt))}</ul>
          </section>
        )}
        {status === 'ready' && !found && conversations.length === 0 && <p className={chat.empty}>Aucune discussion pour le moment. Posez une première question : elle apparaîtra ici.</p>}
        {status === 'ready' && !found && (
          <>
            {groups.map(groupSection)}
            {section('Enregistrées', `Chaque message est gardé ${savedRetentionMonths} mois.`, conversations.filter(c => c.saved && !c.group))}
            {section('Récentes', `Supprimées après ${retentionDays} jours, sauf si vous les enregistrez.`, conversations.filter(c => !c.saved))}
          </>
        )}
      </div>
    </div>
  )
}

/** Choix du groupe d'une discussion ; un groupe est créé avec sa première discussion. */
function MoveForm({ groups, current, busy, onCancel, onMove }: {
  groups: string[]; current: string | null; busy: boolean; onCancel(): void; onMove(group: string | null): void
}) {
  const [choice, setChoice] = useState(current ?? groups[0] ?? NEW_GROUP)
  const [name, setName] = useState('')
  const id = useId()
  const isNew = choice === NEW_GROUP
  const formRef = useRef<HTMLFormElement>(null)
  // Aussi quand le champ du nom apparaît : le formulaire s'allonge.
  useEffect(() => reveal(formRef.current), [isNew])
  return (
    <form ref={formRef} className={styles.edit} onSubmit={e => { e.preventDefault(); onMove(isNew ? name : choice || null) }}>
      <label htmlFor={`${id}-group`} className={styles.label}>Groupe</label>
      <select id={`${id}-group`} ref={focusOnMount} className={styles.input} value={choice} onChange={e => setChoice(e.target.value)}>
        {current && <option value="">Sans groupe</option>}
        {groups.map(g => <option key={g} value={g}>{g}</option>)}
        <option value={NEW_GROUP}>Nouveau groupe…</option>
      </select>
      {isNew && (
        <>
          <label htmlFor={`${id}-name`} className={styles.label}>Nom du nouveau groupe</label>
          <input id={`${id}-name`} className={styles.input} value={name} maxLength={MAX_GROUP_NAME_LENGTH} onChange={e => setName(e.target.value)} placeholder="Ex. : Client Dupont" />
        </>
      )}
      <div className={styles.editActions}>
        <button type="button" className={chat.textButton} onClick={onCancel}>Annuler</button>
        <button type="submit" className={chat.primaryButton} disabled={busy || (isNew ? !name.trim() : choice === (current ?? ''))}>Ranger</button>
      </div>
    </form>
  )
}

function RenameForm({ name, groups, busy, onCancel, onRename }: {
  name: string; groups: string[]; busy: boolean; onCancel(): void; onRename(name: string): void
}) {
  const [next, setNext] = useState(name)
  const id = useId()
  const other = groups.find(g => g !== name && groupKey(g) === groupKey(next))
  return (
    <form className={styles.edit} onSubmit={e => { e.preventDefault(); onRename(next) }}>
      <label htmlFor={id} className={styles.label}>Nouveau nom du groupe</label>
      <input id={id} ref={focusOnMount} className={styles.input} value={next} maxLength={MAX_GROUP_NAME_LENGTH} onChange={e => setNext(e.target.value)} />
      {other && <p className={styles.question} role="status">Le groupe « {other} » existe déjà : les deux seront réunis.</p>}
      <div className={styles.editActions}>
        <button type="button" className={chat.textButton} onClick={onCancel}>Annuler</button>
        <button type="submit" className={chat.primaryButton} disabled={busy || !next.trim() || next.trim() === name}>{other ? 'Réunir' : 'Renommer'}</button>
      </div>
    </form>
  )
}
