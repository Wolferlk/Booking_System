'use client'

/**
 * Header Notes icon — sits next to the bell. Badge = unread notes for me; it
 * turns violet and rings while a reminder is due. Click → the notes popover.
 * Also hosts the floating reminder / new-note cards (NoteAlerts).
 *
 * Polls /api/notes/summary every 30 s (and on tab focus). Until the notes SQL
 * has been applied the summary says ready:false and the icon stays quiet.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { AnimatePresence, motion } from 'framer-motion'
import { StickyNote } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NotesSummary } from '@/lib/notes/note-types'
import { notesApi, onNotesChanged } from './notes-client'
import NotesBoard from './notes-board'
import NoteAlerts from './note-alerts'

export default function NotesHeaderButton() {
  const router = useRouter()
  const { data: session } = useSession()
  const userId = session?.user?.id ?? ''
  const isStaff = !!session && session.user?.role !== 'CLIENT'
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<NotesSummary | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try { setSummary(await notesApi.summary()) } catch { /* keep the last state — the header must never break */ }
  }, [])

  useEffect(() => {
    if (!isStaff) return
    load()
    const iv = setInterval(load, 30_000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    const off = onNotesChanged(() => load())
    return () => { clearInterval(iv); window.removeEventListener('focus', onFocus); off() }
  }, [isStaff, load])

  // Close on outside click / Escape — but not when the click lands in the
  // composer or an alert card, which render in portals outside this wrapper.
  useEffect(() => {
    if (!open) return
    const inLayer = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-notes-layer]')
    const onDown = (e: MouseEvent) => {
      if (inLayer(e.target)) return
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-notes-layer][aria-modal], [data-notes-layer] [aria-modal]')) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (!isStaff) return null

  const unread = summary?.unread ?? 0
  const ringing = (summary?.dueReminders?.length ?? 0) > 0

  return (
    <div ref={wrapRef} className="relative">
      <motion.button
        onClick={() => setOpen(o => !o)}
        animate={ringing ? { rotate: [0, -14, 12, -8, 6, 0] } : unread ? { y: [0, -2, 0] } : { rotate: 0, y: 0 }}
        transition={ringing ? { duration: 0.8, repeat: Infinity, repeatDelay: 1.6 } : unread ? { duration: 1.4, repeat: Infinity, repeatDelay: 3 } : {}}
        className={cn(
          'relative p-2 rounded-lg transition-colors',
          open ? 'bg-amber-50 text-amber-600' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700',
        )}
        aria-label={unread ? `${unread} unread notes` : 'Notes'}
        title="Notes"
      >
        <StickyNote className="w-5 h-5" />
        {(unread > 0 || ringing) && (
          <span className={cn(
            'absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-bold flex items-center justify-center shadow-sm',
            ringing ? 'bg-gradient-to-br from-violet-500 to-fuchsia-500' : 'bg-gradient-to-br from-amber-400 to-pink-500',
          )}>
            {ringing && !unread ? '⏰' : unread > 9 ? '9+' : unread}
          </span>
        )}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 mt-2 w-[94vw] max-w-[440px] rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/10 z-50 overflow-hidden"
          >
            <NotesBoard variant="popover" onOpenBoard={() => { setOpen(false); router.push('/dashboard/notes') }} />
          </motion.div>
        )}
      </AnimatePresence>

      <NoteAlerts userId={userId} summary={summary} onOpen={() => setOpen(true)} />
    </div>
  )
}
