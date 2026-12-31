'use client'

/**
 * Floating cards under the header:
 *   - a REMINDER card when one of my reminders is due — it stays until I act
 *     (Done / Snooze / Got it), on every page, and chimes once per page load
 *   - a PEEK card the first time a new note for me shows up — fades on its own
 *
 * Which notes have already been peeked is remembered per user in localStorage,
 * so moving between pages (the header remounts) does not replay them.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlarmClock, Check, Loader2, StickyNote, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useUiPrefs } from '@/lib/ui-prefs-client'
import { COLOR_STYLES, PRIORITY_STYLES, timeAgo, type NotesSummary, type NoteView } from '@/lib/notes/note-types'
import { emitNotesChanged, notesApi, playChime } from './notes-client'
import PersonAvatar from './person-avatar'

const chimed = new Set<string>() // reminder keys chimed this page load
/** A reminder instance — a snoozed reminder that comes due again is a new one. */
const dueKey = (n: NoteView) => `r:${n.id}:${n.me?.remindAt ?? ''}`
const PEEK_MS = 9000

function peekKey(userId: string) { return `ops-notes:peeked:${userId}` }
function readPeeked(userId: string): string[] {
  try { return JSON.parse(localStorage.getItem(peekKey(userId)) ?? '[]') } catch { return [] }
}
function writePeeked(userId: string, ids: string[]) {
  try { localStorage.setItem(peekKey(userId), JSON.stringify(ids.slice(-80))) } catch { /* private mode */ }
}

function desktopNotify(title: string, body: string) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return
    new Notification(title, { body: body.slice(0, 180), tag: `ops-note-${title}` })
  } catch { /* nicety */ }
}

export default function NoteAlerts({
  userId, summary, onOpen,
}: {
  userId: string
  summary: NotesSummary | null
  onOpen: () => void
}) {
  const [mounted, setMounted] = useState(false)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [peeks, setPeeks] = useState<NoteView[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => setMounted(true), [])
  // My Profile → Notifications.
  const ui = useUiPrefs()
  const showDue = ui.may('notes.reminders')
  const showNew = ui.may('notes.new')
  const soundRef = useRef(true)
  soundRef.current = ui.on('notes.sound')

  const due = useMemo(
    () => (showDue ? summary?.dueReminders ?? [] : []).filter(n => !gone.has(dueKey(n))).slice(0, 3),
    [summary, gone, showDue],
  )

  // Chime + desktop notification for newly due reminders.
  useEffect(() => {
    for (const n of due) {
      if (chimed.has(dueKey(n))) continue
      chimed.add(dueKey(n))
      if (soundRef.current) playChime()
      desktopNotify(`⏰ Reminder — ${n.title ?? 'note'}`, `${n.authorName}: ${n.body}`)
    }
  }, [due])

  // Peek new notes once.
  useEffect(() => {
    if (!showNew || !summary?.latestUnread?.length || !userId) return
    const seen = readPeeked(userId)
    const fresh = summary.latestUnread.filter(n =>
      !seen.includes(n.id) && !n.isAuthor &&
      Date.now() - new Date(n.createdAt).getTime() < 24 * 3600_000 &&
      !due.some(d => d.id === n.id),
    )
    if (!fresh.length) return
    writePeeked(userId, [...seen, ...fresh.map(n => n.id)])
    setPeeks(p => [...fresh.slice(0, 2), ...p].slice(0, 2))
    if (soundRef.current && fresh.some(n => n.priority !== 'NORMAL')) playChime()
    desktopNotify(`📝 New note from ${fresh[0].authorName}`, fresh[0].title ?? fresh[0].body)
    for (const n of fresh) {
      const t = setTimeout(() => setPeeks(p => p.filter(x => x.id !== n.id)), PEEK_MS)
      timers.current.set(n.id, t)
    }
  }, [summary, userId, due, showNew])

  useEffect(() => () => { timers.current.forEach(t => clearTimeout(t)) }, [])

  async function act(n: NoteView, action: string, args: Record<string, unknown> = {}) {
    setBusy(`${n.id}:${action}`)
    try {
      await notesApi.act(n.id, action, args)
      setGone(g => new Set(g).add(dueKey(n)))
      emitNotesChanged()
    } catch { /* leave the card; the next poll re-syncs */ }
    finally { setBusy(null) }
  }

  if (!mounted) return null
  return createPortal(
    <div data-notes-layer="" className="fixed top-[76px] right-3 sm:right-5 z-[70] w-[min(360px,calc(100vw-24px))] flex flex-col gap-2.5 pointer-events-none">
      <AnimatePresence initial={false}>
        {due.map(n => {
          const style = COLOR_STYLES[n.color]
          return (
            <motion.div
              key={dueKey(n)}
              layout
              initial={{ opacity: 0, x: 60, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 60, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 340, damping: 28 }}
              className={cn('pointer-events-auto relative rounded-2xl border p-3.5 shadow-2xl shadow-violet-900/10', style.card)}
            >
              <div className="absolute inset-0 rounded-2xl ring-2 ring-violet-400/60 animate-pulse pointer-events-none" />
              <div className="flex items-start gap-3">
                <motion.span
                  animate={{ rotate: [0, -16, 14, -10, 8, 0] }}
                  transition={{ duration: 0.9, repeat: Infinity, repeatDelay: 2.2 }}
                  className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center shadow-md shrink-0"
                >
                  <AlarmClock className="w-[18px] h-[18px] text-white" />
                </motion.span>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-violet-600">Reminder</p>
                  <p className={cn('text-sm font-bold leading-snug truncate', style.ink)}>{n.title ?? n.body.split('\n')[0]}</p>
                  {n.title && <p className={cn('text-xs leading-snug line-clamp-2 mt-0.5', style.ink)}>{n.body}</p>}
                  <p className="text-[10px] text-slate-500 mt-1">
                    {n.isAuthor ? 'Your note' : `From ${n.authorName}`} · {timeAgo(n.createdAt)}
                    {n.bookingRef ? ` · ${n.bookingRef}` : ''}
                  </p>
                </div>
                <button onClick={() => act(n, 'dismiss-reminder')} className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/70" aria-label="Dismiss">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mt-3 flex items-center gap-1.5">
                <button
                  onClick={() => act(n, 'done')}
                  disabled={!!busy}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy === `${n.id}:done` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Done
                </button>
                {[{ m: 10, l: '10m' }, { m: 60, l: '1h' }, { m: 240, l: '4h' }].map(s => (
                  <button
                    key={s.m}
                    onClick={() => act(n, 'snooze', { minutes: s.m })}
                    disabled={!!busy}
                    className="px-2.5 py-1.5 rounded-lg bg-white/80 border border-white text-xs font-semibold text-slate-700 hover:bg-white disabled:opacity-50"
                    title={`Remind me again in ${s.l}`}
                  >
                    {s.l}
                  </button>
                ))}
                <button onClick={onOpen} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-violet-700 hover:bg-white/70">Open</button>
              </div>
            </motion.div>
          )
        })}

        {peeks.map(n => {
          const style = COLOR_STYLES[n.color]
          return (
            <motion.button
              key={`p:${n.id}`}
              layout
              onClick={() => { setPeeks(p => p.filter(x => x.id !== n.id)); onOpen() }}
              initial={{ opacity: 0, y: -12, rotate: -2, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, x: 60 }}
              transition={{ type: 'spring', stiffness: 360, damping: 26 }}
              className={cn('pointer-events-auto relative text-left rounded-2xl border p-3 shadow-xl overflow-hidden', style.card)}
            >
              <div className="flex items-start gap-2.5">
                <PersonAvatar id={n.authorId} name={n.authorName} size={32} className="ring-2 ring-white" />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <StickyNote className="w-3 h-3" /> New note
                    {n.priority !== 'NORMAL' && (
                      <span className={cn('ml-1 px-1.5 rounded-full border text-[9px]', PRIORITY_STYLES[n.priority].chip)}>{PRIORITY_STYLES[n.priority].label}</span>
                    )}
                  </p>
                  <p className={cn('text-xs font-bold truncate', style.ink)}>{n.authorName}{n.title ? ` — ${n.title}` : ''}</p>
                  <p className={cn('text-xs line-clamp-2 leading-snug', style.ink)}>{n.body}</p>
                </div>
              </div>
              <motion.span
                className={cn('absolute bottom-0 left-0 h-0.5', style.bar)}
                initial={{ width: '100%' }} animate={{ width: 0 }} transition={{ duration: PEEK_MS / 1000, ease: 'linear' }}
              />
            </motion.button>
          )
        })}
      </AnimatePresence>
    </div>,
    document.body,
  )
}
