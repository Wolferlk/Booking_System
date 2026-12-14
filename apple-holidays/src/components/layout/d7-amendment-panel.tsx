'use client'

/**
 * The D-7 amendment board — the permanent header icon, twin of LastMinutePanel.
 *
 * The D-7 alarm (d7-amendment-alert.tsx) erases itself once somebody clicks
 * "I've got this". This icon stays, so "what changed late this week, and who has
 * it?" can still be answered afterwards: every booking amended inside D-7 (or on
 * tour, or finished in the last few days), acknowledged ones included.
 *
 *   • the alarm interrupts — sound, modal, snooze, only open changes;
 *   • the board is browsed — silent, shows everything, opened on purpose.
 *
 * Acknowledging here uses the same POST as the alarm. Fails soft.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, Check, CheckCircle2, Clock, FilePenLine, Loader2, PlaneLanding, RefreshCw, Sparkles, X } from 'lucide-react'
import { readApiResponse } from '@/lib/utils'
// Type-only, so the Prisma-backed module stays out of the client bundle.
import type { D7Board, D7BoardRow, D7Tier } from '@/lib/d7-amendments'

const POLL_MS = 120_000

type Filter = 'ALL' | 'OUTSTANDING' | 'TAKEN' | 'DONE'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'OUTSTANDING', label: 'Outstanding' },
  { key: 'TAKEN', label: 'Taken' },
  { key: 'DONE', label: 'Tour over' },
]

const BADGE: Record<D7Tier, string> = {
  CRITICAL: 'bg-red-600 text-white border-red-700',
  URGENT: 'bg-orange-100 text-orange-800 border-orange-300',
  NOTICE: 'bg-violet-100 text-violet-800 border-violet-300',
}

function fmtDay(iso: string): string {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
}
function fmtAgo(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const mins = Math.floor((Date.now() - d.getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}
function dLabel(r: D7BoardRow): string {
  if (r.departed) return 'DONE'
  if (r.onTour) return 'ON TOUR'
  return `D-${Math.max(0, r.daysToArrival)}`
}
function groupOf(r: D7BoardRow): string {
  if (r.departed) return 'Tour finished'
  if (r.onTour) return 'On tour now'
  if (r.daysToArrival === 0) return 'Arriving today'
  if (r.daysToArrival === 1) return 'Arriving tomorrow'
  return `${fmtDay(r.arrivalDate)} — in ${r.daysToArrival} days`
}

function Tile({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <div className="flex-1 min-w-0 rounded-xl bg-white/10 px-2.5 py-2 border border-white/10">
      <p className={`text-lg font-bold leading-none tabular-nums ${tone}`}>{n}</p>
      <p className="text-[10px] text-white/70 mt-1 truncate">{label}</p>
    </div>
  )
}

export default function D7AmendmentPanel() {
  const { data: session, status } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role
  const still = Boolean(useReducedMotion())

  const [board, setBoard] = useState<D7Board | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState<Filter>('ALL')
  const [busy, setBusy] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async (spin = false) => {
    if (spin) setLoading(true)
    try {
      const res = await fetch('/api/bookings/d7-amendments/board')
      const json = await readApiResponse<D7Board>(res)
      if (json.success && json.data) setBoard(json.data)
    } catch { /* keep the last known board */ }
    finally { if (spin) setLoading(false) }
  }, [])

  useEffect(() => {
    if (status !== 'authenticated' || role === 'CLIENT') return
    load()
    const iv = setInterval(() => load(), POLL_MS)
    return () => clearInterval(iv)
  }, [status, role, load])

  useEffect(() => { if (open) load(true) }, [open, load])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const rows = useMemo(() => board?.rows ?? [], [board])
  const summary = board?.summary
  const outstanding = summary?.outstanding ?? 0
  const total = summary?.total ?? 0

  const shown = useMemo(() => rows.filter(r => {
    if (filter === 'OUTSTANDING') return r.openCount > 0 && !r.departed
    if (filter === 'TAKEN') return r.openCount === 0
    if (filter === 'DONE') return r.departed
    return true
  }), [rows, filter])

  const groups = useMemo(() => {
    const out: { heading: string; rows: D7BoardRow[] }[] = []
    for (const row of shown) {
      const heading = groupOf(row)
      const last = out[out.length - 1]
      if (last && last.heading === heading) last.rows.push(row)
      else out.push({ heading, rows: [row] })
    }
    return out
  }, [shown])

  const acknowledge = useCallback(async (bookingRef: string) => {
    setBusy(bookingRef)
    try {
      const res = await fetch('/api/bookings/d7-amendments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingRef }),
      })
      const json = await readApiResponse<{ acknowledged: string[] }>(res)
      if (json.success) await load()
    } catch { /* stays outstanding */ }
    finally { setBusy(null) }
  }, [load])

  if (status !== 'authenticated' || role === 'CLIENT') return null

  return (
    <div className="relative" ref={wrapRef}>
      <motion.button
        whileHover={still ? undefined : { scale: 1.06 }}
        whileTap={still ? undefined : { scale: 0.94 }}
        onClick={() => setOpen(v => !v)}
        aria-label="D-7 amendments"
        aria-expanded={open}
        title={
          outstanding > 0
            ? `${outstanding} booking${outstanding === 1 ? '' : 's'} amended inside D-7 that nobody has taken yet`
            : total > 0
              ? `${total} booking${total === 1 ? '' : 's'} amended inside D-7 this week — all taken`
              : 'D-7 amendments (changed within 7 days of arrival)'
        }
        className={`relative p-2 rounded-xl transition-colors ${
          outstanding > 0
            ? 'text-white bg-gradient-to-br from-violet-500 to-indigo-600 shadow-lg shadow-violet-500/30'
            : open ? 'text-violet-600 bg-violet-50' : 'text-slate-500 hover:text-violet-600 hover:bg-violet-50'
        }`}
      >
        {!still && outstanding > 0 && (
          <motion.span
            aria-hidden
            className="absolute inset-0 rounded-xl bg-violet-500/40"
            animate={{ scale: [1, 1.35], opacity: [0.55, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        <span className="relative block"><FilePenLine className="w-5 h-5" /></span>
        {total > 0 && (
          <span className={`absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center ring-2 ring-white ${
            outstanding > 0 ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-600'
          }`}>
            {outstanding > 0 ? outstanding : total}
          </span>
        )}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={still ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={still ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            role="dialog"
            aria-label="D-7 amendments"
            className="fixed left-2 right-2 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[36rem] z-50 rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10 overflow-hidden flex flex-col max-h-[80vh]"
          >
            <div className="px-4 py-3.5 bg-gradient-to-br from-indigo-950 via-slate-900 to-violet-950">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 shrink-0 rounded-xl bg-white/10 flex items-center justify-center">
                  <FilePenLine className="w-4 h-4 text-violet-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/50">Changed inside D-7</p>
                  <h3 className="text-white font-bold text-sm leading-tight mt-0.5">D-7 amendments</h3>
                </div>
                <button onClick={() => load(true)} aria-label="Refresh" className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10">
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button onClick={() => setOpen(false)} aria-label="Close" className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mt-3 flex items-stretch gap-1.5">
                <Tile n={outstanding} label="Nobody has it" tone={outstanding > 0 ? 'text-rose-300' : 'text-white'} />
                <Tile n={summary?.critical ?? 0} label="Today / tmrw / on tour" tone="text-orange-300" />
                <Tile n={summary?.onTour ?? 0} label="On tour" tone="text-amber-300" />
                <Tile n={total} label="In the window" tone="text-white" />
              </div>
            </div>

            <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-100 bg-slate-50/70">
              {FILTERS.map(f => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                    filter === f.key ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <span className="ml-auto text-[10px] text-slate-400 tabular-nums">{shown.length} of {total}</span>
            </div>

            <div className="flex-1 overflow-y-auto">
              {shown.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 flex items-center justify-center">
                    <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">
                    {total === 0 ? 'No late changes' : 'Nothing in this view'}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 max-w-xs mx-auto leading-snug">
                    {total === 0
                      ? 'No booking arriving in the next 7 days (or on tour) has been amended recently.'
                      : 'Every amended file sits under one of the other tabs.'}
                  </p>
                </div>
              ) : groups.map(group => (
                <div key={group.heading}>
                  <div className="sticky top-0 z-10 px-4 py-1.5 bg-white/90 backdrop-blur border-b border-slate-100 flex items-center gap-1.5">
                    <Clock className="w-3 h-3 text-slate-400" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{group.heading}</span>
                    <span className="text-[10px] text-slate-400 tabular-nums">· {group.rows.length}</span>
                  </div>
                  {group.rows.map(row => {
                    const working = busy === row.bookingRef
                    return (
                      <div key={row.bookingRef} className="px-4 py-3 border-b border-slate-50 hover:bg-slate-50/80 transition-colors">
                        <div className="flex items-start gap-3">
                          <span className={`mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border shrink-0 ${
                            row.departed ? 'bg-slate-100 text-slate-500 border-slate-200' : BADGE[row.tier]
                          }`}>
                            {dLabel(row)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Link
                                href={`/dashboard/bookings/${row.bookingRef}`}
                                onClick={() => setOpen(false)}
                                className="font-mono font-bold text-[13px] text-slate-900 hover:text-brand-600"
                              >
                                {row.bookingRef}
                              </Link>
                              {row.leadName && <span className="text-[11px] text-slate-600 truncate">{row.leadName}</span>}
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                                <PlaneLanding className="w-3 h-3" /> {fmtDay(row.arrivalDate)}
                              </span>
                              {row.operationCountry && <span className="text-slate-400">{row.operationCountry}</span>}
                              {row.agent && <span className="text-slate-400 truncate">· {row.agent}</span>}
                            </p>
                            <ul className="mt-1 space-y-0.5">
                              {row.items.slice(0, 3).map(i => (
                                <li key={i.id} className={`text-[11px] leading-snug ${i.ackedAt ? 'text-slate-400' : 'text-slate-700'}`}>
                                  <span className="font-semibold">{i.source}</span>
                                  <span className="text-slate-400"> · {fmtAgo(i.lastAt || i.at)}{i.by ? ` · by ${i.by}` : ''}</span>
                                  <div className="truncate" title={i.summary}>{i.summary}</div>
                                </li>
                              ))}
                              {row.items.length > 3 && (
                                <li className="text-[10px] text-slate-400">+{row.items.length - 3} earlier change{row.items.length - 3 === 1 ? '' : 's'}</li>
                              )}
                            </ul>
                            <div className="mt-1.5">
                              {row.openCount === 0 ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-700">
                                  <Check className="w-2.5 h-2.5" /> {row.acknowledgedBy ?? 'Taken'}
                                  <span className="font-normal text-emerald-600/80">{fmtAgo(row.acknowledgedAt)}</span>
                                </span>
                              ) : row.departed ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-500">
                                  Tour over, never acknowledged
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-600">
                                  <Sparkles className="w-2.5 h-2.5" /> {row.openCount} open change{row.openCount === 1 ? '' : 's'} — nobody has this yet
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            {row.openCount > 0 && !row.departed && (
                              <button
                                onClick={() => acknowledge(row.bookingRef)}
                                disabled={busy !== null}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50"
                              >
                                {working ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Check className="w-2.5 h-2.5" />}
                                I&apos;ve got this
                              </button>
                            )}
                            <Link
                              href={`/dashboard/bookings/${row.bookingRef}`}
                              onClick={() => setOpen(false)}
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-600 hover:text-blue-800"
                            >
                              Open <ArrowRight className="w-2.5 h-2.5" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/80">
              <p className="text-[10px] text-slate-400 leading-snug">
                Amended within 7 days of arrival or during the tour
                {board?.window.from ? ` · tours ending ${board.window.from} onward, arriving up to ${board.window.to}` : ''}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
