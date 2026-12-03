'use client'

/**
 * The notes list — "For me", "Sent" and "Reminders" — in two layouts:
 *   popover : the panel under the header icon (single column, compact cards)
 *   page    : /dashboard/notes, a sticky wall in masonry columns with filters
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlarmClock, CheckCheck, Inbox, Loader2, Maximize2, Plus, Search, Send, StickyNote, Wrench,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoteBox, NoteView } from '@/lib/notes/note-types'
import { emitNotesChanged, notesApi, onNotesChanged } from './notes-client'
import NoteCard from './note-card'
import NoteComposer, { type ComposerPrefill } from './note-composer'

type Tab = 'inbox' | 'sent' | 'reminders'
type Filter = 'all' | 'unread' | 'urgent' | 'pinned' | 'done'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'urgent', label: 'Urgent & important' },
  { key: 'pinned', label: 'Pinned' },
  { key: 'done', label: 'Done' },
]

function pendingReminderAt(n: NoteView): string | null {
  const own = n.me?.remindAt && !n.me.reminderFiredAt ? n.me.remindAt : null
  if (own) return own
  if (!n.isAuthor) return null
  const times = n.recipients.filter(r => r.remindAt && !r.reminderFiredAt).map(r => r.remindAt!).sort()
  return times[0] ?? null
}

export default function NotesBoard({
  variant, onOpenBoard,
}: {
  variant: 'popover' | 'page'
  onOpenBoard?: () => void
}) {
  const compact = variant === 'popover'
  const [tab, setTab] = useState<Tab>('inbox')
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [boxes, setBoxes] = useState<Record<NoteBox, NoteView[]>>({ inbox: [], sent: [] })
  const [loaded, setLoaded] = useState(false)
  const [ready, setReady] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [composer, setComposer] = useState<{ open: boolean; prefill?: ComposerPrefill }>({ open: false })

  const load = useCallback(async () => {
    try {
      const [inbox, sent] = await Promise.all([notesApi.list('inbox'), notesApi.list('sent')])
      setBoxes({ inbox: inbox.notes, sent: sent.notes })
      setReady(inbox.ready)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load notes')
    } finally {
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    load()
    const off = onNotesChanged(() => load())
    const iv = setInterval(load, compact ? 45_000 : 60_000)
    return () => { off(); clearInterval(iv) }
  }, [load, compact])

  // Apply a card's change locally right away (the change event reloads after).
  const onChanged = useCallback((next: NoteView | null, id: string) => {
    setBoxes(b => {
      const patch = (list: NoteView[]) =>
        next ? list.map(n => (n.id === id ? next : n)) : list.filter(n => n.id !== id)
      return { inbox: patch(b.inbox), sent: patch(b.sent) }
    })
  }, [])

  const reminders = useMemo(() => {
    const all = new Map<string, NoteView>()
    for (const n of [...boxes.inbox, ...boxes.sent]) if (pendingReminderAt(n)) all.set(n.id, n)
    return Array.from(all.values()).sort((a, b) => pendingReminderAt(a)!.localeCompare(pendingReminderAt(b)!))
  }, [boxes])

  const unread = boxes.inbox.filter(n => n.me && !n.me.readAt).length

  const visible = useMemo(() => {
    const base = tab === 'inbox' ? boxes.inbox : tab === 'sent' ? boxes.sent : reminders
    const q = query.trim().toLowerCase()
    return base.filter(n => {
      if (q && !`${n.title ?? ''} ${n.body} ${n.authorName} ${n.bookingRef ?? ''} ${n.recipients.map(r => r.userName).join(' ')}`.toLowerCase().includes(q)) return false
      switch (filter) {
        case 'unread': return !!n.me && !n.me.readAt
        case 'urgent': return n.priority !== 'NORMAL'
        case 'pinned': return !!n.me?.pinnedAt
        case 'done': return n.isAuthor && tab === 'sent' ? n.recipients.some(r => r.doneAt) : !!n.me?.doneAt
        default: return true
      }
    })
  }, [tab, boxes, reminders, query, filter])

  async function markAllRead() {
    const ids = boxes.inbox.filter(n => n.me && !n.me.readAt).map(n => n.id)
    await Promise.allSettled(ids.map(id => notesApi.act(id, 'read')))
    emitNotesChanged()
  }

  const reply = (n: NoteView) => setComposer({
    open: true,
    prefill: { recipientIds: [n.authorId], title: n.title ? `Re: ${n.title}`.slice(0, 160) : undefined, bookingRef: n.bookingRef ?? undefined },
  })

  const tabs: { key: Tab; label: string; icon: React.ComponentType<{ className?: string }>; count: number }[] = [
    { key: 'inbox', label: 'For me', icon: Inbox, count: unread },
    { key: 'sent', label: 'Sent', icon: Send, count: 0 },
    { key: 'reminders', label: 'Reminders', icon: AlarmClock, count: reminders.length },
  ]

  return (
    <div className={cn('flex flex-col', compact ? 'max-h-[min(640px,78vh)]' : '')}>
      {/* Head */}
      <div className={cn(
        'relative overflow-hidden',
        compact ? 'px-4 pt-4 pb-3 bg-gradient-to-br from-amber-50 via-rose-50 to-violet-50 border-b border-slate-100' : 'mb-5',
      )}>
        {compact && (
          <>
            <span className="pointer-events-none absolute -top-10 -right-6 w-32 h-32 rounded-full bg-amber-200/40 blur-2xl" />
            <span className="pointer-events-none absolute -bottom-12 left-10 w-28 h-28 rounded-full bg-violet-200/40 blur-2xl" />
          </>
        )}
        <div className="relative flex items-center justify-between gap-3">
          {compact ? (
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 via-orange-400 to-pink-500 shadow-md shadow-orange-500/20 flex items-center justify-center">
                <StickyNote className="w-[18px] h-[18px] text-white" />
              </span>
              <div>
                <p className="text-sm font-extrabold text-slate-900 leading-tight">Notes</p>
                <p className="text-[11px] text-slate-500">
                  {unread ? `${unread} unread` : 'All caught up'}{reminders.length ? ` · ${reminders.length} reminder${reminders.length > 1 ? 's' : ''}` : ''}
                </p>
              </div>
            </div>
          ) : <span />}
          <div className="flex items-center gap-1.5">
            {compact && onOpenBoard && (
              <button onClick={onOpenBoard} title="Open the notes board" className="p-2 rounded-lg text-slate-500 hover:bg-white/70 hover:text-slate-800">
                <Maximize2 className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => setComposer({ open: true })}
              disabled={!ready}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-amber-500 via-orange-500 to-pink-500 shadow-md shadow-orange-500/20 hover:brightness-105 disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> New note
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className={cn('relative mt-3 flex items-center gap-2', !compact && 'flex-wrap')}>
          <div className="inline-flex p-0.5 rounded-xl bg-white/80 border border-slate-200/80 shadow-sm">
            {tabs.map(t => (
              <button
                key={t.key}
                onClick={() => { setTab(t.key); if (t.key !== 'inbox' && (filter === 'unread' || filter === 'pinned')) setFilter('all') }}
                className={cn('relative px-3 py-1.5 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 transition-colors', tab === t.key ? 'text-white' : 'text-slate-500 hover:text-slate-800')}
              >
                {tab === t.key && (
                  <motion.span layoutId={`notes-tab-${variant}`} className="absolute inset-0 rounded-[10px] bg-slate-900" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />
                )}
                <t.icon className="relative w-3.5 h-3.5" />
                <span className="relative">{t.label}</span>
                {t.count > 0 && (
                  <span className={cn('relative min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center', tab === t.key ? 'bg-white/20 text-white' : t.key === 'inbox' ? 'bg-rose-500 text-white' : 'bg-violet-100 text-violet-700')}>
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </div>
          {tab === 'inbox' && unread > 0 && (
            <button onClick={markAllRead} className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1">
              <CheckCheck className="w-3.5 h-3.5" /> Mark all read
            </button>
          )}
        </div>

        {/* Search + filters */}
        <div className={cn('relative mt-2.5 flex items-center gap-2', !compact && 'flex-wrap')}>
          <div className={cn('flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/80 border border-slate-200/80', compact ? 'flex-1' : 'w-full sm:w-72')}>
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search notes, people, booking refs…" className="border-0 p-0 shadow-none focus:ring-0 focus:outline-none flex-1 min-w-0 text-xs bg-transparent" />
          </div>
          {!compact && (
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.filter(f => tab === 'inbox' || (f.key !== 'unread' && f.key !== 'pinned')).map(f => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={cn('text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors', filter === f.key ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50')}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* List */}
      <div className={cn(compact ? 'flex-1 overflow-y-auto px-3 py-3 space-y-2.5 bg-slate-50/40' : '')}>
        {!loaded ? (
          <div className="py-14 flex justify-center"><Loader2 className="w-5 h-5 text-slate-300 animate-spin" /></div>
        ) : !ready ? (
          <div className="py-10 px-6 text-center">
            <Wrench className="w-8 h-8 text-amber-300 mx-auto mb-2" />
            <p className="text-xs font-semibold text-slate-600">Notes are almost ready</p>
            <p className="text-[11px] text-slate-400 mt-1">The notes tables have not been created on this database yet. An admin needs to run <span className="font-mono">prisma/sql/apply-staff-notes.sh</span>.</p>
          </div>
        ) : error ? (
          <p className="py-10 text-center text-xs text-red-500">{error}</p>
        ) : visible.length === 0 ? (
          <EmptyState tab={tab} filtered={!!query || filter !== 'all'} onNew={() => setComposer({ open: true })} />
        ) : compact ? (
          <AnimatePresence initial={false}>
            {visible.map(n => <NoteCard key={n.id} note={n} compact onChanged={onChanged} onReply={reply} />)}
          </AnimatePresence>
        ) : (
          <div className="columns-1 sm:columns-2 xl:columns-3 2xl:columns-4 gap-4">
            <AnimatePresence initial={false}>
              {visible.map(n => <NoteCard key={n.id} note={n} onChanged={onChanged} onReply={reply} />)}
            </AnimatePresence>
          </div>
        )}
      </div>

      <NoteComposer
        open={composer.open}
        prefill={composer.prefill}
        onClose={() => setComposer({ open: false })}
        onCreated={n => { setTab(n.isAuthor && n.recipients.every(r => r.userId === n.authorId) ? 'inbox' : 'sent') }}
      />
    </div>
  )
}

function EmptyState({ tab, filtered, onNew }: { tab: Tab; filtered: boolean; onNew: () => void }) {
  const copy = filtered
    ? { title: 'Nothing matches', sub: 'Try another search or filter.' }
    : tab === 'inbox'
      ? { title: 'No notes for you', sub: 'When someone leaves you a note it lands here.' }
      : tab === 'sent'
        ? { title: 'You have not sent any notes', sub: 'Leave one for a teammate — or for yourself.' }
        : { title: 'No reminders waiting', sub: 'Use the alarm on any note to be nudged later.' }
  return (
    <div className="py-12 text-center">
      <motion.div
        initial={{ rotate: -8, y: 6, opacity: 0 }} animate={{ rotate: -4, y: 0, opacity: 1 }}
        className="mx-auto mb-3 w-16 h-16 rounded-xl bg-gradient-to-br from-amber-100 to-yellow-200 border border-amber-200 shadow-md flex items-center justify-center"
      >
        <StickyNote className="w-7 h-7 text-amber-500" />
      </motion.div>
      <p className="text-sm font-semibold text-slate-700">{copy.title}</p>
      <p className="text-xs text-slate-400 mt-0.5">{copy.sub}</p>
      {!filtered && tab !== 'reminders' && (
        <button onClick={onNew} className="mt-3 text-xs font-semibold text-orange-600 hover:text-orange-700">+ Write a note</button>
      )}
    </div>
  )
}
