'use client'

/**
 * AI Call Bot → "Calls Overview" — the landing view of /dashboard/te/ai-call-bot.
 *
 * Shows every scheduled AI call in a date window (default: yesterday) with its
 * status (answered / missed / not dialled / retrying …), times and attempts.
 * Answered calls open a Summary popup: AI summary, verdict, captured facts,
 * alerts, call journey, recording and the full conversation (lazy-loaded).
 *
 * Fed by GET /api/te/call-board (read-only). All filtering is client-side over
 * the loaded window so the chips/counters stay instant.
 *
 * Bad-verdict calls carry a follow-up: Acknowledge → Resolve (with a note),
 * saved through POST /api/te/call-board/follow-up. Alerts raised on the call
 * are moved along with it on the call server.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  PhoneCall, PhoneMissed, PhoneOff, PhoneOutgoing, RotateCw, Clock, SkipForward,
  ChevronLeft, ChevronRight, RefreshCw, Loader2, Search, SlidersHorizontal, X,
  Download, CalendarDays, Sparkles, Quote, ExternalLink, Copy, AlertCircle,
  CheckCircle2, XCircle, Star, Home, ThumbsUp, Users, Plane, Phone, Calendar,
  Hotel, Utensils, Car, User, Layers, MessageCircle, Timer, Info, Heart, ShieldAlert,
  Eye, CheckCheck, Undo2,
} from 'lucide-react'
import type { ElementType } from 'react'
import { toast } from 'sonner'
import { FEEDBACK_CLASS_META, type FeedbackClass } from '@/lib/te/feedback-class'
import { CallRecordingPlayer, TranscriptChat, KIND_META, SENTIMENT_META, OUTCOME_LABEL, type Kind, type TranscriptRecord } from '@/components/te/transcript-shared'
import type { BoardCall, BoardState } from '@/app/api/te/call-board/route'
import { ChannelSwitch, type ChannelFilter } from '@/components/channel-switch'
import { isInCountryScope } from '@/lib/country-detection'
import { useFollowSidebarCountry } from '@/hooks/use-country-filter'

// ─── Meta ─────────────────────────────────────────────────────────────────────
const STATE_META: Record<BoardState, { label: string; hint: string; icon: ElementType; chip: string; rail: string; solid: string; text: string }> = {
  answered:   { label: 'Answered',    hint: 'Guest picked up — summary captured',                 icon: PhoneCall,     chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', rail: 'bg-emerald-500', solid: 'bg-emerald-500', text: 'text-emerald-600' },
  missed:     { label: 'Missed',      hint: 'Dialled but not answered after all retries',         icon: PhoneMissed,   chip: 'bg-red-50 text-red-600 border-red-200',             rail: 'bg-red-500',     solid: 'bg-red-500',     text: 'text-red-600' },
  blocked:    { label: 'Not dialled', hint: 'Awaiting WhatsApp call approval / no phone on file', icon: PhoneOff,      chip: 'bg-slate-100 text-slate-600 border-slate-300',      rail: 'bg-slate-400',   solid: 'bg-slate-400',   text: 'text-slate-500' },
  retrying:   { label: 'Retrying',    hint: 'Unanswered so far — more attempts queued',           icon: RotateCw,      chip: 'bg-orange-50 text-orange-600 border-orange-200',    rail: 'bg-orange-400',  solid: 'bg-orange-400',  text: 'text-orange-600' },
  calling:    { label: 'On call',     hint: 'Ringing / in progress right now',                    icon: PhoneOutgoing, chip: 'bg-sky-50 text-sky-700 border-sky-200',             rail: 'bg-sky-500',     solid: 'bg-sky-500',     text: 'text-sky-600' },
  not_called: { label: 'Not called',  hint: 'Scheduled, no attempt made yet',                     icon: Clock,         chip: 'bg-amber-50 text-amber-700 border-amber-200',       rail: 'bg-amber-400',   solid: 'bg-amber-400',   text: 'text-amber-600' },
  skipped:    { label: 'Skipped',     hint: 'Skipped / cancelled by staff',                       icon: SkipForward,   chip: 'bg-slate-50 text-slate-400 border-slate-200',       rail: 'bg-slate-300',   solid: 'bg-slate-300',   text: 'text-slate-400' },
}
const STATE_ORDER: BoardState[] = ['answered', 'missed', 'blocked', 'retrying', 'calling', 'not_called', 'skipped']
const KIND_ORDER: Kind[] = ['reconfirm', 'on_tour', 'post_tour']
const VERDICT_ORDER: FeedbackClass[] = ['good', 'warning', 'bad', 'none']

const COUNTRY_LABEL: Record<string, string> = { VIETNAM: 'Vietnam', SRILANKA: 'Sri Lanka', SINGAPORE: 'Singapore', MALAYSIA: 'Malaysia', SINGAPORE_MALAYSIA: 'SG / MY' }

type SentimentGroup = 'positive' | 'neutral' | 'negative'
function sentimentGroup(s: string | null | undefined): SentimentGroup | null {
  const v = (s ?? '').toLowerCase()
  if (['happy', 'satisfied', 'positive'].includes(v)) return 'positive'
  if (['unhappy', 'negative', 'angry'].includes(v)) return 'negative'
  if (['neutral', 'mixed'].includes(v)) return 'neutral'
  return null
}

type Sort = 'time_asc' | 'time_desc' | 'ref' | 'attempts' | 'state' | 'verdict'
type Group = 'none' | 'state' | 'booking' | 'hour' | 'date' | 'kind'

interface Filters {
  q: string
  states: BoardState[]
  kinds: Kind[]
  verdicts: FeedbackClass[]
  sentiment: '' | SentimentGroup
  country: string
  withSummary: boolean
  withAlert: boolean
  followUp: '' | FollowState
  multiAttempt: boolean
  unscheduledOnly: boolean
  hourFrom: string
  hourTo: string
  sort: Sort
  group: Group
}
const EMPTY_FILTERS: Filters = {
  q: '', states: [], kinds: [], verdicts: [], sentiment: '', country: '',
  withSummary: false, withAlert: false, followUp: '', multiAttempt: false, unscheduledOnly: false,
  hourFrom: '', hourTo: '', sort: 'time_asc', group: 'none',
}

// ─── Small helpers ────────────────────────────────────────────────────────────
function shiftDay(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
function fmtDay(day: string, weekday = true) {
  const d = new Date(`${day}T12:00:00Z`)
  return d.toLocaleDateString('en-GB', { ...(weekday ? { weekday: 'short' } : {}), day: '2-digit', month: 'short', timeZone: 'UTC' })
}
function fmtTime(s: string | null | undefined) {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}
function fmtDT(s: string | null | undefined) {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}
function hourOf(c: BoardCall): number | null {
  const s = c.scheduledAt ?? c.lastAttemptAt
  if (!s) return null
  const d = new Date(s)
  return isNaN(d.getTime()) ? null : d.getHours()
}
function timeKey(c: BoardCall) {
  return new Date(c.scheduledAt ?? c.lastAttemptAt ?? (c.callDate ? `${c.callDate}T00:00:00Z` : 0)).getTime()
}
function kindLabel(c: BoardCall) {
  if (c.kind === 'reconfirm') return 'Pre-tour reconfirm'
  if (c.kind === 'post_tour') return 'Post-tour feedback'
  return c.dayNo != null && c.dayNo > 0 && c.dayNo < 9000 ? `On-tour · Day ${c.dayNo}` : 'On-tour check-in'
}
function verdictOf(c: BoardCall): FeedbackClass | null {
  return c.result ? (c.result.verdict ?? 'none') : null
}
/** Calls that need a human to acknowledge and resolve them. */
function needsFollowUp(c: BoardCall) {
  return c.state === 'answered' && !!c.result && verdictOf(c) === 'bad'
}
type FollowState = 'open' | 'ack' | 'resolved'
function followState(c: BoardCall): FollowState | null {
  if (!needsFollowUp(c)) return null
  if (c.followUp?.status === 'RESOLVED') return 'resolved'
  if (c.followUp?.status === 'ACKNOWLEDGED') return 'ack'
  return 'open'
}
const FOLLOW_META: Record<FollowState, { label: string; chip: string; icon: ElementType }> = {
  open:     { label: 'Needs action', chip: 'bg-red-50 text-red-600 border-red-200',             icon: AlertCircle },
  ack:      { label: 'Acknowledged', chip: 'bg-amber-50 text-amber-700 border-amber-200',       icon: Eye },
  resolved: { label: 'Resolved',     chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCheck },
}
type FollowAction = 'ack' | 'resolve' | 'reopen'
type ActFn = (c: BoardCall, action: FollowAction, note?: string) => Promise<boolean>

function displayName(c: BoardCall) {
  return c.customerName || c.leadName || null
}
function csvCell(v: unknown) {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function Chip({ active, onClick, children, cls = '' }: { active: boolean; onClick: () => void; children: React.ReactNode; cls?: string }) {
  return (
    <button type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-all ${active ? `${cls || 'bg-violet-600 text-white border-violet-600'} ring-2 ring-violet-400/50 shadow-sm` : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300 hover:text-slate-700'}`}>
      {children}
    </button>
  )
}

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(i => <Star key={i} className={`w-3 h-3 ${i <= value ? 'text-amber-400 fill-amber-400' : 'text-slate-300'}`} />)}
    </span>
  )
}

/** Ring gauge for the answer rate. */
function Ring({ pct, size = 64 }: { pct: number; size?: number }) {
  const r = (size - 8) / 2
  const c = 2 * Math.PI * r
  const off = c * (1 - Math.max(0, Math.min(100, pct)) / 100)
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} strokeWidth="7" className="stroke-white/20" fill="none" />
      <circle cx={size / 2} cy={size / 2} r={r} strokeWidth="7" strokeLinecap="round" fill="none"
        className="stroke-white transition-all duration-700" strokeDasharray={c} strokeDashoffset={off} />
    </svg>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
export default function CallsOverview() {
  const [allCalls, setCalls] = useState<BoardCall[]>([])
  // B2B / B2C switch scopes the whole board — KPIs, charts, chips and list.
  const [channel, setChannel] = useState<ChannelFilter>('')
  const channelCounts = useMemo(() => ({
    all: allCalls.length,
    B2B: allCalls.filter(c => c.channel !== 'B2C').length,
    B2C: allCalls.filter(c => c.channel === 'B2C').length,
  }), [allCalls])
  const calls = useMemo(
    () => (channel ? allCalls.filter(c => (c.channel ?? 'B2B') === channel) : allCalls),
    [allCalls, channel],
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [win, setWin] = useState<{ from: string; to: string; today: string; yesterday: string } | null>(null)
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)   // null = server default (yesterday)
  const [customOpen, setCustomOpen] = useState(false)
  const [customForm, setCustomForm] = useState({ from: '', to: '' })
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  // Start from the sidebar country and follow it; the Country box still narrows this page.
  useFollowSidebarCountry(c => setFilters(f => ({ ...f, country: c === 'ALL' ? '' : c })))
  const [advOpen, setAdvOpen] = useState(false)
  const [openUid, setOpenUid] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [followUpReady, setFollowUpReady] = useState(true)
  const [focusFollowUp, setFocusFollowUp] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (range) { qs.set('from', range.from); qs.set('to', range.to) }
      const res = await fetch(`/api/te/call-board?${qs}`).then(r => r.json())
      if (!res.success) throw new Error(res.error ?? 'Could not load calls')
      setCalls(res.data.calls as BoardCall[])
      setWin(res.data.window)
      setFollowUpReady(res.data.followUpReady !== false)
      setUpdatedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load calls')
    } finally { if (!silent) setLoading(false) }
  }, [range])

  useEffect(() => { load() }, [load])

  /** Acknowledge / resolve / reopen a Bad call. Updates the row in place. */
  const act: ActFn = useCallback(async (c, action, note) => {
    if (!c.result) return false
    try {
      const res = await fetch('/api/te/call-board/follow-up', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callKey: c.result.uid, action, note: note ?? null, verdict: c.result.verdict }),
      }).then(r => r.json())
      if (!res.success) throw new Error(res.error ?? 'Could not save')
      const fu = res.data.followUp as BoardCall['followUp']
      setCalls(list => list.map(x => (x.uid === c.uid ? { ...x, followUp: fu } : x)))
      const n = Number(res.data.alertsUpdated ?? 0)
      const alertsMsg = n ? ` · ${n} alert${n !== 1 ? 's' : ''} updated` : ''
      toast.success(`${action === 'ack' ? 'Acknowledged' : action === 'resolve' ? 'Resolved' : 'Reopened'} ${c.bookingRef}${alertsMsg}`)
      if (res.data.alertsFailed) toast.warning(`${res.data.alertsFailed} alert(s) could not be updated on the call server — update them in the Alerts tab.`)
      if (n) load(true)   // pull the new alert statuses
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save')
      return false
    }
  }, [load])

  // Viewing today → keep it fresh while calls are still being made.
  useEffect(() => {
    if (!win || win.to < win.today) return
    const iv = setInterval(() => load(true), 120_000)
    return () => clearInterval(iv)
  }, [win, load])

  const setF = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters(f => ({ ...f, [k]: v }))
  const toggle = <T,>(k: 'states' | 'kinds' | 'verdicts', v: T) =>
    setFilters(f => {
      const arr = f[k] as unknown as T[]
      return { ...f, [k]: arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v] }
    })

  // ── Window presets ──────────────────────────────────────────────────────
  const from = win?.from ?? ''
  const to = win?.to ?? ''
  const singleDay = from && from === to
  const preset: 'yesterday' | 'today' | 'last7' | 'month' | 'custom' =
    !win ? 'yesterday'
      : singleDay && from === win.yesterday ? 'yesterday'
      : singleDay && from === win.today ? 'today'
      : from === shiftDay(win.today, -6) && to === win.today ? 'last7'
      : from === `${win.today.slice(0, 7)}-01` && to === win.today ? 'month'
      : 'custom'
  const go = (f: string, t: string) => { setRange({ from: f, to: t }); setOpenUid(null) }
  const windowLabel = !win ? 'Loading…'
    : singleDay ? `${fmtDay(from)}${from === win.yesterday ? ' · Yesterday' : from === win.today ? ' · Today' : ''}`
    : `${fmtDay(from, false)} → ${fmtDay(to, false)}`

  // ── KPIs (whole window) ─────────────────────────────────────────────────
  const stateCount = useMemo(() => {
    const m = Object.fromEntries(STATE_ORDER.map(s => [s, 0])) as Record<BoardState, number>
    for (const c of calls) m[c.state]++
    return m
  }, [calls])
  const total = calls.length
  const dialled = stateCount.answered + stateCount.missed + stateCount.retrying + stateCount.calling
  const answerRate = dialled ? Math.round((stateCount.answered / dialled) * 100) : 0
  const ratings = calls.map(c => c.result?.rating).filter((r): r is number => r != null)
  const avgRating = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null
  const verdictCount = useMemo(() => {
    const m = Object.fromEntries(VERDICT_ORDER.map(v => [v, 0])) as Record<FeedbackClass, number>
    for (const c of calls) { const v = verdictOf(c); if (v) m[v]++ }
    return m
  }, [calls])
  const alertCalls = calls.filter(c => c.alerts.length).length
  const followCount = useMemo(() => {
    const m: Record<FollowState, number> = { open: 0, ack: 0, resolved: 0 }
    for (const c of calls) { const f = followState(c); if (f) m[f]++ }
    return m
  }, [calls])
  const countries = useMemo(() => Array.from(new Set([...calls.map(c => c.country), filters.country].filter((x): x is string => !!x))).sort(), [calls, filters.country])

  // ── Filtering ───────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase()
    const hf = filters.hourFrom === '' ? null : Number(filters.hourFrom)
    const ht = filters.hourTo === '' ? null : Number(filters.hourTo)
    const rows = calls.filter(c => {
      if (filters.states.length && !filters.states.includes(c.state)) return false
      if (filters.kinds.length && !filters.kinds.includes(c.kind)) return false
      if (filters.verdicts.length) { const v = verdictOf(c); if (!v || !filters.verdicts.includes(v)) return false }
      if (filters.sentiment && sentimentGroup(c.result?.sentiment) !== filters.sentiment) return false
      // SG / MY count as one group, as everywhere else in OPS.
      if (filters.country && !isInCountryScope(c.country, filters.country)) return false
      if (filters.withSummary && !c.result?.summary) return false
      if (filters.withAlert && !c.alerts.length) return false
      if (filters.followUp && followState(c) !== filters.followUp) return false
      if (filters.multiAttempt && c.attempts < 2) return false
      if (filters.unscheduledOnly && !c.unscheduled) return false
      if (hf != null || ht != null) {
        const h = hourOf(c)
        if (h == null) return false
        if (hf != null && h < hf) return false
        if (ht != null && h > ht) return false
      }
      if (q) {
        const hay = [c.bookingRef, c.customerName, c.leadName, c.phone, c.result?.summary, c.error, c.dayBrief, ...c.alerts.map(a => a.title)]
          .filter(Boolean).join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const vRank: Record<string, number> = { bad: 0, warning: 1, good: 2, none: 3 }
    rows.sort((a, b) => {
      switch (filters.sort) {
        case 'time_desc': return timeKey(b) - timeKey(a)
        case 'ref':       return a.bookingRef.localeCompare(b.bookingRef) || timeKey(a) - timeKey(b)
        case 'attempts':  return b.attempts - a.attempts || timeKey(a) - timeKey(b)
        case 'state':     return STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || timeKey(a) - timeKey(b)
        case 'verdict':   return (vRank[verdictOf(a) ?? 'x'] ?? 9) - (vRank[verdictOf(b) ?? 'x'] ?? 9) || timeKey(a) - timeKey(b)
        default:          return timeKey(a) - timeKey(b)
      }
    })
    return rows
  }, [calls, filters])

  const groups = useMemo(() => {
    if (filters.group === 'none') return [{ key: 'all', label: '', rows: filtered }]
    const map = new Map<string, { key: string; label: string; rows: BoardCall[] }>()
    for (const c of filtered) {
      let key: string; let label: string
      switch (filters.group) {
        case 'state':   key = c.state; label = STATE_META[c.state].label; break
        case 'booking': key = c.bookingRef; label = `${c.bookingRef}${displayName(c) ? ` · ${displayName(c)}` : ''}`; break
        case 'kind':    key = c.kind; label = KIND_META[c.kind].label; break
        case 'date':    key = c.callDate ?? '—'; label = c.callDate ? fmtDay(c.callDate) : 'No date'; break
        default: {      const h = hourOf(c); key = h == null ? 'zz' : String(h).padStart(2, '0'); label = h == null ? 'No time' : `${String(h).padStart(2, '0')}:00 – ${String(h).padStart(2, '0')}:59` }
      }
      if (!map.has(key)) map.set(key, { key, label, rows: [] })
      map.get(key)!.rows.push(c)
    }
    const arr = Array.from(map.values())
    if (filters.group === 'state') arr.sort((a, b) => STATE_ORDER.indexOf(a.key as BoardState) - STATE_ORDER.indexOf(b.key as BoardState))
    else if (filters.group === 'kind') arr.sort((a, b) => KIND_ORDER.indexOf(a.key as Kind) - KIND_ORDER.indexOf(b.key as Kind))
    else arr.sort((a, b) => a.key.localeCompare(b.key))
    return arr
  }, [filtered, filters.group])

  // Hour strip (whole window)
  const hours = useMemo(() => {
    const h = Array.from({ length: 24 }, () => ({ total: 0, answered: 0, missed: 0, blocked: 0, other: 0 }))
    for (const c of calls) {
      const x = hourOf(c); if (x == null) continue
      h[x].total++
      if (c.state === 'answered') h[x].answered++
      else if (c.state === 'missed') h[x].missed++
      else if (c.state === 'blocked') h[x].blocked++
      else h[x].other++
    }
    return h
  }, [calls])
  const maxHour = Math.max(1, ...hours.map(h => h.total))

  const activeAdv =
    (filters.sentiment ? 1 : 0) + (filters.country ? 1 : 0) + (filters.withSummary ? 1 : 0) + (filters.withAlert ? 1 : 0) +
    (filters.multiAttempt ? 1 : 0) + (filters.unscheduledOnly ? 1 : 0) + (filters.hourFrom !== '' || filters.hourTo !== '' ? 1 : 0) +
    (filters.verdicts.length ? 1 : 0) + (filters.sort !== 'time_asc' ? 1 : 0) + (filters.group !== 'none' ? 1 : 0)
  const anyFilter = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS)

  function exportCsv() {
    const head = ['Call date', 'Scheduled', 'Booking', 'Customer', 'Lead', 'Phone', 'Country', 'Channel', 'Call type', 'Status', 'Attempts', 'Last attempt', 'Answered at', 'Verdict', 'Sentiment', 'Rating', 'Summary', 'Alerts', 'Follow-up', 'Follow-up by', 'Resolution note', 'Error']
    const lines = filtered.map(c => [
      c.callDate, fmtDT(c.scheduledAt), c.bookingRef, c.customerName, c.leadName, c.phone, c.country, c.channel ?? 'B2B', kindLabel(c),
      STATE_META[c.state].label, c.attempts, fmtDT(c.lastAttemptAt), c.result ? fmtDT(c.result.at) : '',
      c.result?.verdict ?? '', c.result?.sentiment ?? '', c.result?.rating ?? '', c.result?.summary ?? '',
      c.alerts.map(a => a.title).filter(Boolean).join(' | '),
      (() => { const f = followState(c); return f ? FOLLOW_META[f].label : '' })(),
      c.followUp ? (c.followUp.resolvedByName ?? c.followUp.acknowledgedByName ?? '') : '',
      c.followUp?.resolutionNote ?? '',
      c.error ?? '',
    ].map(csvCell).join(','))
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `AI-Calls-${from}${to !== from ? `_to_${to}` : ''}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const openIdx = openUid ? filtered.findIndex(c => c.uid === openUid) : -1
  const openCall = openIdx >= 0 ? filtered[openIdx] : null

  // ═══════════════════════════════════════════════════════════════════════
  return (
    <div className="space-y-5">
      {/* ── Window bar ── */}
      <div className="rounded-2xl bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600 p-[1px] shadow-lg shadow-violet-500/10">
        <div className="rounded-2xl bg-white px-4 py-3 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-violet-100 border border-violet-200 flex items-center justify-center"><CalendarDays className="w-4.5 h-4.5 text-violet-600" /></div>
            <div>
              <p className="text-[10px] uppercase tracking-widest text-violet-600 font-bold">AI call schedule</p>
              <div className="flex items-center gap-1">
                <button disabled={!singleDay || loading} onClick={() => go(shiftDay(from, -1), shiftDay(from, -1))} className="p-0.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-30" title="Previous day"><ChevronLeft className="w-4 h-4" /></button>
                <span className="text-sm font-black text-slate-900 min-w-[150px] text-center">{windowLabel}</span>
                <button disabled={!singleDay || loading || (!!win && from >= win.today)} onClick={() => go(shiftDay(from, 1), shiftDay(from, 1))} className="p-0.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-30" title="Next day"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {win && ([
              { k: 'yesterday', label: 'Yesterday', f: win.yesterday, t: win.yesterday },
              { k: 'today', label: 'Today', f: win.today, t: win.today },
              { k: 'last7', label: 'Last 7 days', f: shiftDay(win.today, -6), t: win.today },
              { k: 'month', label: 'This month', f: `${win.today.slice(0, 7)}-01`, t: win.today },
            ] as const).map(p => (
              <button key={p.k} onClick={() => go(p.f, p.t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${preset === p.k ? 'bg-violet-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {p.label}
              </button>
            ))}
            <div className="relative">
              <button onClick={() => { setCustomForm({ from, to }); setCustomOpen(o => !o) }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${preset === 'custom' ? 'bg-violet-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                Custom…
              </button>
              {customOpen && (
                <div className="absolute z-30 mt-2 left-0 bg-white rounded-xl border border-slate-200 shadow-xl p-3 w-64 space-y-2">
                  <div><label className="form-label !text-[10px]">From</label><input type="date" className="form-input h-8 text-xs" value={customForm.from} onChange={e => setCustomForm(f => ({ ...f, from: e.target.value }))} /></div>
                  <div><label className="form-label !text-[10px]">To</label><input type="date" className="form-input h-8 text-xs" value={customForm.to} onChange={e => setCustomForm(f => ({ ...f, to: e.target.value }))} /></div>
                  <p className="text-[10px] text-slate-400">Up to 62 days.</p>
                  <div className="flex gap-2">
                    <button className="flex-1 h-8 rounded-lg bg-violet-600 text-white text-xs font-semibold disabled:opacity-50" disabled={!customForm.from}
                      onClick={() => { go(customForm.from, customForm.to || customForm.from); setCustomOpen(false) }}>Apply</button>
                    <button className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-500" onClick={() => setCustomOpen(false)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <ChannelSwitch value={channel} onChange={v => { setChannel(v); setOpenUid(null) }} counts={channelCounts} />

          <div className="ml-auto flex items-center gap-2">
            {updatedAt && <span className="text-[10px] text-slate-400 hidden md:inline">Updated {updatedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}{win && win.to >= win.today ? ' · auto-refresh 2 min' : ''}</span>}
            <button onClick={exportCsv} disabled={!filtered.length} className="flex items-center gap-1.5 px-3 h-8 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold hover:bg-slate-200 disabled:opacity-40"><Download className="w-3.5 h-3.5" /> CSV</button>
            <button onClick={() => load()} disabled={loading} className="flex items-center gap-1.5 px-3 h-8 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold hover:bg-slate-200 disabled:opacity-40">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Refresh
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-600"><AlertCircle className="w-4 h-4" /> {error}</div>
      )}

      {/* ── KPI hero ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-9 gap-3">
        <div className="col-span-2 rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-700 p-4 text-white shadow-lg shadow-violet-500/20 flex items-center gap-4">
          <div className="relative flex-shrink-0">
            <Ring pct={answerRate} size={72} />
            <span className="absolute inset-0 flex items-center justify-center text-lg font-black">{dialled ? `${answerRate}%` : '—'}</span>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-widest font-bold text-violet-200">Answer rate</p>
            <p className="text-3xl font-black leading-tight">{total}<span className="text-sm font-bold text-violet-200"> calls scheduled</span></p>
            <p className="text-[11px] text-violet-200">{stateCount.answered} answered of {dialled} dialled</p>
            {total > dialled && (
              <p className="text-[10px] text-violet-200/80">
                {[[stateCount.blocked, 'not dialled'], [stateCount.not_called, 'not called yet'], [stateCount.skipped, 'skipped']]
                  .filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join(' · ')}
              </p>
            )}
          </div>
        </div>
        {/* Every state has a tile (On call folds into Retrying), so the tiles always add up to the scheduled total. */}
        {([['answered'], ['missed'], ['blocked'], ['retrying', 'calling'], ['not_called'], ['skipped']] as BoardState[][]).map(group => {
          const s = group[0]; const m = STATE_META[s]; const Icon = m.icon
          const n = group.reduce((a, g) => a + stateCount[g], 0)
          const on = group.every(g => filters.states.includes(g))
          const onCall = group.includes('calling') ? stateCount.calling : 0
          const flip = () => setFilters(f => ({ ...f, states: on ? f.states.filter(x => !group.includes(x)) : [...f.states.filter(x => !group.includes(x)), ...group] }))
          return (
            <button key={s} onClick={flip} title={`${m.hint} — click to filter`}
              className={`text-left rounded-2xl p-4 border transition-all ${on ? 'bg-white border-violet-400 ring-2 ring-violet-400/60' : 'bg-white border-slate-200 hover:border-slate-300'} `}>
              <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1"><Icon className={`w-3 h-3 ${m.text}`} /> {m.label}</p>
              <p className={`text-3xl font-black mt-1 leading-none ${n ? m.text : 'text-slate-300'}`}>{n}</p>
              <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden"><div className={`h-full ${m.solid}`} style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></div>
              {onCall > 0 && <p className="text-[10px] text-sky-600 font-semibold mt-1">incl. {onCall} on call now</p>}
            </button>
          )
        })}
        <div className="rounded-2xl p-4 border bg-white border-slate-200">
          <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1"><ShieldAlert className="w-3 h-3 text-red-500" /> Issues</p>
          <p className={`text-3xl font-black mt-1 leading-none ${verdictCount.bad + verdictCount.warning ? 'text-red-500' : 'text-slate-300'}`}>{verdictCount.bad + verdictCount.warning}</p>
          <p className="text-[10px] text-slate-400 mt-1.5">{verdictCount.bad} bad · {verdictCount.warning} warn · {alertCalls} alerts</p>
          {verdictCount.bad > 0 && (
            <button onClick={() => setF('followUp', filters.followUp === 'open' ? '' : 'open')}
              className={`text-[10px] font-bold mt-0.5 ${followCount.open ? 'text-red-600 hover:underline' : 'text-emerald-600'}`}>
              {followCount.open ? `${followCount.open} bad need action` : 'All bad calls handled'}
            </button>
          )}
          {avgRating != null && <p className="text-[10px] text-amber-600 font-bold mt-0.5 flex items-center gap-1"><Star className="w-3 h-3 fill-amber-400 text-amber-400" /> {avgRating.toFixed(1)}/10 avg</p>}
        </div>
      </div>

      {/* ── Phase split + hour strip ── */}
      <div className="grid lg:grid-cols-5 gap-3">
        <div className="lg:col-span-2 grid grid-cols-3 gap-2">
          {KIND_ORDER.map(k => {
            const rows = calls.filter(c => c.kind === k)
            const km = KIND_META[k]; const Icon = km.icon; const on = filters.kinds.includes(k)
            const seg = (s: BoardState) => rows.filter(c => c.state === s).length
            return (
              <button key={k} onClick={() => toggle('kinds', k)}
                className={`text-left rounded-2xl p-3 border bg-white transition-all ${on ? 'border-violet-400 ring-2 ring-violet-400/60' : 'border-slate-200 hover:border-slate-300'}`}>
                <div className="flex items-center gap-1.5">
                  <span className={`w-6 h-6 rounded-lg ${km.solid} flex items-center justify-center`}><Icon className="w-3.5 h-3.5 text-white" /></span>
                  <span className="text-[11px] font-bold text-slate-700">{km.short}</span>
                  <span className="ml-auto text-lg font-black text-slate-800">{rows.length}</span>
                </div>
                <div className="mt-2.5 h-2 rounded-full bg-slate-100 overflow-hidden flex">
                  {STATE_ORDER.map(s => { const n = seg(s); return n ? <div key={s} className={STATE_META[s].solid} style={{ width: `${(n / rows.length) * 100}%` }} title={`${STATE_META[s].label}: ${n}`} /> : null })}
                </div>
                <p className="text-[10px] text-slate-400 mt-1.5"><span className="text-emerald-600 font-bold">{seg('answered')}</span> ans · <span className="text-red-500 font-bold">{seg('missed')}</span> miss · {seg('blocked')} n/d
                  {seg('retrying') + seg('calling') + seg('not_called') > 0 && <> · <span className="text-orange-600 font-bold">{seg('retrying') + seg('calling') + seg('not_called')}</span> pending</>}
                  {seg('skipped') > 0 && <> · {seg('skipped')} skip</>}</p>
              </button>
            )
          })}
        </div>
        <div className="lg:col-span-3 rounded-2xl bg-white border border-slate-200 p-3">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[10px] uppercase tracking-wide font-bold text-slate-400 flex items-center gap-1"><Timer className="w-3 h-3" /> Calls by hour <span className="normal-case font-normal">(your local time · click to filter)</span></p>
            {(filters.hourFrom !== '' || filters.hourTo !== '') && <button className="text-[10px] text-violet-600 font-semibold" onClick={() => setFilters(f => ({ ...f, hourFrom: '', hourTo: '' }))}>Clear hour</button>}
          </div>
          <div className="flex items-end gap-[3px] h-20">
            {hours.map((h, i) => {
              const sel = filters.hourFrom !== '' && Number(filters.hourFrom) <= i && (filters.hourTo === '' || i <= Number(filters.hourTo))
              return (
                <button key={i} title={`${String(i).padStart(2, '0')}:00 — ${h.total} calls (${h.answered} answered, ${h.missed} missed, ${h.blocked} not dialled)`}
                  onClick={() => setFilters(f => (f.hourFrom === String(i) && f.hourTo === String(i) ? { ...f, hourFrom: '', hourTo: '' } : { ...f, hourFrom: String(i), hourTo: String(i) }))}
                  className={`flex-1 h-full flex flex-col justify-end rounded-sm ${sel ? 'bg-violet-100' : 'hover:bg-slate-50'}`}>
                  <div className="w-full flex flex-col-reverse rounded-sm overflow-hidden" style={{ height: `${(h.total / maxHour) * 100}%` }}>
                    {h.answered > 0 && <div className="bg-emerald-500" style={{ flex: h.answered }} />}
                    {h.missed > 0 && <div className="bg-red-500" style={{ flex: h.missed }} />}
                    {h.blocked > 0 && <div className="bg-slate-300" style={{ flex: h.blocked }} />}
                    {h.other > 0 && <div className="bg-amber-400" style={{ flex: h.other }} />}
                  </div>
                </button>
              )
            })}
          </div>
          <div className="flex gap-[3px] mt-1">
            {hours.map((_, i) => <span key={i} className="flex-1 text-center text-[8px] text-slate-400">{i % 3 === 0 ? String(i).padStart(2, '0') : ''}</span>)}
          </div>
        </div>
      </div>

      {/* ── Filter bar ── */}
      <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input className="form-input pl-8 h-9 text-xs w-full" placeholder="Search booking, guest, phone, summary, error…"
              value={filters.q} onChange={e => setF('q', e.target.value)} />
          </div>
          <button onClick={() => setAdvOpen(o => !o)}
            className={`flex items-center gap-1.5 px-3 h-9 rounded-lg border text-xs font-semibold ${advOpen || activeAdv ? 'border-violet-300 bg-violet-50 text-violet-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            <SlidersHorizontal className="w-3.5 h-3.5" /> Advanced filters
            {activeAdv > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-violet-600 text-white text-[10px] font-black inline-flex items-center justify-center">{activeAdv}</span>}
          </button>
          {anyFilter && <button onClick={() => setFilters(EMPTY_FILTERS)} className="flex items-center gap-1 px-3 h-9 rounded-lg text-xs font-semibold text-red-500 hover:bg-red-50"><X className="w-3.5 h-3.5" /> Clear all</button>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] uppercase tracking-wide font-bold text-slate-400 mr-1">Status</span>
          {STATE_ORDER.filter(s => stateCount[s] > 0 || filters.states.includes(s)).map(s => {
            const m = STATE_META[s]; const Icon = m.icon
            return (
              <Chip key={s} active={filters.states.includes(s)} onClick={() => toggle('states', s)} cls={m.chip}>
                <Icon className="w-3 h-3" /> {m.label} <span className="opacity-60">{stateCount[s]}</span>
              </Chip>
            )
          })}
          <span className="w-px h-5 bg-slate-200 mx-1" />
          <span className="text-[10px] uppercase tracking-wide font-bold text-slate-400 mr-1">Type</span>
          {KIND_ORDER.map(k => (
            <Chip key={k} active={filters.kinds.includes(k)} onClick={() => toggle('kinds', k)} cls={KIND_META[k].chip}>
              {KIND_META[k].short} <span className="opacity-60">{calls.filter(c => c.kind === k).length}</span>
            </Chip>
          ))}
          {verdictCount.bad > 0 && (
            <>
              <span className="w-px h-5 bg-slate-200 mx-1" />
              <span className="text-[10px] uppercase tracking-wide font-bold text-slate-400 mr-1">Bad calls</span>
              {(['open', 'ack', 'resolved'] as FollowState[]).map(f => {
                const m = FOLLOW_META[f]; const Icon = m.icon
                return (
                  <Chip key={f} active={filters.followUp === f} onClick={() => setF('followUp', filters.followUp === f ? '' : f)} cls={m.chip}>
                    <Icon className="w-3 h-3" /> {m.label} <span className="opacity-60">{followCount[f]}</span>
                  </Chip>
                )
              })}
            </>
          )}
        </div>
        {!followUpReady && verdictCount.bad > 0 && (
          <p className="text-[10px] text-amber-600 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> Acknowledge / resolve is not switched on for this database yet (prisma/sql/apply-te-call-followups.sh).</p>
        )}

        {advOpen && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
            <div className="lg:col-span-2">
              <label className="form-label !text-[10px]">Call verdict (answered calls)</label>
              <div className="flex flex-wrap gap-1.5">
                {VERDICT_ORDER.map(v => {
                  const m = FEEDBACK_CLASS_META[v]
                  return <Chip key={v} active={filters.verdicts.includes(v)} onClick={() => toggle('verdicts', v)} cls={m.chip}>{m.emoji} {m.label} <span className="opacity-60">{verdictCount[v]}</span></Chip>
                })}
              </div>
            </div>
            <div>
              <label className="form-label !text-[10px]">Guest sentiment</label>
              <select className="form-select h-8 text-xs" value={filters.sentiment} onChange={e => setF('sentiment', e.target.value as Filters['sentiment'])}>
                <option value="">Any sentiment</option>
                <option value="positive">😊 Positive / happy</option>
                <option value="neutral">😐 Neutral / mixed</option>
                <option value="negative">😞 Negative / unhappy</option>
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Country</label>
              <select className="form-select h-8 text-xs" value={filters.country} onChange={e => setF('country', e.target.value)}>
                <option value="">All countries</option>
                {countries.map(c => <option key={c} value={c}>{COUNTRY_LABEL[c] ?? c}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Scheduled hour (local)</label>
              <div className="flex items-center gap-1.5">
                <select className="form-select h-8 text-xs flex-1" value={filters.hourFrom} onChange={e => setF('hourFrom', e.target.value)}>
                  <option value="">From</option>
                  {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}:00</option>)}
                </select>
                <span className="text-slate-300">→</span>
                <select className="form-select h-8 text-xs flex-1" value={filters.hourTo} onChange={e => setF('hourTo', e.target.value)}>
                  <option value="">To</option>
                  {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}:59</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="form-label !text-[10px]">Sort by</label>
              <select className="form-select h-8 text-xs" value={filters.sort} onChange={e => setF('sort', e.target.value as Sort)}>
                <option value="time_asc">Time · earliest first</option>
                <option value="time_desc">Time · latest first</option>
                <option value="state">Status</option>
                <option value="verdict">Verdict · worst first</option>
                <option value="attempts">Most attempts</option>
                <option value="ref">Booking ref</option>
              </select>
            </div>
            <div>
              <label className="form-label !text-[10px]">Group by</label>
              <select className="form-select h-8 text-xs" value={filters.group} onChange={e => setF('group', e.target.value as Group)}>
                <option value="none">No grouping</option>
                <option value="state">Status</option>
                <option value="kind">Call type</option>
                <option value="booking">Booking</option>
                <option value="hour">Hour</option>
                <option value="date">Call date</option>
              </select>
            </div>
            <div className="lg:col-span-2 flex flex-wrap items-end gap-1.5">
              <Chip active={filters.withSummary} onClick={() => setF('withSummary', !filters.withSummary)}><Sparkles className="w-3 h-3" /> Has summary</Chip>
              <Chip active={filters.withAlert} onClick={() => setF('withAlert', !filters.withAlert)} cls="bg-red-50 text-red-600 border-red-200"><ShieldAlert className="w-3 h-3" /> Raised an alert</Chip>
              <Chip active={filters.multiAttempt} onClick={() => setF('multiAttempt', !filters.multiAttempt)}><RotateCw className="w-3 h-3" /> 2+ attempts</Chip>
              <Chip active={filters.unscheduledOnly} onClick={() => setF('unscheduledOnly', !filters.unscheduledOnly)}><PhoneOutgoing className="w-3 h-3" /> Manual / quick calls</Chip>
            </div>
          </div>
        )}
      </div>

      {/* ── List ── */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2"><Layers className="w-4 h-4 text-violet-500" /> {filtered.length === total ? `All ${total} calls` : `${filtered.length} of ${total} calls`}</h3>
        <p className="text-[10px] text-slate-400 hidden sm:block">Click any answered call to open its summary</p>
      </div>

      {loading && !allCalls.length ? (
        <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 text-violet-500 animate-spin" /></div>
      ) : !filtered.length ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <PhoneCall className="w-10 h-10 text-slate-200 mx-auto mb-3" />
          <p className="text-slate-500 font-medium">{total ? 'No calls match these filters' : channel && allCalls.length ? `No ${channel} calls in this window` : 'No AI calls were scheduled for this window'}</p>
          {anyFilter && <button onClick={() => setFilters(EMPTY_FILTERS)} className="mt-2 text-xs font-semibold text-violet-600">Clear filters</button>}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map(g => (
            <div key={g.key} className="space-y-2">
              {g.label && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs font-bold text-slate-700">{g.label}</span>
                  <span className="text-[10px] font-bold text-slate-600 bg-slate-200 px-1.5 py-0.5 rounded-full">{g.rows.length}</span>
                  <span className="flex-1 h-px bg-slate-200" />
                </div>
              )}
              {g.rows.map(c => <CallRow key={c.uid} c={c} canFollow={followUpReady} act={act} onOpen={(focus = false) => { setFocusFollowUp(focus); setOpenUid(c.uid) }} />)}
            </div>
          ))}
        </div>
      )}

      {openCall && (
        <SummaryModal
          c={openCall}
          index={openIdx}
          total={filtered.length}
          onClose={() => setOpenUid(null)}
          canFollow={followUpReady}
          focusFollowUp={focusFollowUp}
          act={act}
          onPrev={openIdx > 0 ? () => { setFocusFollowUp(false); setOpenUid(filtered[openIdx - 1].uid) } : undefined}
          onNext={openIdx < filtered.length - 1 ? () => { setFocusFollowUp(false); setOpenUid(filtered[openIdx + 1].uid) } : undefined}
        />
      )}
    </div>
  )
}

// ─── One call row ─────────────────────────────────────────────────────────────
function CallRow({ c, onOpen, act, canFollow }: { c: BoardCall; onOpen: (focusFollowUp?: boolean) => void; act: ActFn; canFollow: boolean }) {
  const [busy, setBusy] = useState(false)
  const fs = followState(c)
  const fm = fs ? FOLLOW_META[fs] : null
  const sm = STATE_META[c.state]; const SIcon = sm.icon
  const km = KIND_META[c.kind]
  const v = verdictOf(c)
  const vm = v ? FEEDBACK_CLASS_META[v] : null
  const sent = c.result?.sentiment ? SENTIMENT_META[c.result.sentiment.toLowerCase()] : null
  const name = displayName(c)
  const answered = c.state === 'answered'
  return (
    <div onClick={() => onOpen()}
      className={`group relative bg-white rounded-2xl border ${fs === 'open' ? 'border-red-300 ring-1 ring-red-200' : 'border-slate-200'} hover:border-violet-300 hover:shadow-md hover:shadow-violet-500/10 transition-all cursor-pointer overflow-hidden`}>
      <span className={`absolute left-0 top-0 bottom-0 w-1.5 ${sm.rail}`} />
      <div className="pl-5 pr-3 py-3 grid grid-cols-12 gap-x-3 gap-y-2 items-center">
        {/* time */}
        <div className="col-span-3 sm:col-span-2 lg:col-span-1">
          <p className="text-base font-black text-slate-800 leading-none tabular-nums">{fmtTime(c.scheduledAt)}</p>
          <p className="text-[10px] text-slate-400 mt-1">{c.callDate ? fmtDay(c.callDate, false) : ''}</p>
        </div>
        {/* who */}
        <div className="col-span-9 sm:col-span-4 lg:col-span-3 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono text-xs font-black text-slate-800">{c.bookingRef}</span>
            {c.channel === 'B2C' && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-pink-50 text-pink-600 border border-pink-200" title="Aahaas storefront order">B2C</span>}
            {c.unscheduled && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200">manual</span>}
            {c.alerts.length > 0 && <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-500 text-white"><ShieldAlert className="w-2.5 h-2.5" /> {c.alerts.length}</span>}
          </div>
          <p className="text-[11px] text-slate-600 truncate">{name ?? <span className="text-slate-300">—</span>}</p>
          {c.phone && <p className="text-[10px] text-slate-400 font-mono truncate">{c.phone}</p>}
        </div>
        {/* type + status */}
        <div className="col-span-12 sm:col-span-6 lg:col-span-3 flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${km.chip}`}>{kindLabel(c)}</span>
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${sm.chip}`} title={sm.hint}>
            <SIcon className={`w-3 h-3 ${c.state === 'calling' ? 'animate-pulse' : ''}`} /> {sm.label}
            {answered && c.result?.at && <span className="font-semibold opacity-80">· {fmtTime(c.result.at)}</span>}
          </span>
          {c.attempts > 0 && !answered && <span className="text-[10px] text-slate-500">{c.attempts} attempt{c.attempts !== 1 ? 's' : ''}{c.lastAttemptAt ? ` · last ${fmtTime(c.lastAttemptAt)}` : ''}</span>}
          {answered && c.attempts > 1 && <span className="text-[10px] text-slate-400">after {c.attempts} tries</span>}
        </div>
        {/* result */}
        <div className="col-span-12 lg:col-span-4 min-w-0">
          {answered && c.result ? (
            <div className="flex items-start gap-2">
              <div className="flex items-center gap-1 flex-shrink-0">
                {vm && <span title={c.result.verdictReason ?? ''} className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${vm.chip}`}>{vm.emoji} {vm.label}</span>}
                {sent && <span title={sent.label} className="text-sm">{sent.emoji}</span>}
                {c.result.rating != null && <span className="text-[11px] font-black text-amber-500">{c.result.rating}/10</span>}
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 italic leading-snug line-clamp-2">{c.result.summary || 'No summary captured'}</p>
                {fm && fs && (
                  <p className="mt-1 flex items-center gap-1 flex-wrap">
                    <span className={`inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${fm.chip}`}><fm.icon className="w-2.5 h-2.5" /> {fm.label}</span>
                    {fs === 'ack' && c.followUp?.acknowledgedByName && <span className="text-[9px] text-slate-400">by {c.followUp.acknowledgedByName} · {fmtDT(c.followUp.acknowledgedAt)}</span>}
                    {fs === 'resolved' && c.followUp?.resolvedByName && <span className="text-[9px] text-slate-400 truncate max-w-[240px]" title={c.followUp.resolutionNote ?? ''}>by {c.followUp.resolvedByName} · {fmtDT(c.followUp.resolvedAt)}</span>}
                  </p>
                )}
              </div>
            </div>
          ) : c.error ? (
            <p className={`text-[11px] ${c.state === 'blocked' ? 'text-slate-400' : 'text-red-500'} truncate`} title={c.error}><AlertCircle className="w-3 h-3 inline -mt-0.5" /> {c.error}</p>
          ) : c.state === 'retrying' && c.nextAttemptAt ? (
            <p className="text-[11px] text-orange-500">Next try {fmtDT(c.nextAttemptAt)}</p>
          ) : (
            <p className="text-[11px] text-slate-300">—</p>
          )}
        </div>
        {/* action */}
        <div className="col-span-12 lg:col-span-1 flex flex-wrap lg:flex-col lg:items-end gap-1.5">
          {canFollow && fs === 'open' && (
            <button disabled={busy} onClick={async e => { e.stopPropagation(); setBusy(true); await act(c, 'ack'); setBusy(false) }}
              title="I have seen this — I'm on it"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 text-white text-[11px] font-bold shadow-sm hover:bg-amber-600 disabled:opacity-50">
              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />} Acknowledge
            </button>
          )}
          {canFollow && (fs === 'open' || fs === 'ack') && (
            <button onClick={e => { e.stopPropagation(); onOpen(true) }}
              title="Close it with a note of what was done"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold shadow-sm hover:bg-emerald-700">
              <CheckCheck className="w-3 h-3" /> Resolve
            </button>
          )}
          {answered ? (
            <button onClick={e => { e.stopPropagation(); onOpen() }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 text-white text-[11px] font-bold shadow-sm hover:shadow-md hover:from-violet-500 hover:to-indigo-500">
              <Sparkles className="w-3 h-3" /> Summary
            </button>
          ) : (
            <button onClick={e => { e.stopPropagation(); onOpen() }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-500 text-[11px] font-semibold hover:bg-slate-50">
              <Info className="w-3 h-3" /> Details
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Summary popup ────────────────────────────────────────────────────────────
const HEADER_GRADIENT: Record<string, string> = {
  good: 'from-emerald-500 via-teal-500 to-cyan-600',
  warning: 'from-amber-500 via-orange-500 to-rose-500',
  bad: 'from-rose-600 via-red-600 to-fuchsia-700',
  none: 'from-violet-600 via-purple-600 to-indigo-700',
  unanswered: 'from-slate-600 via-slate-700 to-slate-800',
}

function FactTile({ icon: Icon, label, value }: { icon: ElementType; label: string; value: unknown }) {
  const v = typeof value === 'string' ? value.toLowerCase() : value
  const good = v === true || v === 'yes' || v === 'good' || v === 'ok' || v === 'fine'
  const bad = v === false || v === 'no' || v === 'bad' || v === 'poor'
  const empty = value == null || value === ''
  const cls = good ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : bad ? 'bg-red-50 border-red-200 text-red-600' : 'bg-slate-50 border-slate-200 text-slate-500'
  const StatusIcon = good ? CheckCircle2 : bad ? XCircle : AlertCircle
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${cls}`}>
      <div className="flex items-center gap-1.5"><Icon className="w-3.5 h-3.5 opacity-70" /><span className="text-[10px] font-bold uppercase tracking-wide">{label}</span><StatusIcon className="w-3.5 h-3.5 ml-auto" /></div>
      <p className="text-xs font-bold mt-1 capitalize">{empty ? 'Not asked' : value === true ? 'Yes' : value === false ? 'No' : String(value)}</p>
    </div>
  )
}

function Note({ tone, icon: Icon, title, text }: { tone: 'amber' | 'violet' | 'blue' | 'red' | 'emerald' | 'slate'; icon: ElementType; title: string; text: string }) {
  const map = {
    amber: 'bg-amber-50 border-amber-200 text-amber-700', violet: 'bg-violet-50 border-violet-100 text-violet-600',
    blue: 'bg-blue-50 border-blue-100 text-blue-600', red: 'bg-red-50 border-red-200 text-red-600',
    emerald: 'bg-emerald-50 border-emerald-100 text-emerald-600', slate: 'bg-slate-50 border-slate-200 text-slate-500',
  }
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${map[tone]}`}>
      <p className="text-[10px] font-bold uppercase tracking-wide mb-1 flex items-center gap-1"><Icon className="w-3 h-3" /> {title}</p>
      <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">{text}</p>
    </div>
  )
}

function SummaryModal({ c, index, total, onClose, onPrev, onNext, act, canFollow, focusFollowUp }: {
  c: BoardCall; index: number; total: number; onClose: () => void; onPrev?: () => void; onNext?: () => void
  act: ActFn; canFollow: boolean; focusFollowUp: boolean
}) {
  const [showTranscript, setShowTranscript] = useState(false)
  const [transcript, setTranscript] = useState<TranscriptRecord['transcript'] | undefined>(undefined)
  const [tLoading, setTLoading] = useState(false)
  const [briefOpen, setBriefOpen] = useState(false)

  useEffect(() => { setShowTranscript(false); setTranscript(undefined); setBriefOpen(false) }, [c.uid])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Typing a note must not page to the next call.
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) { if (e.key === 'Escape') (t as HTMLElement).blur(); return }
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && onPrev) onPrev()
      else if (e.key === 'ArrowRight' && onNext) onNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onPrev, onNext])

  async function openTranscript() {
    setShowTranscript(s => !s)
    if (transcript !== undefined || !c.result) return
    setTLoading(true)
    try {
      const res = await fetch(`/api/te/call-board?record=${encodeURIComponent(c.result.uid)}`).then(r => r.json())
      setTranscript(res.success ? (res.data.transcript as TranscriptRecord['transcript']) : null)
    } catch { setTranscript(null) } finally { setTLoading(false) }
  }

  const r = c.result
  const d = (r?.detail ?? {}) as Record<string, unknown>
  const s = (k: string) => (typeof d[k] === 'string' && (d[k] as string).trim() ? (d[k] as string) : null)
  const answered = c.state === 'answered'
  const v = verdictOf(c)
  const grad = answered ? HEADER_GRADIENT[v ?? 'none'] : HEADER_GRADIENT.unanswered
  const km = KIND_META[c.kind]; const KIcon = km.icon
  const sm = STATE_META[c.state]; const SIcon = sm.icon
  const sent = r?.sentiment ? SENTIMENT_META[r.sentiment.toLowerCase()] : null
  const vm = v ? FEEDBACK_CLASS_META[v] : null
  const stars = r?.rating != null ? Math.max(0, Math.min(5, Math.round(r.rating / 2))) : 0

  const journey: { label: string; at: string | null; tone: string; icon: ElementType }[] = [
    { label: 'Scheduled', at: c.scheduledAt, tone: 'bg-violet-500', icon: CalendarDays },
    ...(c.attempts > 0 ? [{ label: `${c.attempts} attempt${c.attempts !== 1 ? 's' : ''}`, at: c.lastAttemptAt, tone: 'bg-sky-500', icon: RotateCw }] : []),
    answered
      ? { label: 'Answered', at: r?.at ?? c.lastAttemptAt, tone: 'bg-emerald-500', icon: PhoneCall }
      : { label: sm.label, at: c.state === 'retrying' ? c.nextAttemptAt : c.lastAttemptAt, tone: sm.solid, icon: SIcon },
  ]

  function copySummary() {
    const text = [
      `${c.bookingRef}${displayName(c) ? ` — ${displayName(c)}` : ''}`,
      `${kindLabel(c)} · ${sm.label}${r?.at ? ` at ${fmtDT(r.at)}` : ''}`,
      r?.summary ? `\n${r.summary}` : '',
    ].join('\n')
    navigator.clipboard.writeText(text).then(() => toast.success('Summary copied')).catch(() => toast.error('Copy failed'))
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" />
      <div onClick={e => e.stopPropagation()}
        className="relative w-full max-w-3xl max-h-[92vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div data-theme-keep className={`relative bg-gradient-to-br ${grad} px-6 pt-5 pb-6 text-white overflow-hidden`}>
          <div className="absolute -right-10 -top-10 w-48 h-48 rounded-full bg-white/10" />
          <div className="absolute right-24 -bottom-16 w-40 h-40 rounded-full bg-white/5" />
          <div className="relative flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/20 backdrop-blur border border-white/30 flex items-center justify-center flex-shrink-0 shadow-lg">
              <KIcon className="w-7 h-7" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] uppercase tracking-[0.2em] font-bold text-white/80">{km.label}{c.dayNo != null && c.kind === 'on_tour' && c.dayNo > 0 && c.dayNo < 9000 ? ` · Day ${c.dayNo}` : ''}</p>
              <div className="flex items-center gap-2 flex-wrap mt-0.5">
                <h2 className="text-2xl font-black font-mono tracking-tight">{c.bookingRef}</h2>
                {c.unscheduled && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/20">manual call</span>}
              </div>
              <p className="text-sm font-semibold text-white/90 truncate flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" /> {displayName(c) ?? 'Guest'}
                {c.phone && <span className="font-mono text-xs text-white/70">· {c.phone}</span>}
              </p>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-full bg-white/15 hover:bg-white/30 flex-shrink-0" title="Close (Esc)"><X className="w-4 h-4" /></button>
          </div>
          <div className="relative flex items-center gap-1.5 flex-wrap mt-4">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-white text-slate-800 shadow-sm"><SIcon className={`w-3.5 h-3.5 ${sm.text}`} /> {sm.label}</span>
            {vm && <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/20 border border-white/30">{vm.emoji} {vm.label}</span>}
            {sent && <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/20 border border-white/30">{sent.emoji} {sent.label}</span>}
            {r?.outcome && <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/20 border border-white/30">{OUTCOME_LABEL[r.outcome] ?? r.outcome.replace(/_/g, ' ')}</span>}
            {r?.rating != null && <span className="inline-flex items-center gap-1.5 text-[11px] font-black px-2.5 py-1 rounded-full bg-white text-amber-600"><Stars value={stars} /> {r.rating}/10</span>}
            <span className="ml-auto text-[11px] font-semibold text-white/80 flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {fmtDT(r?.at ?? c.scheduledAt)}</span>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 bg-gradient-to-b from-slate-50 to-white">
          {/* Journey */}
          <div className="flex items-center">
            {journey.map((j, i) => {
              const JIcon = j.icon
              return (
                <div key={i} className="flex items-center flex-1 last:flex-none">
                  <div className="flex flex-col items-center text-center min-w-[84px]">
                    <span className={`w-8 h-8 rounded-full ${j.tone} text-white flex items-center justify-center shadow ring-4 ring-white`}><JIcon className="w-4 h-4" /></span>
                    <span className="text-[10px] font-bold text-slate-600 mt-1">{j.label}</span>
                    <span className="text-[10px] text-slate-400 tabular-nums">{j.at ? fmtDT(j.at) : '—'}</span>
                  </div>
                  {i < journey.length - 1 && <span className="flex-1 h-0.5 bg-gradient-to-r from-slate-200 via-slate-300 to-slate-200 -mt-6 mx-1" />}
                </div>
              )
            })}
          </div>

          {/* Follow-up (Bad calls) */}
          {needsFollowUp(c) && <FollowUpPanel key={c.uid} c={c} act={act} canFollow={canFollow} autoFocus={focusFollowUp} />}

          {/* AI summary */}
          {answered ? (
            <div className="relative rounded-2xl bg-white border border-violet-100 shadow-sm p-5 pl-12">
              <Quote className="absolute left-4 top-4 w-6 h-6 text-violet-200 fill-violet-100" />
              <p className="text-[10px] font-bold uppercase tracking-widest text-violet-500 mb-1.5 flex items-center gap-1"><Sparkles className="w-3 h-3" /> AI call summary</p>
              <p className="text-sm text-slate-800 leading-relaxed">{r?.summary || <span className="italic text-slate-400">The call connected but no summary was stored.</span>}</p>
              {r?.verdictReason && <p className="text-[11px] text-slate-500 mt-2.5 pt-2.5 border-t border-slate-100"><span className="font-bold text-slate-600">Why {vm?.label.toLowerCase() ?? 'this verdict'}:</span> {r.verdictReason}</p>}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 flex items-start gap-3">
              <span className={`w-10 h-10 rounded-xl ${sm.solid} flex items-center justify-center flex-shrink-0`}><SIcon className="w-5 h-5 text-white" /></span>
              <div>
                <p className="text-sm font-bold text-slate-800">{sm.label} — no conversation to summarise</p>
                <p className="text-xs text-slate-500 mt-0.5">{sm.hint}.</p>
                {c.error && <p className="text-xs text-red-500 mt-2 font-medium">Reason: {c.error}</p>}
                {c.state === 'retrying' && c.nextAttemptAt && <p className="text-xs text-orange-600 mt-1">Next attempt {fmtDT(c.nextAttemptAt)}</p>}
                <p className="text-[10px] text-slate-400 mt-2 font-mono">status: {c.rawStatus}</p>
              </div>
            </div>
          )}

          {/* Kind facts */}
          {answered && r && c.kind === 'reconfirm' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <FactTile icon={Calendar} label="Dates" value={d.dates_ok} />
                <FactTile icon={Plane} label="Flights" value={d.flight_ok} />
                <FactTile icon={Users} label="Travellers" value={d.pax_ok} />
                <FactTile icon={Phone} label="Contact" value={d.contact_ok} />
              </div>
              {s('requested_change') && <Note tone="amber" icon={AlertCircle} title="Requested change — action needed" text={s('requested_change')!} />}
              {s('special_requests') && <Note tone="violet" icon={Heart} title="Special requests" text={s('special_requests')!} />}
              {s('notes') && <Note tone="slate" icon={Info} title="Notes" text={s('notes')!} />}
            </>
          )}
          {answered && r && c.kind === 'on_tour' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <FactTile icon={Hotel} label="Hotel" value={d.hotel_ok} />
                <FactTile icon={Utensils} label="Meals" value={d.meals_ok} />
                <FactTile icon={User} label="Driver" value={d.driver_ok} />
                <FactTile icon={Car} label="Vehicle" value={d.vehicle_ok} />
              </div>
              {s('highlights') && <Note tone="blue" icon={Star} title="Highlights" text={s('highlights')!} />}
              {s('issues') && <Note tone="red" icon={AlertCircle} title="Issues raised" text={s('issues')!} />}
            </>
          )}
          {answered && r && c.kind === 'post_tour' && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-amber-600">Trip rating</p>
                  <p className="text-2xl font-black text-amber-500 leading-tight">{r.rating ?? '—'}<span className="text-xs text-slate-400">/10</span></p>
                  <Stars value={stars} />
                </div>
                <FactTile icon={Home} label="Home safe" value={d.reached_home_safely} />
                <FactTile icon={ThumbsUp} label="Recommends" value={d.would_recommend} />
              </div>
              {s('best_moment') && <Note tone="emerald" icon={Star} title="Best moment" text={s('best_moment')!} />}
              {s('improvements') && <Note tone="blue" icon={Info} title="Could improve" text={s('improvements')!} />}
              {s('comment') && <Note tone="slate" icon={MessageCircle} title="Guest comment" text={`“${s('comment')}”`} />}
            </>
          )}

          {/* Alerts */}
          {c.alerts.length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-red-500 flex items-center gap-1"><ShieldAlert className="w-3 h-3" /> Alerts raised on this call</p>
              {c.alerts.map(a => (
                <div key={a.id} className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={`w-2 h-2 rounded-full ${a.severity === 'high' ? 'bg-red-500' : a.severity === 'medium' ? 'bg-amber-500' : 'bg-slate-400'}`} />
                    <span className="text-xs font-bold text-slate-800">{a.title ?? a.category ?? 'Alert'}</span>
                    {a.category && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white border border-red-200 text-red-600 capitalize">{a.category.replace(/_/g, ' ')}</span>}
                    {a.status && <span className="ml-auto text-[9px] font-bold uppercase text-slate-500">{a.status === 'ack' ? 'acknowledged' : a.status}</span>}
                  </div>
                  {a.quote && <p className="text-[11px] text-slate-600 italic mt-1">“{a.quote}”</p>}
                </div>
              ))}
            </div>
          )}

          {/* Day brief */}
          {c.dayBrief && (
            <div className="rounded-xl border border-slate-200 bg-white">
              <button onClick={() => setBriefOpen(o => !o)} className="w-full flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 rounded-xl">
                <CalendarDays className="w-3.5 h-3.5 text-violet-400" /> What the AI was told about this day
                <ChevronRight className={`w-3.5 h-3.5 ml-auto transition-transform ${briefOpen ? 'rotate-90' : ''}`} />
              </button>
              {briefOpen && <p className="px-3 pb-3 text-[11px] text-slate-500 leading-relaxed whitespace-pre-wrap">{c.dayBrief}</p>}
            </div>
          )}

          {/* Recording + transcript */}
          {answered && (
            <div className="space-y-2">
              <CallRecordingPlayer conversationId={c.conversationId} />
              {r && (
                <button onClick={openTranscript}
                  className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl border border-violet-200 bg-violet-50/60 text-xs font-semibold text-violet-700 hover:bg-violet-100">
                  <MessageCircle className="w-4 h-4" /> {showTranscript ? 'Hide' : 'Show'} full conversation
                  {r.turns > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-white border border-violet-200">{r.turns} turns</span>}
                  <ChevronRight className={`w-4 h-4 ml-auto transition-transform ${showTranscript ? 'rotate-90' : ''}`} />
                </button>
              )}
              {showTranscript && (
                <div className="rounded-2xl border border-slate-200 bg-white p-4 max-h-[420px] overflow-y-auto">
                  {tLoading ? (
                    <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-violet-400" /></div>
                  ) : (
                    <TranscriptChat transcript={transcript ?? null} conversationId={c.conversationId} />
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-2 px-6 py-3 border-t border-slate-100 bg-white">
          <button onClick={onPrev} disabled={!onPrev} className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30" title="Previous (←)"><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-[11px] text-slate-400 tabular-nums">{index + 1} / {total}</span>
          <button onClick={onNext} disabled={!onNext} className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30" title="Next (→)"><ChevronRight className="w-4 h-4" /></button>
          <div className="ml-auto flex items-center gap-2">
            {answered && r?.summary && (
              <button onClick={copySummary} className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Copy className="w-3.5 h-3.5" /> Copy</button>
            )}
            <Link href={`/dashboard/bookings/${c.bookingRef}`} target="_blank"
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700">
              <ExternalLink className="w-3.5 h-3.5" /> Open booking
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Follow-up panel (Bad calls) ──────────────────────────────────────────────
function FollowUpPanel({ c, act, canFollow, autoFocus }: { c: BoardCall; act: ActFn; canFollow: boolean; autoFocus: boolean }) {
  const fs = followState(c) ?? 'open'
  const fu = c.followUp
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<FollowAction | null>(null)
  const openAlerts = c.alerts.filter(a => (a.status ?? 'open') !== 'resolved').length

  async function run(action: FollowAction) {
    if (action === 'resolve' && !note.trim()) { toast.error('Add a note saying how it was resolved'); return }
    setBusy(action)
    const ok = await act(c, action, note.trim() || undefined)
    setBusy(null)
    if (ok) setNote('')
  }

  const tone = fs === 'resolved' ? 'border-emerald-200 bg-emerald-50/60' : fs === 'ack' ? 'border-amber-200 bg-amber-50/60' : 'border-red-200 bg-red-50/70'
  const m = FOLLOW_META[fs]

  return (
    <div className={`rounded-2xl border p-4 space-y-3 ${tone}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <ShieldAlert className="w-4 h-4 text-red-500" />
        <p className="text-xs font-black text-slate-800">Bad call — follow-up</p>
        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${m.chip}`}><m.icon className="w-3 h-3" /> {m.label}</span>
        {openAlerts > 0 && fs !== 'resolved' && <span className="ml-auto text-[10px] text-slate-500">{openAlerts} alert{openAlerts !== 1 ? 's' : ''} on this call will be updated too</span>}
      </div>

      {/* What has happened so far */}
      {fu && (
        <div className="space-y-1.5">
          {fu.acknowledgedAt && (
            <div className="flex items-start gap-2 text-[11px]">
              <Eye className="w-3.5 h-3.5 text-amber-600 mt-0.5 flex-shrink-0" />
              <div>
                <span className="font-bold text-slate-700">Acknowledged</span>
                <span className="text-slate-500"> by {fu.acknowledgedByName ?? 'someone'} · {fmtDT(fu.acknowledgedAt)}</span>
                {fu.ackNote && <p className="text-slate-600 whitespace-pre-wrap">{fu.ackNote}</p>}
              </div>
            </div>
          )}
          {fu.resolvedAt && (
            <div className="flex items-start gap-2 text-[11px]">
              <CheckCheck className="w-3.5 h-3.5 text-emerald-600 mt-0.5 flex-shrink-0" />
              <div>
                <span className="font-bold text-slate-700">Resolved</span>
                <span className="text-slate-500"> by {fu.resolvedByName ?? 'someone'} · {fmtDT(fu.resolvedAt)}</span>
                {fu.resolutionNote && <p className="text-slate-700 whitespace-pre-wrap">{fu.resolutionNote}</p>}
              </div>
            </div>
          )}
        </div>
      )}

      {!canFollow ? (
        <p className="text-[11px] text-amber-700">Acknowledge / resolve is not switched on for this database yet (prisma/sql/apply-te-call-followups.sh).</p>
      ) : fs === 'resolved' ? (
        <button disabled={!!busy} onClick={() => run('reopen')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
          {busy === 'reopen' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />} Reopen
        </button>
      ) : (
        <>
          <textarea
            autoFocus={autoFocus}
            value={note}
            onChange={e => setNote(e.target.value)}
            rows={2}
            placeholder={fs === 'open' ? 'Note (optional to acknowledge, required to resolve) — e.g. called the guest, driver replaced…' : 'How was it resolved? e.g. spoke to the guest, hotel moved them to a new room…'}
            className="form-input w-full text-xs resize-y min-h-[56px] bg-white"
          />
          <div className="flex items-center gap-2 flex-wrap">
            {fs === 'open' && (
              <button disabled={!!busy} onClick={() => run('ack')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 disabled:opacity-50">
                {busy === 'ack' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />} Acknowledge
              </button>
            )}
            <button disabled={!!busy || !note.trim()} onClick={() => run('resolve')}
              title={note.trim() ? '' : 'Write what was done first'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50">
              {busy === 'resolve' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCheck className="w-3.5 h-3.5" />} Mark resolved
            </button>
          </div>
        </>
      )}
    </div>
  )
}
