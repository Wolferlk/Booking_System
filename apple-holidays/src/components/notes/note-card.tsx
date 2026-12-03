'use client'

/**
 * One sticky note. Used in the header popover (compact) and on the
 * /dashboard/notes board.
 *
 *  - the life bar along the bottom drains as the note heads to its fade time
 *  - recipients see: done, react, remind me, pin, hide, reply
 *  - the author sees who has seen / done / reacted, and can remind people,
 *    extend the fade time or delete the note
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlarmClock, BellOff, Check, CheckCheck, EyeOff, Hash, Hourglass, Infinity as InfinityIcon,
  Loader2, MailOpen, MoreHorizontal, Pin, PinOff, Reply, SmilePlus, Trash2, Undo2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  COLOR_STYLES, EXPIRY_PRESETS, NOTE_REACTIONS, PRIORITY_STYLES, formatWhen, reminderPresets,
  spanUntil, timeAgo, toLocalInput, type NoteView,
} from '@/lib/notes/note-types'
import { emitNotesChanged, notesApi } from './notes-client'
import PersonAvatar from './person-avatar'

type MenuKind = 'react' | 'remind' | 'extend' | 'more' | null

export default function NoteCard({
  note, compact = false, onChanged, onReply,
}: {
  note: NoteView
  compact?: boolean
  onChanged: (next: NoteView | null, id: string) => void
  onReply?: (note: NoteView) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [menu, setMenu] = useState<MenuKind>(null)
  const [expanded, setExpanded] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [customAt, setCustomAt] = useState('')
  const [remindTargets, setRemindTargets] = useState<string[]>([])
  const wrapRef = useRef<HTMLDivElement>(null)

  const style = COLOR_STYLES[note.color]
  const pri = PRIORITY_STYLES[note.priority]
  const me = note.me
  const unread = !!me && !me.readAt
  const done = !!me?.doneAt
  const myReminder = me?.remindAt && !me.reminderFiredAt ? me.remindAt : null
  const others = note.recipients.filter(r => r.userId !== note.authorId)
  const onlySelf = note.recipients.length === 1 && note.recipients[0].userId === note.authorId
  const seen = others.filter(r => r.readAt).length
  const doneCount = others.filter(r => r.doneAt).length
  const pendingReminders = note.recipients.filter(r => r.remindAt && !r.reminderFiredAt)
  const othersReminding = pendingReminders.filter(r => r.userId !== note.authorId).length

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenu(null) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menu])

  useEffect(() => {
    if (menu === 'remind' || menu === 'extend') {
      setCustomAt(toLocalInput(new Date(Date.now() + (menu === 'extend' ? 2 * 86400000 : 3600000))))
      setRemindTargets(note.isAuthor && !onlySelf ? others.map(r => r.userId) : [])
    }
  }, [menu]) // eslint-disable-line react-hooks/exhaustive-deps

  async function act(action: string, args: Record<string, unknown> = {}, key = action) {
    setBusy(key); setErr(null)
    try {
      const next = await notesApi.act(note.id, action, args)
      onChanged(next, note.id)
      emitNotesChanged()
      setMenu(null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  // Life left, as a share of the note's whole life.
  const life = (() => {
    if (!note.expiresAt) return null
    const start = new Date(note.createdAt).getTime()
    const end = new Date(note.expiresAt).getTime()
    const pct = Math.max(0, Math.min(1, (end - Date.now()) / Math.max(1, end - start)))
    return { pct, urgent: pct < 0.15 }
  })()

  const remindFor = (at: Date | null) => {
    if (note.isAuthor && !onlySelf && remindTargets.length) {
      return act('remind', { at: at?.toISOString() ?? null, userIds: remindTargets }, 'remind')
    }
    return act('remind', { at: at?.toISOString() ?? null }, 'remind')
  }

  const iconBtn = 'p-1.5 rounded-lg text-slate-500 hover:bg-white/80 hover:text-slate-800 transition-colors disabled:opacity-40'

  return (
    <motion.div
      ref={wrapRef}
      layout
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: done ? 0.72 : 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 40, scale: 0.95 }}
      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      onClick={() => { if (unread && !busy) act('read') }}
      className={cn(
        'group relative rounded-2xl border shadow-[0_6px_18px_-10px_rgba(15,23,42,0.35)] hover:shadow-[0_14px_30px_-14px_rgba(15,23,42,0.4)] transition-shadow',
        style.card,
        compact ? 'p-3' : 'p-4 break-inside-avoid mb-4',
        unread && cn('ring-2 ring-offset-1', style.ring),
        note.expired && 'grayscale-[40%]',
        menu && 'z-30',
      )}
    >
      {/* tape */}
      {!compact && <span className={cn('absolute -top-1.5 left-1/2 -translate-x-1/2 w-14 h-3 rounded-sm opacity-50 rotate-[-2deg]', style.accent)} />}

      {/* Top row */}
      <div className="flex items-start gap-2.5">
        <PersonAvatar id={note.authorId} name={note.authorName} size={compact ? 28 : 32} className="ring-2 ring-white shadow-sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-bold text-slate-800 truncate">{note.isAuthor ? 'You' : note.authorName}</span>
            <span className="text-[10px] text-slate-400">→</span>
            <span className="text-[11px] text-slate-500 truncate">
              {onlySelf ? 'yourself' : note.isAuthor
                ? others.length === 1 ? others[0].userName : `${others.length} people`
                : others.length > 1 ? `you + ${others.length - 1}` : 'you'}
            </span>
            {unread && <span className="text-[9px] font-black tracking-wide px-1.5 py-0.5 rounded-full bg-slate-900 text-white">NEW</span>}
            {me?.pinnedAt && <Pin className="w-3 h-3 text-slate-500 fill-slate-400" />}
          </div>
          <p className="text-[10px] text-slate-400">
            {timeAgo(note.createdAt)}
            {note.updatedAt !== note.createdAt && new Date(note.updatedAt).getTime() - new Date(note.createdAt).getTime() > 60_000 && ' · edited'}
          </p>
        </div>
        {note.priority !== 'NORMAL' && (
          <span className={cn('text-[9px] font-bold px-1.5 py-0.5 rounded-full border flex items-center gap-1 shrink-0', pri.chip)}>
            <span className={cn('w-1.5 h-1.5 rounded-full', pri.dot, note.priority === 'URGENT' && 'animate-pulse')} />
            {pri.label.toUpperCase()}
          </span>
        )}
      </div>

      {/* Body */}
      <div className={cn('mt-2.5', style.ink)}>
        {note.title && <p className={cn('font-bold leading-snug', compact ? 'text-sm' : 'text-[15px]', done && 'line-through decoration-2 decoration-slate-400/60')}>{note.title}</p>}
        <p
          className={cn(
            'whitespace-pre-wrap break-words leading-relaxed',
            compact ? 'text-xs' : 'text-sm',
            !expanded && (compact ? 'line-clamp-3' : 'line-clamp-[8]'),
            done && !note.title && 'line-through decoration-slate-400/60',
          )}
        >
          {note.body}
        </p>
        {note.body.length > (compact ? 140 : 420) && (
          <button onClick={e => { e.stopPropagation(); setExpanded(x => !x) }} className="text-[10px] font-semibold text-slate-500 hover:text-slate-800 mt-0.5">
            {expanded ? 'Show less' : 'Read more'}
          </button>
        )}
      </div>

      {/* Chips */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {note.bookingRef && (
          <Link
            href={`/dashboard/bookings/${encodeURIComponent(note.bookingRef)}`}
            onClick={e => e.stopPropagation()}
            className="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-md bg-white/80 border border-white text-slate-700 hover:bg-white"
          >
            <Hash className="w-3 h-3" />{note.bookingRef}
          </Link>
        )}
        {myReminder && (
          <span
            title={me?.reminderSetByName ? `Reminder set by ${me.reminderSetByName}` : undefined}
            className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-violet-100 text-violet-700"
          >
            <AlarmClock className="w-3 h-3" />{formatWhen(myReminder)}
          </span>
        )}
        {note.isAuthor && !onlySelf && othersReminding > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-violet-50 text-violet-600">
            <AlarmClock className="w-3 h-3" />
            {othersReminding} reminder{othersReminding > 1 ? 's' : ''} set
          </span>
        )}
        {done && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700">
            <CheckCheck className="w-3 h-3" /> Done
          </span>
        )}
        {me?.reaction && <span className="text-sm leading-none" title="Your reaction">{me.reaction}</span>}
      </div>

      {/* Receipts (who has it) */}
      {!onlySelf && (note.isAuthor || others.length > 1) && (
        <div className="mt-2.5 flex items-center gap-2">
          <div className="flex -space-x-1.5">
            {others.slice(0, compact ? 5 : 8).map(r => (
              <span key={r.userId} className="relative">
                <PersonAvatar
                  id={r.userId}
                  name={r.userName}
                  size={compact ? 20 : 24}
                  title={`${r.userName} — ${r.doneAt ? `done ${timeAgo(r.doneAt)}` : r.readAt ? `seen ${timeAgo(r.readAt)}` : 'not seen yet'}${r.reaction ? ` ${r.reaction}` : ''}`}
                  className={cn(
                    'ring-2',
                    r.doneAt ? 'ring-emerald-400' : r.readAt ? 'ring-sky-300' : 'ring-white opacity-60',
                  )}
                />
                {r.reaction && <span className="absolute -bottom-1 -right-1 text-[10px] leading-none">{r.reaction}</span>}
              </span>
            ))}
            {others.length > (compact ? 5 : 8) && (
              <span className="w-5 h-5 rounded-full bg-white text-[9px] font-bold text-slate-500 flex items-center justify-center ring-2 ring-white">
                +{others.length - (compact ? 5 : 8)}
              </span>
            )}
          </div>
          <span className="text-[10px] text-slate-500">
            Seen {seen}/{others.length}{doneCount ? ` · Done ${doneCount}` : ''}
          </span>
        </div>
      )}

      {/* Life bar + actions */}
      <div className="mt-3 flex items-center gap-2" onClick={e => e.stopPropagation()}>
        <div className="flex-1 min-w-0">
          {life ? (
            <div className="flex items-center gap-1.5" title={`Fades ${formatWhen(note.expiresAt)}`}>
              <Hourglass className={cn('w-3 h-3 shrink-0', life.urgent || note.expired ? 'text-red-400' : 'text-slate-400')} />
              <div className="h-1 flex-1 rounded-full bg-black/5 overflow-hidden">
                <motion.div
                  className={cn('h-full rounded-full', life.urgent ? 'bg-red-400' : style.bar)}
                  initial={{ width: 0 }} animate={{ width: `${life.pct * 100}%` }} transition={{ duration: 0.8 }}
                />
              </div>
              <span className={cn('text-[10px] whitespace-nowrap', note.expired ? 'text-red-500 font-semibold' : 'text-slate-400')}>
                {note.expired ? 'Faded' : spanUntil(note.expiresAt)}
              </span>
            </div>
          ) : (
            <span className="flex items-center gap-1 text-[10px] text-slate-400"><InfinityIcon className="w-3 h-3" /> Stays until removed</span>
          )}
        </div>

        <div className={cn('flex items-center gap-0.5 shrink-0', compact && 'opacity-80 group-hover:opacity-100')}>
          {me && (
            <button
              className={cn(iconBtn, done && 'text-emerald-600')}
              title={done ? 'Mark not done' : 'Mark done'}
              disabled={!!busy}
              onClick={() => act(done ? 'undone' : 'done', {}, 'done')}
            >
              {busy === 'done' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : done ? <Undo2 className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
            </button>
          )}
          {me && (
            <button className={iconBtn} title="React" onClick={() => setMenu(m => (m === 'react' ? null : 'react'))}>
              <SmilePlus className="w-3.5 h-3.5" />
            </button>
          )}
          {(me || note.isAuthor) && (
            <button className={cn(iconBtn, myReminder && 'text-violet-600')} title={note.isAuthor && !onlySelf ? 'Remind people' : 'Remind me'} onClick={() => setMenu(m => (m === 'remind' ? null : 'remind'))}>
              <AlarmClock className="w-3.5 h-3.5" />
            </button>
          )}
          {onReply && !note.isAuthor && (
            <button className={iconBtn} title={`Reply to ${note.authorName}`} onClick={() => onReply(note)}>
              <Reply className="w-3.5 h-3.5" />
            </button>
          )}
          <button className={iconBtn} title="More" onClick={() => setMenu(m => (m === 'more' ? null : 'more'))}>
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {err && <p className="mt-2 text-[10px] font-medium text-red-600">{err}</p>}

      {/* Menus */}
      <AnimatePresence>
        {menu && (
          <motion.div
            onClick={e => e.stopPropagation()}
            initial={{ opacity: 0, y: -4, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="absolute right-2 top-full -mt-2 z-30 min-w-[200px] rounded-xl bg-white shadow-xl ring-1 ring-black/5 p-1.5"
          >
            {menu === 'react' && (
              <div className="flex items-center gap-0.5">
                {NOTE_REACTIONS.map(r => (
                  <button
                    key={r}
                    onClick={() => act('react', { reaction: me?.reaction === r ? null : r }, 'react')}
                    className={cn('w-8 h-8 rounded-lg text-lg hover:bg-slate-100 hover:scale-125 transition-transform', me?.reaction === r && 'bg-slate-100')}
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}

            {menu === 'remind' && (
              <div className="space-y-1">
                <p className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  {note.isAuthor && !onlySelf ? 'Remind' : 'Remind me'}
                </p>
                {note.isAuthor && !onlySelf && (
                  <div className="px-2 pb-1 flex flex-wrap gap-1 max-w-[240px]">
                    {note.recipients.map(r => {
                      const on = remindTargets.includes(r.userId)
                      return (
                        <button
                          key={r.userId}
                          onClick={() => setRemindTargets(t => (on ? t.filter(x => x !== r.userId) : [...t, r.userId]))}
                          className={cn('text-[10px] font-semibold px-1.5 py-0.5 rounded-full border', on ? 'bg-violet-100 text-violet-700 border-violet-300' : 'border-slate-200 text-slate-500')}
                        >
                          {r.userId === note.authorId ? 'Me' : r.userName.split(' ')[0]}
                        </button>
                      )
                    })}
                  </div>
                )}
                {reminderPresets().map(p => (
                  <button
                    key={p.key}
                    disabled={!!busy || (note.isAuthor && !onlySelf && !remindTargets.length)}
                    onClick={() => remindFor(p.at)}
                    className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-violet-50 disabled:opacity-40"
                  >
                    {p.label}
                  </button>
                ))}
                <div className="flex items-center gap-1 px-1">
                  <input
                    type="datetime-local" value={customAt} min={toLocalInput(new Date())}
                    onChange={e => setCustomAt(e.target.value)}
                    className="flex-1 min-w-0 text-[11px] border border-slate-200 rounded-md px-1.5 py-1"
                  />
                  <button
                    disabled={!customAt || !!busy || (note.isAuthor && !onlySelf && !remindTargets.length)}
                    onClick={() => remindFor(new Date(customAt))}
                    className="text-[11px] font-semibold px-2 py-1 rounded-md bg-violet-600 text-white disabled:opacity-40"
                  >
                    Set
                  </button>
                </div>
                {(myReminder || (note.isAuthor && pendingReminders.length > 0)) && (
                  <button
                    onClick={() => remindFor(null)}
                    disabled={!!busy}
                    className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-slate-500 hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <BellOff className="w-3.5 h-3.5" /> Clear reminder
                  </button>
                )}
              </div>
            )}

            {menu === 'extend' && (
              <div className="space-y-1">
                <p className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Fade from now in…</p>
                {EXPIRY_PRESETS.map(p => (
                  <button
                    key={p.key}
                    disabled={!!busy}
                    onClick={() => act('extend', { expiresAt: p.ms == null ? null : new Date(Date.now() + p.ms).toISOString() }, 'extend')}
                    className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-amber-50"
                  >
                    {p.label}
                  </button>
                ))}
                <div className="flex items-center gap-1 px-1">
                  <input
                    type="datetime-local" value={customAt} min={toLocalInput(new Date())}
                    onChange={e => setCustomAt(e.target.value)}
                    className="flex-1 min-w-0 text-[11px] border border-slate-200 rounded-md px-1.5 py-1"
                  />
                  <button
                    disabled={!customAt || !!busy}
                    onClick={() => act('extend', { expiresAt: new Date(customAt).toISOString() }, 'extend')}
                    className="text-[11px] font-semibold px-2 py-1 rounded-md bg-amber-500 text-white disabled:opacity-40"
                  >
                    Set
                  </button>
                </div>
              </div>
            )}

            {menu === 'more' && (
              <div className="flex flex-col">
                {me && (
                  <MenuItem icon={me.pinnedAt ? PinOff : Pin} label={me.pinnedAt ? 'Unpin' : 'Pin to top'} onClick={() => act(me.pinnedAt ? 'unpin' : 'pin')} />
                )}
                {me && me.readAt && !note.isAuthor && (
                  <MenuItem icon={MailOpen} label="Mark as unread" onClick={() => act('unread')} />
                )}
                {note.isAuthor && (
                  <MenuItem icon={Hourglass} label="Change fade time" onClick={() => setMenu('extend')} />
                )}
                {me && !note.isAuthor && (
                  <MenuItem icon={EyeOff} label="Hide from my notes" onClick={() => act('hide')} />
                )}
                {note.isAuthor && (
                  <MenuItem icon={Trash2} label="Delete for everyone" danger onClick={() => { if (confirm('Delete this note for everyone it was sent to?')) act('delete') }} />
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: React.ComponentType<{ className?: string }>; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left transition-colors',
        danger ? 'text-red-600 hover:bg-red-50' : 'text-slate-700 hover:bg-slate-100',
      )}
    >
      <Icon className="w-3.5 h-3.5" /> {label}
    </button>
  )
}
