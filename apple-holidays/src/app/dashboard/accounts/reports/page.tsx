'use client'

/**
 * Operations day board.
 *
 * Answers one question for a chosen date: **who is on the ground, and is each
 * tour actually ready?** Ready means four things, in the order ops chases them —
 * reconfirmation (client confirm or a pre-tour call), driver allocation, tickets
 * issued, and QC1 / QC2 signed off.
 *
 * There is deliberately no money on this page. Quotes, costs, profit and
 * balances live on the P&L and Profit pages; showing them here would put
 * commercial figures on a screen that is open on the ops floor all day.
 *
 * All three tabs (on ground / arrivals / departures) are slices of one fetch —
 * arrivals and departures are subsets of the on-ground set for that date — so
 * switching tabs is instant and the counts can never disagree.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import {
  Loader2, Download, Search, RefreshCw, CalendarDays, ChevronLeft, ChevronRight,
  PlaneLanding, PlaneTakeoff, Users, ChevronDown, MapPin, CircleAlert,
  Sparkles, Info, Maximize2, Hotel, Plane, XCircle, Ban, Clock, ExternalLink,
  Briefcase, ShoppingBag, FlaskConical, Eye, EyeOff, Globe, BarChart3, PenLine,
} from 'lucide-react'
import { ColumnStatsPopover, STAT_COLUMNS, type StatColumn } from './column-stats'
import { toast } from 'sonner'
import { useCountryFilter } from '@/hooks/use-country-filter'
import Header from '@/components/layout/header'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import { cn, formatDate, formatCurrency } from '@/lib/utils'
import type { OpsDayBoard, OpsDayRow } from '@/lib/reports/ops-day-data'
import type { ReadinessState } from '@/lib/booking-readiness'
import {
  CountUp, ProgressRing, SegmentBar, StateLegend, StatePill, STATE_STYLE,
  FOCUS_META, ReconfirmFacetBar, reconfirmState, reconfirmCountState, reconfirmReasonOnly, reconfirmText, reconfirmDetail,
  callState, callText, callDetail, qcTick, stateForFocus,
  type FocusKey,
} from './ops-board-parts'
import {
  APPROVAL_LABEL, countFacets, matchesFacets, type ReconfirmFacet,
} from '@/lib/reports/reconfirm-filters'
import { RECONFIRM_DUE_DAYS } from '@/lib/reconfirm-delay-shared'
import { deskDetailText } from '@/lib/reconfirmation/desk-done-shared'
import { bookingSourceOf, type BookingSource } from '@/lib/booking-source'
import { BookingOriginBadge, useBookingOrigins } from '@/components/bookings/booking-sales-source'
import OpsDrilldown from './ops-drilldown'
import { BulkCallRequestBar } from './bulk-call-requests'
import { BoardSettingsButton } from './board-settings'
import {
  TicketSentCell, DriverBriefCell, CallsCell, GuestCommsStrip, GuestCommsPanel,
  useNow, useTicketSendsConfig,
} from './guest-comms-cells'

// ─── Local helpers ────────────────────────────────────────────────────────────

type Segment = 'ONGROUND' | 'ARRIVALS' | 'DEPARTURES'

const SEGMENTS: { key: Segment; label: string; icon: typeof Users }[] = [
  { key: 'ONGROUND',   label: 'On Ground',  icon: Users },
  { key: 'ARRIVALS',   label: 'Arrivals',   icon: PlaneLanding },
  { key: 'DEPARTURES', label: 'Departures', icon: PlaneTakeoff },
]

/** `yyyy-mm-dd` today, in the browser's own timezone — good enough for a default. */
function todayLocal(): string {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function shift(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

function weekdayShort(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' })
    .format(new Date(Date.UTC(y, m - 1, d)))
}

function dayOfMonth(date: string): string {
  return date.slice(8, 10)
}

/** Inclusive whole days between two `yyyy-mm-dd` dates. */
function daySpan(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (isNaN(a) || isNaN(b)) return 1
  return Math.round((b - a) / 86_400_000) + 1
}

/** Last day of the month `date` falls in. */
function endOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`
}

/** Mirrors MAX_WINDOW_DAYS in ops-day-data — the server clamps past this. */
const MAX_RANGE_DAYS = 92

/**
 * Range shortcuts. The D-n presets are the look-ahead windows ops chases files
 * by: tomorrow through day n, *excluding today* — today's files are already on
 * the ground and live on the Today view. On the 22nd, D-7 is the 23rd–29th and
 * D-10 is the 23rd–2nd.
 */
const RANGE_PRESETS: {
  label: string
  hint: string
  build: (today: string) => [string, string]
  /** Show the resolved dates under the label — only where they are not obvious. */
  showDates?: boolean
}[] = [
  { label: 'Today',        hint: 'Files on the ground today', build: t => [t, t] },
  { label: 'D-7',          hint: 'Tomorrow to 7 days out — today excluded', build: t => [shift(t, 1), shift(t, 7)], showDates: true },
  { label: 'D-10',         hint: 'Tomorrow to 10 days out — today excluded', build: t => [shift(t, 1), shift(t, 10)], showDates: true },
  { label: 'This month',   hint: 'The whole calendar month', build: t => [startOfMonth(t), endOfMonth(t)] },
  { label: 'Next 30 days', hint: 'Today and the 29 days after', build: t => [t, shift(t, 29)] },
]

/** "23–29 Sep" / "23 Sep–2 Oct" — a preset's window, short enough for a chip. */
function shortSpan(from: string, to: string): string {
  const fmt = (d: string, month: boolean) => {
    const [y, m, day] = d.split('-').map(Number)
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', ...(month ? { month: 'short' } : {}) })
      .format(new Date(Date.UTC(y, m - 1, day)))
  }
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${fmt(from, false)}–${fmt(to, true)}`
    : `${fmt(from, true)}–${fmt(to, true)}`
}

/** Sales channel filter — B2C is the Aahaas storefront, everything else is agent (B2B) work. */
type ChannelFilter = 'ALL' | BookingSource

/**
 * How loud a waiting cancellation request is allowed to be.
 *
 * A request raised this morning is routine; one that has sat unanswered for
 * three days is holding ops hostage — drivers are being allocated and tickets
 * issued against a file that may be dead — so it escalates from amber to red
 * rather than sitting at one flat colour nobody re-reads.
 */
function waitTone(days: number | null): { ring: string; chip: string; text: string } {
  if (days != null && days >= 3) {
    return { ring: 'border-rose-300', chip: 'bg-rose-100 text-rose-800 border-rose-300', text: 'text-rose-700' }
  }
  if (days != null && days >= 1) {
    return { ring: 'border-orange-300', chip: 'bg-orange-100 text-orange-800 border-orange-300', text: 'text-orange-700' }
  }
  return { ring: 'border-amber-300', chip: 'bg-amber-100 text-amber-800 border-amber-300', text: 'text-amber-700' }
}

/** "today", "1 day", "4 days" — the age of a pending request, in words. */
function waitLabel(days: number | null): string {
  if (days == null) return 'waiting'
  if (days === 0) return 'raised today'
  return `waiting ${days} day${days === 1 ? '' : 's'}`
}

/** Row filters applied client-side, on top of what the server already scoped. */
type CheckFilter = 'ALL' | 'reconfirm' | 'calls' | 'driver' | 'tickets' | 'qc' | 'agenda'

const CHECK_FILTERS: { key: CheckFilter; label: string }[] = [
  { key: 'ALL',       label: 'Any check' },
  { key: 'reconfirm', label: 'Reconfirm outstanding' },
  { key: 'calls',     label: 'Call request outstanding' },
  { key: 'driver',    label: 'Driver / Vendor outstanding' },
  { key: 'tickets',   label: 'Tickets outstanding' },
  { key: 'qc',        label: 'QC outstanding' },
  { key: 'agenda',    label: 'Agenda confirm pending' },
]

// ─── Page ─────────────────────────────────────────────────────────────────────

/**
 * A boolean the desk sets once and expects to stay set — the include switches.
 * Kept per browser; storage can be missing (private window) and that is fine,
 * the board just opens on the default.
 */
function usePersistedFlag(key: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(fallback)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw === '1' || raw === '0') setValue(raw === '1')
    } catch { /* storage blocked — keep the default */ }
  }, [key])
  const set = useCallback((v: boolean) => {
    setValue(v)
    try { localStorage.setItem(key, v ? '1' : '0') } catch { /* ignore */ }
  }, [key])
  return [value, set]
}

/**
 * One include switch: the label says what it counts, the knob says whether it
 * does, and when it is off a badge says how much it is keeping off the board —
 * so a hidden file is never silently missing.
 */
function IncludeSwitch({
  on, onChange, icon: Icon, label, hint, hiddenCount, tone, reduce,
}: {
  on: boolean
  onChange: (v: boolean) => void
  icon: typeof Users
  label: string
  hint: string
  hiddenCount: number
  tone: { track: string; icon: string }
  reduce: boolean | null
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      title={`${on ? 'Included' : 'Left out'} — ${hint}. Click to ${on ? 'leave them out' : 'include them'}.`}
      className={cn(
        'group inline-flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-full border text-[11px] font-semibold transition-colors',
        on ? 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
          : 'bg-slate-50 border-dashed border-slate-300 text-slate-500 hover:bg-slate-100',
      )}
    >
      <Icon className={cn('w-3.5 h-3.5 transition-colors', on ? tone.icon : 'text-slate-400')} />
      <span className={cn(!on && 'line-through decoration-slate-400/70')}>{label}</span>
      <AnimatePresence initial={false}>
        {!on && hiddenCount > 0 && (
          <motion.span
            initial={reduce ? false : { opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? undefined : { opacity: 0, scale: 0.6 }}
            className="inline-flex items-center gap-0.5 px-1.5 rounded-full bg-slate-800 text-white text-[10px] tabular-nums"
          >
            <EyeOff className="w-2.5 h-2.5" />{hiddenCount}
          </motion.span>
        )}
      </AnimatePresence>
      <span
        className={cn(
          'relative inline-flex h-4 w-7 flex-shrink-0 items-center rounded-full transition-colors',
          on ? tone.track : 'bg-slate-300',
        )}
      >
        <motion.span
          layout
          transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 700, damping: 35 }}
          className={cn('h-3 w-3 rounded-full bg-white shadow-sm', on ? 'ml-3.5' : 'ml-0.5')}
        />
      </span>
    </button>
  )
}

/** The board's own country buttons — short codes, the way the desks say them. */
const BOARD_COUNTRIES: { value: string; label: string; title: string }[] = [
  { value: 'ALL',       label: 'All', title: 'Every country (follows the sidebar country)' },
  { value: 'VIETNAM',   label: 'VN',  title: 'Vietnam' },
  { value: 'SINGAPORE', label: 'SG',  title: 'Singapore' },
  { value: 'MALAYSIA',  label: 'MY',  title: 'Malaysia' },
  { value: 'SRILANKA',  label: 'SL',  title: 'Sri Lanka' },
]
const BOARD_COUNTRY_KEY = 'ops-board:country'

/** Icon chip colour per readiness gauge — the card's identity, separate from its state colour. */
const GAUGE_ACCENT: Partial<Record<FocusKey, { chip: string }>> = {
  reconfirm: { chip: 'bg-sky-50 text-sky-600' },
  calls:     { chip: 'bg-emerald-50 text-emerald-600' },
  driver:    { chip: 'bg-amber-50 text-amber-600' },
  tickets:   { chip: 'bg-rose-50 text-rose-500' },
  qc1:       { chip: 'bg-indigo-50 text-indigo-600' },
  qc2:       { chip: 'bg-violet-50 text-violet-600' },
  agenda:    { chip: 'bg-teal-50 text-teal-600' },
}

// ─── Amended after agenda confirmation ────────────────────────────────────────
// The booking changed (Apple System amendment, store re-version, staff edit of
// dates / pax / flights / hotels, cancellation) after Travel Experience had
// confirmed and locked its agenda — `amendments[]` on the seal, see
// src/lib/agenda-amendment-alert.ts. "To review" = nobody has looked yet.

type AmendFilter = 'ALL' | 'ANY' | 'OPEN' | 'REVIEWED'
/** Which change: Apple System applied it automatically, or the locked agenda still owes the update. */
type AmendKind = 'ALL' | 'AUTO' | 'PENDING'
/** When it changed (Colombo day). */
type AmendWhen = 'ANY' | 'TODAY' | 'YESTERDAY' | '7D' | 'CUSTOM'
interface AmendOpts { kind: AmendKind; when: AmendWhen; from: string; to: string }
const AMEND_OPTS_NONE: AmendOpts = { kind: 'ALL', when: 'ANY', from: '', to: '' }

const AMEND_TZ = 'Asia/Colombo'
function colomboDay(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: AMEND_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

/** The day window of an "Updated" choice, inclusive; null = any time. */
function amendWindow(o: AmendOpts): [string, string] | null {
  if (o.when === 'TODAY') return [colomboDay(), colomboDay()]
  if (o.when === 'YESTERDAY') return [colomboDay(-1), colomboDay(-1)]
  if (o.when === '7D') return [colomboDay(-6), colomboDay()]
  if (o.when === 'CUSTOM') {
    const from = o.from || '0000-00-00'
    const to = o.to || '9999-99-99'
    return from <= to ? [from, to] : [to, from]
  }
  return null
}

function amendKindOf(r: OpsDayRow, kind: AmendKind): boolean {
  const a = r.amended
  if (!a) return false
  if (kind === 'AUTO') return !!a.autoAt || (a.events ?? []).some(e => e.kind === 'auto')
  if (kind === 'PENDING') return !!a.pending
  return true
}

function matchesAmend(r: OpsDayRow, f: AmendFilter, o: AmendOpts = AMEND_OPTS_NONE): boolean {
  if (f === 'ALL' && o.kind === 'ALL' && o.when === 'ANY') return true
  if (!r.amended) return false
  if (f === 'OPEN' && !(r.amended.open > 0)) return false
  if (f === 'REVIEWED' && r.amended.open !== 0) return false
  if (!amendKindOf(r, o.kind)) return false
  const win = amendWindow(o)
  if (win) {
    // Dated by the changes of the chosen kind; a row stored before the
    // events list existed falls back to its latest change.
    // "Pending" is a state, so any of its changes dates it; "Auto" only its own.
    const want = o.kind === 'AUTO' ? 'auto' : null
    const days = r.amended.events?.length
      ? r.amended.events.filter(e => (want ? e.kind === want : true)).map(e => e.day)
      : [r.amended.lastAt.slice(0, 10)]
    if (!days.some(d => d >= win[0] && d <= win[1])) return false
  }
  return true
}

function amendedDetail(r: OpsDayRow): string {
  const a = r.amended
  if (!a) return ''
  return [
    `Amended after the agenda was confirmed${a.confirmedBy ? ` by ${a.confirmedBy}` : ''}`,
    `${a.total} change${a.total === 1 ? '' : 's'}, latest ${formatDate(a.lastAt.slice(0, 10))} — ${a.lastSource}: ${a.lastSummary}${a.lastBy ? ` (by ${a.lastBy})` : ''}`,
    ...(a.fields.length ? [`Changed: ${a.fields.join(', ')}`] : []),
    ...(a.autoAt ? [`Apple System auto-updated ${formatDate(a.autoAt.slice(0, 10))}`] : []),
    ...(a.pending
      ? [a.asPendingAt
        ? `Update pending — Apple System has a newer version (found ${formatDate(a.asPendingAt.slice(0, 10))}), not applied while the agenda is locked`
        : 'Update pending — the locked agenda has not been updated yet']
      : []),
    a.open
      ? `${a.open} not reviewed — check the Movement Chart, then "Mark reviewed" or re-confirm the agenda`
      : a.unlocked && !a.reviewedBy
        ? 'Agenda unlocked since — TE is re-editing it'
        : `Reviewed${a.reviewedBy ? ` by ${a.reviewedBy}` : ''}${a.reviewedAt ? ` on ${formatDate(a.reviewedAt.slice(0, 10))}` : ''}`,
  ].join(' · ')
}

/** "✎ Amended N" — click for every amended file, then narrow to To review / Reviewed. */
function AmendFilterControl({
  value, counts, onChange, opts, onOpts,
}: {
  value: AmendFilter
  counts: { ANY: number; OPEN: number; REVIEWED: number; AUTO: number; PENDING: number }
  onChange: (v: AmendFilter) => void
  opts: AmendOpts
  onOpts: (o: AmendOpts) => void
}) {
  const on = value !== 'ALL' || opts.kind !== 'ALL' || opts.when !== 'ANY'
  const kinds: { key: AmendKind; label: string; n: number; tone: string; title: string }[] = [
    { key: 'AUTO', label: 'Auto-updated', n: counts.AUTO, tone: 'bg-sky-600 text-white',
      title: 'Apple System changed the booking automatically after the agenda was locked' },
    { key: 'PENDING', label: 'Update pending', n: counts.PENDING, tone: 'bg-rose-600 text-white',
      title: 'Agenda still locked and not updated: Apple System has a newer version not applied yet, or a change nobody has dealt with' },
  ]
  const sub: { key: AmendFilter; label: string; n: number; tone: string }[] = [
    { key: 'OPEN', label: 'To review', n: counts.OPEN, tone: 'bg-amber-600 text-white' },
    { key: 'REVIEWED', label: 'Reviewed / unlocked', n: counts.REVIEWED, tone: 'bg-slate-700 text-white' },
  ]
  return (
    <div
      className={cn(
        'inline-flex items-center rounded-lg border text-xs transition-colors',
        on ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white',
      )}
    >
      <button
        type="button"
        onClick={() => { if (on) { onChange('ALL'); onOpts(AMEND_OPTS_NONE) } else onChange('ANY') }}
        disabled={!on && counts.ANY === 0}
        title={counts.ANY
          ? 'Bookings that changed after Travel Experience confirmed (locked) the agenda — click to show only these'
          : 'No booking in view changed after its agenda was confirmed'}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold disabled:opacity-40',
          on ? 'text-amber-900' : 'text-slate-600 hover:text-slate-900',
        )}
      >
        <PenLine className={cn('w-3.5 h-3.5', counts.OPEN > 0 ? 'text-amber-600' : 'text-slate-400')} />
        Amended
        <span className={cn('tabular-nums rounded px-1 text-[10px]', counts.OPEN > 0 ? 'bg-amber-100 text-amber-800' : 'text-slate-400')}>
          {counts.ANY}
        </span>
      </button>
      {on && (
        <span className="flex items-center gap-0.5 pr-1">
          {sub.map(o => (
            <button
              key={o.key}
              type="button"
              onClick={() => onChange(value === o.key ? 'ANY' : o.key)}
              className={cn(
                'rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors',
                value === o.key ? o.tone : 'text-slate-600 hover:bg-white',
              )}
            >
              {o.label} <span className="tabular-nums opacity-80">{o.n}</span>
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-amber-200" aria-hidden />
          {kinds.map(k => (
            <button
              key={k.key}
              type="button"
              title={k.title}
              onClick={() => onOpts({ ...opts, kind: opts.kind === k.key ? 'ALL' : k.key })}
              className={cn(
                'rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors',
                opts.kind === k.key ? k.tone : 'text-slate-600 hover:bg-white',
              )}
            >
              {k.label} <span className="tabular-nums opacity-80">{k.n}</span>
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-amber-200" aria-hidden />
          <select
            aria-label="Updated on"
            title="When the booking changed after the agenda was confirmed (Colombo time)"
            value={opts.when}
            onChange={e => onOpts({ ...opts, when: e.target.value as AmendWhen })}
            className="rounded-md border border-amber-200 bg-white px-1 py-0.5 text-[10.5px] font-semibold text-slate-700"
          >
            <option value="ANY">Updated: any time</option>
            <option value="TODAY">Updated today</option>
            <option value="YESTERDAY">Updated yesterday</option>
            <option value="7D">Updated last 7 days</option>
            <option value="CUSTOM">Updated between…</option>
          </select>
          {opts.when === 'CUSTOM' && (
            <span className="flex items-center gap-0.5">
              <input
                type="date"
                aria-label="Updated from"
                value={opts.from}
                onChange={e => onOpts({ ...opts, from: e.target.value })}
                className="rounded-md border border-amber-200 bg-white px-1 py-0.5 text-[10.5px]"
              />
              <span className="text-[10px] text-slate-500">–</span>
              <input
                type="date"
                aria-label="Updated to"
                value={opts.to}
                onChange={e => onOpts({ ...opts, to: e.target.value })}
                className="rounded-md border border-amber-200 bg-white px-1 py-0.5 text-[10.5px]"
              />
            </span>
          )}
        </span>
      )}
    </div>
  )
}

export default function OperationsBoardPage() {
  const { countryFilter: sidebarCountry, canFilter: canPickCountry } = useCountryFilter()
  // Board-only country pick, remembered per browser. "All" defers to the
  // sidebar; a country-locked user gets no buttons and the server keeps them
  // to their own scope regardless.
  const [boardCountry, setBoardCountryState] = useState('ALL')
  useEffect(() => {
    try {
      const raw = localStorage.getItem(BOARD_COUNTRY_KEY)
      if (raw && BOARD_COUNTRIES.some(c => c.value === raw)) setBoardCountryState(raw)
    } catch { /* storage blocked — keep All */ }
  }, [])
  const setBoardCountry = useCallback((v: string) => {
    setBoardCountryState(v)
    try { localStorage.setItem(BOARD_COUNTRY_KEY, v) } catch { /* ignore */ }
  }, [])
  const countryFilter = canPickCountry && boardCountry !== 'ALL' ? boardCountry : sidebarCountry
  const reduce = useReducedMotion()

  const [date, setDate] = useState(todayLocal())
  /** Range mode keeps its own pair so switching modes does not lose either one. */
  const [mode, setMode] = useState<'DAY' | 'RANGE'>('DAY')
  // Range mode opens on D-7 — the window the desk chases reconfirmations in.
  const [rangeFrom, setRangeFrom] = useState(() => shift(todayLocal(), 1))
  const [rangeTo, setRangeTo] = useState(() => shift(todayLocal(), 7))
  const [search, setSearch] = useState('')
  const [board, setBoard] = useState<OpsDayBoard | null>(null)
  // Guest comms: a 30-second clock for the countdowns, and the daily ticket send settings.
  const nowTick = useNow()
  const [sendsCfg, setSendsCfg] = useTicketSendsConfig()
  const [loading, setLoading] = useState(true)
  /** The Refresh button's own spinner (a silent reload keeps the table on screen). */
  const [refreshing, setRefreshing] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  /** Only the newest request may write the board: a slow older reply must not overwrite it. */
  const loadSeq = useRef(0)
  const [segment, setSegment] = useState<Segment>('ARRIVALS')
  const [onlyOutstanding, setOnlyOutstanding] = useState(false)
  const [checkFilter, setCheckFilter] = useState<CheckFilter>('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  /** Reconfirmation chips: OR inside a group, AND across groups. */
  const [facets, setFacets] = useState<Set<ReconfirmFacet>>(new Set())
  const [countryRowFilter, setCountryRowFilter] = useState('ALL')
  const [channel, setChannel] = useState<ChannelFilter>('ALL')
  /** Board-wide include switches — applied server-side, so every count honours them. */
  const [includeCancelled, setIncludeCancelled] = usePersistedFlag('ops-board:include-cancelled', true)
  const [includeTest, setIncludeTest] = usePersistedFlag('ops-board:include-test', true)
  /** Narrow the whole board to files whose cancellation accounts has not decided. */
  const [cancelOnly, setCancelOnly] = useState(false)
  // Amended after the agenda was confirmed: any / still to review / reviewed.
  const [amendFilter, setAmendFilter] = useState<AmendFilter>('ALL')
  const [amendOpts, setAmendOpts] = useState<AmendOpts>(AMEND_OPTS_NONE)
  const [expanded, setExpanded] = useState<string | null>(null)
  /** Which card the drill-down is open on; null when it is closed. */
  const [focus, setFocus] = useState<FocusKey | null>(null)
  /** Column-title count pop-up: which column, and where its title sits. */
  const [colStats, setColStats] = useState<{ column: StatColumn; rect: DOMRect } | null>(null)
  const closeColStats = useCallback(() => setColStats(null), [])

  // The window actually queried. A reversed range is swapped here so the inputs
  // stay forgiving; the server swaps too, but the labels below need it as well.
  const [from, to] = mode === 'DAY'
    ? [date, date]
    : rangeFrom <= rangeTo ? [rangeFrom, rangeTo] : [rangeTo, rangeFrom]

  const load = useCallback(async (opts: { silent?: boolean; manual?: boolean } = {}) => {
    const seq = ++loadSeq.current
    if (!opts.silent) setLoading(true)
    if (opts.manual) setRefreshing(true)
    try {
      const params = new URLSearchParams({ from, to })
      if (search.trim()) params.set('search', search.trim())
      if (countryFilter && countryFilter !== 'ALL') params.set('country', countryFilter)
      if (!includeCancelled) params.set('cancelled', 'exclude')
      if (!includeTest) params.set('test', 'exclude')

      const res = await fetch(`/api/accounts/report/ops?${params}`, { cache: 'no-store' })
      const json = await res.json()
      if (seq !== loadSeq.current) return   // a newer request is on its way
      if (json.success) {
        setBoard(json.data as OpsDayBoard)
        setUpdatedAt(Date.now())
        if (opts.manual) toast.success('Board refreshed')
      } else toast.error(json.error ?? 'Failed to load the board')
    } catch {
      if (seq === loadSeq.current) toast.error('Failed to load the board')
    } finally {
      if (seq === loadSeq.current) setLoading(false)
      if (opts.manual) setRefreshing(false)
    }
  }, [from, to, search, countryFilter, includeCancelled, includeTest])

  // Date and country reload immediately; the search box is debounced so typing a
  // booking ref does not fire a query per keystroke.
  useEffect(() => {
    const t = setTimeout(() => { load() }, search ? 350 : 0)
    return () => clearTimeout(t)
  }, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setExpanded(null) }, [segment, from, to])

  /** Status and country choices come from the loaded window, so the dropdowns
   *  only ever offer values that can actually match something. */
  const statusOptions = useMemo(() => {
    const set = new Map<string, string>()
    for (const r of board?.rows ?? []) set.set(r.status, r.statusLabel)
    return Array.from(set, ([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [board])

  const countryOptions = useMemo(
    () => (board?.summary.byCountry ?? []).map(c => ({ value: c.country, label: c.label })),
    [board],
  )

  // A dropped option (window changed, value no longer present) falls back to All
  // rather than silently filtering the list down to nothing.
  useEffect(() => {
    if (statusFilter !== 'ALL' && !statusOptions.some(o => o.value === statusFilter)) {
      setStatusFilter('ALL')
    }
  }, [statusOptions, statusFilter])

  useEffect(() => {
    if (countryRowFilter !== 'ALL' && !countryOptions.some(o => o.value === countryRowFilter)) {
      setCountryRowFilter('ALL')
    }
  }, [countryOptions, countryRowFilter])

  const outstandingCheck = useCallback((r: OpsDayRow): boolean => {
    switch (checkFilter) {
      // NA = hotel/flight only, cancelled or cancellation pending: nothing to reconfirm (QA #8).
      // Arrivals only — the same rows the Reconfirmation gauge counts.
      case 'reconfirm': return r.isArrival && reconfirmState(r) !== 'DONE' && reconfirmState(r) !== 'NA'
      case 'calls':     return callState(r) !== 'DONE' && callState(r) !== 'NA'
      case 'driver':    return r.driver.state !== 'DONE' && r.driver.state !== 'NA'
      case 'tickets':   return r.tickets.state !== 'DONE' && r.tickets.state !== 'NA'
      case 'qc':        return r.qc.state !== 'DONE' && r.qc.state !== 'NA'
      case 'agenda':    return r.agendaConfirm.state === 'PENDING'
      default:          return true
    }
  }, [checkFilter])

  /**
   * Everything the board shows *except* the reconfirmation chips. The chip
   * counts read from here, so narrowing to "not confirmed" leaves the other
   * chips still describing the whole day rather than collapsing to themselves.
   */
  const passesBoardFilters = useCallback((r: OpsDayRow): boolean => {
    if (segment === 'ARRIVALS' && !r.isArrival) return false
    if (segment === 'DEPARTURES' && !r.isDeparture) return false
    if (onlyOutstanding && r.ready) return false
    if (cancelOnly && !r.cancelPending) return false
    if (!matchesAmend(r, amendFilter, amendOpts)) return false
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false
    if (countryRowFilter !== 'ALL' && r.country !== countryRowFilter) return false
    if (channel !== 'ALL' && bookingSourceOf(r.agent) !== channel) return false
    return outstandingCheck(r)
  }, [segment, onlyOutstanding, cancelOnly, amendFilter, amendOpts, statusFilter, countryRowFilter, channel, outstandingCheck])

  const preFacet = useMemo(() => (board?.rows ?? []).filter(passesBoardFilters), [board, passesBoardFilters])

  /** How each booking was created (New AI System, TravelQuoteGPT, Website …), as on All Bookings. */
  const boardRefs = useMemo(() => (board?.rows ?? []).map(r => r.bookingRef), [board])
  const { origins, loading: originsLoading } = useBookingOrigins(boardRefs)

  /** Amended-after-confirmation counts for the filter, over the current tab. */
  const amendCounts = useMemo(() => {
    const c = { ANY: 0, OPEN: 0, REVIEWED: 0, AUTO: 0, PENDING: 0 }
    for (const r of board?.rows ?? []) {
      if (segment === 'ARRIVALS' && !r.isArrival) continue
      if (segment === 'DEPARTURES' && !r.isDeparture) continue
      if (!r.amended) continue
      c.ANY++
      if (r.amended.open > 0) c.OPEN++; else c.REVIEWED++
      // Kind counts follow the chosen "Updated" window, so each chip says
      // what clicking it would show.
      const dated = { ...amendOpts, kind: 'ALL' as AmendKind }
      if (matchesAmend(r, 'ANY', { ...dated, kind: 'AUTO' })) c.AUTO++
      if (matchesAmend(r, 'ANY', { ...dated, kind: 'PENDING' })) c.PENDING++
    }
    return c
  }, [board, segment, amendOpts])

  /** Per-channel counts for the toggle, over the current tab only — so the
   *  numbers match what clicking each option would actually show. */
  const channelCounts = useMemo(() => {
    const c = { ALL: 0, B2B: 0, B2C: 0 }
    for (const r of board?.rows ?? []) {
      if (segment === 'ARRIVALS' && !r.isArrival) continue
      if (segment === 'DEPARTURES' && !r.isDeparture) continue
      c.ALL++
      c[bookingSourceOf(r.agent)]++
    }
    return c
  }, [board, segment])

  const facetCounts = useMemo(() => countFacets(preFacet), [preFacet])

  const visible = useMemo(
    () => facets.size ? preFacet.filter(r => matchesFacets(facets, r)) : preFacet,
    [preFacet, facets],
  )

  /**
   * Exactly the rows the gauges count (board filters + reconfirmation chips),
   * handed to the drill-down so the expanded view and its tile agree (QA 18 Dec
   * 2026: Call Request tile 9 pending vs drill-down 144 — the drill-down ignored
   * the Arrivals tab the board opens on).
   */
  const drillFilter = useCallback(
    (r: OpsDayRow) => passesBoardFilters(r) && (!facets.size || matchesFacets(facets, r)),
    [passesBoardFilters, facets],
  )

  const filtersActive =
    onlyOutstanding || cancelOnly || amendFilter !== 'ALL' || amendOpts.kind !== 'ALL' || amendOpts.when !== 'ANY' || checkFilter !== 'ALL' || statusFilter !== 'ALL'
    || countryRowFilter !== 'ALL' || channel !== 'ALL' || search.trim().length > 0 || facets.size > 0

  function clearFilters() {
    setOnlyOutstanding(false)
    setCancelOnly(false)
    setAmendFilter('ALL')
    setAmendOpts(AMEND_OPTS_NONE)
    setCheckFilter('ALL')
    setStatusFilter('ALL')
    setCountryRowFilter('ALL')
    setChannel('ALL')
    setSearch('')
    setFacets(new Set())
  }

  function toggleFacet(key: ReconfirmFacet) {
    setFacets(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  /**
   * The visible rows minus the cancellations.
   *
   * Cancelled bookings are listed on the board — the desk asked to see that the
   * file it was working is dead rather than have it silently vanish — but there
   * is no work left on one, so they are excluded from every gauge, the ready
   * percentage and the D-10 chase. Counting them would make a day of
   * cancellations read as a day fully under control.
   */
  const liveVisible = useMemo(() => visible.filter(r => !r.cancelled), [visible])
  /** Rows the Agenda Confirm gauge counts: tours arriving inside the window. */
  const agendaRows = useMemo(() => liveVisible.filter(r => r.isArrival), [liveVisible])
  const cancelledCount = visible.length - liveVisible.length
  /** Of the pending reconfirmations: late, with nothing but a delay reason recorded. */
  const reasonOnlyCount = useMemo(() => agendaRows.filter(reconfirmReasonOnly).length, [agendaRows])
  /** Dates, country and time of the two arrival gauges, worded like the daily mail's tiles. */
  const countScopeText = [
    `Arrivals ${from === to ? formatDate(from) : `${formatDate(from)} → ${formatDate(to)}`}`,
    countryFilter && countryFilter !== 'ALL'
      ? BOARD_COUNTRIES.find(x => x.value === countryFilter)?.title ?? countryFilter.replace(/_/g, ' ')
      : 'All countries',
    updatedAt ? `as of ${new Date(updatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : null,
  ].filter(Boolean).join(' · ')

  /**
   * Files whose cancellation the accounts team has not answered yet.
   *
   * Read from the whole loaded window rather than the filtered list on purpose:
   * this is an alert, and an alert that disappears because somebody switched to
   * the Arrivals tab is an alert nobody can rely on. The board still runs its
   * own filters underneath — the panel is what makes sure the request is seen at
   * all. Oldest request first: the one that has waited longest is the one
   * blocking the most work.
   */
  const cancelQueue = useMemo(() => (board?.rows ?? [])
    .filter(r => r.cancelPending)
    .sort((a, b) =>
      (b.cancellation?.waitingDays ?? 0) - (a.cancellation?.waitingDays ?? 0)
      || a.arrivalDate.localeCompare(b.arrivalDate)),
    [board])

  const cancelQueuePax = cancelQueue.reduce((s, r) => s + r.pax, 0)
  const cancelQueueFee = cancelQueue.reduce((s, r) => s + (r.cancellation?.feeTotal ?? 0), 0)
  /** The oldest wait in the queue — what the headline chip escalates on. */
  const cancelQueueOldest = cancelQueue.reduce<number | null>(
    (m, r) => {
      const d = r.cancellation?.waitingDays
      return d == null ? m : m == null ? d : Math.max(m, d)
    }, null)

  /**
   * Jump the board to the approval queue. Clearing the other filters first is
   * deliberate: "show me these five files" must show five files, not five minus
   * whatever an Outstanding-only tick left behind.
   */
  function focusCancelQueue() {
    if (cancelOnly) { setCancelOnly(false); return }
    setOnlyOutstanding(false)
    setCheckFilter('ALL')
    setStatusFilter('ALL')
    setFacets(new Set())
    setSegment('ONGROUND')
    setCancelOnly(true)
  }

  // ── The four gauges ────────────────────────────────────────────────────────
  // Computed over the *visible* rows so the rings describe exactly the list
  // underneath them; switching to Arrivals re-scopes the whole board.
  const gauges = useMemo(() => {
    const tally = (pick: (r: OpsDayRow) => ReadinessState, over: OpsDayRow[] = liveVisible, strict = false) => {
      const counts: Record<ReadinessState, number> = { DONE: 0, PARTIAL: 0, PENDING: 0, NA: 0 }
      for (const r of over) counts[pick(r)] += 1
      // N/A rows are excluded from the denominator: a tour with no tickets to
      // buy should not drag the "tickets issued" gauge down.
      const scope = counts.DONE + counts.PARTIAL + counts.PENDING
      // A partially-covered file counts as *done* on these gauges.
      //
      // The desk reads a card to answer one question: how much of today still
      // needs somebody to act? A file where the guest has been reconfirmed by
      // one of the two accepted routes, or where some transfers already have a
      // driver, is not work waiting to start — it is work in hand. Scoring it as
      // half a file (the old `PARTIAL * 0.5`) put the ring between the two
      // readings and matched neither, and showing only `DONE` in the numerator
      // made a day that was 99/109 handled look like 18/109.
      //
      // So `covered` is the numerator and `PENDING` is the outstanding work. The
      // amber band keeps its own figure in the legend, under the label "Done" —
      // still visible as a distinct number, but on the finished side of the
      // line. Row chips and the drill-down still say "Partial", because there
      // the distinction between the two is the entire point of the view.
      //
      // Reconfirmation is the exception (`strict`): one signal is not a
      // reconfirmed guest, and a delay reason alone is not even that. The ring
      // read 99/115 on 31 Dec 2026 with 30 guests reconfirmed.
      const covered = strict ? counts.DONE : counts.DONE + counts.PARTIAL
      const pct = scope > 0 ? (covered / scope) * 100 : 0
      const state: ReadinessState = scope === 0 ? 'NA'
        : covered === scope ? 'DONE'
          : counts.DONE + counts.PARTIAL > 0 ? 'PARTIAL' : 'PENDING'
      return { counts, scope, covered, pct, state }
    }

    // Labels and icons come from FOCUS_META so the card and the drill-down it
    // opens are guaranteed to describe the same thing.
    return ([
      ['reconfirm', reconfirmCountState],
      ['calls', callState],
      ['driver', (r: OpsDayRow) => r.driver.state],
      ['tickets', (r: OpsDayRow) => r.tickets.state],
      // QC as two gauges, one per round: a day where 30 files cleared QC1 and
      // none QC2 read "0/41" on a single both-rounds gauge.
      ['qc1', (r: OpsDayRow) => stateForFocus('qc1', r)],
      ['qc2', (r: OpsDayRow) => stateForFocus('qc2', r)],
      // TE "slide to confirm" on the Movement Chart.
      ['agenda', (r: OpsDayRow) => r.agendaConfirm.state],
    ] as [FocusKey, (r: OpsDayRow) => ReadinessState][])
      // Agenda confirmation is counted over the tours *starting* in the window,
      // not every tour on the ground: that is how the Agenda Confirmation desk
      // and the daily report's "Agenda confirms" tile count it, so the D-7
      // preset here reads the same X / Y as both.
      .map(([key, pick]) => ({ key, ...FOCUS_META[key], ...tally(pick, key === 'agenda' || key === 'reconfirm' ? agendaRows : liveVisible, key === 'reconfirm') }))
  }, [liveVisible, agendaRows])

  /**
   * The QC hand-off between the two gauges: of the files QC applies to, how
   * many have not started, are between rounds, or are fully signed off.
   */
  const qcFlow = useMemo(() => {
    const scoped = liveVisible.filter(r => r.qc.state !== 'NA')
    // Per round, the same ticks the table shows (Trip Journey verdict).
    const q1 = (r: OpsDayRow) => qcTick(r, 1) === 'DONE'
    const q2 = (r: OpsDayRow) => qcTick(r, 2) === 'DONE'
    const none   = scoped.filter(r => !q1(r)).length
    const mid    = scoped.filter(r => q1(r) && !q2(r)).length
    const both   = scoped.filter(r => q1(r) && q2(r)).length
    return { none, mid, both, total: scoped.length }
  }, [liveVisible])

  /**
   * Agenda confirmation, broken down for its gauge: why the pending ones are
   * pending, and how many TE confirmed today (browser-local date).
   */
  const agendaFlow = useMemo(() => {
    const today = new Date().toLocaleDateString('en-CA')
    const n = (reason: OpsDayRow['agendaConfirm']['reason']) => agendaRows.filter(r => r.agendaConfirm.reason === reason).length
    return {
      all: agendaRows.length,
      waiting: n('waiting'),
      released: n('released'),
      noAgenda: n('no_agenda'),
      confirmedToday: agendaRows.filter(r => r.agendaConfirm.state === 'DONE' && r.agendaConfirm.at
        && new Date(r.agendaConfirm.at).toLocaleDateString('en-CA') === today).length,
    }
  }, [agendaRows])

  const readyCount = liveVisible.filter(r => r.ready).length
  const readyPct = liveVisible.length ? Math.round((readyCount / liveVisible.length) * 100) : 0
  /** Accommodation-only files in view — ready by definition, not by work done. */
  const hotelOnlyCount = liveVisible.filter(r => r.hotelOnly && !r.flightOnly).length
  /** Air-tickets-only files in view: the manual Flight Only mark, plus B2C
   *  store orders that hold flight lines only (detected, `flightBooking`). */
  const flightOnlyCount = liveVisible.filter(r => r.flightOnly || r.flightBooking).length

  /**
   * The D-10 reconfirmation deadline across the visible rows.
   *
   * `unexplained` is the number that earns a place on the readiness strip:
   * a late file somebody has accounted for is a known problem, while a late
   * file nobody has written a word about is an unknown one, and the strip is
   * read to find out which kind of day it is.
   */
  const d10 = useMemo(() => ({
    breached: liveVisible.filter(r => r.reconfirmBreached).length,
    unexplained: liveVisible.filter(r => r.reconfirmBreached && !r.reconfirmDelay).length,
    stale: liveVisible.filter(r => r.reconfirmDelay?.stale).length,
  }), [liveVisible])

  // A week rail centred two days back, so yesterday's loose ends stay one click away.
  const railDays = useMemo(
    () => Array.from({ length: 9 }, (_, i) => shift(date, i - 4)),
    [date],
  )
  const today = todayLocal()
  const spanDays = daySpan(from, to)
  const overMax = spanDays > MAX_RANGE_DAYS

  /** Step the whole range by its own length, so paging never changes the span. */
  function shiftRange(dir: 1 | -1) {
    const step = spanDays * dir
    setRangeFrom(shift(from, step))
    setRangeTo(shift(to, step))
  }

  function applyPreset(build: (t: string) => [string, string]) {
    const [f, t] = build(today)
    setRangeFrom(f)
    setRangeTo(t)
  }

  function exportCSV() {
    if (!visible.length) { toast.error('Nothing to export'); return }
    const headers = [
      'Booking Ref', 'Booking Type', 'Channel', 'Booking Source', 'Test File', 'Lead Passenger', 'Agent', 'File Handler', 'Country', 'Destination',
      'Status', 'Arrival', 'Departure', 'Day', 'Pax',
      'On Board Date', 'Client Confirmed', 'Pre-Tour Call', 'Call Outcome', 'Reconfirmed By (Desk)', 'Desk Reconfirmed On',
      'Agenda Confirm', 'Agenda Confirmed By', 'Amended After Confirm', 'Amendment Detail',
      'WhatsApp Call Request', 'Request Sent', 'Accepted On', 'Call Scheduled', 'Call Schedule Status',
      'Driver / Vendor Allocation', 'Tickets',
      'Tickets Sent', 'Driver Details', 'Driver Details At', 'CS Call D1', 'CS Call D2', 'CS Call D3',
      'QC Stage', 'QC1', 'QC2', 'Outstanding',
      'Cancel Approval', 'Cancel Requested On', 'Cancel Requested By', 'Days Awaiting Approval',
      'Cancel Reason', 'Cancellation Fee',
      'D-10 Due', 'D-10 Status', 'Days Late', 'Delay Reason', 'Delay Detail', 'Reason Recorded By', 'Reason Recorded On',
    ]
    const lines = visible.map(r => [
      r.bookingRef,
      r.cancelled ? 'CANCELLED' : r.flightOnly || r.flightBooking ? 'Flight Only' : r.hotelOnly ? 'Hotel Only' : 'Full tour',
      bookingSourceOf(r.agent),
      origins[r.bookingRef]?.label ?? '',
      r.testFile ? `Yes — ${r.testFile.field}` : '',
      r.leadPassenger ?? '', r.agent ?? '', r.fileHandler ?? '',
      r.countryLabel, r.destination ?? '', r.statusLabel,
      r.arrivalDate, r.departureDate, `${r.dayNo}/${r.totalDays}`, r.pax,
      r.cancelled ? 'Cancelled' : r.isArrival ? 'Arriving' : r.isDeparture ? 'Departing' : r.flightOnly ? 'Flights only' : r.hotelOnly ? 'In hotel' : 'On tour',
      r.hotelOnly ? (r.flightOnly ? 'N/A — Flight Only' : 'N/A — Hotel Only') : r.clientConfirmed ? 'Yes' : 'No',
      r.preTourCall ? `Yes (${r.preTourCall.at})` : 'No',
      r.preTourCall?.outcome ?? '',
      r.deskReconfirm ? `${r.deskReconfirm.label}${r.deskReconfirm.reached.length ? ` — ${r.deskReconfirm.reached.join(' + ')}` : ''}` : r.deskProgress?.text ?? '',
      r.deskReconfirm?.at?.slice(0, 10) ?? '',
      r.agendaConfirm.state === 'DONE' ? 'Done' : r.agendaConfirm.state === 'NA' ? 'N/A' : 'Pending',
      r.agendaConfirm.state === 'DONE' ? `${r.agendaConfirm.by ?? ''}${r.agendaConfirm.at ? ` (${r.agendaConfirm.at.slice(0, 10)})` : ''}` : '',
      !r.amended ? '' : r.amended.open ? `Yes — ${r.amended.open} to review` : 'Yes — reviewed',
      r.amended ? amendedDetail(r) : '',
      APPROVAL_LABEL[r.call.approval],
      r.call.approvalRequestedAt?.slice(0, 10) ?? '',
      r.call.approvedAt?.slice(0, 10) ?? '',
      r.call.scheduledAt?.slice(0, 10) ?? '',
      r.call.scheduleStatus ?? '',
      r.driver.short, r.tickets.short,
      r.ticketSends.issued ? `${r.ticketSends.sent}/${r.ticketSends.issued}` : '',
      r.driverBrief.state === 'na' ? '' : r.driverBrief.state,
      r.driverBrief.at ? new Date(r.driverBrief.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '',
      ...[0, 1, 2].map(i => {
        const d = r.guestCalls.days[i]
        return !d || d.state === 'na' ? '' : d.state
      }),
      r.qc.short,
      qcTick(r, 1) === 'DONE' ? 'Pass' : 'Pending',
      qcTick(r, 2) === 'DONE' ? 'Pass' : 'Pending',
      r.outstanding.join('; ') || 'None',
      // Exported next to the checks on purpose: a spreadsheet can then answer
      // "what did we allocate against files that were being cancelled".
      r.cancelPending ? `REQUESTED TO CANCEL${r.cancellation?.requestedBy === 'AppleSystem' ? ' (AppleSystem)' : ''}` : r.cancelled ? 'Approved / cancelled' : '',
      r.cancellation?.requestedAt?.slice(0, 10) ?? '',
      r.cancellation?.requestedBy ?? '',
      r.cancelPending ? r.cancellation?.waitingDays ?? '' : '',
      r.cancellation?.reason ?? '',
      r.cancellation?.feeTotal ?? '',
      // The D-10 block is exported alongside the checks so a spreadsheet can be
      // pivoted by reason — "how many files did we lose to unpaid balances last
      // month" is a question the board itself cannot answer.
      r.reconfirmStanding.dueAt,
      r.reconfirmStanding.state,
      r.reconfirmBreached ? Math.abs(r.reconfirmStanding.daysToDue) : '',
      r.reconfirmBreached ? (r.reconfirmDelay?.reasonLabel ?? 'NO REASON RECORDED') : '',
      r.reconfirmDelay?.note ?? '',
      r.reconfirmDelay?.recordedBy ?? '',
      r.reconfirmDelay?.recordedAt?.slice(0, 10) ?? '',
    ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))

    const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `ops-board-${from}${from === to ? '' : `_to_${to}`}-${segment.toLowerCase()}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${visible.length} tours`)
  }

  const [exporting, setExporting] = useState(false)

  /** The styled multi-tab workbook — Overview, All Files, Action List and the rest. */
  async function exportExcel() {
    if (!board || !board.rows.length) { toast.error('Nothing to export'); return }
    setExporting(true)
    try {
      const filters = [
        SEGMENTS.find(x => x.key === segment)?.label ?? segment,
        countryFilter && countryFilter !== 'ALL'
          ? BOARD_COUNTRIES.find(x => x.value === countryFilter)?.title ?? countryFilter.replace(/_/g, ' ')
          : null,
        channel !== 'ALL' ? channel : null,
        checkFilter !== 'ALL' ? `${CHECK_FILTERS.find(x => x.key === checkFilter)?.label ?? checkFilter} check` : null,
        statusFilter !== 'ALL' ? statusOptions.find(x => x.value === statusFilter)?.label ?? statusFilter : null,
        countryRowFilter !== 'ALL' ? countryOptions.find(x => x.value === countryRowFilter)?.label ?? countryRowFilter : null,
        onlyOutstanding ? 'outstanding only' : null,
        cancelOnly ? 'awaiting cancellation' : null,
        facets.size ? `${facets.size} reconfirmation chip${facets.size === 1 ? '' : 's'}` : null,
        search.trim() ? `search “${search.trim()}”` : null,
      ].filter(Boolean).join(' · ')
      const { downloadOpsBoardWorkbook } = await import('@/lib/reports/ops-board-workbook')
      await downloadOpsBoardWorkbook(
        { board, view: visible, viewLabel: filters, today, origins },
        `ops-board-${from}${from === to ? '' : `_to_${to}`}.xlsx`,
      )
      toast.success(`Exported ${board.rows.length} files to Excel`)
    } catch (err) {
      console.error('[ops-board] excel export failed', err)
      toast.error('Excel export failed')
    } finally {
      setExporting(false)
    }
  }

  const fade = reduce
    ? {}
    : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 } }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white">
      <Header
        title="Operations Board"
        subtitle={board ? `${board.label}${board.isToday ? ' · today' : ''} · ${board.timezone}` : 'Loading…'}
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => { void load({ silent: true, manual: true }) }}
              className="btn btn-secondary btn-sm"
              disabled={loading || refreshing}
              title={updatedAt
                ? `Refresh · last updated ${new Date(updatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
                : 'Refresh'}
            >
              <RefreshCw className={cn('w-4 h-4', (loading || refreshing) && 'animate-spin')} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button onClick={exportCSV} className="btn btn-secondary btn-sm" title="Flat CSV of the rows on screen">
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">CSV</span>
            </button>
            <button onClick={exportExcel} className="btn btn-primary btn-sm" disabled={exporting || loading} title="Styled workbook: overview, all files, action list, reconfirmation, cancellations, breakdowns">
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              <span className="hidden sm:inline">Excel</span>
            </button>
            <BoardSettingsButton settings={board?.settings ?? null} onSaved={() => load({ silent: true })} />
          </div>
        }
      />

      <div className="p-4 sm:p-8 space-y-6">

        {/* ── Date rail / range picker ────────────────────────────────────── */}
        <Card className="overflow-hidden">
          <CardBody className="p-3 sm:p-4 space-y-3">

            {/* Day vs range. Both keep their own dates, so toggling back and
                forth never loses what was set on the other side. */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100">
                {([['DAY', 'Single day'], ['RANGE', 'Date range']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setMode(key)}
                    className={cn(
                      'relative px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors',
                      mode === key ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700',
                    )}
                  >
                    {mode === key && (
                      <motion.span
                        layoutId="date-mode-pill"
                        className="absolute inset-0 rounded-lg bg-white shadow-sm"
                        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
                      />
                    )}
                    <span className="relative">{label}</span>
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-500">
                {board?.label ?? `${formatDate(from)}${from === to ? '' : ` → ${formatDate(to)}`}`}
                {spanDays > 1 && (
                  <span className="ml-2 font-semibold text-slate-700">{spanDays} days</span>
                )}
              </span>
              {overMax && (
                <span className="text-[11px] font-semibold text-amber-700">
                  Capped at {MAX_RANGE_DAYS} days — showing {from} → {shift(from, MAX_RANGE_DAYS - 1)}
                </span>
              )}
              {board?.truncated && (
                <span className="text-[11px] font-semibold text-amber-700">
                  Row cap reached — narrow the window for a complete picture
                </span>
              )}
            </div>

            {mode === 'RANGE' ? (
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <button
                  onClick={() => shiftRange(-1)}
                  className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                  title={`Previous ${spanDays} days`}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                <div className="flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-slate-400" />
                  <input
                    type="date"
                    className="form-input py-1.5 text-xs w-36"
                    value={rangeFrom}
                    max={rangeTo}
                    onChange={e => e.target.value && setRangeFrom(e.target.value)}
                  />
                  <span className="text-slate-400 text-xs">→</span>
                  <input
                    type="date"
                    className="form-input py-1.5 text-xs w-36"
                    value={rangeTo}
                    min={rangeFrom}
                    onChange={e => e.target.value && setRangeTo(e.target.value)}
                  />
                </div>

                <button
                  onClick={() => shiftRange(1)}
                  className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                  title={`Next ${spanDays} days`}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>

                <div className="flex flex-wrap items-center gap-1.5 sm:pl-3 sm:border-l border-slate-200">
                  {RANGE_PRESETS.map(p => {
                    const [pf, pt] = p.build(today)
                    const active = pf === from && pt === to
                    return (
                      <button
                        key={p.label}
                        onClick={() => applyPreset(p.build)}
                        title={`${p.hint} · ${formatDate(pf)} → ${formatDate(pt)}`}
                        className={cn(
                          'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors leading-tight',
                          active
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                        )}
                      >
                        {p.label}
                        {p.showDates && (
                          <span className={cn('ml-1.5 font-medium', active ? 'text-slate-300' : 'text-slate-400')}>
                            {shortSpan(pf, pt)}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                onClick={() => setDate(d => shift(d, -1))}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors flex-shrink-0"
                title="Previous day"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <div className="flex-1 flex items-center gap-1.5 overflow-x-auto scrollbar-hide py-1">
                {railDays.map(d => {
                  const active = d === date
                  return (
                    <button
                      key={d}
                      onClick={() => setDate(d)}
                      className={cn(
                        'relative flex-shrink-0 w-14 sm:w-16 py-2 rounded-xl text-center transition-colors',
                        active ? 'text-white' : 'text-slate-500 hover:bg-slate-100',
                        !active && d === today && 'text-brand-700 font-semibold',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="date-pill"
                          className="absolute inset-0 rounded-xl bg-slate-900 shadow-lg"
                          transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
                        />
                      )}
                      <span className="relative block text-[10px] uppercase tracking-wide opacity-80">
                        {weekdayShort(d)}
                      </span>
                      <span className="relative block text-lg font-bold leading-tight">
                        {dayOfMonth(d)}
                      </span>
                      {d === today && (
                        <span className={cn(
                          'relative block w-1 h-1 rounded-full mx-auto mt-0.5',
                          active ? 'bg-brand-400' : 'bg-brand-500',
                        )} />
                      )}
                    </button>
                  )
                })}
              </div>

              <button
                onClick={() => setDate(d => shift(d, 1))}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors flex-shrink-0"
                title="Next day"
              >
                <ChevronRight className="w-5 h-5" />
              </button>

              <div className="hidden md:flex items-center gap-2 pl-3 border-l border-slate-200 flex-shrink-0">
                <CalendarDays className="w-4 h-4 text-slate-400" />
                <input
                  type="date"
                  className="form-input py-1.5 text-xs w-36"
                  value={date}
                  onChange={e => e.target.value && setDate(e.target.value)}
                />
                <button
                  onClick={() => setDate(today)}
                  disabled={date === today}
                  className="btn btn-secondary btn-sm disabled:opacity-40"
                >
                  Today
                </button>
              </div>
            </div>
            )}
          </CardBody>
        </Card>

        {/* ── What the numbers count ──────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            <Eye className="w-3 h-3" /> In the numbers
          </span>
          <IncludeSwitch
            on={includeCancelled}
            onChange={setIncludeCancelled}
            icon={Ban}
            label="Cancelled"
            hint="cancelled files and ones waiting on accounts approval"
            hiddenCount={board?.hidden?.cancelled ?? 0}
            tone={{ track: 'bg-rose-500', icon: 'text-rose-500' }}
            reduce={reduce}
          />
          <IncludeSwitch
            on={includeTest}
            onChange={setIncludeTest}
            icon={FlaskConical}
            label="Test files"
            hint='files with "test" in a note, the cancellation reason or the lead guest name'
            hiddenCount={board?.hidden?.test ?? 0}
            tone={{ track: 'bg-indigo-500', icon: 'text-indigo-500' }}
            reduce={reduce}
          />
          {(!includeCancelled || !includeTest) && (
            <button
              type="button"
              onClick={() => { setIncludeCancelled(true); setIncludeTest(true) }}
              className="text-[11px] font-semibold text-slate-400 hover:text-slate-700 underline-offset-2 hover:underline"
            >
              Show everything
            </button>
          )}

          {canPickCountry && (
            <div className="ml-auto inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <Globe className="w-3 h-3" /> Country
              </span>
              <div className="inline-flex rounded-lg bg-white p-0.5 text-[11px] font-semibold ring-1 ring-slate-200">
                {BOARD_COUNTRIES.map(c => {
                  const on = boardCountry === c.value
                  return (
                    <button
                      key={c.value}
                      type="button"
                      title={c.title}
                      aria-pressed={on}
                      onClick={() => setBoardCountry(c.value)}
                      className={cn(
                        'rounded-md px-3 py-1 transition-colors',
                        on ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-800',
                      )}
                    >
                      {c.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── Hero counts ─────────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            {
              key: 'ONGROUND' as Segment, focus: 'onground' as FocusKey, label: 'On Ground', icon: Users,
              value: board?.summary.onGround ?? 0, pax: board?.summary.paxOnGround ?? 0,
              from: 'from-navy-600', to: 'to-navy-800',
            },
            {
              key: 'ARRIVALS' as Segment, focus: 'arrivals' as FocusKey, label: 'Arrivals', icon: PlaneLanding,
              value: board?.summary.arrivals ?? 0, pax: board?.summary.paxArriving ?? 0,
              from: 'from-emerald-500', to: 'to-emerald-700',
            },
            {
              key: 'DEPARTURES' as Segment, focus: 'departures' as FocusKey, label: 'Departures', icon: PlaneTakeoff,
              value: board?.summary.departures ?? 0, pax: board?.summary.paxDeparting ?? 0,
              from: 'from-sky-500', to: 'to-sky-700',
            },
          ].map((k, i) => (
            <motion.div
              key={k.key}
              {...fade}
              transition={reduce ? { duration: 0 } : { delay: i * 0.06, duration: 0.35 }}
              whileHover={reduce ? undefined : { y: -3 }}
              className={cn(
                'relative rounded-2xl overflow-hidden bg-gradient-to-br text-white shadow-lg transition-shadow',
                k.from, k.to,
                segment === k.key ? 'ring-2 ring-offset-2 ring-slate-900' : 'hover:shadow-xl',
              )}
            >
              {/* Decorative wash — keeps the tiles from reading as flat blocks. */}
              <span className="absolute -right-6 -top-8 w-32 h-32 rounded-full bg-white/10 pointer-events-none" />
              <span className="absolute -right-12 top-6 w-32 h-32 rounded-full bg-white/5 pointer-events-none" />

              {/* The tile body switches the list below; the corner button opens
                  the drill-down. Two actions, so the tile is not a single button. */}
              <button onClick={() => setSegment(k.key)} className="relative w-full text-left p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="text-xs uppercase tracking-wider text-white/70 font-semibold">{k.label}</div>
                    <div className="text-4xl font-extrabold leading-none mt-2">
                      <CountUp value={k.value} />
                    </div>
                    <div className="text-xs text-white/80 mt-2 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" />
                      <CountUp value={k.pax} /> pax
                    </div>
                  </div>
                  <k.icon className="w-8 h-8 text-white/40 mr-8" />
                </div>
              </button>

              <button
                onClick={() => setFocus(k.focus)}
                title={`Open ${k.label} detail`}
                className="absolute right-3 top-3 p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/15 transition-colors"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </motion.div>
          ))}
        </div>

        {/* ── Cancellation approvals pending ──────────────────────────────── */}
        {/*
            Sits directly under the hero counts because of what it means: every
            file listed here is inside those counts — being driven, ticketed and
            QC'd — while somebody has already asked for it to be cancelled. The
            board's job is to make sure nobody spends another day on a tour that
            accounts is about to call off.
        */}
        <AnimatePresence initial={false}>
          {cancelQueue.length > 0 && (
            <motion.div
              {...fade}
              exit={reduce ? undefined : { opacity: 0, y: -8 }}
              transition={reduce ? { duration: 0 } : { delay: 0.1, duration: 0.35 }}
              className={cn(
                'relative overflow-hidden rounded-2xl border-2 bg-white shadow-card',
                waitTone(cancelQueueOldest).ring,
              )}
            >
              {/* A quiet diagonal wash, so the panel reads as an alert strip
                  rather than yet another white card in the stack. */}
              <span className="pointer-events-none absolute inset-0 bg-gradient-to-r from-rose-50 via-orange-50/60 to-transparent" />

              <div className="relative p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className={cn(
                      'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border',
                      waitTone(cancelQueueOldest).chip,
                    )}>
                      <Ban className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                        Requested to cancel — awaiting accounts
                        <span className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold',
                          waitTone(cancelQueueOldest).chip,
                        )}>
                          <CountUp value={cancelQueue.length} />
                          <span className="ml-1 font-semibold">
                            file{cancelQueue.length === 1 ? '' : 's'}
                          </span>
                        </span>
                      </h3>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600 max-w-2xl">
                        These bookings are still counted as live above — drivers, tickets and QC are
                        still being chased on them — but a cancellation has been requested and the
                        accounts team has not decided yet. Approve or reject in the Apple Accounts
                        system; this board is read-only.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3 text-slate-400" />
                          <strong className="text-slate-800">{cancelQueuePax}</strong> pax affected
                        </span>
                        {cancelQueueFee > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <CircleAlert className="h-3 w-3 text-slate-400" />
                            <strong className="text-slate-800">
                              {formatCurrency(cancelQueueFee, cancelQueue[0]?.cancellation?.currency ?? 'USD')}
                            </strong> in cancellation fees claimed
                          </span>
                        )}
                        {cancelQueueOldest != null && (
                          <span className={cn('inline-flex items-center gap-1 font-semibold', waitTone(cancelQueueOldest).text)}>
                            <Clock className="h-3 w-3" />
                            oldest {waitLabel(cancelQueueOldest)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={focusCancelQueue}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-colors',
                      cancelOnly
                        ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50',
                    )}
                  >
                    {cancelOnly ? 'Show the whole board' : 'Show only these on the board'}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                  {cancelQueue.map(r => {
                    const c = r.cancellation
                    const tone = waitTone(c?.waitingDays ?? null)
                    return (
                      <div
                        key={r.bookingRef}
                        className={cn(
                          'rounded-xl border bg-white/90 p-3 shadow-sm backdrop-blur-sm transition-shadow hover:shadow-md',
                          tone.ring,
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <a
                            href={`/dashboard/bookings/${r.bookingRef}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-sm font-bold text-brand-700 hover:underline"
                          >
                            {r.bookingRef}
                            <ExternalLink className="h-3 w-3 text-slate-400" />
                          </a>
                          <span className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                            tone.chip,
                          )}>
                            <Clock className="h-2.5 w-2.5" />
                            {waitLabel(c?.waitingDays ?? null)}
                          </span>
                        </div>

                        <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
                          <div className="truncate" title={r.leadPassenger ?? ''}>
                            {r.leadPassenger || '—'}
                            <span className="text-slate-400"> · {r.pax} pax · {r.countryLabel}</span>
                          </div>
                          <div>
                            {formatDate(r.arrivalDate)} → {formatDate(r.departureDate)}
                            <span className="text-slate-400"> · day {r.dayNo}/{r.totalDays}</span>
                          </div>
                          <div className="text-slate-400 truncate">
                            {c?.requestedBy === 'AppleSystem'
                              ? <span className="font-semibold text-violet-700">Cancelled in AppleSystem</span>
                              : <>Requested by {c?.requestedBy || 'unknown'}</>}
                            {c?.heldAtLabel ? ` · held at ${c.heldAtLabel}` : ''}
                          </div>
                        </div>

                        {c?.reason && (
                          <p
                            className="mt-2 rounded-lg bg-slate-50 px-2 py-1.5 text-[11px] italic text-slate-600 line-clamp-2"
                            title={c.reason}
                          >
                            “{c.reason}”
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {c?.feeTotal != null && c.feeTotal > 0 && (
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              Fee {formatCurrency(c.feeTotal, c.currency ?? 'USD')}
                            </span>
                          )}
                          {/* What is still being spent on a file that may die —
                              the reason this panel is on an ops board at all. */}
                          {r.driver.state !== 'NA' && r.driver.state !== 'PENDING' && (
                            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Driver / Vendor {r.driver.short}
                            </span>
                          )}
                          {r.tickets.state === 'DONE' && (
                            <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                              Tickets issued
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Readiness gauges ────────────────────────────────────────────── */}
        {/*
            Every card has the same skeleton — header, ring + count, hint,
            extras, then the bar and legend pinned to the bottom — so across a
            row the rings, titles and bars line up whatever the card holds.
            Grid: 7 across on 2xl; 4 + 3 filling the full width on lg (12-col
            spans); 2 across on sm with the last card spanning both columns.
        */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 2xl:grid-cols-7 gap-4">
          {gauges.map((g, i) => {
            const accent = GAUGE_ACCENT[g.key] ?? { chip: 'bg-slate-50 text-slate-500' }
            const lastOdd = i === gauges.length - 1 && gauges.length % 2 === 1
            return (
            <motion.button
              key={g.key}
              {...fade}
              transition={reduce ? { duration: 0 } : { delay: 0.15 + i * 0.06, duration: 0.35 }}
              whileHover={reduce ? undefined : { y: -3 }}
              onClick={() => setFocus(g.key)}
              title={`Open ${g.label} detail`}
              className={cn(
                'group relative flex h-full flex-col overflow-hidden text-left bg-white rounded-2xl border border-slate-200 shadow-card p-4 pt-5 hover:shadow-card-hover hover:border-slate-300 transition-all',
                i < 4 ? 'lg:col-span-3' : 'lg:col-span-4',
                lastOdd && 'sm:col-span-2 lg:col-span-4',
                '2xl:col-span-1',
              )}
            >
              {/* State stripe: green when clear, amber in hand, red when nothing started. */}
              <span className="absolute inset-x-0 top-0 h-1" style={{ background: STATE_STYLE[g.state].ring }} />
              <Maximize2 className="absolute right-3 top-3.5 w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 transition-colors" />

              <div className="flex min-w-0 items-center gap-2 pr-5">
                <span className={cn('flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg', accent.chip)}>
                  <g.icon className="w-3.5 h-3.5" />
                </span>
                <span className="min-w-0 truncate text-sm font-bold text-slate-900" title={g.label}>{g.label}</span>
                {(g.key === 'qc1' || g.key === 'qc2') && (
                  // Two-step track: which round this card is, at a glance.
                  <span className="ml-auto flex flex-shrink-0 items-center gap-0.5" aria-hidden>
                    <span className={cn('w-1.5 h-1.5 rounded-full', g.key === 'qc1' ? 'bg-indigo-500 ring-2 ring-indigo-100' : 'bg-indigo-300')} />
                    <span className="w-3 h-px bg-slate-300" />
                    <span className={cn('w-1.5 h-1.5 rounded-full', g.key === 'qc2' ? 'bg-violet-500 ring-2 ring-violet-100' : 'bg-slate-200')} />
                  </span>
                )}
              </div>

              <div className="mt-3 flex items-center gap-3">
                <ProgressRing pct={g.pct} color={STATE_STYLE[g.state].ring} size={58} stroke={6}>
                  <span className="text-[13px] font-extrabold leading-none text-slate-900">
                    {g.scope > 0 ? <><CountUp value={Math.round(g.pct)} /><span className="text-[9px] text-slate-400">%</span></> : '—'}
                  </span>
                </ProgressRing>
                <div className="min-w-0">
                  <div className="text-2xl font-extrabold leading-none tracking-tight text-slate-900">
                    <CountUp value={g.covered} />
                    <span className="text-base font-semibold text-slate-400">/{g.scope}</span>
                  </div>
                  <div className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{g.key === 'reconfirm' ? 'reconfirmed' : 'done'}</div>
                </div>
              </div>

              <p className="mt-2.5 min-h-[2.6em] text-[11px] leading-snug text-slate-500 line-clamp-2">{g.hint}</p>

              <div className="mt-1 space-y-0.5">
                {/* The hand-off between the rounds — what each card passes
                    on to, or is waiting on from, the other. */}
                {g.key === 'qc1' && qcFlow.total > 0 && (
                  <p className="text-[10px] text-indigo-600/90 font-medium">
                    → {qcFlow.mid + qcFlow.both} handed on to QC2
                    {qcFlow.none > 0 && <span className="text-slate-400 font-normal"> · {qcFlow.none} not started</span>}
                  </p>
                )}
                {g.key === 'qc2' && qcFlow.total > 0 && (
                  <p className="text-[10px] text-violet-600/90 font-medium">
                    {qcFlow.mid > 0
                      ? <>⏳ {qcFlow.mid} cleared QC1 · waiting here</>
                      : <>{qcFlow.both} fully signed off</>}
                  </p>
                )}
                {g.key === 'reconfirm' && reasonOnlyCount > 0 && (
                  <p className="text-[10px] font-medium text-amber-600">
                    {reasonOnlyCount} pending with only a delay reason recorded
                  </p>
                )}
                {/* What the count covers, so it can be compared with the daily mail. */}
                {(g.key === 'reconfirm' || g.key === 'agenda') && (
                  <p className="text-[10px] text-slate-400">{countScopeText}</p>
                )}
                {/* Agenda: tours arriving in the window, then why the pending ones wait. */}
                {g.key === 'agenda' && agendaFlow.all > 0 && (
                  <div className="space-y-0.5 text-[10px] font-medium">
                    <p className="text-teal-700">
                      📋 {agendaFlow.all} arriving in view
                      {g.counts.NA > 0 && <span className="text-slate-400 font-normal"> · {g.scope} need an agenda</span>}
                    </p>
                    {g.counts.PENDING > 0 ? (
                      <p className="text-rose-600">
                        ⏳ {agendaFlow.waiting} waiting for TE
                        {agendaFlow.released > 0 && <span className="text-amber-600"> · 🔓 {agendaFlow.released} unlocked</span>}
                        {agendaFlow.noAgenda > 0 && <span className="text-slate-400 font-normal"> · {agendaFlow.noAgenda} no agenda yet</span>}
                      </p>
                    ) : g.scope > 0 ? (
                      <p className="text-emerald-600">🔒 Every agenda confirmed &amp; locked</p>
                    ) : null}
                    {agendaFlow.confirmedToday > 0 && (
                      <p className="text-teal-600/90">✓ {agendaFlow.confirmedToday} confirmed today</p>
                    )}
                  </div>
                )}
              </div>

              {/* Pinned to the bottom so the bars line up across a row. */}
              <div className="mt-auto space-y-1.5 pt-3">
                <SegmentBar
                  total={visible.length}
                  segments={[
                    { state: 'DONE', value: g.counts.DONE },
                    { state: 'PARTIAL', value: g.counts.PARTIAL, label: g.key === 'reconfirm' ? 'Partly done' : 'Done' },
                    { state: 'PENDING', value: g.counts.PENDING },
                    { state: 'NA', value: g.counts.NA },
                  ]}
                />
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500">
                  {g.covered > 0 && <span className="inline-flex items-center gap-1 font-semibold text-slate-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{g.covered} {g.key === 'reconfirm' ? 'reconfirmed' : 'done'}</span>}
                  {g.key === 'reconfirm' && g.counts.PARTIAL > 0 && <span className="inline-flex items-center gap-1 font-semibold text-amber-600"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />{g.counts.PARTIAL} partly done</span>}
                  {g.counts.PENDING > 0 && <span className="inline-flex items-center gap-1 font-semibold text-rose-600"><span className="h-1.5 w-1.5 rounded-full bg-rose-500" />{g.counts.PENDING} pending</span>}
                  {g.counts.NA > 0 && <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-slate-300" />{g.counts.NA} n/a</span>}
                  {g.counts.PENDING === 0 && g.scope > 0 && (g.key !== 'reconfirm' || g.counts.PARTIAL === 0) && (
                    <span className="ml-auto rounded-full bg-emerald-50 px-1.5 py-px font-bold text-emerald-700">All clear</span>
                  )}
                </div>
              </div>
            </motion.button>
            )
          })}
        </div>

        {/* ── Overall readiness strip ─────────────────────────────────────── */}
        <motion.div
          {...fade}
          transition={reduce ? { duration: 0 } : { delay: 0.4, duration: 0.35 }}
          className="rounded-2xl border border-slate-200 bg-white shadow-card p-4 flex flex-wrap items-center gap-x-6 gap-y-3"
        >
          <div className="flex items-center gap-2">
            <Sparkles className={cn('w-4 h-4', readyPct === 100 ? 'text-emerald-500' : 'text-brand-500')} />
            <span className="text-sm font-bold text-slate-900">
              <CountUp value={readyCount} /> of {visible.length} fully ready
            </span>
          </div>
          <div className="flex-1 min-w-[180px] h-2 rounded-full bg-slate-100 overflow-hidden">
            <motion.div
              className={cn('h-full rounded-full', readyPct === 100 ? 'bg-emerald-500' : 'bg-brand-500')}
              initial={{ width: 0 }}
              animate={{ width: `${readyPct}%` }}
              transition={reduce ? { duration: 0 } : { duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            />
          </div>
          <span className="text-sm font-extrabold text-slate-900 tabular-nums">{readyPct}%</span>
          {/* Hotel Only files count as ready because nothing is outstanding on
              them. Saying how many there are stops the percentage reading as a
              better day than it was. */}
          {hotelOnlyCount > 0 && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold"
              title="Accommodation-only bookings. The readiness checks are N/A on these, so they count as ready. Call Request follows the board setting."
            >
              <Hotel className="w-3 h-3" />
              {hotelOnlyCount} Hotel Only
            </span>
          )}
          {flightOnlyCount > 0 && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200 text-[11px] font-semibold"
              title="Air-tickets-only bookings: files marked Flight Only (every check N/A, counted as ready) and B2C store orders with flight tickets only (no call request)."
            >
              <Plane className="w-3 h-3" />
              {flightOnlyCount} Flight Only
            </span>
          )}
          {/* Cancellations are on the board but excluded from the percentage —
              say how many, so the ready count is read against the right total. */}
          {cancelledCount > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'CANCELLED' ? 'ALL' : 'CANCELLED')}
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors',
                statusFilter === 'CANCELLED'
                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                  : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200',
              )}
              title="Cancelled bookings in view. They are listed so the desk can see what happened to the file, but they carry no outstanding work and are left out of every count above."
            >
              <XCircle className="w-3 h-3" />
              {cancelledCount} Cancelled
            </button>
          )}
          {/* Pending cancellations *are* counted in the percentage — they are
              live files until accounts decides — so the strip says how much of
              the day's readiness is being spent on work that may be called off. */}
          {amendCounts.OPEN > 0 && (
            <button
              type="button"
              onClick={() => setAmendFilter(amendFilter === 'OPEN' ? 'ALL' : 'OPEN')}
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors',
                amendFilter === 'OPEN'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100',
              )}
              title={`${amendCounts.OPEN} booking(s) changed after Travel Experience confirmed the agenda, and nobody has reviewed the change yet. Click to see only those.`}
            >
              <PenLine className="w-3 h-3" />
              {amendCounts.OPEN} amended after confirm · review
            </button>
          )}
          {cancelQueue.length > 0 && (
            <button
              type="button"
              onClick={focusCancelQueue}
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors',
                cancelOnly
                  ? 'bg-slate-900 text-white border-slate-900'
                  : cn(waitTone(cancelQueueOldest).chip, 'hover:brightness-95'),
              )}
              title={
                `${cancelQueue.length} booking(s) have a cancellation request waiting on the accounts team. `
                + 'They are still counted as live above — click to see only those files.'
              }
            >
              <Ban className="w-3 h-3" />
              {cancelQueue.length} awaiting cancel approval
              {cancelQueueOldest != null && cancelQueueOldest >= 1 && (
                <span className="opacity-70">· oldest {cancelQueueOldest}d</span>
              )}
            </button>
          )}
          {/* The D-10 pill is a control, not an ornament: clicking it filters
              the board down to exactly the files it is complaining about, which
              is the next thing anyone reading the number wants to do. */}
          {d10.breached > 0 && (
            <button
              type="button"
              onClick={() => toggleFacet(d10.unexplained > 0 ? 'DELAY_UNEXPLAINED' : 'DELAY_EXPLAINED')}
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors',
                d10.unexplained > 0
                  ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
              )}
              title={
                `${d10.breached} booking(s) are past the D-${RECONFIRM_DUE_DAYS} guest reconfirmation deadline. `
                + (d10.unexplained > 0
                  ? `${d10.unexplained} of them have no recorded reason — click to see only those.`
                  : 'Every one of them has a recorded reason — click to see them.')
                + (d10.stale > 0 ? ` ${d10.stale} reason(s) have not been updated in days.` : '')
              }
            >
              <CircleAlert className="w-3 h-3" />
              {d10.unexplained > 0
                ? `${d10.unexplained} D-${RECONFIRM_DUE_DAYS} unexplained`
                : `${d10.breached} D-${RECONFIRM_DUE_DAYS} late`}
              {d10.stale > 0 && (
                <span className="opacity-70">· {d10.stale} stale</span>
              )}
            </button>
          )}
          <StateLegend />
        </motion.div>

        {/* ── Reconfirmation filter chips ─────────────────────────────────── */}
        <motion.div {...fade} transition={reduce ? { duration: 0 } : { delay: 0.45, duration: 0.35 }}>
          <ReconfirmFacetBar
            selected={facets}
            counts={facetCounts}
            total={preFacet.length}
            onToggle={toggleFacet}
            onClear={() => setFacets(new Set())}
            approvalUnavailable={board ? !board.approvalDataAvailable : false}
          />
        </motion.div>

        {board && !board.approvalDataAvailable && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>
              The WhatsApp call-approval ledger could not be read — call request
              filters will not match anything until it is available again.
            </span>
          </div>
        )}

        {board && !board.callDataAvailable && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>
              Pre-tour call records are unavailable on this environment — reconfirmation
              falls back to the client-confirm status only.
            </span>
          </div>
        )}

        {/* ── The list ────────────────────────────────────────────────────── */}
        {board && (
          <GuestCommsStrip cfg={sendsCfg} onCfg={setSendsCfg} rows={visible} now={nowTick} />
        )}

        {/* Bookings whose WhatsApp call request never went out → bulk send */}
        {board && board.approvalDataAvailable && (
          <BulkCallRequestBar rows={visible} onDone={() => { void load({ silent: true }) }} />
        )}

        <Card className="overflow-hidden">
          <CardHeader
            action={
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="radiogroup"
                  aria-label="Sales channel"
                  className="relative flex items-center rounded-lg bg-slate-100 p-0.5"
                >
                  {([
                    { key: 'ALL', label: 'All', icon: null, tint: 'text-slate-900' },
                    { key: 'B2B', label: 'B2B', icon: Briefcase, tint: 'text-sky-700' },
                    { key: 'B2C', label: 'B2C', icon: ShoppingBag, tint: 'text-violet-700' },
                  ] as const).map(o => {
                    const active = channel === o.key
                    const Icon = o.icon
                    return (
                      <button
                        key={o.key}
                        role="radio"
                        aria-checked={active}
                        onClick={() => setChannel(o.key)}
                        title={
                          o.key === 'B2C' ? 'Aahaas storefront orders'
                            : o.key === 'B2B' ? 'Agent / tour-operator files'
                              : 'Every channel'
                        }
                        className={cn(
                          'relative flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors',
                          active ? o.tint : 'text-slate-500 hover:text-slate-800',
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="ops-channel-pill"
                            className="absolute inset-0 rounded-md bg-white shadow-sm"
                            transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 38 }}
                          />
                        )}
                        {Icon && <Icon className="relative w-3 h-3" />}
                        <span className="relative">{o.label}</span>
                        <span
                          className={cn(
                            'relative tabular-nums rounded px-1 text-[10px]',
                            active ? 'bg-slate-100 text-slate-600' : 'text-slate-400',
                          )}
                        >
                          {channelCounts[o.key]}
                        </span>
                      </button>
                    )
                  })}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    className="rounded border-slate-300 text-brand-500 focus:ring-brand-500"
                    checked={onlyOutstanding}
                    onChange={e => setOnlyOutstanding(e.target.checked)}
                  />
                  Outstanding only
                </label>

                {/* Amended after the agenda was confirmed — the booking moved
                    under a locked chart, so someone has to look at it. */}
                <AmendFilterControl value={amendFilter} counts={amendCounts} onChange={setAmendFilter} opts={amendOpts} onOpts={setAmendOpts} />

                <select
                  className="form-input py-1.5 text-xs w-40"
                  value={checkFilter}
                  onChange={e => setCheckFilter(e.target.value as CheckFilter)}
                  title="Show only tours where this check is not clear"
                >
                  {CHECK_FILTERS.map(f => (
                    <option key={f.key} value={f.key}>{f.label}</option>
                  ))}
                </select>

                <select
                  className="form-input py-1.5 text-xs w-36"
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value)}
                  title="Booking status"
                >
                  <option value="ALL">All statuses</option>
                  {statusOptions.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>

                {countryOptions.length > 1 && (
                  <select
                    className="form-input py-1.5 text-xs w-32"
                    value={countryRowFilter}
                    onChange={e => setCountryRowFilter(e.target.value)}
                    title="Country"
                  >
                    <option value="ALL">All countries</option>
                    {countryOptions.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                )}

                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                  <input
                    className="form-input pl-8 py-1.5 text-xs w-52"
                    placeholder="Ref, agent, passenger…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </div>

                {filtersActive && (
                  <button onClick={clearFilters} className="btn btn-secondary btn-sm">
                    Clear filters
                  </button>
                )}
              </div>
            }
          >
            {/* Segment switcher with a sliding indicator. */}
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100">
              {SEGMENTS.map(s => {
                const active = segment === s.key
                const count = s.key === 'ARRIVALS' ? board?.summary.arrivals
                  : s.key === 'DEPARTURES' ? board?.summary.departures
                    : board?.summary.onGround
                return (
                  <button
                    key={s.key}
                    onClick={() => setSegment(s.key)}
                    className={cn(
                      'relative px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors',
                      active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="segment-pill"
                        className="absolute inset-0 rounded-lg bg-white shadow-sm"
                        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
                      />
                    )}
                    <span className="relative flex items-center gap-1.5">
                      <s.icon className="w-3.5 h-3.5" />
                      {s.label}
                      <span className="text-[10px] font-bold text-slate-400">{count ?? 0}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </CardHeader>

          <CardBody className="p-0">
            {loading ? (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-slate-400">
                <Loader2 className="w-6 h-6 text-brand-500 animate-spin" />
                <span className="text-xs">Building the board…</span>
              </div>
            ) : visible.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                <CircleAlert className="w-8 h-8 text-slate-300" />
                <span className="text-sm">
                  {onlyOutstanding
                    ? 'Nothing outstanding — every tour on this list is ready'
                    : filtersActive
                      ? 'No tours match these filters'
                      : `No tours in ${from === to ? 'this day' : 'this date range'}`}
                </span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      {STAT_COLUMNS.map(h => {
                        const on = colStats?.column === h
                        return (
                          <th key={h} className="text-left px-1.5 py-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              data-colstats-trigger=""
                              title={`Counts for ${h}`}
                              aria-expanded={on}
                              onClick={e => {
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                                setColStats(on ? null : { column: h, rect })
                              }}
                              className={cn(
                                'group inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-semibold uppercase tracking-wide text-[10px] transition-colors',
                                on ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-white hover:text-slate-800 hover:shadow-sm',
                              )}
                            >
                              {h}
                              <BarChart3 className={cn('w-3 h-3 transition-opacity', on ? 'opacity-100' : 'opacity-0 group-hover:opacity-60')} />
                            </button>
                          </th>
                        )
                      })}
                      <th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visible.map((r, i) => {
                      const open = expanded === r.bookingRef
                      return (
                        <Fragment key={r.bookingRef}>
                          <motion.tr
                            initial={reduce ? undefined : { opacity: 0, y: 6 }}
                            animate={reduce ? undefined : { opacity: 1, y: 0 }}
                            // Cap the stagger so a 200-row day still finishes fast.
                            transition={reduce ? { duration: 0 } : { delay: Math.min(i, 15) * 0.02, duration: 0.25 }}
                            onClick={() => setExpanded(open ? null : r.bookingRef)}
                            className={cn(
                              'cursor-pointer transition-colors',
                              open ? 'bg-slate-50'
                                // A cancelled file is greyed and struck through:
                                // still on the board so the desk sees what
                                // happened to it, visibly not work in progress.
                                : r.cancelled ? 'bg-slate-100/70 text-slate-400 hover:bg-slate-100'
                                  // A file with a cancellation waiting on accounts
                                  // is still live work, so it keeps its full
                                  // colour — but it is striped so the desk cannot
                                  // scroll past it without noticing.
                                  : r.cancelPending ? 'bg-orange-50/70 hover:bg-orange-50'
                                  // Hotel Only rows are tinted rather than hidden:
                                  // the guest is on the ground and ops must see
                                  // them, but nothing on the row is a chase.
                                  : r.hotelOnly ? 'bg-amber-50/40 hover:bg-amber-50'
                                    : 'hover:bg-slate-50',
                            )}
                          >
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <span className={cn(
                                  'w-1.5 h-1.5 rounded-full flex-shrink-0',
                                  r.cancelled ? 'bg-slate-400'
                                    : r.cancelPending ? 'bg-orange-500 animate-pulse'
                                      : r.hotelOnly ? 'bg-amber-400' : r.ready ? 'bg-emerald-500' : 'bg-rose-500',
                                )} />
                                <a
                                  href={`/dashboard/bookings/${r.bookingRef}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={e => e.stopPropagation()}
                                  className={cn(
                                    'font-mono font-bold hover:underline',
                                    r.cancelled ? 'text-slate-500 line-through' : 'text-brand-700',
                                  )}
                                >
                                  {r.bookingRef}
                                </a>
                              </div>
                              <div className="text-[10px] text-slate-400 pl-3.5 flex items-center gap-1.5">
                                {r.countryLabel}
                                {r.cancelled && (
                                  <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[9px] font-bold uppercase tracking-wide"
                                    title="This booking has been cancelled. Nothing on the row is outstanding and it is excluded from every count on this board."
                                  >
                                    <XCircle className="w-2.5 h-2.5" /> Cancelled
                                  </span>
                                )}
                                {r.cancelPending && (
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-0.5 px-1.5 py-px rounded-full border text-[9px] font-bold uppercase tracking-wide',
                                      waitTone(r.cancellation?.waitingDays ?? null).chip,
                                    )}
                                    title={
                                      'A cancellation has been requested on this booking and the accounts team has not decided. '
                                      + `${waitLabel(r.cancellation?.waitingDays ?? null)}. `
                                      + (r.cancellation?.reason ? `Reason: ${r.cancellation.reason}` : 'No reason recorded.')
                                    }
                                  >
                                    <Ban className="w-2.5 h-2.5" /> Requested to cancel
                                    {r.cancellation?.waitingDays ? ` · ${r.cancellation.waitingDays}d` : ''}
                                  </span>
                                )}
                                {r.cancelPending && r.cancellation?.requestedBy === 'AppleSystem' && (
                                  <span
                                    className="inline-flex items-center px-1.5 py-px rounded-full border border-violet-200 bg-violet-50 text-[9px] font-bold uppercase tracking-wide text-violet-800"
                                    title="Cancelled in AppleSystem (status 3) — raised automatically by the AppleSystem cancellation check. Drivers and vendors are locked; tickets can still be issued."
                                  >
                                    AppleSystem
                                  </span>
                                )}
                                {r.amended && (
                                  <button
                                    type="button"
                                    onClick={e => { e.stopPropagation(); setAmendFilter(amendFilter === 'ALL' ? (r.amended!.open ? 'OPEN' : 'REVIEWED') : 'ALL') }}
                                    className={cn(
                                      'inline-flex items-center gap-0.5 px-1.5 py-px rounded-full border text-[9px] font-bold uppercase tracking-wide',
                                      r.amended.open
                                        ? 'bg-amber-100 text-amber-800 border-amber-300 animate-[pulse_2.5s_ease-in-out_infinite]'
                                        : 'bg-slate-100 text-slate-500 border-slate-200',
                                    )}
                                    title={amendedDetail(r)}
                                  >
                                    <PenLine className="w-2.5 h-2.5" />
                                    {r.amended.open ? `Amended${r.amended.total > 1 ? ` ×${r.amended.total}` : ''}` : r.amended.unlocked && !r.amended.reviewedBy ? 'Amended · unlocked' : 'Amended · reviewed'}
                                  </button>
                                )}
                                {r.testFile && (
                                  <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-bold uppercase tracking-wide"
                                    title={`Marked as a test in ${r.testFile.field}: "${r.testFile.snippet}". Switch "Test files" off above to leave these out.`}
                                  >
                                    <FlaskConical className="w-2.5 h-2.5" /> Test
                                  </span>
                                )}
                                {/* Marked Flight Only, or a B2C store order holding
                                    flight lines only (QA 18 Dec: the detected ones
                                    had no tag). */}
                                {(r.flightOnly || r.flightBooking) && (
                                  <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full bg-sky-100 text-sky-800 border border-sky-300 text-[9px] font-bold uppercase tracking-wide"
                                    title={r.flightOnly
                                      ? 'Flight Only booking — air tickets only. No hotels, agenda, drivers, tickets, client reconfirmation or QC.'
                                      : 'Flight booking — the store order holds flight tickets only. No WhatsApp call request applies. Use "Set Flight Only" on the booking to waive the other checks too.'}
                                  >
                                    <Plane className="w-2.5 h-2.5" /> Flight Only
                                  </span>
                                )}
                                {r.hotelOnly && !r.flightOnly && (
                                  <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold uppercase tracking-wide"
                                    title="Hotel Only booking — accommodation only. No agenda, drivers, tickets, flights, client reconfirmation or QC."
                                  >
                                    <Hotel className="w-2.5 h-2.5" /> Hotel Only
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 max-w-[180px] truncate" title={r.leadPassenger ?? ''}>
                              {r.leadPassenger || '—'}
                              <div className="text-[10px] text-slate-400 truncate">{r.agent || '—'}</div>
                              {/* Booking source (QA 26 Dec) — same badge as All Bookings. */}
                              <div className="mt-0.5"><BookingOriginBadge origin={origins[r.bookingRef]} loading={originsLoading} /></div>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="font-semibold text-slate-700">{r.dayNo}</span>
                              <span className="text-slate-400">/{r.totalDays}</span>
                            </td>
                            <td className="px-3 py-2.5 text-center font-semibold text-slate-700">{r.pax}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {r.isArrival && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                                  <PlaneLanding className="w-3 h-3" /> Arrives
                                </span>
                              )}
                              {r.isDeparture && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-semibold ml-1">
                                  <PlaneTakeoff className="w-3 h-3" /> Departs
                                </span>
                              )}
                              {!r.isArrival && !r.isDeparture && (
                                <span className="text-slate-400">{r.flightOnly ? 'Flights only' : r.hotelOnly ? 'In hotel' : 'On tour'}</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill
                                state={reconfirmState(r)}
                                text={reconfirmText(r)}
                                title={reconfirmDetail(r)}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill
                                state={r.agendaConfirm.state}
                                text={r.agendaConfirm.short}
                                title={r.agendaConfirm.detail}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill
                                state={callState(r)}
                                text={callText(r)}
                                title={callDetail(r)}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill state={r.driver.state} text={r.driver.short} title={r.driver.detail} />
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill state={r.tickets.state} text={r.tickets.short} title={r.tickets.detail} />
                            </td>
                            <td className="px-3 py-2.5">
                              <TicketSentCell r={r} nextAt={sendsCfg?.enabled ? sendsCfg.nextAt : null} now={nowTick} />
                            </td>
                            <td className="px-3 py-2.5">
                              <DriverBriefCell r={r} now={nowTick} />
                            </td>
                            <td className="px-3 py-2.5">
                              <CallsCell r={r} />
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill
                                state={qcTick(r, 1)}
                                text={qcTick(r, 1) === 'DONE' ? 'Pass' : 'Pending'}
                                title={r.qc.detail}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <StatePill
                                state={qcTick(r, 2)}
                                text={qcTick(r, 2) === 'DONE' ? 'Pass' : 'Pending'}
                                title={r.qc.detail}
                              />
                            </td>
                            <td className="px-3 py-2.5 text-slate-300">
                              <motion.span
                                animate={{ rotate: open ? 180 : 0 }}
                                transition={reduce ? { duration: 0 } : { duration: 0.2 }}
                                className="inline-block"
                              >
                                <ChevronDown className="w-4 h-4" />
                              </motion.span>
                            </td>
                          </motion.tr>

                          <AnimatePresence initial={false}>
                            {open && (
                              <tr key={`${r.bookingRef}-detail`}>
                                <td colSpan={16} className="p-0">
                                  <motion.div
                                    initial={reduce ? undefined : { height: 0, opacity: 0 }}
                                    animate={reduce ? undefined : { height: 'auto', opacity: 1 }}
                                    exit={reduce ? undefined : { height: 0, opacity: 0 }}
                                    transition={reduce ? { duration: 0 } : { duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                                    className="overflow-hidden bg-slate-50 border-b border-slate-200"
                                  >
                                    <div className="px-5 py-4 grid grid-cols-1 lg:grid-cols-3 gap-5">
                                      <div className="space-y-2">
                                        <h4 className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Tour</h4>
                                        <div className="text-xs text-slate-600 space-y-1">
                                          <div className="flex items-center gap-1.5">
                                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                            {r.destination || r.countryLabel}
                                          </div>
                                          <div>
                                            {formatDate(r.arrivalDate)} → {formatDate(r.departureDate)}
                                            <span className="text-slate-400"> · {r.totalDays} days</span>
                                          </div>
                                          <div>
                                            {r.paxAdults} adult{r.paxAdults === 1 ? '' : 's'}
                                            {r.paxChildren > 0 && `, ${r.paxChildren} child`}
                                            {r.paxInfants > 0 && `, ${r.paxInfants} infant`}
                                          </div>
                                          <div className="text-slate-400">Status: {r.statusLabel}</div>
                                          {r.fileHandler && <div className="text-slate-400">Handler: {r.fileHandler}</div>}
                                        </div>
                                      </div>

                                      <div className="space-y-2">
                                        <h4 className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Reconfirmation</h4>
                                        <div className="text-xs text-slate-600 space-y-1.5">
                                          {/* The Reconfirmation desk's verdict — an AI call, or the final
                                              agenda by WhatsApp / email when the calls could not work. */}
                                          <div className="flex items-center gap-2">
                                            <span className={cn('w-2 h-2 rounded-full', r.deskReconfirm ? 'bg-emerald-500' : r.deskProgress ? 'bg-amber-400' : 'bg-slate-300')} />
                                            Reconfirmation desk — {r.deskReconfirm
                                              ? <span className="font-semibold text-emerald-700">{r.deskReconfirm.emoji} {r.deskReconfirm.label.replace(/^Reconfirmed /, '')}</span>
                                              : r.deskProgress ? r.deskProgress.text.replace(/^Desk: /, '') : 'not on the desk yet'}
                                            <a
                                              href={`/dashboard/te/reconfirmation?ref=${encodeURIComponent(r.bookingRef)}`}
                                              className="ml-auto text-[10px] font-semibold text-violet-600 hover:underline"
                                              onClick={e => e.stopPropagation()}
                                            >
                                              Open desk →
                                            </a>
                                          </div>
                                          {r.deskReconfirm && (
                                            <div className="pl-4 text-[11px] text-slate-500 space-y-0.5">
                                              <div>{deskDetailText(r.deskReconfirm, formatDate)}</div>
                                              {r.deskReconfirm.waStatus && r.deskReconfirm.waStatus !== 'failed' && (
                                                <div className={cn('inline-flex items-center gap-1 font-semibold',
                                                  r.deskReconfirm.waStatus === 'read' ? 'text-sky-600' : 'text-slate-500')}>
                                                  {r.deskReconfirm.waStatus === 'sent' ? '✓' : '✓✓'} WhatsApp {r.deskReconfirm.waStatus}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                          <div className="flex items-center gap-2">
                                            <span className={cn('w-2 h-2 rounded-full', r.clientConfirmed ? 'bg-emerald-500' : 'bg-rose-500')} />
                                            Client confirm — {r.clientConfirmed ? 'done' : 'outstanding'}
                                          </div>
                                          <div className="flex items-center gap-2">
                                            <span className={cn('w-2 h-2 rounded-full', STATE_STYLE[callState(r)].dot)} />
                                            WhatsApp call request — {APPROVAL_LABEL[r.call.approval].toLowerCase()}
                                          </div>
                                          <div className="pl-4 text-[11px] text-slate-500">{callDetail(r)}</div>
                                          <div className="flex items-center gap-2">
                                            <span className={cn('w-2 h-2 rounded-full', r.preTourCall ? 'bg-emerald-500' : 'bg-rose-500')} />
                                            Pre-tour call — {r.preTourCall ? `logged ${formatDate(r.preTourCall.at)}` : 'not logged'}
                                          </div>
                                          {r.preTourCall && (
                                            <div className="pl-4 text-[11px] text-slate-500 space-y-0.5">
                                              {r.preTourCall.outcome && <div>Outcome: {r.preTourCall.outcome}</div>}
                                              {r.preTourCall.sentiment && <div>Sentiment: {r.preTourCall.sentiment}</div>}
                                              <div className="flex flex-wrap gap-x-3">
                                                {([
                                                  ['Dates', r.preTourCall.datesOk],
                                                  ['Flight', r.preTourCall.flightOk],
                                                  ['Pax', r.preTourCall.paxOk],
                                                  ['Contact', r.preTourCall.contactOk],
                                                ] as [string, string | null][])
                                                  .filter(([, v]) => v)
                                                  .map(([k, v]) => <span key={k}>{k}: {v}</span>)}
                                              </div>
                                              {r.preTourCall.requestedChange && (
                                                <div className="text-amber-700">Change asked: {r.preTourCall.requestedChange}</div>
                                              )}
                                              {r.preTourCall.summary && (
                                                <div className="text-slate-500 italic line-clamp-3">{r.preTourCall.summary}</div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      <div className="space-y-2">
                                        <h4 className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Checklist</h4>
                                        <div className="text-xs text-slate-600 space-y-1.5">
                                          <div><span className="font-semibold text-slate-700">Driver / Vendor:</span> {r.driver.detail}</div>
                                          <div><span className="font-semibold text-slate-700">Tickets:</span> {r.tickets.detail}</div>
                                          <div><span className="font-semibold text-slate-700">QC:</span> {r.qc.detail}</div>
                                          <div className={cn('font-semibold', r.ready ? 'text-emerald-600' : 'text-rose-600')}>
                                            {r.ready ? 'Nothing outstanding' : `Outstanding: ${r.outstanding.join(', ')}`}
                                          </div>
                                          {r.amended && (
                                            <div className={cn('mt-2 rounded-lg border p-2 text-[11px]',
                                              r.amended.open ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-600')}>
                                              <div className="flex items-center gap-1.5 font-bold">
                                                <PenLine className="w-3 h-3" />
                                                Amended after agenda confirm{r.amended.total > 1 ? ` · ${r.amended.total} changes` : ''}
                                                <a
                                                  href={`/dashboard/bookings/${encodeURIComponent(r.bookingRef)}/agenda`}
                                                  target="_blank" rel="noreferrer"
                                                  onClick={e => e.stopPropagation()}
                                                  className="ml-auto font-semibold text-violet-700 hover:underline"
                                                >
                                                  {r.amended.open ? 'Review chart →' : 'Open chart →'}
                                                </a>
                                              </div>
                                              <div className="mt-0.5">
                                                {formatDate(r.amended.lastAt.slice(0, 10))} · {r.amended.lastSource}: {r.amended.lastSummary}
                                                {r.amended.lastBy ? ` — by ${r.amended.lastBy}` : ''}
                                              </div>
                                              {r.amended.fields.length > 0 && (
                                                <div className="mt-1 flex flex-wrap gap-1">
                                                  {r.amended.fields.map(f => (
                                                    <span key={f} className="rounded border border-current/20 bg-white/70 px-1 py-px text-[10px] font-semibold">{f}</span>
                                                  ))}
                                                </div>
                                              )}
                                              <div className="mt-1 opacity-80">
                                                {r.amended.open
                                                  ? `${r.amended.open} not reviewed${r.amended.confirmedBy ? ` — ${r.amended.confirmedBy} confirmed the agenda and was emailed` : ''}`
                                                  : r.amended.unlocked && !r.amended.reviewedBy
                                                    ? 'Agenda unlocked since — TE is re-editing it'
                                                    : `Reviewed${r.amended.reviewedBy ? ` by ${r.amended.reviewedBy}` : ''}${r.amended.reviewedAt ? ` on ${formatDate(r.amended.reviewedAt.slice(0, 10))}` : ''}`}
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      {/* The full request, for the row somebody
                                          opened *because* of the badge. */}
                                      {r.cancellation && (r.cancelPending || r.cancelled) && (
                                        <div className={cn(
                                          'lg:col-span-3 rounded-xl border p-3',
                                          r.cancelPending ? waitTone(r.cancellation.waitingDays).ring : 'border-slate-200',
                                          r.cancelPending ? 'bg-orange-50/60' : 'bg-white',
                                        )}>
                                          <h4 className="text-[10px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                                            <Ban className="w-3 h-3" />
                                            {r.cancelPending
                                              ? `Requested to cancel — awaiting accounts approval${r.cancellation.requestedBy === 'AppleSystem' ? ' · cancelled in AppleSystem' : ''}`
                                              : 'Cancellation'}
                                          </h4>
                                          <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-slate-600 sm:grid-cols-4">
                                            <div><span className="text-slate-400">Requested by:</span> {r.cancellation.requestedBy || '—'}</div>
                                            <div>
                                              <span className="text-slate-400">Requested on:</span>{' '}
                                              {r.cancellation.requestedAt ? formatDate(r.cancellation.requestedAt.slice(0, 10)) : '—'}
                                            </div>
                                            <div>
                                              <span className="text-slate-400">Waiting:</span>{' '}
                                              <span className={cn('font-semibold', waitTone(r.cancellation.waitingDays).text)}>
                                                {waitLabel(r.cancellation.waitingDays)}
                                              </span>
                                            </div>
                                            <div><span className="text-slate-400">Held at:</span> {r.cancellation.heldAtLabel || '—'}</div>
                                            <div>
                                              <span className="text-slate-400">Cancellation fee:</span>{' '}
                                              {r.cancellation.feeTotal != null
                                                ? formatCurrency(r.cancellation.feeTotal, r.cancellation.currency ?? 'USD')
                                                : '—'}
                                            </div>
                                            {r.cancellation.decidedAt && (
                                              <div>
                                                <span className="text-slate-400">Decided on:</span>{' '}
                                                {formatDate(r.cancellation.decidedAt.slice(0, 10))}
                                              </div>
                                            )}
                                          </div>
                                          <p className="mt-2 whitespace-pre-wrap text-[11px] text-slate-700">
                                            <span className="text-slate-400">Reason: </span>
                                            {r.cancellation.reason || 'No reason recorded.'}
                                          </p>
                                          {r.cancelPending && (
                                            <p className="mt-2 text-[10px] font-semibold text-orange-800">
                                              Every check above is still being chased on this file. Approve or reject the
                                              request in the Apple Accounts system before more cost is committed.
                                            </p>
                                          )}
                                        </div>
                                      )}
                                      <div className="lg:col-span-3" onClick={e => e.stopPropagation()}>
                                        <GuestCommsPanel r={r} onSent={() => { void load({ silent: true }) }} />
                                      </div>
                                    </div>
                                  </motion.div>
                                </td>
                              </tr>
                            )}
                          </AnimatePresence>
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>

          {!loading && visible.length > 0 && (
            <div className="px-4 py-3 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
              <span>
                Showing {visible.length} tour{visible.length === 1 ? '' : 's'}
                {onlyOutstanding && ' with something outstanding'}
              </span>
              <span className="flex flex-wrap gap-x-3">
                {board?.summary.byCountry.map(c => (
                  <span key={c.country}>
                    {c.label} <span className="font-semibold text-slate-700">{c.bookings}</span>
                  </span>
                ))}
              </span>
            </div>
          )}
        </Card>
      </div>

      {/* ── Column-title counts ───────────────────────────────────────────── */}
      <AnimatePresence>
        {colStats && (
          <ColumnStatsPopover
            key={colStats.column}
            column={colStats.column}
            anchor={colStats.rect}
            rows={visible}
            onClose={closeColStats}
          />
        )}
      </AnimatePresence>

      {/* ── Drill-down ────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {focus && (
          <OpsDrilldown
            key={focus}
            focus={focus}
            anchorDate={from}
            anchorEnd={to}
            countryFilter={countryFilter}
            // Same rows as the board (search included), so the first view needs no fetch.
            initialBoard={board}
            boardFilter={drillFilter}
            boardSearch={search}
            boardFetchParams={{
              ...(includeCancelled ? {} : { cancelled: 'exclude' }),
              ...(includeTest ? {} : { test: 'exclude' }),
            }}
            boardFilterLabels={[
              `${SEGMENTS.find(x => x.key === segment)?.label ?? segment} tab`,
              channel !== 'ALL' ? channel : null,
              checkFilter !== 'ALL' ? CHECK_FILTERS.find(x => x.key === checkFilter)?.label ?? checkFilter : null,
              statusFilter !== 'ALL' ? statusOptions.find(x => x.value === statusFilter)?.label ?? statusFilter : null,
              countryRowFilter !== 'ALL' ? countryOptions.find(x => x.value === countryRowFilter)?.label ?? countryRowFilter : null,
              onlyOutstanding ? 'outstanding only' : null,
              cancelOnly ? 'awaiting cancellation' : null,
              amendFilter !== 'ALL' ? 'amended filter' : null,
              facets.size ? `${facets.size} reconfirmation chip${facets.size === 1 ? '' : 's'}` : null,
              search.trim() ? `search “${search.trim()}”` : null,
            ].filter((x): x is string => Boolean(x))}
            onClose={() => setFocus(null)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
