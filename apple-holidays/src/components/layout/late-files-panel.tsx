'use client'

/**
 * Late files — ONE permanent header icon for the two "late" boards.
 *
 * Merges what used to be two icons side by side (user request 2026-12-18):
 *   • Last minute  — bookings sold inside D-4      (/api/bookings/last-minute/board)
 *   • Amendments   — bookings amended inside D-7   (/api/bookings/d7-amendments/board)
 * Tabs: All (both lists interleaved by arrival day) · Last minute · Amendments.
 *
 * Same endpoints, same acknowledge POSTs as the alarms, so counts never disagree
 * with the chips/popups (last-minute-alert.tsx, d7-amendment-alert.tsx), which
 * stay as they are. Silent, opened on purpose, fails soft — a polling error
 * keeps the last known boards rather than breaking the header.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowRight, Check, CheckCircle2, Clock, FilePenLine, Loader2, PlaneLanding,
  RefreshCw, Sparkles, Users, X, Zap,
} from 'lucide-react'
import { readApiResponse } from '@/lib/utils'
import { LAST_MINUTE_DAYS, LAST_MINUTE_TIERS, arrivalSentence, leadLabel, leadSentence } from '@/lib/last-minute-shared'
// Type-only, so the Prisma-backed modules stay out of the client bundle.
import type { LastMinuteBoard, LastMinuteBoardRow } from '@/lib/last-minute'
import type { D7Board, D7BoardRow, D7Tier } from '@/lib/d7-amendments'

const POLL_MS = 120_000

type Tab = 'ALL' | 'LM' | 'D7'
type Filter = 'ALL' | 'OUTSTANDING' | 'TAKEN' | 'PAST'

type Entry =
  | { kind: 'LM'; row: LastMinuteBoardRow }
  | { kind: 'D7'; row: D7BoardRow }

const RING: Record<string, string> = {
  CRITICAL: 'stroke-rose-500',
  URGENT: 'stroke-orange-500',
  TIGHT: 'stroke-amber-400',
}

const D7_BADGE: Record<D7Tier, string> = {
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

// ── Per-kind state, so tabs and filters treat both lists the same way ─────────
function isOutstanding(e: Entry): boolean {
  return e.kind === 'LM' ? !e.row.acknowledged && !e.row.arrived : e.row.openCount > 0 && !e.row.departed
}
function isTaken(e: Entry): boolean {
  return e.kind === 'LM' ? e.row.acknowledged : e.row.openCount === 0
}
function isPast(e: Entry): boolean {
  return e.kind === 'LM' ? e.row.arrived : e.row.departed
}

/** Sort key: past first (like both old boards), then by arrival day. */
function sortKey(e: Entry): string {
  const past = isPast(e) ? '0' : e.kind === 'D7' && e.row.onTour ? '1' : '2'
  return `${past}|${e.row.arrivalDate}|${e.row.bookingRef}|${e.kind}`
}

function groupOf(e: Entry, tab: Tab): string {
  if (e.kind === 'D7') {
    if (e.row.departed) return 'Tour finished'
    if (e.row.onTour) return 'On tour now'
  } else if (e.row.daysToArrival < 0) {
    return tab === 'ALL' ? 'Already landed / on tour' : 'Already landed'
  }
  const d = e.row.daysToArrival
  if (d === 0) return 'Arriving today'
  if (d === 1) return 'Arriving tomorrow'
  return `${fmtDay(e.row.arrivalDate)} — in ${d} days`
}

/** Lead-time ring for a last-minute row: fills as the sale gets later. */
function LeadRing({ leadDays, tier, still }: { leadDays: number; tier: string; still: boolean }) {
  const r = 13
  const circumference = 2 * Math.PI * r
  const filled = (LAST_MINUTE_DAYS - Math.min(Math.max(leadDays, 0), LAST_MINUTE_DAYS)) / LAST_MINUTE_DAYS
  return (
    <div className="relative w-9 h-9 shrink-0">
      <svg viewBox="0 0 32 32" className="w-9 h-9 -rotate-90">
        <circle cx="16" cy="16" r={r} className="stroke-slate-200" strokeWidth="3" fill="none" />
        <motion.circle
          cx="16" cy="16" r={r} strokeWidth="3" fill="none" strokeLinecap="round"
          className={RING[tier] ?? RING.TIGHT}
          strokeDasharray={circumference}
          initial={still ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: circumference * (1 - Math.max(filled, 0.08)) }}
          transition={{ duration: 0.7, ease: 'easeOut' }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-slate-700 tabular-nums">
        {leadLabel(leadDays)}
      </span>
    </div>
  )
}

/** D-7 row marker, same 9×9 footprint as the lead ring so both lists line up. */
function D7Marker({ row }: { row: D7BoardRow }) {
  const label = row.departed ? 'DONE' : row.onTour ? 'TOUR' : `D-${Math.max(0, row.daysToArrival)}`
  const tone = row.departed ? 'bg-slate-100 text-slate-500 border-slate-200' : D7_BADGE[row.tier]
  return (
    <div className={`w-9 h-9 shrink-0 rounded-xl border flex flex-col items-center justify-center ${tone}`}>
      <FilePenLine className="w-3 h-3 opacity-80" />
      <span className="text-[8.5px] font-bold leading-none mt-0.5 tabular-nums">{label}</span>
    </div>
  )
}

function Tile({ n, label, tone, still }: { n: number; label: string; tone: string; still: boolean }) {
  return (
    <motion.div
      initial={still ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      className="flex-1 min-w-0 rounded-xl bg-white/10 backdrop-blur-sm px-2.5 py-2 border border-white/10"
    >
      <p className={`text-lg font-bold leading-none tabular-nums ${tone}`}>{n}</p>
      <p className="text-[10px] text-white/70 mt-1 truncate">{label}</p>
    </motion.div>
  )
}

export default function LateFilesPanel() {
  const { data: session, status } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role
  const still = Boolean(useReducedMotion())

  const [lm, setLm] = useState<LastMinuteBoard | null>(null)
  const [d7, setD7] = useState<D7Board | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<Tab>('ALL')
  const [filter, setFilter] = useState<Filter>('ALL')
  const [busy, setBusy] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async (spin = false) => {
    if (spin) setLoading(true)
    // Each board fails on its own — one endpoint down must not blank the other.
    await Promise.all([
      (async () => {
        try {
          const json = await readApiResponse<LastMinuteBoard>(await fetch('/api/bookings/last-minute/board'))
          if (json.success && json.data) setLm(json.data)
        } catch { /* keep last known */ }
      })(),
      (async () => {
        try {
          const json = await readApiResponse<D7Board>(await fetch('/api/bookings/d7-amendments/board'))
          if (json.success && json.data) setD7(json.data)
        } catch { /* keep last known */ }
      })(),
    ])
    if (spin) setLoading(false)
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
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const lmOut = lm?.summary.outstanding ?? 0
  const d7Out = d7?.summary.outstanding ?? 0
  const lmTotal = lm?.summary.total ?? 0
  const d7Total = d7?.summary.total ?? 0
  const outstanding = lmOut + d7Out
  const total = lmTotal + d7Total

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = []
    if (tab !== 'D7') for (const row of lm?.rows ?? []) out.push({ kind: 'LM', row })
    if (tab !== 'LM') for (const row of d7?.rows ?? []) out.push({ kind: 'D7', row })
    // Single-kind tabs keep their board's own order; All interleaves by day.
    if (tab === 'ALL') out.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0))
    return out
  }, [lm, d7, tab])

  const tabTotal = entries.length

  const shown = useMemo(() => entries.filter(e => {
    if (filter === 'OUTSTANDING') return isOutstanding(e)
    if (filter === 'TAKEN') return isTaken(e)
    if (filter === 'PAST') return isPast(e)
    return true
  }), [entries, filter])

  const groups = useMemo(() => {
    const out: { heading: string; entries: Entry[] }[] = []
    for (const e of shown) {
      const heading = groupOf(e, tab)
      const last = out[out.length - 1]
      if (last && last.heading === heading) last.entries.push(e)
      else out.push({ heading, entries: [e] })
    }
    return out
  }, [shown, tab])

  const acknowledge = useCallback(async (kind: 'LM' | 'D7', bookingRef: string) => {
    setBusy(`${kind}:${bookingRef}`)
    try {
      const res = await fetch(kind === 'LM' ? '/api/bookings/last-minute' : '/api/bookings/d7-amendments', {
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

  const TABS: { key: Tab; label: string; out: number; n: number }[] = [
    { key: 'ALL', label: 'All', out: outstanding, n: total },
    { key: 'LM', label: 'Last minute', out: lmOut, n: lmTotal },
    { key: 'D7', label: 'Amendments', out: d7Out, n: d7Total },
  ]
  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'ALL', label: 'All' },
    { key: 'OUTSTANDING', label: 'Outstanding' },
    { key: 'TAKEN', label: 'Taken' },
    { key: 'PAST', label: tab === 'LM' ? 'Landed' : tab === 'D7' ? 'Tour over' : 'Landed / over' },
  ]

  // Icon colour: red while a last-minute file is unowned, violet for amendments only.
  const lit = lmOut > 0 ? 'rose' : d7Out > 0 ? 'violet' : null

  return (
    <div className="relative" ref={wrapRef}>
      <motion.button
        whileHover={still ? undefined : { scale: 1.06 }}
        whileTap={still ? undefined : { scale: 0.94 }}
        onClick={() => setOpen(v => !v)}
        aria-label="Late files — last-minute bookings and D-7 amendments"
        aria-expanded={open}
        title={
          outstanding > 0
            ? `Nobody has taken: ${lmOut} last-minute booking${lmOut === 1 ? '' : 's'} · ${d7Out} D-7 amendment${d7Out === 1 ? '' : 's'}`
            : total > 0
              ? `${lmTotal} last-minute · ${d7Total} D-7 amended — all taken`
              : 'Late files: last-minute bookings (D-4) and D-7 amendments'
        }
        className={`relative p-2 rounded-xl transition-colors ${
          lit === 'rose'
            ? 'text-white bg-gradient-to-br from-rose-500 to-red-600 shadow-lg shadow-rose-500/30'
            : lit === 'violet'
              ? 'text-white bg-gradient-to-br from-violet-500 to-indigo-600 shadow-lg shadow-violet-500/30'
              : open
                ? 'text-amber-600 bg-amber-50'
                : 'text-slate-500 hover:text-amber-600 hover:bg-amber-50'
        }`}
      >
        {!still && lit && (
          <motion.span
            aria-hidden
            className={`absolute inset-0 rounded-xl ${lit === 'rose' ? 'bg-rose-500/40' : 'bg-violet-500/40'}`}
            animate={{ scale: [1, 1.35], opacity: [0.55, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        <motion.span
          className="relative block"
          animate={still || !lit ? undefined : { rotate: [0, -10, 10, -6, 0] }}
          transition={{ duration: 0.8, repeat: Infinity, repeatDelay: 2.6 }}
        >
          <Zap className="w-5 h-5" />
        </motion.span>
        <AnimatePresence>
          {total > 0 && (
            <motion.span
              key={outstanding > 0 ? 'live' : 'calm'}
              initial={still ? false : { scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 520, damping: 22 }}
              className={`absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center ring-2 ring-white ${
                outstanding > 0 ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-600'
              }`}
            >
              {outstanding > 0 ? outstanding : total}
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={still ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={still ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            role="dialog"
            aria-label="Late files"
            className="fixed left-2 right-2 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[36rem] z-50 rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10 overflow-hidden flex flex-col max-h-[80vh]"
          >
            {/* ── Header ── */}
            <div className="relative shrink-0 px-4 py-3.5 bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 overflow-hidden">
              {!still && (
                <>
                  <motion.span
                    aria-hidden
                    className="pointer-events-none absolute -top-16 -left-10 w-56 h-56 rounded-full bg-rose-500/25 blur-3xl"
                    animate={{ x: [0, 40, 0], y: [0, 18, 0], opacity: [0.5, 0.85, 0.5] }}
                    transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
                  />
                  <motion.span
                    aria-hidden
                    className="pointer-events-none absolute -bottom-20 right-0 w-56 h-56 rounded-full bg-violet-500/20 blur-3xl"
                    animate={{ x: [0, -30, 0], y: [0, -14, 0], opacity: [0.4, 0.75, 0.4] }}
                    transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
                  />
                </>
              )}

              <div className="relative flex items-start gap-2.5">
                <div className="w-9 h-9 shrink-0 rounded-xl bg-white/10 backdrop-blur-sm flex items-center justify-center">
                  {tab === 'D7'
                    ? <FilePenLine className="w-4 h-4 text-violet-300" />
                    : <Zap className="w-4 h-4 text-amber-300" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/50">
                    {tab === 'LM' ? `Sold inside D-${LAST_MINUTE_DAYS}` : tab === 'D7' ? 'Changed inside D-7' : `Sold inside D-${LAST_MINUTE_DAYS} · changed inside D-7`}
                  </p>
                  <h3 className="text-white font-bold text-sm leading-tight mt-0.5">
                    {tab === 'LM' ? 'Last-minute bookings' : tab === 'D7' ? 'D-7 amendments' : 'Late files'}
                  </h3>
                </div>
                <button onClick={() => load(true)} aria-label="Refresh" className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors">
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button onClick={() => setOpen(false)} aria-label="Close" className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Tiles follow the tab. */}
              <div className="relative mt-3 flex items-stretch gap-1.5">
                {tab === 'ALL' && (
                  <>
                    <Tile n={outstanding} label="Nobody has it" tone={outstanding > 0 ? 'text-rose-300' : 'text-white'} still={still} />
                    <Tile n={lmOut} label="Last minute open" tone="text-amber-300" still={still} />
                    <Tile n={d7Out} label="Amendments open" tone="text-violet-300" still={still} />
                    <Tile n={total} label="In the window" tone="text-white" still={still} />
                  </>
                )}
                {tab === 'LM' && (
                  <>
                    <Tile n={lmOut} label="Nobody has it" tone={lmOut > 0 ? 'text-rose-300' : 'text-white'} still={still} />
                    <Tile n={lm?.summary.arrivingToday ?? 0} label="Arriving today" tone="text-amber-300" still={still} />
                    <Tile n={lm?.summary.critical ?? 0} label="Critical" tone="text-orange-300" still={still} />
                    <Tile n={lmTotal} label="In the window" tone="text-white" still={still} />
                  </>
                )}
                {tab === 'D7' && (
                  <>
                    <Tile n={d7Out} label="Nobody has it" tone={d7Out > 0 ? 'text-rose-300' : 'text-white'} still={still} />
                    <Tile n={d7?.summary.critical ?? 0} label="Today / tmrw / on tour" tone="text-orange-300" still={still} />
                    <Tile n={d7?.summary.onTour ?? 0} label="On tour" tone="text-amber-300" still={still} />
                    <Tile n={d7Total} label="In the window" tone="text-white" still={still} />
                  </>
                )}
              </div>

              {/* ── Tabs ── */}
              <div className="relative mt-3 flex items-center gap-1 p-1 rounded-xl bg-white/10 border border-white/10">
                {TABS.map(t => {
                  const active = tab === t.key
                  return (
                    <button
                      key={t.key}
                      onClick={() => { setTab(t.key); setFilter('ALL') }}
                      className={`relative flex-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                        active ? 'text-slate-900' : 'text-white/70 hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId={still ? undefined : 'late-files-tab'}
                          className="absolute inset-0 rounded-lg bg-white"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        />
                      )}
                      <span className="relative inline-flex items-center gap-1.5">
                        {t.key === 'LM' && <Zap className="w-3 h-3" />}
                        {t.key === 'D7' && <FilePenLine className="w-3 h-3" />}
                        {t.label}
                        <span className={`min-w-[16px] h-4 px-1 rounded-full text-[9.5px] font-bold inline-flex items-center justify-center tabular-nums ${
                          t.out > 0
                            ? (t.key === 'D7' ? 'bg-violet-500 text-white' : 'bg-rose-500 text-white')
                            : active ? 'bg-slate-200 text-slate-600' : 'bg-white/15 text-white/70'
                        }`}>
                          {t.out > 0 ? t.out : t.n}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* ── Filters ── */}
            <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-100 bg-slate-50/70">
              {FILTERS.map(f => {
                const active = filter === f.key
                return (
                  <button
                    key={f.key}
                    onClick={() => setFilter(f.key)}
                    className={`relative px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      active ? 'text-white' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId={still ? undefined : 'late-files-filter'}
                        className="absolute inset-0 rounded-lg bg-slate-900"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      />
                    )}
                    <span className="relative">{f.label}</span>
                  </button>
                )
              })}
              <span className="ml-auto text-[10px] text-slate-400 tabular-nums">{shown.length} of {tabTotal}</span>
            </div>

            {/* ── The list ── */}
            <div className="flex-1 overflow-y-auto">
              {shown.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 flex items-center justify-center">
                    <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">
                    {tabTotal > 0 ? 'Nothing in this view'
                      : tab === 'LM' ? 'Nothing was sold late'
                      : tab === 'D7' ? 'No late changes'
                      : 'No late files'}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 max-w-xs mx-auto leading-snug">
                    {tabTotal > 0
                      ? 'Every file in this tab sits under one of the other filters.'
                      : tab === 'LM'
                        ? `No booking in the last few days or the weeks ahead was created within ${LAST_MINUTE_DAYS} days of the guest arriving.`
                        : tab === 'D7'
                          ? 'No booking arriving in the next 7 days (or on tour) has been amended recently.'
                          : `Nothing sold inside D-${LAST_MINUTE_DAYS} and nothing amended inside D-7.`}
                  </p>
                </div>
              ) : groups.map(group => (
                <div key={group.heading}>
                  <div className="sticky top-0 z-10 px-4 py-1.5 bg-white/90 backdrop-blur border-b border-slate-100 flex items-center gap-1.5">
                    <Clock className="w-3 h-3 text-slate-400" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{group.heading}</span>
                    <span className="text-[10px] text-slate-300">·</span>
                    <span className="text-[10px] text-slate-400 tabular-nums">{group.entries.length}</span>
                  </div>

                  {group.entries.map((e, i) => {
                    const key = `${e.kind}:${e.row.bookingRef}`
                    const working = busy === key
                    const canTake = isOutstanding(e)
                    return (
                      <motion.div
                        key={key}
                        initial={still ? false : { opacity: 0, x: -12 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: still ? 0 : Math.min(i * 0.035, 0.3), type: 'spring', stiffness: 380, damping: 30 }}
                        className="px-4 py-3 border-b border-slate-50 hover:bg-slate-50/80 transition-colors"
                      >
                        <div className="flex items-start gap-3">
                          {e.kind === 'LM'
                            ? <LeadRing leadDays={e.row.leadDays} tier={e.row.tier} still={still} />
                            : <D7Marker row={e.row} />}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Link
                                href={`/dashboard/bookings/${e.row.bookingRef}`}
                                onClick={() => setOpen(false)}
                                className="font-mono font-bold text-[13px] text-slate-900 hover:text-brand-600 transition-colors"
                              >
                                {e.row.bookingRef}
                              </Link>
                              {/* Kind tag — only needed when both lists are mixed. */}
                              {tab === 'ALL' && (
                                e.kind === 'LM'
                                  ? <span className="px-1.5 py-px rounded text-[9px] font-bold uppercase tracking-wide border bg-amber-50 text-amber-700 border-amber-200">Last minute</span>
                                  : <span className="px-1.5 py-px rounded text-[9px] font-bold uppercase tracking-wide border bg-violet-50 text-violet-700 border-violet-200">Amended</span>
                              )}
                              {e.kind === 'LM' ? (
                                <span
                                  title={LAST_MINUTE_TIERS[e.row.tier].hint}
                                  className={`px-1.5 py-px rounded text-[9px] font-bold uppercase tracking-wide border ${LAST_MINUTE_TIERS[e.row.tier].badgeClass}`}
                                >
                                  {e.row.tier}
                                </span>
                              ) : !e.row.departed && (
                                <span className={`px-1.5 py-px rounded text-[9px] font-bold uppercase tracking-wide border ${D7_BADGE[e.row.tier]}`}>
                                  {e.row.tier}
                                </span>
                              )}
                              {e.row.leadName && <span className="text-[11px] text-slate-600 truncate">{e.row.leadName}</span>}
                            </div>

                            {e.kind === 'LM' ? (
                              <>
                                <p className="mt-1 text-[11px] text-slate-500 flex items-center gap-2.5 flex-wrap">
                                  <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                                    <PlaneLanding className="w-3 h-3" />
                                    {fmtDay(e.row.arrivalDate)} · {arrivalSentence(e.row.daysToArrival)}
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Users className="w-3 h-3" /> {e.row.paxAdults + e.row.paxChildren + e.row.paxInfants}
                                  </span>
                                  {e.row.operationCountry && <span className="text-slate-400">{e.row.operationCountry}</span>}
                                </p>
                                <p className="mt-0.5 text-[10px] text-slate-400">
                                  {leadSentence(e.row.leadDays)}{e.row.agent ? ` · ${e.row.agent}` : ''}
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="mt-1 text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                                  <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                                    <PlaneLanding className="w-3 h-3" /> {fmtDay(e.row.arrivalDate)}
                                  </span>
                                  {e.row.operationCountry && <span className="text-slate-400">{e.row.operationCountry}</span>}
                                  {e.row.agent && <span className="text-slate-400 truncate">· {e.row.agent}</span>}
                                </p>
                                <ul className="mt-1 space-y-0.5">
                                  {e.row.items.slice(0, 3).map(it => (
                                    <li key={it.id} className={`text-[11px] leading-snug ${it.ackedAt ? 'text-slate-400' : 'text-slate-700'}`}>
                                      <span className="font-semibold">{it.source}</span>
                                      <span className="text-slate-400"> · {fmtAgo(it.lastAt || it.at)}{it.by ? ` · by ${it.by}` : ''}</span>
                                      <div className="truncate" title={it.summary}>{it.summary}</div>
                                    </li>
                                  ))}
                                  {e.row.items.length > 3 && (
                                    <li className="text-[10px] text-slate-400">+{e.row.items.length - 3} earlier change{e.row.items.length - 3 === 1 ? '' : 's'}</li>
                                  )}
                                </ul>
                              </>
                            )}

                            {/* Who has it. */}
                            <div className="mt-1.5">
                              {isTaken(e) ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-700">
                                  <Check className="w-2.5 h-2.5" />
                                  {e.row.acknowledgedBy ?? 'Taken'}
                                  <span className="font-normal text-emerald-600/80">{fmtAgo(e.row.acknowledgedAt)}</span>
                                </span>
                              ) : isPast(e) ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-500">
                                  {e.kind === 'LM' ? 'Landed, never acknowledged' : 'Tour over, never acknowledged'}
                                </span>
                              ) : (
                                <motion.span
                                  animate={still ? undefined : { opacity: [1, 0.55, 1] }}
                                  transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-600"
                                >
                                  <Sparkles className="w-2.5 h-2.5" />
                                  {e.kind === 'D7'
                                    ? `${e.row.openCount} open change${e.row.openCount === 1 ? '' : 's'} — nobody has this yet`
                                    : 'Nobody has this yet'}
                                </motion.span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            {canTake && (
                              <motion.button
                                whileTap={still ? undefined : { scale: 0.94 }}
                                onClick={() => acknowledge(e.kind, e.row.bookingRef)}
                                disabled={busy !== null}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 transition-colors"
                              >
                                {working ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Check className="w-2.5 h-2.5" />}
                                I&apos;ve got this
                              </motion.button>
                            )}
                            <Link
                              href={`/dashboard/bookings/${e.row.bookingRef}`}
                              onClick={() => setOpen(false)}
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-600 hover:text-blue-800 group/open"
                            >
                              Open
                              <ArrowRight className="w-2.5 h-2.5 transition-transform group-hover/open:translate-x-0.5" />
                            </Link>
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </div>
              ))}
            </div>

            {/* ── Footer ── */}
            <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between gap-2">
              <p className="text-[10px] text-slate-400 leading-snug">
                {tab !== 'D7' && <>Booked within {LAST_MINUTE_DAYS} days of arrival{lm ? ` · ${lm.window.from} → ${lm.window.to}` : ''}</>}
                {tab === 'ALL' && <br />}
                {tab !== 'LM' && <>Amended within 7 days of arrival or on tour{d7?.window.from && tab === 'D7' ? ` · ${d7.window.from} → ${d7.window.to}` : ''}</>}
              </p>
              <Link
                href="/dashboard/bookings"
                onClick={() => setOpen(false)}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 whitespace-nowrap"
              >
                All bookings →
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
