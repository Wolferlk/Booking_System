'use client'

/**
 * Write a note. The editor *is* the sticky note — pick a colour and the paper
 * you are writing on changes with it. Below it: who it is for (yourself
 * included), how long it lives before it fades (default 2 days), and an
 * optional reminder for all or some of the people it goes to.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlarmClock, Check, Hash, Hourglass, Loader2, Search, Send, Sparkles, UserRound, Users, X,
} from 'lucide-react'
import { useSession } from 'next-auth/react'
import { cn } from '@/lib/utils'
import { ROLE_LABELS } from '@/lib/rbac'
import {
  COLOR_STYLES, DEFAULT_EXPIRY_MS, EXPIRY_PRESETS, NOTE_BODY_MAX, NOTE_COLORS, NOTE_PRIORITIES,
  PRIORITY_STYLES, formatWhen, reminderPresets, toLocalInput,
  type NoteColor, type NotePerson, type NotePriority, type NoteView,
} from '@/lib/notes/note-types'
import { emitNotesChanged, loadPeople, notesApi } from './notes-client'
import PersonAvatar from './person-avatar'

export interface ComposerPrefill {
  recipientIds?: string[]
  title?: string
  bookingRef?: string
}

export default function NoteComposer({
  open, onClose, onCreated, prefill,
}: {
  open: boolean
  onClose: () => void
  onCreated?: (note: NoteView) => void
  prefill?: ComposerPrefill
}) {
  const { data: session } = useSession()
  const myId = session?.user?.id ?? ''
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const [people, setPeople] = useState<NotePerson[]>([])
  const [peopleErr, setPeopleErr] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [color, setColor] = useState<NoteColor>('amber')
  const [priority, setPriority] = useState<NotePriority>('NORMAL')
  const [bookingRef, setBookingRef] = useState('')
  const [to, setTo] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('ALL')
  const [expiryKey, setExpiryKey] = useState('2d')
  const [customExpiry, setCustomExpiry] = useState('')
  const [remindOn, setRemindOn] = useState(false)
  const [remindKey, setRemindKey] = useState('1h')
  const [customRemind, setCustomRemind] = useState('')
  const [remindWho, setRemindWho] = useState<string[]>([]) // empty = everyone on the note
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  // Reset every time it opens.
  useEffect(() => {
    if (!open) return
    setTitle(prefill?.title ?? ''); setBody(''); setColor('amber'); setPriority('NORMAL')
    setBookingRef(prefill?.bookingRef ?? ''); setTo(prefill?.recipientIds ?? []); setQuery(''); setRoleFilter('ALL')
    setExpiryKey('2d'); setCustomExpiry(toLocalInput(new Date(Date.now() + DEFAULT_EXPIRY_MS)))
    setRemindOn(false); setRemindKey('1h'); setCustomRemind(toLocalInput(new Date(Date.now() + 60 * 60 * 1000)))
    setRemindWho([]); setError(null); setBusy(false)
    loadPeople().then(r => { setPeople(r.people); setPeopleErr(null) }).catch(e => setPeopleErr(e.message))
    setTimeout(() => bodyRef.current?.focus(), 120)
  }, [open, prefill])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])

  const byId = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const roles = useMemo(() => Array.from(new Set(people.map(p => p.role))).sort(), [people])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return people.filter(p =>
      (roleFilter === 'ALL' || p.role === roleFilter) &&
      (!q || p.name.toLowerCase().includes(q) || (ROLE_LABELS[p.role as keyof typeof ROLE_LABELS] ?? p.role).toLowerCase().includes(q)),
    )
  }, [people, query, roleFilter])

  const toggle = (id: string) => {
    setTo(t => (t.includes(id) ? t.filter(x => x !== id) : [...t, id]))
    setRemindWho(w => w.filter(x => x !== id))
  }
  const onlyMe = to.length === 1 && to[0] === myId

  const expiresAt: Date | null = useMemo(() => {
    if (expiryKey === 'custom') return customExpiry ? new Date(customExpiry) : null
    const p = EXPIRY_PRESETS.find(x => x.key === expiryKey)
    return p?.ms == null ? null : new Date(Date.now() + p.ms)
  }, [expiryKey, customExpiry])

  const presets = useMemo(() => reminderPresets(), [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const remindAt: Date | null = useMemo(() => {
    if (!remindOn) return null
    if (remindKey === 'custom') return customRemind ? new Date(customRemind) : null
    return presets.find(p => p.key === remindKey)?.at ?? null
  }, [remindOn, remindKey, customRemind, presets])

  const canSend = body.trim().length > 0 && to.length > 0 && !busy && (!remindOn || !!remindAt)

  async function send() {
    if (!canSend) return
    setBusy(true); setError(null)
    try {
      const note = await notesApi.create({
        title: title.trim() || null,
        body,
        color,
        priority,
        bookingRef: bookingRef.trim() || null,
        recipientIds: to,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        reminder: remindAt ? { at: remindAt.toISOString(), userIds: remindWho } : null,
      })
      emitNotesChanged()
      onCreated?.(note)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the note')
      setBusy(false)
    }
  }

  const style = COLOR_STYLES[color]
  const sentence = [
    to.length === 0 ? 'Pick who it is for' : onlyMe ? 'A note to yourself' : `To ${to.length} ${to.length === 1 ? 'person' : 'people'}${to.includes(myId) ? ' (you too)' : ''}`,
    expiresAt ? `fades ${formatWhen(expiresAt.toISOString())}` : 'never fades',
    remindAt ? `reminder ${formatWhen(remindAt.toISOString())}${remindWho.length ? ` for ${remindWho.length}` : ''}` : null,
  ].filter(Boolean).join(' · ')

  if (!mounted) return null
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          data-notes-layer=""
          className="fixed inset-0 z-[80] flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => !busy && onClose()} />
          <motion.div
            role="dialog" aria-modal="true" aria-label="New note"
            className="relative w-full max-w-3xl rounded-3xl bg-white shadow-2xl ring-1 ring-black/5 overflow-hidden"
            initial={{ y: 24, scale: 0.97, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 16, scale: 0.98, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send() }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-gradient-to-r from-amber-50 via-white to-violet-50">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-pink-500 flex items-center justify-center shadow-sm">
                  <Sparkles className="w-4 h-4 text-white" />
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-900 leading-tight">New note</p>
                  <p className="text-[11px] text-slate-500">Leave it for a teammate — or for future you.</p>
                </div>
              </div>
              <button onClick={onClose} disabled={busy} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
              {/* Left: the sticky itself */}
              <div className="min-w-0 p-5 bg-slate-50/60 border-b md:border-b-0 md:border-r border-slate-100 space-y-4">
                <motion.div
                  layout
                  className={cn('relative rounded-2xl border p-4 shadow-[0_10px_30px_-12px_rgba(15,23,42,0.25)] transition-colors', style.card)}
                  style={{ rotate: '-0.6deg' }}
                >
                  <span className={cn('absolute -top-2 left-1/2 -translate-x-1/2 w-16 h-4 rounded-sm opacity-60 rotate-[-2deg]', style.accent)} />
                  <input
                    value={title}
                    onChange={e => setTitle(e.target.value.slice(0, 160))}
                    placeholder="Title (optional)"
                    className={cn('border-0 p-0 shadow-none focus:ring-0 focus:outline-none w-full bg-transparent text-base font-bold placeholder:text-slate-400/80', style.ink)}
                  />
                  <textarea
                    ref={bodyRef}
                    value={body}
                    onChange={e => setBody(e.target.value.slice(0, NOTE_BODY_MAX))}
                    placeholder="Write your note…"
                    rows={7}
                    className={cn('border-0 p-0 shadow-none focus:ring-0 focus:outline-none mt-2 w-full resize-none bg-transparent text-sm leading-relaxed placeholder:text-slate-400/80', style.ink)}
                  />
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500/80 border-t border-black/5 pt-2">
                    <span className="flex items-center gap-1 min-w-0">
                      <Hash className="w-3 h-3" />
                      <input
                        value={bookingRef}
                        onChange={e => setBookingRef(e.target.value.toUpperCase().slice(0, 64))}
                        placeholder="Booking ref (optional)"
                        className="border-0 p-0 shadow-none focus:ring-0 focus:outline-none bg-transparent font-mono text-[11px] w-40 placeholder:font-sans"
                      />
                    </span>
                    <span>{body.length}/{NOTE_BODY_MAX}</span>
                  </div>
                </motion.div>

                {/* Colour */}
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 mb-1.5">Colour</p>
                  <div className="flex items-center gap-2">
                    {NOTE_COLORS.map(c => (
                      <button
                        key={c}
                        onClick={() => setColor(c)}
                        title={COLOR_STYLES[c].label}
                        className={cn(
                          'w-7 h-7 rounded-full shadow-sm transition-transform hover:scale-110 flex items-center justify-center',
                          COLOR_STYLES[c].swatch,
                          color === c && 'ring-2 ring-offset-2 ring-slate-800 scale-110',
                        )}
                      >
                        {color === c && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Priority */}
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 mb-1.5">Priority</p>
                  <div className="inline-flex p-0.5 rounded-xl bg-white border border-slate-200">
                    {NOTE_PRIORITIES.map(p => (
                      <button
                        key={p}
                        onClick={() => setPriority(p)}
                        className={cn(
                          'px-3 py-1 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 transition-colors',
                          priority === p ? 'bg-slate-900 text-white shadow' : 'text-slate-500 hover:text-slate-800',
                        )}
                      >
                        <span className={cn('w-1.5 h-1.5 rounded-full', PRIORITY_STYLES[p].dot, p === 'URGENT' && priority === p && 'animate-pulse')} />
                        {PRIORITY_STYLES[p].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: who, how long, remind */}
              <div className="min-w-0 p-5 space-y-5">
                {/* To */}
                <section>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1"><Users className="w-3.5 h-3.5" /> For</p>
                    {myId && (
                      <button
                        onClick={() => toggle(myId)}
                        className={cn(
                          'text-[11px] font-semibold px-2 py-0.5 rounded-full border flex items-center gap-1 transition-colors',
                          to.includes(myId) ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 text-slate-600 hover:bg-slate-50',
                        )}
                      >
                        <UserRound className="w-3 h-3" /> Me
                      </button>
                    )}
                  </div>

                  {to.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {to.map(id => {
                        const p = byId.get(id)
                        const name = id === myId ? 'Me' : p?.name ?? '…'
                        return (
                          <motion.span
                            key={id} layout initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                            className="inline-flex items-center gap-1.5 pl-0.5 pr-1.5 py-0.5 rounded-full bg-slate-100 text-xs font-medium text-slate-700"
                          >
                            <PersonAvatar id={id} name={p?.name ?? name} size={20} />
                            {name}
                            <button onClick={() => toggle(id)} className="text-slate-400 hover:text-slate-700" aria-label={`Remove ${name}`}>
                              <X className="w-3 h-3" />
                            </button>
                          </motion.span>
                        )
                      })}
                    </div>
                  )}

                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-slate-100">
                      <Search className="w-3.5 h-3.5 text-slate-400" />
                      <input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Search people or teams…"
                        className="border-0 p-0 shadow-none focus:ring-0 focus:outline-none flex-1 min-w-0 text-xs bg-transparent"
                      />
                    </div>
                    {roles.length > 1 && (
                      <div className="flex gap-1 px-2 py-1.5 overflow-x-auto border-b border-slate-100" style={{ scrollbarWidth: 'none' }}>
                        {['ALL', ...roles].map(r => (
                          <button
                            key={r}
                            onClick={() => setRoleFilter(r)}
                            className={cn(
                              'shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full border transition-colors',
                              roleFilter === r ? 'bg-violet-600 text-white border-violet-600' : 'border-slate-200 text-slate-500 hover:bg-slate-50',
                            )}
                          >
                            {r === 'ALL' ? 'Everyone' : ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="max-h-40 overflow-y-auto">
                      {peopleErr ? (
                        <p className="p-3 text-xs text-red-500">{peopleErr}</p>
                      ) : people.length === 0 ? (
                        <div className="p-4 flex justify-center"><Loader2 className="w-4 h-4 animate-spin text-slate-300" /></div>
                      ) : filtered.length === 0 ? (
                        <p className="p-3 text-xs text-slate-400 text-center">Nobody matches</p>
                      ) : (
                        filtered.map(p => {
                          const on = to.includes(p.id)
                          return (
                            <button
                              key={p.id}
                              onClick={() => toggle(p.id)}
                              className={cn('w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left transition-colors', on ? 'bg-violet-50' : 'hover:bg-slate-50')}
                            >
                              <PersonAvatar id={p.id} name={p.name} size={24} />
                              <span className="flex-1 min-w-0">
                                <span className="block text-xs font-medium text-slate-800 truncate">{p.name}{p.id === myId && ' (me)'}</span>
                                <span className="block text-[10px] text-slate-400 truncate">
                                  {ROLE_LABELS[p.role as keyof typeof ROLE_LABELS] ?? p.role}{p.country && p.country !== 'ALL' ? ` · ${p.country.replace('_', ' ').toLowerCase()}` : ''}
                                </span>
                              </span>
                              <span className={cn('w-4 h-4 rounded-full border flex items-center justify-center', on ? 'bg-violet-600 border-violet-600' : 'border-slate-300')}>
                                {on && <Check className="w-3 h-3 text-white" />}
                              </span>
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                  {roleFilter !== 'ALL' && filtered.length > 1 && (
                    <button
                      onClick={() => setTo(t => Array.from(new Set([...t, ...filtered.map(p => p.id)])))}
                      className="mt-1.5 text-[11px] font-semibold text-violet-600 hover:text-violet-800"
                    >
                      + Add all {filtered.length} in {ROLE_LABELS[roleFilter as keyof typeof ROLE_LABELS] ?? roleFilter}
                    </button>
                  )}
                </section>

                {/* Fades */}
                <section>
                  <p className="text-[11px] font-semibold text-slate-500 mb-1.5 flex items-center gap-1"><Hourglass className="w-3.5 h-3.5" /> Fades in</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[...EXPIRY_PRESETS, { key: 'custom', label: 'Pick…', ms: null }].map(p => (
                      <button
                        key={p.key}
                        onClick={() => setExpiryKey(p.key)}
                        className={cn(
                          'text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors',
                          expiryKey === p.key ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'border-slate-200 text-slate-600 hover:bg-slate-50',
                        )}
                      >
                        {p.label}{p.key === '2d' && expiryKey !== '2d' ? ' ·default' : ''}
                      </button>
                    ))}
                  </div>
                  {expiryKey === 'custom' && (
                    <input
                      type="datetime-local"
                      value={customExpiry}
                      min={toLocalInput(new Date())}
                      onChange={e => setCustomExpiry(e.target.value)}
                      className="mt-2 text-xs border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:ring-2 focus:ring-amber-200"
                    />
                  )}
                </section>

                {/* Reminder */}
                <section className={cn('rounded-2xl border p-3 transition-colors', remindOn ? 'border-violet-200 bg-violet-50/50' : 'border-slate-200')}>
                  <button onClick={() => setRemindOn(o => !o)} className="w-full flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                      <AlarmClock className={cn('w-4 h-4', remindOn ? 'text-violet-600' : 'text-slate-400')} />
                      Remind {onlyMe ? 'me' : 'them'}
                    </span>
                    <span className={cn('w-9 h-5 rounded-full p-0.5 transition-colors', remindOn ? 'bg-violet-600' : 'bg-slate-200')}>
                      <motion.span layout className={cn('block w-4 h-4 rounded-full bg-white shadow', remindOn && 'ml-auto')} />
                    </span>
                  </button>
                  <AnimatePresence initial={false}>
                    {remindOn && (
                      <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                        <div className="pt-3 space-y-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            {[...presets, { key: 'custom', label: 'Pick…', at: new Date() }].map(p => (
                              <button
                                key={p.key}
                                onClick={() => setRemindKey(p.key)}
                                className={cn(
                                  'text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors',
                                  remindKey === p.key ? 'bg-violet-600 text-white border-violet-600' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50',
                                )}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                          {remindKey === 'custom' && (
                            <input
                              type="datetime-local"
                              value={customRemind}
                              min={toLocalInput(new Date())}
                              onChange={e => setCustomRemind(e.target.value)}
                              className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white outline-none focus:ring-2 focus:ring-violet-200"
                            />
                          )}
                          {to.length > 1 && (
                            <div>
                              <p className="text-[10px] font-semibold text-slate-500 mb-1">Who gets the reminder</p>
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  onClick={() => setRemindWho([])}
                                  className={cn('text-[10px] font-semibold px-2 py-0.5 rounded-full border', remindWho.length === 0 ? 'bg-violet-600 text-white border-violet-600' : 'bg-white border-slate-200 text-slate-600')}
                                >
                                  Everyone
                                </button>
                                {to.map(id => {
                                  const on = remindWho.includes(id)
                                  const name = id === myId ? 'Me' : (byId.get(id)?.name ?? '…').split(' ')[0]
                                  return (
                                    <button
                                      key={id}
                                      onClick={() => setRemindWho(w => (on ? w.filter(x => x !== id) : [...w, id]))}
                                      className={cn('text-[10px] font-semibold px-2 py-0.5 rounded-full border', on ? 'bg-violet-100 text-violet-700 border-violet-300' : 'bg-white border-slate-200 text-slate-600')}
                                    >
                                      {name}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-100 bg-slate-50/70">
              <p className="text-[11px] text-slate-500 min-w-0">
                {error ? <span className="text-red-600 font-medium">{error}</span> : sentence}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden sm:inline text-[10px] text-slate-400">Ctrl + Enter</span>
                <button
                  onClick={send}
                  disabled={!canSend}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 via-orange-500 to-pink-500 shadow-md shadow-orange-500/20 hover:shadow-lg hover:brightness-105 disabled:opacity-40 disabled:shadow-none transition-all"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {onlyMe ? 'Save note' : 'Send note'}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
