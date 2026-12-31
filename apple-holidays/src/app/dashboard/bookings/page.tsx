'use client'

import { Suspense, useEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useSearchParams, useRouter } from 'next/navigation'
import {
  Plus, Search, FileText, Loader2, ArrowRight, Users, Calendar,
  ArrowUp, ArrowDown, ArrowUpDown, Clock, MapPin,
  Hash, Trash2, AlertTriangle, ChevronLeft, ChevronRight, X,
  Download, ChevronDown, Table2,
  Cloud, FolderOpen, CheckCircle2, AlertCircle, Sparkles, RefreshCw,
  Hotel, Plane, FerrisWheel, Receipt, Filter, ScrollText,
  FlaskConical, PlaneLanding, FilePlus,
} from 'lucide-react'
import { toast } from 'sonner'
import Header from '@/components/layout/header'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import Button from '@/components/ui/button'
import { formatDate, formatDateTime, formatCurrency } from '@/lib/utils'
import { CountryFlag } from '@/components/ui/country-flag'
import { isB2cBooking } from '@/lib/booking-source'
import { HOTEL_ONLY_LABEL } from '@/lib/hotel-only'
import { FLIGHT_ONLY_LABEL } from '@/lib/flight-only'
import { ACTIVITY_ONLY_LABEL } from '@/lib/activity-only'
import Modal from '@/components/ui/modal'
import VerificationModal from '@/components/security/verification-modal'
import { STATUS_LABELS } from '@/lib/state-machine'
import { TRIP_STATES, TRIP_STATE_LABELS } from '@/lib/trip-state'
import { useSession } from 'next-auth/react'
import { useCountryFilter } from '@/hooks/use-country-filter'
import QuickStatCards, { type QuickStats } from '@/components/bookings/quick-stat-cards'
import LastMinuteBadge from '@/components/bookings/last-minute-badge'
import AsFetchNow from '@/components/bookings/as-fetch-now'
import PaymentStateCell from '@/components/bookings/payment-state-cell'
import ReportCountChip from '@/components/bookings/report-count-chip'
import AgentFilter from '@/components/bookings/agent-filter'
import FilterResultBar, { type ActiveFilter, type FilterBreakdown } from '@/components/bookings/filter-result-bar'
import {
  ConfirmOriginBadge, ConfirmOriginCreatedNote, ConfirmOriginStrip, useConfirmOrigins,
  type ConfirmOriginFilter,
} from '@/components/bookings/confirm-origin'
import { BookingOriginBadge, useBookingOrigins } from '@/components/bookings/booking-sales-source'
import type { InvoicePaymentSummary } from '@/lib/accounts-invoice-db'
import {
  BAR_QUICK_FILTER_LABELS, BAR_QUICK_FILTERS, isQuickFilter, QUICK_FILTER_LABELS,
  QUICK_FILTER_SORT,
  type QuickFilter,
} from '@/lib/booking-quick-filters'
import type { BookingStatus } from '@prisma/client'
import { AMENDED_KIND_LABELS, AMENDED_LABELS, isAmendedFilter, type AmendedFilter, type AmendedReason } from '@/lib/amended-bookings-shared'
import { AmendmentPoster } from '@/components/agenda/amendment-notices'

// Real statuses plus the two derived post-travel states, which the bookings API
// translates into departure-date / feedback conditions.
const STATUSES: { value: string; label: string }[] = [
  ...TRIP_STATES.map(s => ({ value: s as string, label: TRIP_STATE_LABELS[s] })),
  ...(Object.keys(STATUS_LABELS) as BookingStatus[]).map(s => ({ value: s as string, label: STATUS_LABELS[s] })),
]

type SortField = 'arrivalDate' | 'departureDate' | 'createdAt' | 'updatedAt'
type SortDir   = 'asc' | 'desc'
type DateFilter = '' | 'today' | 'this_week' | 'this_month'
type ScanState  = 'idle' | 'scanning' | 'not_found' | 'done' | 'error'

const SCAN_STEPS = [
  { label: 'Searching OneDrive',        desc: 'Looking for booking folder across all configured drives' },
  { label: 'Found booking folder',       desc: 'Located folder — reading TC and PNL documents' },
  { label: 'Extracting booking data',    desc: 'AI is reading documents and building the booking record' },
  { label: 'Building travel agenda',     desc: 'Generating itinerary and agenda from booking details' },
  { label: 'Complete',                   desc: 'Booking successfully imported from OneDrive' },
]

const BOOKING_REF_RE = /^(VN|IS|SG|MY|AH)\d{4,}$/i

const DATE_FILTER_OPTIONS: { value: DateFilter; label: string }[] = [
  { value: '',           label: 'All' },
  { value: 'today',      label: 'Today' },
  { value: 'this_week',  label: 'This Week' },
  { value: 'this_month', label: 'This Month' },
]

const SORT_FIELD_OPTIONS: { value: SortField; label: string }[] = [
  { value: 'arrivalDate',   label: 'Arrival Date' },
  { value: 'departureDate', label: 'Departure Date' },
  { value: 'createdAt',     label: 'Created' },
  { value: 'updatedAt',     label: 'Last Updated' },
]

interface Booking {
  id: string
  bookingRef: string
  agent: string | null
  agentBookingId: string | null
  fileHandler: string | null
  status: BookingStatus
  arrivalDate: string
  departureDate: string
  paxAdults: number
  paxChildren: number
  quotedTotal: string
  currency: string
  createdAt: string
  isNumber: string | null
  passengers: { name: string; isLead: boolean }[]
  createdBy: { name: string; role: string }
  _count: { changeRequests: number }
  pnl: { id: string } | null
  /**
   * Hotel Only — accommodation and nothing else. See `src/lib/hotel-only.ts`.
   */
  hotelOnly?: boolean | null
  hotelOnlyNote?: string | null
  /** Flight Only — air tickets and nothing else. See `src/lib/flight-only.ts`. */
  flightOnly?: boolean | null
  flightOnlyNote?: string | null
  /** Activity Only — activities, no hotels or flights. See `src/lib/activity-only.ts`. */
  activityOnly?: boolean | null
  activityOnlyNote?: string | null
  /**
   * Does a Detailed P&L costing sheet exist for this booking in the Accounts
   * database? `null` means the Accounts DB could not be read — "unknown", which
   * the list shows as no icon rather than as a definite no.
   */
  hasDetailedPnl?: boolean | null
  /**
   * The client invoice's payment state, read out of the accounts database and
   * decorated onto this response server-side. `null` means that database could
   * not be read — "unknown", which the cell shows as a dash rather than as an
   * unpaid booking.
   */
  invoicePayment?: InvoicePaymentSummary | null
  /** An agent's flight from the Aahaas flight portal, not a customer order. */
  flightPortal?: boolean
  /** An Aahaas order whose agent was changed from "Aahaas B2C" to the agency's name. */
  storeOrderRenamed?: boolean
  /**
   * Aahaas B2C store versions (b2c-version-links). `superseded` = an older
   * version replaced by `activeRef`; it only shows when searched for.
   */
  versionLink?: {
    state: 'active' | 'superseded'
    version: number
    total: number
    activeRef: string | null
    replacedRefs: string[]
    amendedOrderId?: number | null
    /** Amended under the same order number (a new version, no new order). */
    amendedSameOrder?: boolean
    quotationNo?: string | null
  } | null
  /** Refreshed from AppleSystem in the last 7 days / waiting for review (see as-update-log). */
  asUpdate?: {
    date?: string
    when?: 'today' | 'yesterday' | 'earlier'
    at?: string
    by?: string
    mode?: 'manual' | 'prearrival' | 'upcoming'
    changed?: string[]
    pendingReason?: 'auto-apply-off' | 'large-change' | 'breaker'
    pendingChanged?: string[]
    pendingNotes?: string[]
    conflict?: boolean
  } | null
  guestFeedback: { submittedAt: string } | null
  /** TE agenda seal: sealed = confirmed by `by`; !sealed = slid back by `by`; null = never confirmed. */
  agendaConfirm?: { sealed: boolean; by: string | null; at: string | null } | null
  /** Why the row is on the Amended list — only while that filter is on. */
  amended?: AmendedReason[] | null
  tourAgenda: {
    id: string
    items?: { location: string; fromPoint: string | null; toPoint: string | null; details: string | null }[]
  } | null
  operationCountry: string | null
  // Deep-search context fields (only present when contentSearch is active)
  flights?: { flightNo: string; airline: string | null; fromApt: string; toApt: string }[]
  accommodations?: { hotel: string; city: string }[]
  itineraryItems?: { title: string; description: string | null }[]
  /** Deep search by mobile number: the guest/agent numbers that matched. */
  phoneHits?: { side: 'guest' | 'agent'; label: string; number: string }[]
}

interface MatchSnippet {
  type: 'passenger' | 'flight' | 'hotel' | 'itinerary' | 'agenda' | 'guestPhone' | 'agentPhone'
  label: string
  text: string
}

/** Same rule as the API: digits and + - ( ) . spaces, at least 7 digits. */
const isPhoneLike = (v: string) => /^[\d\s+\-().]+$/.test(v.trim()) && v.replace(/\D/g, '').length >= 7

function getMatchSnippets(b: Booking, query: string): MatchSnippet[] {
  if (!query) return []
  const q = query.toLowerCase()
  const snippets: MatchSnippet[] = []

  b.phoneHits?.forEach(h => {
    snippets.push({ type: h.side === 'agent' ? 'agentPhone' : 'guestPhone', label: h.label, text: h.number })
  })

  b.passengers?.forEach(p => {
    if (p.name.toLowerCase().includes(q))
      snippets.push({ type: 'passenger', label: 'Passenger', text: p.name })
  })

  b.flights?.forEach(f => {
    const raw = [f.flightNo, f.airline, f.fromApt, f.toApt].filter(Boolean).join(' ')
    if (raw.toLowerCase().includes(q))
      snippets.push({ type: 'flight', label: 'Flight', text: `${f.flightNo} · ${f.fromApt} → ${f.toApt}${f.airline ? ` (${f.airline})` : ''}` })
  })

  b.accommodations?.forEach(a => {
    if ((a.hotel + ' ' + a.city).toLowerCase().includes(q))
      snippets.push({ type: 'hotel', label: 'Hotel', text: `${a.hotel}, ${a.city}` })
  })

  b.itineraryItems?.forEach(it => {
    const haystack = (it.title + ' ' + (it.description ?? '')).toLowerCase()
    if (haystack.includes(q)) {
      const src = it.title.toLowerCase().includes(q) ? it.title : (it.description ?? '')
      snippets.push({ type: 'itinerary', label: 'Itinerary', text: snippet(src, q) })
    }
  })

  b.tourAgenda?.items?.forEach(item => {
    const parts = [item.location, item.fromPoint, item.toPoint].filter(Boolean) as string[]
    const base = parts.join(' → ')
    const haystack = (base + ' ' + (item.details ?? '')).toLowerCase()
    if (haystack.includes(q)) {
      const src = base.toLowerCase().includes(q) ? base : (item.details ?? '')
      snippets.push({ type: 'agenda', label: 'Agenda', text: snippet(src, q) })
    }
  })

  return snippets.slice(0, 6)
}

function snippet(text: string, query: string, pad = 28): string {
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return text.slice(0, 80)
  const start = Math.max(0, idx - pad)
  const end   = Math.min(text.length, idx + query.length + pad)
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return <>{text}</>
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-yellow-200 text-yellow-900 font-semibold rounded-sm px-0.5 not-italic">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  )
}

const SNIPPET_STYLE: Record<MatchSnippet['type'], string> = {
  passenger: 'bg-violet-50 text-violet-700 border-violet-200',
  flight:    'bg-sky-50    text-sky-700    border-sky-200',
  hotel:     'bg-amber-50  text-amber-700  border-amber-200',
  itinerary: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  agenda:    'bg-blue-50   text-blue-700   border-blue-200',
  guestPhone: 'bg-teal-50  text-teal-700   border-teal-200',
  agentPhone: 'bg-rose-50  text-rose-700   border-rose-200',
}

const SNIPPET_ICON: Record<MatchSnippet['type'], string> = {
  passenger: '👤',
  flight:    '✈️',
  hotel:     '🏨',
  itinerary: '📋',
  agenda:    '📍',
  guestPhone: '📱',
  agentPhone: '🧑‍💼',
}

const COUNTRY_BADGE: Record<string, { label: string; color: string }> = {
  VIETNAM:            { label: 'Vietnam',   color: 'bg-red-500/10 text-red-400 border-red-500/20' },
  SRILANKA:           { label: 'Sri Lanka', color: 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20' },
  SINGAPORE:          { label: 'Singapore', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
  MALAYSIA:           { label: 'Malaysia',  color: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
  SINGAPORE_MALAYSIA: { label: 'SG & MY',   color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
  ALL:                { label: 'All',       color: 'bg-slate-500/10 text-slate-400 border-slate-500/20' },
}

/** Sales-channel badge. B2C bookings come from the Aahaas storefront. */
const SOURCE_BADGE: Record<string, { label: string; color: string }> = {
  B2B: { label: 'B2B', color: 'bg-slate-500/10 text-slate-400 border-slate-500/20' },
  B2C: { label: 'Aahaas B2C', color: 'bg-fuchsia-500/10 text-fuchsia-400 border-fuchsia-500/20' },
  B2C_PORTAL: { label: 'B2C Flight Portal', color: 'bg-indigo-50 text-indigo-600 border-indigo-200' },
}

/** The source filter's options, also used for its "active filter" pill. */
const SOURCE_FILTER_LABELS: Record<string, string> = {
  B2B: 'B2B — Agents',
  B2C: 'B2C — Aahaas',
  B2C_PORTAL: 'B2C — Flight Portal',
}

function SortIcon({ field, sortBy, sortDir }: { field: SortField; sortBy: SortField; sortDir: SortDir }) {
  if (sortBy !== field) return <ArrowUpDown className="w-3 h-3 ml-1 opacity-25 inline" />
  return sortDir === 'asc'
    ? <ArrowUp   className="w-3 h-3 ml-1 text-brand-600 inline" />
    : <ArrowDown className="w-3 h-3 ml-1 text-brand-600 inline" />
}

/** Tone palettes for `FilterSwitch`, off-state first. */
const SWITCH_TONE = {
  amber: { on: 'bg-amber-50 text-amber-800 border-amber-300', track: 'bg-amber-500' },
  teal:  { on: 'bg-teal-50 text-teal-800 border-teal-300',    track: 'bg-teal-500' },
  violet: { on: 'bg-violet-50 text-violet-800 border-violet-300', track: 'bg-violet-500' },
  sky:   { on: 'bg-sky-50 text-sky-800 border-sky-300',        track: 'bg-sky-500' },
} as const

/**
 * A labelled on/off switch for a narrowing filter.
 *
 * Reads as a physical toggle rather than a chip, because that is what it is:
 * flipping it changes the population of the list, and a chip would sit
 * ambiguously among the dropdowns beside it. Off is deliberately quiet — the
 * unfiltered list is the normal state and should not look filtered.
 */
const AS_FIELD_LABEL: Record<string, string> = {
  arrivalDate: 'arrival', departureDate: 'departure', paxAdults: 'adults', paxChildren: 'children',
  quotedTotal: 'total', agent: 'agent', fileHandler: 'file handler', itinerary: 'itinerary',
  accommodations: 'hotels', passengers: 'guests', terms: 'terms', packageIncludes: 'includes',
  packageExcludes: 'excludes', valueAddedServices: 'value-added', contactEmail: 'contact email',
  leadGuest: 'lead guest',
}

/**
 * "Updated from AS" row badge: when the booking was last refreshed from the
 * API (and what changed), or that an update is waiting for someone. Absent when
 * neither is true — the unremarkable default.
 */
function AsUpdateBadge({ u }: { u: Booking['asUpdate'] }) {
  if (!u) return null
  const names = (xs?: string[]) => (xs ?? []).map(x => AS_FIELD_LABEL[x] ?? x).join(', ')
  const waiting = !!u.pendingReason || !!u.conflict
  return (
    <>
      {u.when && (
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border ${
            u.when === 'earlier' ? 'bg-sky-50 text-sky-600 border-sky-200' : 'bg-sky-600 text-white border-sky-600'
          }`}
          title={`Refreshed from AppleSystem ${u.at ? formatDateTime(u.at) : ''} by ${u.by ?? 'the system'} — changed: ${names(u.changed) || 'content'}`}
        >
          <RefreshCw className="w-2.5 h-2.5" />
          AS updated · {u.when === 'earlier' ? u.date : u.when}
        </span>
      )}
      {waiting && (
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 border border-amber-300"
          title={
            u.pendingReason
              ? `AppleSystem has an update that was not applied (${u.pendingReason === 'auto-apply-off' ? 'auto-apply is off' : u.pendingReason === 'breaker' ? 'held by the safety breaker' : 'large change'}): ${names(u.pendingChanged)}${u.pendingNotes?.length ? ` — ${u.pendingNotes.join('; ')}` : ''}. Open the booking → Fetch Data from API to review.`
              : 'A hand-edited field differs from AppleSystem — open the booking to Replace or Skip.'
          }
        >
          <AlertTriangle className="w-2.5 h-2.5" /> AS update · review
        </span>
      )}
    </>
  )
}

function FilterSwitch({
  on, onChange, icon, label, tone, title,
}: {
  on: boolean
  onChange: (v: boolean) => void
  icon: React.ReactNode
  label: string
  tone: keyof typeof SWITCH_TONE
  title: string
}) {
  const t = SWITCH_TONE[tone]
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      title={title}
      className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm font-semibold whitespace-nowrap transition-colors ${
        on ? t.on : 'bg-white text-slate-500 border-slate-300 hover:border-slate-400'
      }`}
    >
      {icon}
      {label}
      <span className={`relative w-7 h-4 rounded-full transition-colors ${on ? t.track : 'bg-slate-300'}`}>
        <span
          className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-all ${on ? 'left-3.5' : 'left-0.5'}`}
        />
      </span>
    </button>
  )
}

/** Where the list keeps its filters for this browser tab, so coming back restores them. */
const FILTER_STORE_KEY = 'ops:all-bookings:filters:v1'
type AgendaConfirmFilter = '' | 'confirmed' | 'pending' | 'none'
const AGENDA_CONFIRM_LABELS: Record<Exclude<AgendaConfirmFilter, ''>, string> = {
  confirmed: 'Agenda confirmed',
  pending: 'Agenda not confirmed',
  none: 'No agenda yet',
}

/** Agenda column: has a TE user confirmed (sealed) the Movement Chart, and who. */
function AgendaConfirmBadge({ confirm, hasAgenda }: {
  confirm: Booking['agendaConfirm']
  hasAgenda: boolean
}) {
  if (confirm?.sealed) {
    return (
      <span
        className="inline-flex flex-col px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-[11px] leading-tight text-emerald-800 max-w-[170px]"
        title={`Agenda confirmed by ${confirm.by ?? 'Travel Experience'}${confirm.at ? ` on ${formatDateTime(confirm.at)}` : ''}`}
      >
        <span className="font-semibold">✓ Confirmed</span>
        <span className="truncate">by {confirm.by ?? 'Travel Experience'}</span>
        {confirm.at && <span className="text-[10px] text-emerald-600">{formatDateTime(confirm.at)}</span>}
      </span>
    )
  }
  if (!hasAgenda) return null
  return (
    <span
      className="inline-flex flex-col px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-[11px] leading-tight text-amber-800 max-w-[170px]"
      title={confirm && !confirm.sealed
        ? `Agenda was confirmed, then unlocked${confirm.by ? ` by ${confirm.by}` : ''}${confirm.at ? ` on ${formatDateTime(confirm.at)}` : ''} — not confirmed now`
        : 'No Travel Experience user has confirmed this agenda yet'}
    >
      <span className="font-semibold">Not confirmed</span>
      {confirm && !confirm.sealed && <span className="truncate">unlocked{confirm.by ? ` by ${confirm.by}` : ''}</span>}
    </span>
  )
}

function BookingsPageInner({ seed }: { seed: URLSearchParams }) {
  const { data: session } = useSession()
  const router = useRouter()
  // Initial filters: the URL when it carries any (deep links win), otherwise
  // the filters this tab last used — see BookingsPageGate.
  const searchParams = seed
  const { countryFilter } = useCountryFilter()

  const [bookings, setBookings]         = useState<Booking[]>([])
  const [total, setTotal]               = useState(0)
  const [loading, setLoading]           = useState(true)
  // Unified search input — routes to either 'search' or 'refSearch' based on input type
  const [displaySearch, setDisplaySearch] = useState(searchParams.get('search') || searchParams.get('refSearch') || '')
  const [search, setSearch]             = useState(searchParams.get('search') ?? '')
  const [refSearch, setRefSearch]       = useState(searchParams.get('refSearch') ?? '')
  const [contentSearch, setContentSearch] = useState(searchParams.get('contentSearch') ?? '')
  // Deep search by mobile number: '' = guest + agent numbers, or one side only.
  const [phoneSide, setPhoneSide] = useState<'' | 'guest' | 'agent'>(
    searchParams.get('phoneSide') === 'guest' || searchParams.get('phoneSide') === 'agent' ? searchParams.get('phoneSide') as 'guest' | 'agent' : '')
  const deepIsPhone = isPhoneLike(contentSearch)
  const [showDownloadMenu, setShowDownloadMenu] = useState(false)
  const [downloadingExcel, setDownloadingExcel] = useState(false)
  const downloadMenuRef = useRef<HTMLDivElement>(null)
  const [status, setStatus]             = useState(searchParams.get('status') ?? '')
  const [source, setSource]             = useState(searchParams.get('source') ?? '')
  const [agents, setAgents]             = useState<string[]>(() => searchParams.getAll('agent'))
  // Two independent switches, each a plain on/off rather than a third dropdown:
  // they answer "show me only X", not "which kind of X".
  const [hotelOnlyFilter, setHotelOnlyFilter] = useState(searchParams.get('hotelOnly') === '1')
  const [flightOnlyFilter, setFlightOnlyFilter] = useState(searchParams.get('flightOnly') === '1')
  const [activityOnlyFilter, setActivityOnlyFilter] = useState(searchParams.get('activityOnly') === '1')
  const [detailedPnlFilter, setDetailedPnlFilter] = useState(searchParams.get('detailedPnl') === '1')
  // Test bookings (shared Test Bookings register) are hidden by default; this
  // switch lists only them. `testHidden` is how many the filters left out.
  const [testsOnly, setTestsOnly] = useState(searchParams.get('tests') === 'only')
  // TE agenda seal — confirmed / not confirmed / no agenda.
  const [agendaConfirm, setAgendaConfirm] = useState<AgendaConfirmFilter>(() => {
    const v = searchParams.get('agendaConfirm') ?? ''
    return v === 'confirmed' || v === 'pending' || v === 'none' ? v : ''
  })
  // Amended bookings — all, or one kind of amendment.
  const [amended, setAmended] = useState<AmendedFilter | ''>(() => {
    const v = searchParams.get('amended')
    return isAmendedFilter(v) ? v : ''
  })
  // "Updated from AppleSystem" — today / yesterday / last 7 days / needs review.
  // Seeded from the URL so the Upcoming Updates tab can deep-link here.
  const [asUpdated, setAsUpdated] = useState<string>(() => {
    const v = searchParams.get('asUpdated') ?? ''
    return ['today', 'yesterday', '7d', 'review'].includes(v) ? v : ''
  })
  const [testHidden, setTestHidden] = useState(0)
  // Flights agents bought on the store's portal (source "B2B Agent Portal") are
  // hidden by default; this switch lists them too. Searches always find them.
  const [showPortal, setShowPortal] = useState(searchParams.get('portal') === 'show')
  const [portalHidden, setPortalHidden] = useState(0)
  /** Result bar: the matches split by status / country / channel, and the "out of" total. */
  const [breakdown, setBreakdown] = useState<FilterBreakdown | null | undefined>(undefined)
  /** False when the Accounts DB could not be reached on the last fetch. */
  const [pnlChecked, setPnlChecked] = useState(true)
  /** False when the accounts ledger could not be read for this page of rows. */
  const [invoiceChecked, setInvoiceChecked] = useState(true)
  const [dateFilter, setDateFilter]   = useState<DateFilter>((searchParams.get('dateFilter') ?? '') as DateFilter)
  // Date range and basis are seeded from the URL so a deep link — e.g. the one
  // OPS_AI builds for "arrivals on 1 July" — lands on an already-filtered list.
  const [dateBasis, setDateBasis]     = useState<'arrivalDate' | 'createdAt'>(
    searchParams.get('dateField') === 'createdAt' ? 'createdAt' : 'arrivalDate',
  )
  const [dateFrom, setDateFrom]       = useState(searchParams.get('dateFrom') ?? '')
  const [dateTo, setDateTo]           = useState(searchParams.get('dateTo') ?? '')
  const [sortBy, setSortBy]           = useState<SortField>((searchParams.get('sortBy') ?? 'createdAt') as SortField)
  const [sortDir, setSortDir]         = useState<SortDir>((searchParams.get('sortDir') ?? 'desc') as SortDir)
  const [page, setPage]               = useState(() => Math.max(1, parseInt(searchParams.get('page') ?? '1') || 1))
  const [limit, setLimit]             = useState(() => {
    const n = parseInt(searchParams.get('limit') ?? '50')
    return [20, 50, 100, 200].includes(n) ? n : 50
  })

  // ── Operational quick filter (the stat cards) ─────────────────────────────
  // Seeded from the URL so "on ground right now" is a shareable deep link.
  const initialQuick = searchParams.get('quick')
  const [quick, setQuick] = useState<QuickFilter | null>(
    initialQuick && isQuickFilter(initialQuick) ? initialQuick : null,
  )
  /**
   * The daily report's own window, when the list has been asked to show the
   * bookings behind that figure rather than the ones filed in the day.
   *
   * It deliberately does not clear the date filters that produced it: those are
   * what keep the count-check chip on screen, and the chip is where the way
   * back lives. While this is set the query ignores them instead — see
   * `fetchBookings` — and the banner above the table says which question the
   * rows are answering.
   */
  const [cohort, setCohort] = useState<{ from: string; to: string } | null>(null)

  const [quickStats, setQuickStats]     = useState<QuickStats | null>(null)
  const [quickLoading, setQuickLoading] = useState(true)

  // ── Multi-select state ────────────────────────────────────────────────────
  const [selected, setSelected]       = useState<Set<string>>(new Set())
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting]       = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // The exact selection the emailed code will be bound to. Frozen when the user
  // asks to delete, so changing the selection behind the prompt cannot widen
  // what the code approves — the server rejects it if the sets differ.
  const [deleteVerifyRefs, setDeleteVerifyRefs] = useState<string[] | null>(null)

  // ── OneDrive auto-scan state ──────────────────────────────────────────────
  const [scanState, setScanState]           = useState<ScanState>('idle')
  const [scanStep, setScanStep]             = useState(0)
  const [scanError, setScanError]           = useState<string | null>(null)
  const [scanBookingRef, setScanBookingRef] = useState<string | null>(null)
  const scanSearchRef  = useRef<string>('')
  const autoScanTimer  = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ── Auto-booking-create today banner ────────────────────────────────────
  interface AutoJobSummary { id: string; targetDate: string; totalCreated: number; totalUpdated: number; totalErrors: number; completedAt: string }
  const [todayJob, setTodayJob]           = useState<AutoJobSummary | null>(null)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  useEffect(() => {
    fetch('/api/admin/onedrive-booking-auto/today')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.job) setTodayJob(d.job) })
      .catch(() => {})
  }, [])

  const normalizedSearch   = displaySearch.trim()
  const isBookingRefSearch = BOOKING_REF_RE.test(normalizedSearch)

  const fetchBookings = useCallback(async () => {
    setLoading(true)
    setSelected(new Set())   // clear selection on every fetch
    const params = new URLSearchParams()
    if (search)                                         params.set('search',        search)
    if (refSearch)                                      params.set('refSearch',     refSearch)
    if (contentSearch)                                  params.set('contentSearch', contentSearch)
    if (contentSearch && deepIsPhone && phoneSide) params.set('phoneSide', phoneSide)
    if (status)                                         params.set('status',        status)
    if (source)                                         params.set('source',        source)
    for (const a of agents)                             params.append('agent',      a)
    if (hotelOnlyFilter)                                params.set('hotelOnly',     '1')
    if (flightOnlyFilter)                               params.set('flightOnly',    '1')
    if (activityOnlyFilter)                             params.set('activityOnly',  '1')
    if (detailedPnlFilter)                              params.set('detailedPnl',   '1')
    if (testsOnly)                                      params.set('tests',         'only')
    if (!showPortal)                                    params.set('hidePortal',    '1')
    if (asUpdated)                                      params.set('asUpdated',     asUpdated)
    if (amended)                                        params.set('amended',       amended)
    if (agendaConfirm)                                  params.set('agendaConfirm', agendaConfirm)
    if (countryFilter && countryFilter !== 'ALL')       params.set('country',       countryFilter)
    // The cohort *is* a date question, asked of the accounts ledger rather than
    // of this column — so it replaces the date filters instead of intersecting
    // with them. Intersecting would drop the bookings entered on a later day,
    // which are the whole reason somebody opened this list.
    if (cohort) {
      params.set('cohortFrom', cohort.from)
      params.set('cohortTo',   cohort.to)
    } else {
      if (dateFilter)                                   params.set('dateFilter',    dateFilter)
      if (dateFilter || dateFrom || dateTo)             params.set('dateField',     dateBasis)
      if (dateFrom)                                     params.set('dateFrom',      dateFrom)
      if (dateTo)                                       params.set('dateTo',        dateTo)
      if (quick)                                        params.set('quick',         quick)
    }
    params.set('sortBy',  sortBy)
    params.set('sortDir', sortDir)
    params.set('page',    String(page))
    params.set('limit',   String(limit))
    // This is the one place cancelled bookings are still listed (shaded + red).
    params.set('includeCancelled', '1')
    params.set('breakdown', '1')
    try {
      const res  = await fetch(`/api/bookings?${params}`)
      const json = await res.json()
      if (json.success) {
        setBookings(json.data.bookings)
        setTotal(json.data.total)
        setPnlChecked(json.data.detailedPnlChecked !== false)
        setInvoiceChecked(json.data.invoicePaymentChecked !== false)
        setTestHidden(Number(json.data.testHidden ?? 0))
        setPortalHidden(Number(json.data.portalHidden ?? 0))
        setBreakdown(json.data.breakdown ?? null)
      } else if (json.error) {
        toast.error(json.error)
      }
    } finally {
      setLoading(false)
    }
  }, [search, refSearch, contentSearch, phoneSide, status, source, agents, hotelOnlyFilter, flightOnlyFilter, activityOnlyFilter, detailedPnlFilter, testsOnly, showPortal, asUpdated, amended, agendaConfirm, dateFilter, dateBasis, dateFrom, dateTo, sortBy, sortDir, countryFilter, quick, cohort, page, limit])

  // Remember the filters for this tab, so leaving for a booking (or any other
  // page) and coming back to All Bookings lands on the same list. Country is
  // the sidebar's own setting and is kept there.
  useEffect(() => {
    const p = new URLSearchParams()
    if (search)            p.set('search',        search)
    if (refSearch)         p.set('refSearch',     refSearch)
    if (contentSearch)     p.set('contentSearch', contentSearch)
    if (contentSearch && deepIsPhone && phoneSide) p.set('phoneSide', phoneSide)
    if (status)            p.set('status',        status)
    if (source)            p.set('source',        source)
    for (const a of agents) p.append('agent',     a)
    if (hotelOnlyFilter)   p.set('hotelOnly',     '1')
    if (flightOnlyFilter)  p.set('flightOnly',    '1')
    if (activityOnlyFilter) p.set('activityOnly',  '1')
    if (detailedPnlFilter) p.set('detailedPnl',   '1')
    if (testsOnly)         p.set('tests',         'only')
    if (showPortal)        p.set('portal',        'show')
    if (asUpdated)         p.set('asUpdated',     asUpdated)
    if (amended)           p.set('amended',       amended)
    if (agendaConfirm)     p.set('agendaConfirm', agendaConfirm)
    if (quick)             p.set('quick',         quick)
    if (dateFilter)        p.set('dateFilter',    dateFilter)
    if (dateFilter || dateFrom || dateTo) p.set('dateField', dateBasis)
    if (dateFrom)          p.set('dateFrom',      dateFrom)
    if (dateTo)            p.set('dateTo',        dateTo)
    p.set('sortBy',  sortBy)
    p.set('sortDir', sortDir)
    if (page > 1)          p.set('page',          String(page))
    if (limit !== 50)      p.set('limit',         String(limit))
    try { sessionStorage.setItem(FILTER_STORE_KEY, p.toString()) } catch { /* private mode / full — just not remembered */ }
  }, [search, refSearch, contentSearch, phoneSide, status, source, agents, hotelOnlyFilter, flightOnlyFilter, activityOnlyFilter, detailedPnlFilter, testsOnly, showPortal, asUpdated, amended, agendaConfirm, quick, dateFilter, dateBasis, dateFrom, dateTo, sortBy, sortDir, page, limit])

  // Card counts follow the scope filters only (country + channel) — never the
  // search box — so the row of numbers stays a steady operational readout.
  const fetchQuickStats = useCallback(async () => {
    setQuickLoading(true)
    const params = new URLSearchParams()
    if (countryFilter && countryFilter !== 'ALL') params.set('country', countryFilter)
    if (source)                                   params.set('source',  source)
    if (!showPortal)                              params.set('hidePortal', '1')
    try {
      const res  = await fetch(`/api/bookings/quick-stats?${params}`)
      const json = await res.json()
      if (json.success) setQuickStats(json.data.stats)
    } catch {
      /* leave the previous numbers on screen rather than blanking the row */
    } finally {
      setQuickLoading(false)
    }
  }, [countryFilter, source, showPortal])

  useEffect(() => { fetchQuickStats() }, [fetchQuickStats])

  /**
   * Card click. The bucket already carries its own date meaning, so the manual
   * date filters are cleared to stop the two from silently intersecting, and
   * the sort is switched to whatever reads best for that bucket.
   */
  function selectQuick(next: QuickFilter | null) {
    setQuick(next)
    setCohort(null)
    setPage(1)
    if (next) {
      setDateFilter('')
      setDateFrom('')
      setDateTo('')
      setSortBy(QUICK_FILTER_SORT[next].sortBy)
      setSortDir(QUICK_FILTER_SORT[next].sortDir)
    }
  }

  // Close download menu on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setShowDownloadMenu(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  // Touching the date filters is asking the list's own question again, so the
  // report's window steps aside rather than silently outranking them.
  useEffect(() => { setCohort(null) }, [dateFilter, dateFrom, dateTo, dateBasis])

  useEffect(() => { fetchBookings() }, [fetchBookings])

  // Reset scan when the unified search input changes
  useEffect(() => {
    setScanState('idle')
    setScanStep(0)
    setScanError(null)
    setScanBookingRef(null)
  }, [displaySearch])

  // Auto-trigger OneDrive scan (debounced 1.2 s) when no results + ref-like query
  useEffect(() => {
    if (autoScanTimer.current) clearTimeout(autoScanTimer.current)

    if (!loading && bookings.length === 0 && isBookingRefSearch && scanState === 'idle') {
      autoScanTimer.current = setTimeout(() => {
        const ref = normalizedSearch.replace(/\s+/g, '').toUpperCase()
        scanSearchRef.current = ref
        void runOneDriveScan(ref)
      }, 1200)
    }

    return () => { if (autoScanTimer.current) clearTimeout(autoScanTimer.current) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bookings.length, isBookingRefSearch, scanState, normalizedSearch])

  async function runOneDriveScan(bookingRef: string) {
    setScanState('scanning')
    setScanStep(0)
    setScanError(null)
    setScanBookingRef(bookingRef)

    // Fake step progression while the API call runs
    const t1 = setTimeout(() => setScanStep(s => Math.max(s, 1)),  3500)
    const t2 = setTimeout(() => setScanStep(s => Math.max(s, 2)),  9000)
    const t3 = setTimeout(() => setScanStep(s => Math.max(s, 3)), 15000)

    try {
      const res  = await fetch('/api/onedrive/sync', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ bookingRef }),
      })
      const json = await res.json()
      clearTimeout(t1); clearTimeout(t2); clearTimeout(t3)

      // Ignore result if user has already changed the search
      if (scanSearchRef.current !== bookingRef) return

      if (!json.success) {
        setScanState('error')
        setScanError(json.error ?? 'Scan failed — please try again')
        return
      }

      const tot = (json.data?.total ?? {}) as Record<string, number>
      const scanCreated = (tot.bookingsCreated ?? 0) > 0 || (tot.bookingsUpdated ?? 0) > 0

      // Also check if the booking exists in DB regardless of scan result
      // (background cron may have created it, or it already existed)
      let existsInDb = false
      try {
        const chk  = await fetch(`/api/bookings?refSearch=${encodeURIComponent(bookingRef)}&limit=1`)
        const chkJ = await chk.json()
        existsInDb = chkJ.success && (chkJ.data?.total ?? 0) > 0
      } catch { /* ignore check failure */ }

      if (scanCreated || existsInDb) {
        setScanStep(4)
        setScanState('done')
        setTimeout(() => fetchBookings(), 900)
      } else {
        setScanStep(s => Math.max(s, 1))
        setScanState('not_found')
      }
    } catch {
      clearTimeout(t1); clearTimeout(t2); clearTimeout(t3)
      if (scanSearchRef.current === bookingRef) {
        setScanState('error')
        setScanError('Network error — please try again')
      }
    }
  }

  // Unified search handler — routes ref-like input to refSearch, text to search
  function handleUnifiedSearch(value: string) {
    setDisplaySearch(value)
    setPage(1)
    const trimmed = value.trim()
    // Ref-like: VN12345, IS48231, SG001, 4-digit IS number etc.
    if (BOOKING_REF_RE.test(trimmed) || /^[A-Za-z]{1,3}\d{3,}$/.test(trimmed) || /^\d{4,}$/.test(trimmed)) {
      setRefSearch(trimmed.toUpperCase())
      setSearch('')
    } else {
      setSearch(value)
      setRefSearch('')
    }
  }

  function toggleSort(field: SortField) {
    setPage(1)
    if (sortBy === field) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setSortBy(field)
      setSortDir('desc')
    }
  }

  function clearDateRange() {
    setDateFrom('')
    setDateTo('')
    setPage(1)
  }

  const totalPages = Math.max(1, Math.ceil(total / limit))
  const pageFrom   = total === 0 ? 0 : (page - 1) * limit + 1
  const pageTo     = Math.min(page * limit, total)

  // ── Result bar: every filter that is narrowing the list, each removable ────
  const AS_UPDATED_LABELS: Record<string, string> = {
    today: 'Updated from AS · today', yesterday: 'Updated from AS · yesterday',
    '7d': 'Updated from AS · last 7 days', review: 'AS update · needs review',
  }
  const COUNTRY_NAMES: Record<string, string> = {
    VIETNAM: 'Vietnam', SRILANKA: 'Sri Lanka', SINGAPORE: 'Singapore', MALAYSIA: 'Malaysia', SINGAPORE_MALAYSIA: 'Singapore / Malaysia',
  }
  const dateWord = dateBasis === 'createdAt' ? 'Created' : 'Arrival'
  const activeFilters: ActiveFilter[] = [
    ...(countryFilter && countryFilter !== 'ALL'
      ? [{ key: 'country', label: `Country: ${COUNTRY_NAMES[countryFilter] ?? countryFilter}` }] : []),
    ...(search || refSearch
      ? [{ key: 'search', label: `Search: “${displaySearch.trim() || search || refSearch}”`,
          onClear: () => { setDisplaySearch(''); setSearch(''); setRefSearch(''); setPage(1) } }] : []),
    ...(contentSearch
      ? [{ key: 'deep', label: `Deep search${deepIsPhone && phoneSide ? ` (${phoneSide} mobile)` : ''}: “${contentSearch}”`, onClear: () => { setContentSearch(''); setPage(1) } }] : []),
    ...(status
      ? [{ key: 'status', label: `Status: ${STATUSES.find(s => s.value === status)?.label ?? status}`, onClear: () => { setStatus(''); setPage(1) } }] : []),
    ...(source
      ? [{ key: 'source', label: SOURCE_FILTER_LABELS[source] ?? source, onClear: () => { setSource(''); setPage(1) } }] : []),
    ...agents.map(a => ({ key: `agent-${a}`, label: `Agent: ${a}`, onClear: () => { setAgents(agents.filter(x => x !== a)); setPage(1) } })),
    ...(asUpdated
      ? [{ key: 'as', label: AS_UPDATED_LABELS[asUpdated] ?? asUpdated, onClear: () => { setAsUpdated(''); setPage(1) } }] : []),
    ...(amended ? [{ key: 'amended', label: AMENDED_LABELS[amended], onClear: () => { setAmended(''); setPage(1) } }] : []),
    ...(hotelOnlyFilter ? [{ key: 'hotel', label: HOTEL_ONLY_LABEL, onClear: () => { setHotelOnlyFilter(false); setPage(1) } }] : []),
    ...(flightOnlyFilter ? [{ key: 'flight', label: FLIGHT_ONLY_LABEL, onClear: () => { setFlightOnlyFilter(false); setPage(1) } }] : []),
    ...(activityOnlyFilter ? [{ key: 'activity', label: ACTIVITY_ONLY_LABEL, onClear: () => { setActivityOnlyFilter(false); setPage(1) } }] : []),
    ...(detailedPnlFilter ? [{ key: 'pnl', label: 'Detailed P&L', onClear: () => { setDetailedPnlFilter(false); setPage(1) } }] : []),
    ...(testsOnly ? [{ key: 'tests', label: 'Test bookings only', onClear: () => { setTestsOnly(false); setPage(1) } }] : []),
    ...(agendaConfirm ? [{ key: 'agendaConfirm', label: AGENDA_CONFIRM_LABELS[agendaConfirm], onClear: () => { setAgendaConfirm(''); setPage(1) } }] : []),
    ...(cohort
      ? [{ key: 'cohort', label: `Daily report: ${cohort.from === cohort.to ? cohort.from : `${cohort.from} → ${cohort.to}`}`, onClear: () => { setCohort(null); setPage(1) } }]
      : [
          ...(quick ? [{ key: 'quick', label: QUICK_FILTER_LABELS[quick], onClear: () => selectQuick(null) }] : []),
          ...(dateFilter && !dateFrom && !dateTo
            ? [{ key: 'period', label: `${dateWord}: ${DATE_FILTER_OPTIONS.find(o => o.value === dateFilter)?.label ?? dateFilter}`,
                onClear: () => { setDateFilter(''); setPage(1) } }] : []),
          ...(dateFrom || dateTo
            ? [{ key: 'range', label: `${dateWord}: ${dateFrom || '…'} → ${dateTo || '…'}`, onClear: clearDateRange }] : []),
        ]),
  ]
  function clearAllFilters() {
    setDisplaySearch(''); setSearch(''); setRefSearch(''); setContentSearch('')
    setStatus(''); setSource(''); setAgents([]); setAsUpdated(''); setAmended('')
    setHotelOnlyFilter(false); setFlightOnlyFilter(false); setActivityOnlyFilter(false); setDetailedPnlFilter(false); setTestsOnly(false); setShowPortal(false)
    setAgendaConfirm('')
    setCohort(null); setQuick(null); setDateFilter(''); setDateFrom(''); setDateTo('')
    setPage(1)
  }

  // ── Selection helpers ─────────────────────────────────────────────────────
  const allRefs      = bookings.map(b => b.bookingRef)
  // NEW vs RE-CONFIRMED (Apple quote history) for recent rows on this page.
  const { origins: confirmOrigins, loading: confirmLoading } = useConfirmOrigins(bookings)
  // Booking source: Apple New AI System / Old Apple System, or the Aahaas channel.
  const { origins: bookingOrigins, loading: bookingOriginsLoading } = useBookingOrigins(allRefs)
  const [originFilter, setOriginFilter] = useState<ConfirmOriginFilter>(null)
  const visibleBookings = originFilter
    ? bookings.filter(b => confirmOrigins[b.bookingRef]?.kind === originFilter)
    : bookings
  const allSelected  = allRefs.length > 0 && allRefs.every(r => selected.has(r))
  const someSelected = allRefs.some(r => selected.has(r))

  function toggleAll() {
    if (allSelected) {
      setSelected(new Set())
    } else {
      setSelected(new Set(allRefs))
    }
  }

  function toggleOne(ref: string) {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(ref) ? next.delete(ref) : next.add(ref)
      return next
    })
  }

  /** Runs only once the code emailed to this user has been entered. Throws on
   *  failure so the verification prompt can show why nothing was deleted. */
  async function handleBulkDelete(credentials: { verificationId: string; verificationCode: string }) {
    setDeleting(true)
    setDeleteError(null)
    try {
      const res  = await fetch('/api/bookings/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingRefs: deleteVerifyRefs ?? Array.from(selected), ...credentials }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Delete failed')
      setDeleteVerifyRefs(null)
      setConfirmOpen(false)
      setSelected(new Set())
      await fetchBookings()
    } finally {
      setDeleting(false)
    }
  }

  const role      = session?.user?.role
  // GT_VN_USER is read-only on this list — /dashboard/bookings/new is blocked
  // for them in middleware, so the New Booking button would be a dead end.
  const canCreate = !!role && role !== 'CLIENT' && role !== 'GT_VN_USER'
  const canDelete = role === 'SUPER_ADMIN' || role === 'ULTRA_SUPER_ADMIN'

  function buildPrintUrl(mode: 'full' | 'numbers') {
    const params = new URLSearchParams()
    params.set('mode', mode)
    if (search)                                   params.set('search',        search)
    if (refSearch)                                params.set('refSearch',     refSearch)
    if (contentSearch)                            params.set('contentSearch', contentSearch)
    if (contentSearch && deepIsPhone && phoneSide) params.set('phoneSide', phoneSide)
    if (status)                                   params.set('status',        status)
    if (source)                                   params.set('source',        source)
    for (const a of agents)                       params.append('agent',      a)
    if (hotelOnlyFilter)                          params.set('hotelOnly',     '1')
    if (flightOnlyFilter)                         params.set('flightOnly',    '1')
    if (activityOnlyFilter)                       params.set('activityOnly',  '1')
    if (detailedPnlFilter)                        params.set('detailedPnl',   '1')
    if (!showPortal)                              params.set('hidePortal',    '1')
    if (amended)                                  params.set('amended',       amended)
    if (dateFilter)                               params.set('dateFilter',    dateFilter)
    if (dateFilter || dateFrom || dateTo)         params.set('dateField',     dateBasis)
    if (dateFrom)                                 params.set('dateFrom',      dateFrom)
    if (dateTo)                                   params.set('dateTo',        dateTo)
    if (countryFilter && countryFilter !== 'ALL') params.set('country',       countryFilter)
    if (quick)                                    params.set('quick',         quick)
    params.set('sortBy',  sortBy)
    params.set('sortDir', sortDir)
    return `/print/bookings-list?${params}`
  }

  async function downloadExcel() {
    setDownloadingExcel(true)
    setShowDownloadMenu(false)
    try {
      const params = new URLSearchParams()
      if (search)                                   params.set('search',        search)
      if (refSearch)                                params.set('refSearch',     refSearch)
      if (contentSearch)                            params.set('contentSearch', contentSearch)
      if (contentSearch && deepIsPhone && phoneSide) params.set('phoneSide', phoneSide)
      if (status)                                   params.set('status',        status)
      if (source)                                   params.set('source',        source)
      for (const a of agents)                       params.append('agent',      a)
      if (hotelOnlyFilter)                          params.set('hotelOnly',     '1')
      if (flightOnlyFilter)                         params.set('flightOnly',    '1')
      if (activityOnlyFilter)                       params.set('activityOnly',  '1')
      if (detailedPnlFilter)                        params.set('detailedPnl',   '1')
      if (!showPortal)                              params.set('hidePortal',    '1')
      if (amended)                                  params.set('amended',       amended)
      if (dateFilter)                               params.set('dateFilter',    dateFilter)
      if (dateFilter || dateFrom || dateTo)         params.set('dateField',     dateBasis)
      if (dateFrom)                                 params.set('dateFrom',      dateFrom)
      if (dateTo)                                   params.set('dateTo',        dateTo)
      if (countryFilter && countryFilter !== 'ALL') params.set('country',       countryFilter)
      if (quick)                                    params.set('quick',         quick)
      params.set('sortBy',  sortBy)
      params.set('sortDir', sortDir)

      const res = await fetch(`/api/bookings/export?${params}`)
      if (!res.ok) throw new Error('Export failed')
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      const cd   = res.headers.get('Content-Disposition') ?? ''
      const match = cd.match(/filename="([^"]+)"/)
      a.download = match ? match[1] : 'bookings-export.xlsx'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      // silently ignore — user will see nothing downloaded
    } finally {
      setDownloadingExcel(false)
    }
  }

  const selectedCount = selected.size
  const selectedBookings = bookings.filter(b => selected.has(b.bookingRef))

  return (
    <div>
      <Header
        title="All Bookings"
        subtitle={`${total} total booking${total !== 1 ? 's' : ''}`}
        actions={
          <div className="flex items-center gap-2">
            {/* AppleSystem live confirmation watch — status + on-demand fetch */}
            {canCreate && <AsFetchNow onImported={fetchBookings} />}

            {/* Download PDF */}
            <div className="relative" ref={downloadMenuRef}>
              <button
                onClick={() => setShowDownloadMenu(v => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
              >
                <Download className="w-4 h-4" />
                Download PDF
                <ChevronDown className="w-3 h-3" />
              </button>
              {showDownloadMenu && (
                <div className="absolute right-0 top-10 z-30 w-64 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider px-4 pt-3 pb-1">
                    {total} booking{total !== 1 ? 's' : ''} · current filters
                  </p>
                  <div className="border-t border-slate-100">
                    <button
                      onClick={() => { setShowDownloadMenu(false); window.open(buildPrintUrl('full'), '_blank') }}
                      className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-slate-50 text-sm text-slate-700 transition-colors text-left"
                    >
                      <FileText className="w-4 h-4 text-slate-400" />
                      <div>
                        <p className="font-semibold">Full Details</p>
                        <p className="text-xs text-slate-400">Names, dates, amounts, status</p>
                      </div>
                    </button>
                    <button
                      onClick={() => { setShowDownloadMenu(false); window.open(buildPrintUrl('numbers'), '_blank') }}
                      className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-slate-50 text-sm text-slate-700 transition-colors text-left border-t border-slate-100"
                    >
                      <Hash className="w-4 h-4 text-slate-400" />
                      <div>
                        <p className="font-semibold">Numbers Only</p>
                        <p className="text-xs text-slate-400">Booking refs, IS/VN/CNTL numbers</p>
                      </div>
                    </button>
                  </div>
                  <div className="border-t border-slate-200 bg-emerald-50/60">
                    <button
                      onClick={downloadExcel}
                      disabled={downloadingExcel}
                      className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-emerald-50 text-sm text-emerald-800 transition-colors text-left disabled:opacity-60"
                    >
                      {downloadingExcel
                        ? <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                        : <Table2 className="w-4 h-4 text-emerald-600" />
                      }
                      <div>
                        <p className="font-semibold">{downloadingExcel ? 'Generating…' : 'Excel (.xlsx)'}</p>
                        <p className="text-xs text-emerald-600">4 sheets: summary, flights, hotels, passengers</p>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {canCreate && (
              <Button onClick={() => router.push('/dashboard/bookings/new')} icon={<Plus className="w-4 h-4" />}>
                New Booking
              </Button>
            )}
          </div>
        }
      />

      {/* ── Auto-booking-create daily summary banner ─────────────────── */}
      {todayJob && !bannerDismissed && (
        <div className="mx-8 mt-4 flex items-center gap-3 bg-green-50 border border-green-200 rounded-xl px-4 py-3">
          <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-green-800">
              Today&apos;s auto-import complete —{' '}
              <span className="text-green-700">
                {todayJob.totalCreated} booking{todayJob.totalCreated !== 1 ? 's' : ''} created
              </span>
              {todayJob.totalUpdated > 0 && `, ${todayJob.totalUpdated} updated`}
              {todayJob.totalErrors > 0 && (
                <span className="text-amber-700">, {todayJob.totalErrors} errors</span>
              )}
            </p>
            <p className="text-xs text-green-600 mt-0.5">
              Target date: {new Date(todayJob.targetDate).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
              {' · '}<Link href="/dashboard/admin/onedrive/bookings" className="underline underline-offset-2">View details</Link>
            </p>
          </div>
          <button onClick={() => setBannerDismissed(true)} className="text-green-500 hover:text-green-700 transition-colors shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="p-8 space-y-5">
        {/* ── Confirmed agendas whose booking changed afterwards (until updated) ── */}
        <AmendmentPoster />

        {/* ── Operational pulse cards ──────────────────────────────────── */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Operations today
            </p>
            <span className="text-[11px] text-slate-300">
              {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short' })}
            </span>
            {quick && (
              <button
                onClick={() => selectQuick(null)}
                className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-50 border border-brand-200 text-[11px] font-semibold text-brand-700 hover:bg-brand-100 transition-colors"
              >
                Filtered · {QUICK_FILTER_LABELS[quick]}
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <QuickStatCards
            stats={quickStats}
            loading={quickLoading && !quickStats}
            active={quick}
            onSelect={selectQuick}
          />
        </div>

        {/* ── Filters ──────────────────────────────────────────────────── */}
        <Card className="p-4 space-y-3">

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by ref, VN/IS/SG/MY number, Tour ref, agent, passenger name, guest mobile…"
              value={displaySearch}
              onChange={e => handleUnifiedSearch(e.target.value)}
              className="form-input pl-9 pr-9"
            />
            {displaySearch && (
              <button
                type="button"
                onClick={() => { setDisplaySearch(''); setSearch(''); setRefSearch(''); setPage(1) }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <select
              value={status}
              onChange={e => { setStatus(e.target.value); setPage(1) }}
              className="form-select w-full sm:w-52"
            >
              <option value="">All statuses</option>
              {STATUSES.map(s => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
            {/* Sales channel — B2B agent bookings vs Aahaas B2C store orders */}
            <select
              value={source}
              onChange={e => { setSource(e.target.value); setPage(1) }}
              className="form-select w-full sm:w-44"
              title="Filter by sales channel"
            >
              <option value="">All sources</option>
              {Object.entries(SOURCE_FILTER_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {/* Updated from AppleSystem — fed by every API refresh path (daily
                upcoming check, pre-arrival, parity check, manual Fetch). */}
            <select
              value={asUpdated}
              onChange={e => { setAsUpdated(e.target.value); setPage(1) }}
              className={`form-select w-full sm:w-52 ${asUpdated ? 'border-sky-400 bg-sky-50 text-sky-800 font-semibold' : ''}`}
              title="Bookings refreshed from AppleSystem (API), or waiting for someone to review an update"
            >
              <option value="">AS updates: all</option>
              <option value="yesterday">Updated from AS · Yesterday</option>
              <option value="today">Updated from AS · Today</option>
              <option value="7d">Updated from AS · Last 7 days</option>
              <option value="review">AS update · Needs review</option>
            </select>
            {/* Amended — Apple System, Aahaas order, or changed after the agenda was confirmed. */}
            <select
              value={amended}
              onChange={e => { setAmended(isAmendedFilter(e.target.value) ? e.target.value : ''); setPage(1) }}
              className={`form-select w-full sm:w-56 ${amended ? 'border-amber-400 bg-amber-50 text-amber-900 font-semibold' : ''}`}
              title="Bookings whose dates, pax, guest name, total, hotels or itinerary were amended, a newer Aahaas order version, or a change after the agenda was confirmed"
            >
              <option value="">Amended: any</option>
              {Object.entries(AMENDED_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {/* Agenda confirmed — the TE "slide to confirm" seal on the Movement Chart. */}
            <select
              value={agendaConfirm}
              onChange={e => { setAgendaConfirm(e.target.value as AgendaConfirmFilter); setPage(1) }}
              className={`form-select w-full sm:w-52 ${agendaConfirm ? 'border-teal-400 bg-teal-50 text-teal-800 font-semibold' : ''}`}
              title="Has a Travel Experience user confirmed (sealed) the agenda?"
            >
              <option value="">Agenda: all</option>
              <option value="confirmed">Agenda confirmed</option>
              <option value="pending">Agenda not confirmed</option>
              <option value="none">No agenda yet</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-3">
            {/* Two narrowing switches. Deliberately toggles, not dropdown
                entries: each answers "show me only these", and as options in the
                status list they would have read as mutually exclusive with a
                status, which they are not. */}
            <FilterSwitch
              on={hotelOnlyFilter}
              onChange={v => { setHotelOnlyFilter(v); setPage(1) }}
              icon={<Hotel className="w-3.5 h-3.5" />}
              label={HOTEL_ONLY_LABEL}
              tone="amber"
              title="Show only accommodation-only bookings — no agenda, drivers, tickets, flights, client reconfirmation or QC"
            />
            <FilterSwitch
              on={flightOnlyFilter}
              onChange={v => { setFlightOnlyFilter(v); setPage(1) }}
              icon={<Plane className="w-3.5 h-3.5" />}
              label={FLIGHT_ONLY_LABEL}
              tone="sky"
              title="Show only air-tickets-only bookings — no hotels, agenda, drivers, tickets, client reconfirmation or QC"
            />
            <FilterSwitch
              on={activityOnlyFilter}
              onChange={v => { setActivityOnlyFilter(v); setPage(1) }}
              icon={<FerrisWheel className="w-3.5 h-3.5" />}
              label={ACTIVITY_ONLY_LABEL}
              tone="violet"
              title="Show only activity-only bookings — no hotels or flights"
            />
            <FilterSwitch
              on={detailedPnlFilter}
              onChange={v => { setDetailedPnlFilter(v); setPage(1) }}
              icon={<Receipt className="w-3.5 h-3.5" />}
              label="Detailed P&L"
              tone="teal"
              title="Show only bookings that have a Detailed P&L costing sheet in the Accounts system"
            />
            {/* Pointless while the source filter already lists only these. */}
            {source !== 'B2C_PORTAL' && source !== 'B2B' && (
              <FilterSwitch
                on={showPortal}
                onChange={v => { setShowPortal(v); setPage(1) }}
                icon={<Plane className="w-3.5 h-3.5" />}
                label={!showPortal && portalHidden > 0 ? `B2B Agent Portal · ${portalHidden.toLocaleString()} hidden` : 'B2B Agent Portal'}
                tone="sky"
                title="Flights agents bought on the B2B portal are hidden from this list by default. Switch on to show them. Searching always finds them."
              />
            )}
            {(testsOnly || testHidden > 0) && (
              <FilterSwitch
                on={testsOnly}
                onChange={v => { setTestsOnly(v); setPage(1) }}
                icon={<FlaskConical className="w-3.5 h-3.5" />}
                label={testsOnly ? 'Test bookings only' : `${testHidden} test hidden`}
                tone="violet"
                title="Test bookings are hidden from every list, count and daily mail (here and in Accounts). Switch on to list only them."
              />
            )}
          </div>

          {/* Row 3 — Content / deep search (hotels, flights, agenda, itinerary) + Agent */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <FileText className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-violet-400" />
              <input
                type="text"
                placeholder="Deep search — hotels, flights, agenda, itinerary, guest / agent mobile no.…"
                value={contentSearch}
                onChange={e => { setContentSearch(e.target.value); setPage(1) }}
                className="form-input pl-9 pr-9 border-violet-200 focus:border-violet-400 focus:ring-violet-200 placeholder:text-violet-300"
              />
              {contentSearch && (
                <button
                  type="button"
                  onClick={() => { setContentSearch(''); setPage(1) }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Mobile number side — whose numbers a phone-like deep search looks at */}
            <div
              className={`flex items-center gap-0.5 rounded-lg border p-0.5 text-xs font-semibold transition ${deepIsPhone ? 'border-violet-200 bg-violet-50/60' : 'border-slate-200 bg-slate-50 opacity-60'}`}
              title={deepIsPhone ? 'Search this mobile number on the guest, the agent, or both' : 'Type a mobile number (7+ digits) in deep search to match guest / agent numbers'}
            >
              <span className="px-1.5 text-[11px] text-violet-500">📱 Mobile</span>
              {([['', 'Guest + Agent'], ['guest', 'Guest'], ['agent', 'Agent']] as const).map(([v, l]) => (
                <button
                  key={v || 'both'}
                  type="button"
                  disabled={!deepIsPhone}
                  onClick={() => { setPhoneSide(v); setPage(1) }}
                  className={`rounded-md px-2 py-1 transition disabled:cursor-not-allowed ${phoneSide === v ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  {l}
                </button>
              ))}
            </div>

            {/* Agent — searchable multi-select, scoped like the list */}
            <AgentFilter
              value={agents}
              onChange={next => { setAgents(next); setPage(1) }}
              country={countryFilter}
              source={source}
              hidePortal={!showPortal}
            />
          </div>

          {/* Detailed P&L lives in another system. When it cannot be reached the
              icons vanish, which would otherwise read as "no booking has a
              costing sheet" — so it is said out loud instead. */}
          {!pnlChecked && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>
                The Accounts database could not be reached, so Detailed P&amp;L
                availability is unknown on this page — the missing icons do not mean
                the costing sheets are missing.
              </span>
            </div>
          )}

          {/* Same rule for the money: a dash in the Invoice column when the
              ledger could not be read must never be mistaken for "unpaid",
              because that is an instruction to go and chase a client. */}
          {!invoiceChecked && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>
                The Accounts ledger could not be read, so the Invoice column is unknown on this
                page — a dash there does not mean the booking is unpaid.
              </span>
            </div>
          )}

          {/* Row 3b — The four views ops asks for by name, and the count they
              produce. The count is the *filtered* total, not the page: without
              it the only number on screen was the header's, which reads as the
              size of the whole book rather than the answer to this filter. */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap mr-0.5">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              Quick views
            </span>
            {BAR_QUICK_FILTERS.map(f => (
              <button
                key={f}
                onClick={() => selectQuick(quick === f ? null : f)}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors border ${
                  quick === f
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
                title={
                  f === 'created_yesterday' || f === 'created_today'
                    ? 'Bookings filed on that day — the same day the daily report counts'
                    : 'Guests in the country on that day'
                }
              >
                {BAR_QUICK_FILTER_LABELS[f]}
              </button>
            ))}

            {/* The daily report's figure for the same window, when the filters
                are asking a question the report also answers. Printed here
                rather than left for somebody to find the gap later and assume
                one of the two systems is broken. */}
            <span className="sm:ml-auto flex items-center gap-1.5">
              <ReportCountChip
                listTotal={total}
                preset={quick === 'created_today' ? 'today' : quick === 'created_yesterday' ? 'yesterday' : null}
                from={!quick && dateBasis === 'createdAt' ? (dateFrom || null) : null}
                to={!quick && dateBasis === 'createdAt' ? (dateTo || dateFrom || null) : null}
                narrowed={!!(search || refSearch || contentSearch || status || source || agents.length || hotelOnlyFilter || flightOnlyFilter || activityOnlyFilter || detailedPnlFilter || asUpdated || amended || (countryFilter && countryFilter !== 'ALL'))}
                cohortActive={!!cohort}
                onViewCohort={(from, to) => {
                  setCohort(prev => (prev && prev.from === from && prev.to === to ? null : { from, to }))
                  setSortBy('createdAt')
                  setSortDir('desc')
                  setPage(1)
                }}
              />
            </span>

            {/* How many rows the filters above actually match. */}
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-xs font-semibold text-slate-600"
              title="Bookings matching every filter on this panel"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Counting…
                </>
              ) : (
                <>
                  {total.toLocaleString()} match{total === 1 ? '' : 'es'}
                </>
              )}
            </span>
          </div>

          {/* The list is answering the report's question, not its own. Said
              plainly, because the date pills above still show the filter that
              was set — they are what keeps the count-check chip on screen — and
              a row filed on another day would otherwise look like a bug. */}
          {cohort && (
            <div className="flex items-start gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-xs text-brand-800">
              <ScrollText className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span className="flex-1">
                Showing the bookings behind the <strong>daily report</strong> for{' '}
                {cohort.from === cohort.to
                  ? new Date(`${cohort.from}T00:00:00.000Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short' })
                  : `${cohort.from} → ${cohort.to}`}
                {' '}— every confirmation Apple System raised that day.
              </span>
              <button
                onClick={() => { setCohort(null); setPage(1) }}
                className="shrink-0 text-brand-500 hover:text-brand-700 transition-colors"
                title="Back to the list as you had it filtered"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Row 4 — Date period pills + Sort controls */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
            {/* One date control: pick WHICH date first, then the period or a
                custom range. Before, the range sat on another row from the
                Arrival/Created switch that silently decided what it meant. */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                Date
              </span>
              <div
                role="radiogroup"
                aria-label="Which date to filter on"
                className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-0.5"
                title="Arrival = when the guest lands. Created = when the booking was added to the system."
              >
                {([['arrivalDate', 'Arrival', PlaneLanding], ['createdAt', 'Created', FilePlus]] as const).map(([val, lbl, Icon]) => (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={dateBasis === val}
                    onClick={() => { setDateBasis(val); setQuick(null); setPage(1) }}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                      dateBasis === val ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    {lbl}
                  </button>
                ))}
              </div>

              <span className="h-5 w-px bg-slate-200" aria-hidden />

              {DATE_FILTER_OPTIONS.map(opt => {
                const active = !quick && dateFilter === opt.value && !dateFrom && !dateTo
                return (
                  <button
                    key={opt.value}
                    onClick={() => { setDateFilter(opt.value); setQuick(null); setPage(1); clearDateRange() }}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition-colors border ${
                      active
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {opt.value === '' ? 'Any time' : opt.label}
                  </button>
                )
              })}

              {/* Custom range — always on the same basis as the pills */}
              <div className={`flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${
                dateFrom || dateTo ? 'border-brand-300 bg-brand-50' : 'border-slate-200 bg-white'
              }`}>
                <input
                  type="date"
                  value={dateFrom}
                  aria-label={`${dateBasis === 'createdAt' ? 'Created' : 'Arrival'} from`}
                  onChange={e => { setDateFrom(e.target.value); setDateFilter(''); setQuick(null); setPage(1) }}
                  className="bg-transparent text-xs text-slate-600 focus:outline-none w-[7.5rem]"
                />
                <span className="text-xs text-slate-400">→</span>
                <input
                  type="date"
                  value={dateTo}
                  aria-label={`${dateBasis === 'createdAt' ? 'Created' : 'Arrival'} to`}
                  onChange={e => { setDateTo(e.target.value); setDateFilter(''); setQuick(null); setPage(1) }}
                  className="bg-transparent text-xs text-slate-600 focus:outline-none w-[7.5rem]"
                />
                {(dateFrom || dateTo) && (
                  <button onClick={clearDateRange} aria-label="Clear date range" className="text-slate-400 hover:text-slate-600">
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Plain-English readout of what the date filter is doing */}
              {!quick && (dateFilter || dateFrom || dateTo) && (
                <span className="text-[11px] text-slate-400 italic">
                  {dateBasis === 'createdAt' ? 'added' : 'arriving'}{' '}
                  {dateFrom || dateTo
                    ? `${dateFrom || '…'} → ${dateTo || '…'}`
                    : DATE_FILTER_OPTIONS.find(o => o.value === dateFilter)?.label.toLowerCase()}
                </span>
              )}
            </div>

            <div className="sm:ml-auto flex items-center gap-2 flex-wrap">
              {/* Per-page selector */}
              <span className="text-xs text-slate-400 whitespace-nowrap">Show</span>
              <select
                value={limit}
                onChange={e => { setLimit(Number(e.target.value)); setPage(1) }}
                className="form-select text-sm py-1.5 pr-8 w-20"
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
                <option value={200}>200</option>
              </select>

              <span className="text-xs text-slate-300 mx-1">|</span>

              <span className="text-xs text-slate-400 whitespace-nowrap">Sort by</span>
              <select
                value={sortBy}
                onChange={e => { setSortBy(e.target.value as SortField); setSortDir('desc'); setPage(1) }}
                className="form-select text-sm py-1.5 pr-8"
              >
                {SORT_FIELD_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <button
                onClick={() => setSortDir(d => d === 'asc' ? 'desc' : 'asc')}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium transition-colors"
              >
                {sortDir === 'asc'
                  ? <><ArrowUp   className="w-3.5 h-3.5" /> Asc</>
                  : <><ArrowDown className="w-3.5 h-3.5" /> Desc</>
                }
              </button>
            </div>
          </div>
        </Card>

        {/* ── What the filters matched ───────────────────────────────── */}
        <FilterResultBar
          total={total}
          loading={loading}
          breakdown={breakdown}
          filters={activeFilters}
          onClearAll={clearAllFilters}
          pageFrom={pageFrom}
          pageTo={pageTo}
          testHidden={testHidden}
          testsOnly={testsOnly}
          portalHidden={portalHidden}
          scopeLabel={countryFilter && countryFilter !== 'ALL' ? (COUNTRY_NAMES[countryFilter] ?? countryFilter) : 'all countries'}
        />

        {/* ── Table ──────────────────────────────────────────────────── */}
        <Card>
          {loading ? (
            <div className="flex items-center justify-center h-48">
              <Loader2 className="w-6 h-6 text-brand-500 animate-spin" />
            </div>
          ) : bookings.length === 0 ? (
            isBookingRefSearch || scanState !== 'idle' ? (
              /* ── OneDrive auto-scan progress panel ─────────────────────── */
              <div className="py-10 px-8">
                <div className="max-w-lg mx-auto">

                  {/* Header */}
                  <div className="flex items-start gap-4 mb-8">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 border transition-all duration-500 ${
                      scanState === 'done'      ? 'bg-emerald-50 border-emerald-200' :
                      scanState === 'error'     ? 'bg-red-50 border-red-200' :
                      scanState === 'not_found' ? 'bg-amber-50 border-amber-200' :
                                                  'bg-brand-50 border-brand-100'
                    }`}>
                      {scanState === 'done'      ? <CheckCircle2 className="w-6 h-6 text-emerald-500" /> :
                       scanState === 'error'     ? <AlertCircle  className="w-6 h-6 text-red-500" /> :
                       scanState === 'not_found' ? <FolderOpen   className="w-6 h-6 text-amber-500" /> :
                       scanState === 'scanning'  ? <Cloud        className="w-6 h-6 text-brand-500 animate-pulse" /> :
                                                   <Cloud        className="w-6 h-6 text-brand-400" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-base font-semibold text-slate-800">
                        {scanState === 'done'      ? 'Booking imported successfully!' :
                         scanState === 'not_found' ? 'Booking not found in OneDrive' :
                         scanState === 'error'     ? 'Scan encountered an error' :
                         scanState === 'scanning'  ? `Scanning OneDrive for ${scanBookingRef ?? normalizedSearch.toUpperCase()}…` :
                                                     `Preparing to scan for ${normalizedSearch.toUpperCase()}`}
                      </p>
                      <p className="text-sm text-slate-400 mt-0.5">
                        {scanState === 'done'      ? `${scanBookingRef} was found and created in the system` :
                         scanState === 'not_found' ? `No folder matching ${scanBookingRef} was found across all drives` :
                         scanState === 'error'     ? (scanError ?? 'Something went wrong during the scan') :
                         scanState === 'scanning'  ? 'This usually takes 10–30 seconds depending on file sizes' :
                                                     'Auto-scan will begin shortly…'}
                      </p>
                    </div>
                  </div>

                  {/* Step list */}
                  <div className="space-y-3 mb-8">
                    {SCAN_STEPS.map((step, i) => {
                      const isCompleted = scanState === 'done' || i < scanStep
                      const isActive    = i === scanStep && (scanState === 'scanning')
                      const isError     = i === scanStep && scanState === 'error'
                      const isPending   = !isCompleted && !isActive && !isError
                      return (
                        <div
                          key={i}
                          className={`flex items-start gap-3 transition-all duration-300 ${
                            isPending && scanState === 'scanning' ? 'opacity-40' : 'opacity-100'
                          }`}
                        >
                          <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 border transition-all duration-300 ${
                            isCompleted ? 'bg-emerald-50 border-emerald-200' :
                            isActive    ? 'bg-brand-50 border-brand-200' :
                            isError     ? 'bg-red-50 border-red-200' :
                                          'bg-slate-50 border-slate-200'
                          }`}>
                            {isCompleted ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                            ) : isActive ? (
                              <Loader2 className="w-3.5 h-3.5 text-brand-500 animate-spin" />
                            ) : isError ? (
                              <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                            ) : (
                              <div className="w-2 h-2 rounded-full bg-slate-300" />
                            )}
                          </div>

                          <div className="flex-1 pt-0.5 min-w-0">
                            <p className={`text-sm font-medium transition-colors ${
                              isCompleted ? 'text-emerald-700' :
                              isActive    ? 'text-brand-700' :
                              isError     ? 'text-red-600' :
                                            'text-slate-400'
                            }`}>{step.label}</p>
                            {(isActive || isCompleted) && (
                              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{step.desc}</p>
                            )}
                          </div>

                          {isActive && (
                            <div className="flex-shrink-0 pt-1">
                              {i === 0 && <Cloud        className="w-4 h-4 text-brand-300" />}
                              {i === 1 && <FolderOpen   className="w-4 h-4 text-brand-300" />}
                              {i === 2 && <Sparkles     className="w-4 h-4 text-brand-300" />}
                              {i === 3 && <MapPin       className="w-4 h-4 text-brand-300" />}
                              {i === 4 && <CheckCircle2 className="w-4 h-4 text-emerald-300" />}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {/* Done action bar */}
                  {scanState === 'done' && (
                    <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-100 rounded-2xl">
                      <CheckCircle2 className="w-5 h-5 text-emerald-500 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-emerald-800">Booking ready</p>
                        <p className="text-xs text-emerald-600 mt-0.5">Loading booking list…</p>
                      </div>
                      <Link
                        href={`/dashboard/bookings/${scanBookingRef}`}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-xl transition-colors whitespace-nowrap"
                      >
                        View Booking <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  )}

                  {/* Not found action bar */}
                  {scanState === 'not_found' && (
                    <div className="space-y-3">
                      <div className="p-4 bg-amber-50 border border-amber-100 rounded-2xl">
                        <p className="text-sm font-semibold text-amber-800 mb-1">Not found in OneDrive</p>
                        <p className="text-xs text-amber-700 leading-relaxed">
                          No folder for <span className="font-mono font-semibold">{scanBookingRef}</span> was found across any configured drive.
                          Make sure the folder is named correctly (e.g.{' '}
                          <span className="font-mono">{scanBookingRef} - Client Name</span>).
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setScanState('idle')}
                          className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Retry Scan
                        </button>
                        {canCreate && (
                          <button
                            onClick={() => router.push('/dashboard/bookings/new')}
                            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-brand-600 hover:bg-brand-500 rounded-xl transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" /> Create Manually
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Error action bar */}
                  {scanState === 'error' && (
                    <div className="space-y-3">
                      <div className="p-4 bg-red-50 border border-red-100 rounded-2xl">
                        <p className="text-sm font-semibold text-red-800 mb-1">Scan failed</p>
                        <p className="text-xs text-red-700">{scanError ?? 'An unexpected error occurred.'}</p>
                      </div>
                      <button
                        onClick={() => setScanState('idle')}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Try Again
                      </button>
                    </div>
                  )}

                </div>
              </div>
            ) : (
              /* ── Regular empty state ───────────────────────────────────── */
              <div className="flex flex-col items-center justify-center h-48 text-slate-400">
                <FileText className="w-10 h-10 mb-3 opacity-30" />
                <p className="text-sm font-medium">No bookings found</p>
                {canCreate && (
                  <Link href="/dashboard/bookings/new" className="mt-3 text-sm text-brand-600 hover:underline">
                    Create your first booking
                  </Link>
                )}
              </div>
            )
          ) : (
            <>
            <ConfirmOriginStrip
              origins={confirmOrigins}
              refs={allRefs}
              loading={confirmLoading}
              filter={originFilter}
              onFilter={setOriginFilter}
            />
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    {/* Select-all checkbox — only visible to admins */}
                    {canDelete && (
                      <th className="w-10">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          ref={el => { if (el) el.indeterminate = someSelected && !allSelected }}
                          onChange={toggleAll}
                          className="w-4 h-4 rounded border-slate-300 text-brand-600 cursor-pointer"
                          title="Select all on this page"
                        />
                      </th>
                    )}
                    <th>Booking / Numbers</th>
                    <th>Country</th>
                    <th>Lead Passenger</th>
                    <th title="Where the booking came from: Apple (New AI System / Old Apple System) or the Aahaas channel (AI WhatsApp Chat, AI Call, TravelQuoteGPT B2B / B2C, App, Website)">Source</th>
                    <th>Agent</th>
                    {/* Client money: what the booking was invoiced and how much
                        of it is in. Green paid, amber part paid, red owing. */}
                    <th title="The client invoice and what has been received against it, read live from the Accounts system">
                      Invoice
                    </th>
                    <th>
                      <button className="flex items-center whitespace-nowrap hover:text-brand-700 transition-colors" onClick={() => toggleSort('arrivalDate')}>
                        Arrival <SortIcon field="arrivalDate" sortBy={sortBy} sortDir={sortDir} />
                      </button>
                    </th>
                    <th>
                      <button className="flex items-center whitespace-nowrap hover:text-brand-700 transition-colors" onClick={() => toggleSort('departureDate')}>
                        Departure <SortIcon field="departureDate" sortBy={sortBy} sortDir={sortDir} />
                      </button>
                    </th>
                    <th>Pax</th>
                    {!contentSearch && <th>Status</th>}
                    <th>
                      <button className="flex items-center whitespace-nowrap hover:text-brand-700 transition-colors" onClick={() => toggleSort('createdAt')}>
                        Created <SortIcon field="createdAt" sortBy={sortBy} sortDir={sortDir} />
                      </button>
                    </th>
                    {!contentSearch && <th>Agenda</th>}
                    {contentSearch && <th className="text-violet-600">Matched in</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visibleBookings.map(b => {
                    const lead       = b.passengers.find(p => p.isLead) ?? b.passengers[0]
                    const isSelected = selected.has(b.bookingRef)
                    const snippets   = getMatchSnippets(b, contentSearch)
                    // Cancelled bookings stay in this list only — shaded, struck through
                    // and red-marked so they read as dead at a glance.
                    const isCancelled = b.status === 'CANCELLED'
                    // An older store version replaced by a newer booking: blurred
                    // until hovered, and a click goes to the active booking.
                    const replacedBy = b.versionLink?.state === 'superseded' ? b.versionLink.activeRef : null
                    const isActiveVersion = b.versionLink?.state === 'active'
                    return (
                      <tr
                        key={b.id}
                        className={`group/version cursor-pointer transition-all ${
                          replacedBy
                            ? 'bg-violet-50/40 text-slate-400 border-l-4 border-l-violet-400 [&>td]:opacity-60 [&>td]:blur-[1.5px] [&>td]:grayscale [&>td]:transition-all hover:[&>td]:opacity-90 hover:[&>td]:blur-0'
                            : isActiveVersion
                              ? 'border-l-4 border-l-emerald-500 bg-emerald-50/30 hover:bg-emerald-50/60'
                              : isCancelled
                            ? 'bg-slate-100/80 text-slate-400 opacity-80 grayscale hover:grayscale-0 hover:bg-red-50/70 border-l-4 border-l-red-500'
                            : isSelected
                              ? 'bg-red-50/60 hover:bg-slate-50'
                              // A left edge rather than a fill: the row must
                              // still read normally, it is only a different
                              // *kind* of booking, not a problem one.
                              : b.hotelOnly
                                ? 'border-l-4 border-l-amber-400 bg-amber-50/30 hover:bg-amber-50/60'
                                : b.flightOnly
                                ? 'border-l-4 border-l-sky-400 bg-sky-50/30 hover:bg-sky-50/60'
                                : b.activityOnly
                                ? 'border-l-4 border-l-violet-400 bg-violet-50/30 hover:bg-violet-50/60'
                                : 'hover:bg-slate-50'
                        }`}
                        onClick={() => window.open(`/dashboard/bookings/${b.bookingRef}`, '_blank', 'noopener')}
                        title={replacedBy ? `Old version — replaced by updated booking ${replacedBy}` : undefined}
                      >
                        {/* Per-row checkbox */}
                        {canDelete && (
                          <td onClick={e => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleOne(b.bookingRef)}
                              className="w-4 h-4 rounded border-slate-300 text-brand-600 cursor-pointer"
                            />
                          </td>
                        )}

                        {/* Booking ref + all numbers */}
                        <td onClick={e => e.stopPropagation()}>
                          <Link
                            href={`/dashboard/bookings/${b.bookingRef}`}
                            target="_blank"
                            rel="noopener"
                            className={`font-semibold font-mono hover:text-brand-600 ${
                              isCancelled ? 'text-slate-500 line-through decoration-red-400 decoration-2' : 'text-slate-900'
                            }`}
                          >
                            {b.bookingRef}
                          </Link>
                          <div className="flex flex-wrap gap-1 mt-1">
                            <ConfirmOriginBadge origin={confirmOrigins[b.bookingRef]} />
                            {replacedBy && (
                              <Link
                                href={`/dashboard/bookings/${replacedBy}`}
                                target="_blank"
                                rel="noopener"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-violet-600 text-white hover:bg-violet-700"
                                title={`Version ${b.versionLink!.version} — disabled. Open the active booking ${replacedBy}`}
                              >
                                V{b.versionLink!.version} · Replaced → {replacedBy}
                              </Link>
                            )}
                            {isActiveVersion && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-emerald-600 text-white"
                                title={b.versionLink!.replacedRefs.length ? `Updated booking — replaces ${b.versionLink!.replacedRefs.join(', ')}` : 'Updated booking'}
                              >
                                V{b.versionLink!.version} · Active{b.versionLink!.replacedRefs.length ? ` · was ${b.versionLink!.replacedRefs.join(', ')}` : ''}
                              </span>
                            )}
                            {isActiveVersion && b.versionLink!.amendedOrderId && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300"
                                title={`Amended on Travel Quote GPT / the store. The file keeps its number ${b.bookingRef}; the current order is ${b.versionLink!.amendedOrderId}${b.versionLink!.quotationNo ? `, quotation ${b.versionLink!.quotationNo}` : ''}.`}
                              >
                                Amended · now <span className="font-mono font-bold">{b.versionLink!.amendedOrderId}</span>
                                {b.versionLink!.quotationNo && <span className="font-mono">{b.versionLink!.quotationNo}</span>}
                              </span>
                            )}
                            {isActiveVersion && !b.versionLink!.amendedOrderId && b.versionLink!.amendedSameOrder && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300"
                                title={`Amended on Travel Quote GPT / the store under the same order number ${b.bookingRef}. The current version is V${b.versionLink!.version}${b.versionLink!.quotationNo ? `, quotation ${b.versionLink!.quotationNo}` : ''}.`}
                              >
                                Amended · <span className="font-mono font-bold">V{b.versionLink!.version}</span>
                                {b.versionLink!.quotationNo && <span className="font-mono">{b.versionLink!.quotationNo}</span>}
                              </span>
                            )}
                            {b.amended?.map(r => (
                              <span
                                key={r.kind}
                                className="inline-flex max-w-[260px] items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300"
                                title={`Amended (${AMENDED_KIND_LABELS[r.kind]})${r.what ? `: ${r.what}` : ''}`}
                              >
                                <span className="truncate">
                                  Amended {r.at ? `${new Date(r.at.replace(' ', 'T')).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ` : ''}· {AMENDED_KIND_LABELS[r.kind]}{r.what ? `: ${r.what}` : ''}
                                </span>
                              </span>
                            ))}
                            {isCancelled && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-red-600 text-white">
                                Cancelled
                              </span>
                            )}
                            <AsUpdateBadge u={b.asUpdate} />
                            {/* Only B2C is badged — B2B is the unremarkable default. */}
                            {(isB2cBooking(b.agent) || b.storeOrderRenamed) && (
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${(b.flightPortal ? SOURCE_BADGE.B2C_PORTAL : SOURCE_BADGE.B2C).color}`}
                                title={b.flightPortal
                                  ? 'Flight an agent bought on the Aahaas flight portal — not a customer order'
                                  : 'Imported from the Aahaas B2C storefront'}
                              >
                                {(b.flightPortal ? SOURCE_BADGE.B2C_PORTAL : SOURCE_BADGE.B2C).label}
                              </span>
                            )}
                            {/* Sold inside D-4. Sits next to the cancelled flag
                                because, like it, it changes how the whole row
                                should be read — every date on it was already
                                too late when the file was created. */}
                            <LastMinuteBadge
                              createdAt={b.createdAt}
                              arrivalDate={b.arrivalDate}
                              status={b.status}
                            />
                            {/* The special mark. First in the row after the
                                cancelled flag, because it changes how every
                                other column on the row should be read. */}
                            {b.hotelOnly && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 border border-amber-300"
                                title={b.hotelOnlyNote
                                  ? `${HOTEL_ONLY_LABEL} booking — accommodation only; no agenda, drivers, tickets, flights, client reconfirmation or QC. ${b.hotelOnlyNote}`
                                  : `${HOTEL_ONLY_LABEL} booking — accommodation only; no agenda, drivers, tickets, flights, client reconfirmation or QC`}
                              >
                                <Hotel className="w-2.5 h-2.5" /> {HOTEL_ONLY_LABEL}
                              </span>
                            )}
                            {b.flightOnly && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-sky-100 text-sky-800 border border-sky-300"
                                title={b.flightOnlyNote
                                  ? `${FLIGHT_ONLY_LABEL} booking — air tickets only; no hotels, agenda, drivers, tickets, client reconfirmation or QC. ${b.flightOnlyNote}`
                                  : `${FLIGHT_ONLY_LABEL} booking — air tickets only; no hotels, agenda, drivers, tickets, client reconfirmation or QC`}
                              >
                                <Plane className="w-2.5 h-2.5" /> {FLIGHT_ONLY_LABEL}
                              </span>
                            )}
                            {b.activityOnly && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-violet-100 text-violet-800 border border-violet-300"
                                title={b.activityOnlyNote
                                  ? `${ACTIVITY_ONLY_LABEL} booking — activities only; no hotels or flights. ${b.activityOnlyNote}`
                                  : `${ACTIVITY_ONLY_LABEL} booking — activities only; no hotels or flights`}
                              >
                                <FerrisWheel className="w-2.5 h-2.5" /> {ACTIVITY_ONLY_LABEL}
                              </span>
                            )}
                            {/* Only the positive case is marked. An absent icon
                                means "no sheet, or we could not ask" — see
                                `pnlChecked`; a red "missing" badge on every row
                                would be noise, and wrong whenever the Accounts
                                DB is down. */}
                            {b.hasDetailedPnl === true && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-50 text-teal-700 border border-teal-200"
                                title="A Detailed P&L costing sheet exists for this booking in the Accounts system"
                              >
                                <Receipt className="w-2.5 h-2.5" /> P&amp;L
                              </span>
                            )}
                            {b.isNumber && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-50 text-blue-600 border border-blue-100">
                                IS: {b.isNumber}
                              </span>
                            )}
                            {b.agentBookingId && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono bg-purple-50 text-purple-600 border border-purple-100">
                                ID: {b.agentBookingId}
                              </span>
                            )}
                            {b._count.changeRequests > 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-100 text-orange-700">
                                {b._count.changeRequests} change{b._count.changeRequests > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Country */}
                        <td>
                          {b.operationCountry && COUNTRY_BADGE[b.operationCountry] ? (
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-none text-[11px] font-medium border ${COUNTRY_BADGE[b.operationCountry].color}`}>
                              <CountryFlag country={b.operationCountry} className="w-4 h-3" /> {COUNTRY_BADGE[b.operationCountry].label}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-300">—</span>
                          )}
                        </td>

                        {/* Lead passenger */}
                        <td>{lead?.name ?? '—'}</td>

                        {/* Booking source */}
                        <td>
                          <BookingOriginBadge origin={bookingOrigins[b.bookingRef]} loading={bookingOriginsLoading} showSystem />
                        </td>

                        {/* Agent */}
                        <td className="text-slate-500 text-xs">{b.agent ?? '—'}</td>

                        {/* Invoice & payment state — from the Accounts ledger */}
                        {/* Nothing in the cell is clickable, so the row's own
                            navigation is left intact. */}
                        <td>
                          <PaymentStateCell summary={b.invoicePayment} checked={invoiceChecked} bookingRef={b.flightPortal ? null : b.bookingRef} />
                        </td>

                        {/* Arrival */}
                        <td>
                          <div className="flex items-center gap-1 text-xs text-slate-600">
                            <Calendar className="w-3 h-3 flex-shrink-0" />
                            {formatDate(b.arrivalDate)}
                          </div>
                        </td>

                        {/* Departure */}
                        <td>
                          <div className="flex items-center gap-1 text-xs text-slate-600">
                            <Calendar className="w-3 h-3 flex-shrink-0" />
                            {formatDate(b.departureDate)}
                          </div>
                        </td>

                        {/* Pax */}
                        <td>
                          <div className="flex items-center gap-1 text-xs text-slate-600">
                            <Users className="w-3 h-3" />
                            {b.paxAdults + b.paxChildren}
                          </div>
                        </td>

                        {/* Status — hidden during deep search */}
                        {!contentSearch && (
                          <td>
                            <StatusBadge
                              className="rounded-none"
                              status={b.status}
                              departureDate={b.departureDate}
                              hasCustomerReview={Boolean(b.guestFeedback)}
                            />
                          </td>
                        )}

                        {/* Created */}
                        <td>
                          {confirmOrigins[b.bookingRef]?.kind === 'RECONFIRMED' && (
                            <ConfirmOriginCreatedNote origin={confirmOrigins[b.bookingRef]} />
                          )}
                          <div className="flex items-center gap-1 text-xs text-slate-500 whitespace-nowrap">
                            <Clock className="w-3 h-3 flex-shrink-0" />
                            {formatDateTime(b.createdAt)}
                          </div>
                          {confirmOrigins[b.bookingRef]?.kind === 'NEW' && (
                            <ConfirmOriginCreatedNote origin={confirmOrigins[b.bookingRef]} />
                          )}
                        </td>

                        {/* Agenda — hidden during deep search */}
                        {!contentSearch && (
                          <td onClick={e => e.stopPropagation()}>
                            <div className="flex flex-col items-start gap-1">
                              {b.tourAgenda ? (
                                <Link
                                  href={`/dashboard/bookings/${b.bookingRef}/agenda`}
                                  target="_blank"
                                  rel="noopener"
                                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200 hover:bg-blue-100 transition-colors"
                                >
                                  <MapPin className="w-3 h-3" /> Agenda
                                </Link>
                              ) : (
                                <Link
                                  href={`/dashboard/bookings/${b.bookingRef}/agenda`}
                                  target="_blank"
                                  rel="noopener"
                                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 bg-slate-50 px-2 py-0.5 rounded-full border border-slate-200 hover:bg-slate-100 transition-colors"
                                >
                                  <MapPin className="w-3 h-3" /> View
                                </Link>
                              )}
                              <AgendaConfirmBadge confirm={b.agendaConfirm} hasAgenda={!!b.tourAgenda} />
                            </div>
                          </td>
                        )}

                        {/* Matched in — shown only during deep search */}
                        {contentSearch && (
                          <td onClick={e => e.stopPropagation()} className="max-w-[280px]">
                            {snippets.length === 0 ? (
                              <span className="text-xs text-slate-300 italic">—</span>
                            ) : (
                              <div className="flex flex-col gap-1">
                                {snippets.map((s, si) => (
                                  <span
                                    key={si}
                                    className={`inline-flex items-start gap-1 px-2 py-1 rounded border text-[11px] leading-snug ${SNIPPET_STYLE[s.type]}`}
                                  >
                                    <span className="flex-shrink-0 text-[10px] mt-0.5">{SNIPPET_ICON[s.type]}</span>
                                    <span className="font-semibold flex-shrink-0">{s.label}:</span>
                                    <span className="break-words min-w-0">
                                      <Highlight text={s.text} query={contentSearch} />
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                        )}

                        <td>
                          <ArrowRight className="w-4 h-4 text-slate-300" />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* ── Pagination bar ─────────────────────────────────────────── */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between px-5 py-3 border-t border-slate-100 bg-slate-50/60">
                <p className="text-xs text-slate-500">
                  Showing <span className="font-medium text-slate-700">{pageFrom}–{pageTo}</span> of <span className="font-medium text-slate-700">{total}</span> bookings
                </p>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPage(1)}
                    disabled={page === 1}
                    className="px-2 py-1 text-xs rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    «
                  </button>
                  <button
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="flex items-center gap-0.5 px-2 py-1 text-xs rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </button>

                  {/* Page number pills */}
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter(p => p === 1 || p === totalPages || Math.abs(p - page) <= 2)
                    .reduce<(number | '…')[]>((acc, p, i, arr) => {
                      if (i > 0 && p - (arr[i - 1] as number) > 1) acc.push('…')
                      acc.push(p)
                      return acc
                    }, [])
                    .map((p, i) =>
                      p === '…' ? (
                        <span key={`ellipsis-${i}`} className="px-2 text-xs text-slate-400">…</span>
                      ) : (
                        <button
                          key={p}
                          onClick={() => setPage(p as number)}
                          className={`w-8 h-7 text-xs rounded border transition-colors ${
                            page === p
                              ? 'bg-brand-600 text-white border-brand-600 font-semibold'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {p}
                        </button>
                      )
                    )
                  }

                  <button
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="flex items-center gap-0.5 px-2 py-1 text-xs rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setPage(totalPages)}
                    disabled={page === totalPages}
                    className="px-2 py-1 text-xs rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    »
                  </button>
                </div>
              </div>
            )}

            {/* Always-visible page count when only 1 page */}
            {totalPages === 1 && total > 0 && (
              <div className="px-5 py-2.5 border-t border-slate-100 bg-slate-50/60">
                <p className="text-xs text-slate-400">
                  Showing all <span className="font-medium text-slate-600">{total}</span> booking{total !== 1 ? 's' : ''}
                </p>
              </div>
            )}
            </>
          )}
        </Card>
      </div>

      {/* ── Floating selection action bar ───────────────────────────────────── */}
      {canDelete && selectedCount > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-4 px-5 py-3 bg-slate-900 text-white rounded-2xl shadow-2xl border border-slate-700 animate-slide-up">
          <span className="text-sm font-medium">
            {selectedCount} booking{selectedCount !== 1 ? 's' : ''} selected
          </span>
          <button
            onClick={() => setSelected(new Set())}
            className="text-xs text-slate-400 hover:text-white transition-colors"
          >
            Clear
          </button>
          <button
            onClick={() => { setDeleteError(null); setConfirmOpen(true) }}
            className="flex items-center gap-2 px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white text-sm font-medium rounded-xl transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            Delete {selectedCount}
          </button>
        </div>
      )}

      {/* ── Confirm delete modal ─────────────────────────────────────────────── */}
      <Modal
        open={confirmOpen}
        onClose={() => !deleting && setConfirmOpen(false)}
        title="Delete Bookings"
        size="sm"
        footer={
          <>
            <button
              onClick={() => setConfirmOpen(false)}
              disabled={deleting}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => { setDeleteError(null); setDeleteVerifyRefs(Array.from(selected)) }}
              disabled={deleting || selectedCount === 0}
              className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-sm font-medium rounded-xl disabled:opacity-60 transition-colors"
            >
              {deleting
                ? <><Loader2 className="w-4 h-4 animate-spin" /> Deleting…</>
                : <><Trash2 className="w-4 h-4" /> Delete {selectedCount}</>
              }
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3 bg-red-50 rounded-xl border border-red-100">
            <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-red-700">
              This will <strong>permanently delete</strong> {selectedCount} booking{selectedCount !== 1 ? 's' : ''} and all associated data (passengers, flights, hotels, agenda, PNL). This cannot be undone.
            </p>
          </div>

          {deleteError && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {deleteError}
            </p>
          )}

          <div className="max-h-52 overflow-y-auto space-y-1">
            {selectedBookings.map(b => {
              const lead = b.passengers.find(p => p.isLead) ?? b.passengers[0]
              return (
                <div key={b.bookingRef} className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 text-sm">
                  <span className="font-mono font-semibold text-slate-800">{b.bookingRef}</span>
                  <span className="text-slate-500 text-xs truncate max-w-[140px]">{lead?.name ?? b.agent ?? '—'}</span>
                </div>
              )
            })}
          </div>
        </div>
      </Modal>

      {/* ── Step two: the code emailed to whoever is doing the deleting ────
          The list above stays exactly as it was until this is confirmed. */}
      {deleteVerifyRefs && (
        <VerificationModal
          open
          action="BOOKING_BULK_DELETE"
          bookingRefs={deleteVerifyRefs}
          confirmLabel={`Delete ${deleteVerifyRefs.length} Permanently`}
          summary={
            <>
              <strong>{deleteVerifyRefs.length} booking{deleteVerifyRefs.length !== 1 ? 's' : ''}</strong>{' '}
              and everything attached to them — passengers, flights, hotels, agenda and PNL — will be
              erased. This cannot be undone. The code below only works for this exact selection.
            </>
          }
          onClose={() => setDeleteVerifyRefs(null)}
          onVerified={handleBulkDelete}
        />
      )}
    </div>
  )
}

/**
 * Picks the list's starting filters on the client: the URL's when it has any
 * (deep links from OPS AI, reports, Upcoming Updates), otherwise the ones this
 * tab last used — so opening a booking and coming back keeps the filters.
 */
function BookingsPageGate() {
  const searchParams = useSearchParams()
  const [seed, setSeed] = useState<URLSearchParams | null>(null)
  useEffect(() => {
    const fromUrl = searchParams.toString()
    if (fromUrl) { setSeed(new URLSearchParams(fromUrl)); return }
    let saved = ''
    try { saved = sessionStorage.getItem(FILTER_STORE_KEY) ?? '' } catch { /* not available */ }
    setSeed(new URLSearchParams(saved))
  // Read once on arrival, like the filters themselves.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!seed) {
    return <div className="flex justify-center h-64"><div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin mt-20" /></div>
  }
  return <BookingsPageInner seed={seed} />
}

export default function BookingsPage() {
  return (
    <Suspense fallback={<div className="flex justify-center h-64"><div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin mt-20" /></div>}>
      <BookingsPageGate />
    </Suspense>
  )
}
