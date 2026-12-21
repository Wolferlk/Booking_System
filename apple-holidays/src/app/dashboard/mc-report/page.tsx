'use client'

import { useEffect, useState, useCallback, useMemo, useRef, useDeferredValue } from 'react'
import { useSession } from 'next-auth/react'
import {
  Loader2, Download, Filter, X, Calendar, Search,
  Users, Truck, MapPin, Clock, ChevronUp, ChevronDown,
  ClipboardList, RefreshCw, Table2, Globe, FileText,
  FileSpreadsheet, Printer, ChevronDown as ChevronDownIcon, Palmtree, Hotel,
  Sparkles, Store, UserPlus, Phone, XCircle, Ban, ExternalLink,
  PlaneLanding, PlaneTakeoff, Plane, Car, Gauge, Wallet, MessageSquareText, Utensils,
  Columns3, Check, CheckCircle2, Circle, Undo2, Building2, Eye, Send, MessageCircle, AlertTriangle, FlaskConical, Copy,
  Ticket as TicketIcon, Plus, Footprints, ShieldCheck, PhoneCall,
} from 'lucide-react'
import { checkPhone } from '@/lib/phone-intl'
import Header from '@/components/layout/header'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import { toast } from 'sonner'
import { cn, formatDate, formatCurrency } from '@/lib/utils'
import { useCountryFilter } from '@/hooks/use-country-filter'
import DriverVendorModal from '@/components/shared/driver-vendor-modal'
import AssignMovementModal, { type MovementAssignment } from '@/components/shared/assign-movement-modal'
import { isPartnerEnabledForCountry, PARTNER_CONFIG, type PartnerKind } from '@/lib/partner-directory'
import type { UserRole } from '@prisma/client'
import {
  SERVICE_TYPE_VALUES, SERVICE_TYPE_LABELS, SERVICE_TYPE_SHORT_LABELS,
  isPrivateTransferType, isSicType, type ServiceTypeValue,
} from '@/lib/service-types'
import { to12h, parse12h } from '@/lib/clock-time'
import { hasPermission } from '@/lib/rbac'
import {
  MC_FIELD_META, SPECIAL_REQUEST_MAX, isSriLanka, isSgMy, mcCurrencyFor, mealPrefsText, bookingRequestsText,
  type McDetails, type McFieldKey, type McFlight, type McMealPref, type McBookingRequest,
} from '@/lib/mc-report-fields'
import AdvancedFilterPanel, { FlowBadge } from '@/components/mc-report/advanced-filters'
import {
  EMPTY_FILTERS, activeFilterCount, applyAdvancedFilters, facetCounts, filtersFromParams, filtersToParams,
  movementFlow, driverState, tripStages, type AdvancedFilters, type UnchartedTour,
} from '@/lib/mc-report-filters'
import { RECONFIRM_MARK_META, isReconfirmed, type ReconfirmMarkState } from '@/lib/reconfirmation/desk-done-shared'
import type { McSheetRow } from '@/lib/mc-report-workbook'
import ReportStudio, { downloadMcPdf, type SavedTemplate } from '@/components/mc-report/report-studio'
import TestSendStudio, { type TestSendRow } from '@/components/mc-report/test-send-studio'
import AutomateButton from '@/components/mc-report/auto-report-studio'
import { rowMatchesDeep } from '@/lib/mc-report-deep-search'
import { SupplierPicker, type PickedSupplier } from '@/components/suppliers/supplier-picker'
import MovementTicketsDrawer, { type DrawerMovement } from '@/components/tickets/movement-tickets-drawer'
import VnServicesCell from '@/components/mc-report/vn-services-cell'
import VnServicesDesk, { type VnDeskAction, type VnDeskTarget } from '@/components/mc-report/vn-services-desk'
import type { VnService } from '@/lib/vn-services/shared'
import type { MovementTicketStat } from '@/lib/ticket-days-match'
import {
  DEFAULT_CONFIG, describeFilters,
  type McDateMode, type McPdfRow, type McReportTemplate, type McTemplateConfig, type McTemplateFilters,
} from '@/lib/mc-report-pdf'

// ─── Types ────────────────────────────────────────────────────────────────────

type ServiceType = ServiceTypeValue

type MCRow = {
  id:             string
  date:           string
  vnCode:         string
  isNumber:       string | null
  agentBookingId: string | null
  location:       string
  paxAdults:      number
  paxChildren:    number
  fromPoint:      string | null
  toPoint:        string | null
  details:        string | null
  mealPlan:       string | null
  meetingTime:    string | null
  serviceType:    ServiceType
  /** Free / at-leisure day — no driver is allocated for this movement. */
  isLeisure:      boolean
  /** Hotel only — accommodation or own transport, so likewise no driver. */
  isHotelOnly:    boolean
  /** No Driver Needed — the ground team does not drive it; isHotelOnly is also true. */
  noDriverNeeded?: boolean
  /**
   * The whole booking is Hotel Only — accommodation and nothing else. These
   * files carry no agenda at all, so the row is a *stay* the server built from
   * the accommodation rather than a movement anyone planned. See
   * `src/lib/hotel-only.ts`.
   */
  isHotelOnlyBooking: boolean
  /** Stay rows only: `yyyy-mm-dd` the guest checks out. */
  checkOut:       string | null
  /** Stay rows only: nights at this property. */
  nights:         number | null
  vendor:         string | null
  /** Transport vendor's own name — `vendor` above falls back to the driver. */
  vendorName:     string | null
  driverId:       string | null
  vendorId:       string | null
  driverName:     string | null
  driverPhone:    string | null
  driverPhotoUrl: string | null
  vehicleType:    string | null
  vehiclePlate:   string | null
  driverRate:     number | null
  rateCurrency:   string | null
  guideId:         string | null
  guideName:       string | null
  guidePhone:      string | null
  tourVendorId:    string | null
  tourVendorName:  string | null
  tourVendorPhone: string | null
  /** Booking's operation country — decides which partner columns apply. */
  operationCountry: string | null
  /** Vietnam only — the desk's short "Tickets Control" note on this movement. */
  ticketsControl?: string | null
  /** Tickets placed on this movement — uploaded / on ground / total (src/lib/ticket-days.ts). */
  tickets?: MovementTicketStat | null
  /** The booking's tickets that are on no movement day yet. */
  unplacedTickets?: number
  /** Desk figures typed on this report — see src/lib/mc-report-fields.ts. */
  mcDetails?: McDetails | null
  /** Vehicle to show when the movement has none of its own (driver's / allocation board). */
  vehicleTypeHint?: { value: string; source: 'driver' | 'allocation' } | null
  /** The file's arrival / departure flights plus any on this row's date — all destinations. */
  flights?: McFlight[]
  arrivalDate?:   string | null
  departureDate?: string | null
  /** Passengers' meal preferences, grouped. Every destination. */
  mealPrefs?: McMealPref[]
  /** Booking-level special requests (client request, occasion, passenger notes). */
  bookingRequests?: McBookingRequest[]
  /** Sri Lanka: whole-tour figures from the saved transport settlement sheet. */
  tourFigures?: { packageCost: number | null; budgetKm: number | null; actualKm: number | null } | null
  /** Sri Lanka: the desk ticked this movement off — the row reads green. */
  done?:          { at: string; by: string | null } | null
  /** The Accounts supplier (Suppliers Manage) this movement is paid to — src/lib/mc-supplier.ts. */
  supplier?:      (PickedSupplier & { by: string | null; at: string }) | null
  /** Guest reconfirmation (Reconfirmation desk verdict / logged call) — lib/reconfirmation/desk-done-shared.ts. */
  reconfirm?:     ReconfirmMarkState
  reconfirmHow?:  string | null
  /** Lead passenger's name — the file's lead, else its first passenger. */
  leadGuest:      string | null
  /** Lead passenger contact, falling back to the booking's guest phone. */
  leadGuestPhone: string | null
  /** Booking's guest WhatsApp — the number daily plans, feedback & AI calls dial. */
  guestWhatsapp?: string | null
  agent:          string | null
  bookingStatus:  string
  /** Cancellation-approval trail — set once a cancellation has been requested. */
  cancelRequestedAt: string | null
  cancelRequestedBy: string | null
  cancelReason:      string | null
  cancelFeeTotal:    number | null
  /** Status the file is held at while accounts decides. */
  cancelHeldAt:      string | null
  currency:          string | null
}

/**
 * The booking behind this movement has been cancelled.
 *
 * Cancelled files are deliberately still charted: a driver is allocated against
 * these movements and the desk needs to see, on the chart it works from, that
 * the tour is off — a row that silently disappears is the one somebody still
 * turns up for. They are badged and struck through instead, and left out of the
 * pax and service-type totals, which describe work we are actually running.
 */
function isCancelledRow(row: { bookingStatus?: string | null }): boolean {
  const s = String(row.bookingStatus ?? '')
  return s === 'CANCELLED' || s === 'PENDING_CANCELLATION'
}

/**
 * A cancellation has been *requested* on this file and accounts has not decided.
 *
 * Kept apart from `isCancelledRow` above, which covers both states: a pending
 * request is not a cancellation yet. The movement is still scheduled, the driver
 * is still expected to turn up, and somebody is about to be told not to — which
 * is exactly why the chart has to say so rather than quietly grey the row out.
 */
function isCancelPendingRow(row: { bookingStatus?: string | null }): boolean {
  return String(row.bookingStatus ?? '') === 'PENDING_CANCELLATION'
}

/** The request came from the AppleSystem cancellation check, not a person. */
function isAppleSystemCancel(row: { cancelRequestedBy?: string | null }): boolean {
  return String(row.cancelRequestedBy ?? '') === 'AppleSystem'
}

/** Whole days a request has been waiting on accounts. */
function waitingDays(requestedAt: string | null): number | null {
  if (!requestedAt) return null
  const then = Date.parse(requestedAt)
  if (isNaN(then)) return null
  return Math.max(0, Math.floor((Date.now() - then) / 86_400_000))
}

/** "raised today", "waiting 4 days" — how a queued request describes itself. */
function waitLabel(days: number | null): string {
  if (days == null) return 'awaiting approval'
  if (days === 0) return 'raised today'
  return `waiting ${days} day${days === 1 ? '' : 's'}`
}

/**
 * A request raised this morning is routine; one sitting unanswered for days is
 * costing money — every hour it waits, more drivers and tickets go against a
 * file that may be dead — so the colour escalates rather than staying flat.
 */
function waitTone(days: number | null): { border: string; chip: string; text: string } {
  if (days != null && days >= 3) {
    return { border: 'border-rose-300', chip: 'bg-rose-100 text-rose-800 border-rose-300', text: 'text-rose-700' }
  }
  if (days != null && days >= 1) {
    return { border: 'border-orange-300', chip: 'bg-orange-100 text-orange-800 border-orange-300', text: 'text-orange-700' }
  }
  return { border: 'border-amber-300', chip: 'bg-amber-100 text-amber-800 border-amber-300', text: 'text-amber-700' }
}

type SortField = 'date' | 'vnCode' | 'leadGuest' | 'agent' | 'location' | 'serviceType' | 'meetingTime'
type SortDir   = 'asc' | 'desc'

// ─── Constants ────────────────────────────────────────────────────────────────

const SERVICE_LABELS: Record<string, string> = SERVICE_TYPE_SHORT_LABELS

const SERVICE_COLORS: Record<string, string> = {
  PVT_TRANSFER:          'bg-emerald-100 text-emerald-700 ring-emerald-200',
  PVT_TOUR:              'bg-emerald-100 text-emerald-700 ring-emerald-200',
  PVT_TRANSFER_TICKET:   'bg-purple-100 text-purple-700 ring-purple-200',
  PVT_TRANSFER_SPA:      'bg-teal-100 text-teal-700 ring-teal-200',
  PVT_TRANSFER_SIC_TOUR: 'bg-teal-100 text-teal-700 ring-teal-200',
  PVT_TRANSFER_MEAL:     'bg-orange-100 text-orange-700 ring-orange-200',
  SIC_TRANSFER:          'bg-blue-100 text-blue-700 ring-blue-200',
  SIC_TOUR:              'bg-blue-100 text-blue-700 ring-blue-200',
  MEAL_COUPON:           'bg-orange-100 text-orange-700 ring-orange-200',
  INTERNAL_TOUR:         'bg-purple-100 text-purple-700 ring-purple-200',
  ACCOMMODATION:         'bg-amber-100 text-amber-700 ring-amber-200',
  OWN_ARRANGEMENT:       'bg-slate-100 text-slate-600 ring-slate-200',
}

const MEAL_COLORS: Record<string, string> = {
  BB:  'bg-amber-100 text-amber-700',
  HB:  'bg-orange-100 text-orange-700',
  FB:  'bg-rose-100 text-rose-700',
  AI:  'bg-purple-100 text-purple-700',
  RO:  'bg-slate-100 text-slate-600',
}

const SERVICE_TYPE_OPTIONS = [
  { value: '', label: 'All Types' },
  ...SERVICE_TYPE_VALUES.filter(v => v !== 'FLIGHT')
    .map(v => ({ value: v as string, label: SERVICE_TYPE_LABELS[v] })),
]

const COUNTRY_OPTIONS = [
  { value: '',           label: 'All Countries' },
  { value: 'VIETNAM',   label: 'Vietnam (VN)' },
  { value: 'SRILANKA',  label: 'Sri Lanka (IS)' },
  { value: 'SINGAPORE', label: 'Singapore (SG)' },
  { value: 'MALAYSIA',  label: 'Malaysia (MY)' },
]

// ─── Quick-range helpers ──────────────────────────────────────────────────────

function todayISO()      { return new Date().toISOString().slice(0, 10) }
function offsetISO(d: number) {
  const dt = new Date(); dt.setDate(dt.getDate() + d)
  return dt.toISOString().slice(0, 10)
}
function startOfWeek() {
  const d = new Date(); d.setDate(d.getDate() - d.getDay() + 1)
  return d.toISOString().slice(0, 10)
}
function endOfWeek() {
  const d = new Date(); d.setDate(d.getDate() - d.getDay() + 7)
  return d.toISOString().slice(0, 10)
}
function startOfMonth() {
  const d = new Date(); d.setDate(1)
  return d.toISOString().slice(0, 10)
}
function endOfMonth() {
  const d = new Date(); d.setMonth(d.getMonth() + 1, 0)
  return d.toISOString().slice(0, 10)
}

/** The range a template's date mode stands for; null = keep what is on screen. */
function rangeForDateMode(mode: McDateMode): { from: string; to: string; label: string | null } | null {
  switch (mode) {
    case 'today':     return { from: todayISO(), to: todayISO(), label: 'Today' }
    case 'tomorrow':  return { from: offsetISO(1), to: offsetISO(1), label: 'Tomorrow' }
    case 'next7':     return { from: todayISO(), to: offsetISO(6), label: null }
    case 'thisWeek':  return { from: startOfWeek(), to: endOfWeek(), label: 'This Week' }
    case 'nextWeek': {
      const shift = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10) }
      return { from: shift(startOfWeek()), to: shift(endOfWeek()), label: null }
    }
    case 'thisMonth': return { from: startOfMonth(), to: endOfMonth(), label: 'This Month' }
    default:          return null
  }
}

const QUICK_RANGES = [
  { label: 'Today',      from: () => todayISO(),     to: () => todayISO()     },
  { label: 'Tomorrow',   from: () => offsetISO(1),   to: () => offsetISO(1)   },
  { label: 'This Week',  from: () => startOfWeek(),  to: () => endOfWeek()    },
  { label: 'This Month', from: () => startOfMonth(), to: () => endOfMonth()   },
]

// ─── Deep search helpers ──────────────────────────────────────────────────────

// rowMatchesDeep lives in src/lib/mc-report-deep-search.ts — shared with MC automations.

function getSnippet(text: string, query: string, pad = 30): string {
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return text.slice(0, 60)
  const start = Math.max(0, idx - pad)
  const end   = Math.min(text.length, idx + query.length + pad)
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

type MatchedField = { label: string; value: string }

function getMatchedFields(row: MCRow, q: string): MatchedField[] {
  const fields: { label: string; value: string | null | undefined }[] = [
    { label: 'Location',  value: row.location },
    { label: 'From',      value: row.fromPoint },
    { label: 'To',        value: row.toPoint },
    { label: 'Details',   value: row.details },
    { label: 'Meal',      value: row.mealPlan },
    { label: 'Meet Time', value: to12h(row.meetingTime) },
    { label: 'Vendor',    value: row.vendor },
    { label: 'Driver',    value: row.driverName },
    { label: 'Supplier',  value: row.supplier?.name },
    { label: 'Guide',       value: row.guideName },
    { label: 'Tour Vendor', value: row.tourVendorName },
    { label: 'Vehicle',   value: row.vehicleType },
    { label: 'Plate',     value: row.vehiclePlate },
    { label: 'Lead Guest', value: row.leadGuest },
    { label: 'Guest WhatsApp', value: row.guestWhatsapp },
    { label: 'Guest Number', value: row.leadGuestPhone },
    { label: 'Agent',     value: row.agent },
    { label: 'Tour Ref',  value: row.vnCode },
    { label: 'IS No',     value: row.isNumber },
    { label: 'Agent ID',  value: row.agentBookingId },
    { label: 'Cancel Reason', value: row.cancelReason },
    { label: 'Flights',         value: (row.flights ?? []).map(f => `${f.direction} ${f.flightNo} ${f.fromApt}→${f.toApt}`).join(', ') },
    { label: 'Meal Preference', value: mealPrefsText(row.mealPrefs) },
    { label: 'Special Request', value: [row.mcDetails?.specialRequest, bookingRequestsText(row.bookingRequests)].filter(Boolean).join(' | ') },
  ]
  return fields
    .filter(f => f.value?.toLowerCase().includes(q))
    .map(f => ({ label: f.label, value: getSnippet(f.value!, q) }))
}

// ─── Components ───────────────────────────────────────────────────────────────

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query || !text) return <>{text}</>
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

function ServiceBadge({ type }: { type: ServiceType }) {
  return (
    <span className={cn(
      'inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ring-1 whitespace-nowrap',
      SERVICE_COLORS[type] ?? 'bg-slate-100 text-slate-600 ring-slate-200',
    )}>
      {SERVICE_LABELS[type] ?? type}
    </span>
  )
}

/** Marks a free / at-leisure day, where no driver is allocated by design. */
function LeisureBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ring-1 bg-amber-100 text-amber-700 ring-amber-200 whitespace-nowrap">
      <Palmtree className="w-3 h-3" />
      Leisure Day
    </span>
  )
}

/**
 * Marks a whole booking sold as accommodation only.
 *
 * Deliberately a different colour and wording from `HotelOnlyBadge` below: that
 * one says "this movement needs no driver", this one says "there is no tour at
 * all — the row you are looking at is a hotel stay". Reading them as the same
 * thing would have an operator hunting for a movement chart that will never
 * exist.
 */
function HotelOnlyBookingBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ring-1 bg-amber-100 text-amber-800 ring-amber-300 whitespace-nowrap"
      title="Hotel Only booking — accommodation only. No agenda, drivers, tickets, flights, client reconfirmation or QC."
    >
      <Hotel className="w-3 h-3" />
      Hotel Only Booking
    </span>
  )
}

/** Marks a hotel-only movement, where no driver is allocated by design. */
function HotelOnlyBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ring-1 bg-pink-100 text-pink-700 ring-pink-200 whitespace-nowrap">
      <Hotel className="w-3 h-3" />
      Hotel Only
    </span>
  )
}

function MealBadge({ plan }: { plan: string }) {
  const key = plan.toUpperCase()
  return (
    <span className={cn(
      'inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold',
      MEAL_COLORS[key] ?? 'bg-slate-100 text-slate-600',
    )}>
      {plan}
    </span>
  )
}

/**
 * Whether anybody can be assigned to this row at all.
 *
 * Leisure days, hotel-only movements and Hotel Only bookings carry no transport
 * by design — the row explains why instead of offering an assign button that
 * would contradict the badge sitting next to it. Hotel Only stays are not even
 * agenda items, so there is nothing to attach an assignment to.
 */
function isAssignable(row: MCRow): boolean {
  return !row.isHotelOnlyBooking && !row.isHotelOnly && !row.isLeisure
}

/**
 * Guide / tour-vendor cell.
 *
 * Three states, and they mean different things: a name, an empty slot the
 * country does operate with (so it can be filled), and a country that does not
 * use this partner kind at all — which reads as "not applicable" rather than
 * "missing", so nobody chases a guide for a country that never books one.
 */
/**
 * Meet Time — click to edit in place. Typing is forgiving ("3:45 pm", "1545",
 * "9am"); Enter or click away saves, Escape puts it back, an empty field clears
 * it. Saves through the agenda PUT so the movement edit is logged as usual.
 */
function MeetTimeCell({
  row, canEdit, onSaved,
}: {
  row: MCRow
  canEdit: boolean
  onSaved: (rowId: string, value: string | null) => void
}) {
  const value = row.meetingTime
  const [editing, setEditing] = useState(false)
  const [draft,   setDraft]   = useState('')
  const [saving,  setSaving]  = useState(false)
  const cancelRef = useRef(false)
  // Stay rows are built from accommodation, not an agenda movement — nothing to save to.
  const editable = canEdit && !row.isHotelOnlyBooking && !row.id.startsWith('hotel-only:')

  const display = value ? (
    <div className="flex items-center gap-1 whitespace-nowrap text-slate-700 font-medium">
      <Clock className="w-3 h-3 text-slate-400" />
      {to12h(value)}
    </div>
  ) : <span className="text-slate-300 text-[10px]">{editable ? 'Add…' : '—'}</span>

  if (!editable) return display

  async function save() {
    setEditing(false)
    if (cancelRef.current) { cancelRef.current = false; return }
    const raw = draft.trim()
    const next = raw ? parse12h(raw) : null
    if (raw && next === null) { toast.error(`"${raw}" is not a time — try 3:45 PM or 15:45`); return }
    if ((next ?? null) === (value ?? null)) return
    setSaving(true)
    try {
      const res  = await fetch(`/api/bookings/${encodeURIComponent(row.vnCode)}/agenda`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: row.id, meetingTime: next ?? '' }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not save the meet time')
      const saved = (json.data?.meetingTime as string | null | undefined) ?? null
      onSaved(row.id, saved)
      toast.success(saved ? `Meet time set to ${to12h(saved)}` : 'Meet time cleared')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={e => { e.stopPropagation(); setDraft(to12h(value)); setEditing(true) }}
        disabled={saving}
        title="Click to edit the meet time"
        className="-mx-1.5 rounded px-1.5 py-1 text-left hover:bg-slate-100 disabled:opacity-60"
      >
        {saving ? <Loader2 className="w-3 h-3 animate-spin text-slate-400" /> : display}
      </button>
    )
  }

  return (
    <div className="relative" onClick={e => e.stopPropagation()}>
      <Clock className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-400" />
      <input
        autoFocus
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onFocus={e => e.target.select()}
        onBlur={save}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') { cancelRef.current = true; (e.target as HTMLInputElement).blur() }
        }}
        inputMode="text"
        autoComplete="off"
        placeholder="e.g. 3:45 PM"
        aria-label="Meet time"
        className="w-[104px] rounded border border-brand-300 bg-white py-1 pl-6 pr-1.5 text-xs text-slate-700 placeholder:text-slate-300 focus:outline-none focus:ring-1 focus:ring-brand-200"
      />
    </div>
  )
}

/**
 * Tickets — how many of this movement's tickets have their file uploaded, out
 * of how many are placed on it. Click → MovementTicketsDrawer (upload, place,
 * add). A booking whose tickets are on no day yet shows "to place" instead, so
 * the AI can put them on their movements from there.
 */
function MovementTicketsCell({ row, onOpen }: { row: MCRow; onOpen: (row: MCRow) => void }) {
  if (row.isHotelOnlyBooking) return <span className="text-slate-300">—</span>
  const t = row.tickets
  const unplaced = row.unplacedTickets ?? 0
  if (t && t.total > 0) {
    const ready = t.uploaded + t.onGround
    const all = ready >= t.total
    const tone = all
      ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100'
      : ready > 0
        ? 'bg-amber-50 text-amber-700 ring-amber-200 hover:bg-amber-100'
        : 'bg-rose-50 text-rose-700 ring-rose-200 hover:bg-rose-100'
    const bar = all ? 'bg-emerald-500' : ready > 0 ? 'bg-amber-400' : 'bg-rose-300'
    return (
      <button
        type="button"
        onClick={() => onOpen(row)}
        title={`${t.uploaded} of ${t.total} ticket${t.total === 1 ? '' : 's'} uploaded`
          + (t.onGround ? ` · ${t.onGround} bought on ground` : '')
          + (unplaced ? ` · ${unplaced} more on this booking not on a day yet` : '')
          + ' — click to open'}
        className={cn('group inline-flex flex-col items-stretch gap-1 rounded-lg px-2 py-1 ring-1 transition-colors', tone)}
      >
        <span className="inline-flex items-center gap-1 text-[11px] font-bold tabular-nums">
          <TicketIcon className="w-3.5 h-3.5" />
          {t.uploaded}<span className="opacity-50">/</span>{t.total}
          {t.onGround > 0 && <Footprints className="w-3 h-3 text-teal-600" />}
          {all && <Check className="w-3 h-3" />}
        </span>
        <span className="h-1 w-full overflow-hidden rounded-full bg-white/80">
          <span className={cn('block h-full rounded-full transition-all', bar)} style={{ width: `${Math.round((ready / t.total) * 100)}%` }} />
        </span>
      </button>
    )
  }
  if (unplaced > 0 && !row.isLeisure) {
    return (
      <button
        type="button"
        onClick={() => onOpen(row)}
        title={`${unplaced} ticket${unplaced === 1 ? '' : 's'} on ${row.vnCode} ${unplaced === 1 ? 'is' : 'are'} on no movement day yet — click and AI suggests which belong here`}
        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-violet-300 bg-violet-50/60 px-2 py-1 text-[10px] font-semibold text-violet-600 hover:bg-violet-100"
      >
        <Sparkles className="w-3 h-3" /> {unplaced} to place
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(row)}
      title="No tickets on this movement — click to add one"
      className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-violet-50 hover:text-violet-600"
    >
      <Plus className="w-3 h-3" /> Add
    </button>
  )
}

/**
 * Tickets Control — a short free-text note, edited in place on the chart.
 * Saves on Enter or when the field loses focus; Escape puts it back.
 */
function TicketsControlCell({
  rowId, value, canEdit, onSaved,
}: {
  rowId: string
  value: string | null
  canEdit: boolean
  onSaved: (rowId: string, value: string) => void
}) {
  const [draft,  setDraft]  = useState(value ?? '')
  const [saving, setSaving] = useState(false)
  // Escape blurs the field, and the blur handler still sees the typed draft —
  // this flag is what stops Escape from saving the edit it means to undo.
  const cancelRef = useRef(false)
  useEffect(() => { setDraft(value ?? '') }, [value])

  if (!canEdit) {
    return value
      ? <span className="text-slate-700">{value}</span>
      : <span className="text-slate-300 text-[10px]">—</span>
  }

  async function save() {
    if (cancelRef.current) { cancelRef.current = false; setDraft(value ?? ''); return }
    const next = draft.trim()
    if (next === (value ?? '')) { setDraft(next); return }
    setSaving(true)
    try {
      const res  = await fetch('/api/mc-report/tickets-control', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agendaItemId: rowId, value: next }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      onSaved(rowId, json.data.value)
      toast.success(json.data.value ? 'Tickets Control saved' : 'Tickets Control cleared')
    } catch (err: unknown) {
      setDraft(value ?? '')
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative" onClick={e => e.stopPropagation()}>
      <input
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') { cancelRef.current = true; (e.target as HTMLInputElement).blur() }
        }}
        maxLength={255}
        disabled={saving}
        placeholder="Add…"
        title={draft || 'Tickets Control'}
        className="w-full min-w-[120px] rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-slate-700 placeholder:text-slate-300 hover:border-slate-200 focus:border-brand-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-200 disabled:opacity-60"
      />
      {saving && <Loader2 className="absolute right-1 top-1.5 w-3 h-3 animate-spin text-slate-400" />}
    </div>
  )
}


/**
 * Can the desk tick this movement off? Sri Lanka movements only — a Hotel Only
 * stay is not a movement, and a cancelled file will not run.
 */
function isDoneableRow(row: MCRow): boolean {
  return isSriLanka(row.operationCountry) && !row.isHotelOnlyBooking && !isCancelledRow(row)
}

type DoneFilter = 'all' | 'pending' | 'done'

/** Chart rows mounted per batch — see `renderLimit` in the page. */
const ROW_BATCH = 100

// ─── MC columns: the viewer's own layout ──────────────────────────────────────

/**
 * Every column a viewer may switch off, grouped the way the desk thinks about
 * them. Date, the booking ref and the done tick always stay — without them a
 * row cannot be identified. The chosen layout is saved per user (not per
 * browser), so it follows the person between the office desktop and a phone.
 */
type OptionalCol =
  | 'leadGuest' | 'agent' | 'location' | 'pax' | 'route' | 'details' | 'meetTime' | 'service'
  | 'driverVendor' | 'guide' | 'tourVendor' | 'supplier' | 'flights' | 'vehicle' | 'ticketsControl' | 'tickets'
  | 'budgetKm' | 'actualKm' | 'packageCost' | 'budgetTransfer'
  | 'meal' | 'mealPref' | 'specialRequest'
  | 'whatsappDaily' | 'vnServices'
type ColDef = { key: OptionalCol; label: string; hint: string }

const COL_GROUPS: { title: string; cols: ColDef[] }[] = [
  { title: 'Trip basics', cols: [
    { key: 'leadGuest', label: 'Lead Guest',     hint: 'Name + guest number' },
    { key: 'agent',     label: 'Agent',          hint: 'Who sold the file' },
    { key: 'location',  label: 'Location',       hint: '' },
    { key: 'pax',       label: 'Adults / Child', hint: 'Both pax columns' },
    { key: 'route',     label: 'From / To',      hint: 'Both route columns' },
    { key: 'details',   label: 'Details',        hint: '' },
    { key: 'meetTime',  label: 'Meet Time',      hint: '' },
    { key: 'service',   label: 'Service',        hint: 'Transfer / SIC badges' },
  ]},
  { title: 'Operations', cols: [
    { key: 'tickets',        label: 'Tickets',         hint: 'Uploaded / total per movement' },
    { key: 'vnServices',     label: 'VN Services',     hint: 'Vietnam · transport, restaurant, hotel, cruise, tickets' },
    { key: 'driverVendor',   label: 'Driver / Vendor', hint: '' },
    { key: 'guide',          label: 'Guide',           hint: 'Where guides are used' },
    { key: 'tourVendor',     label: 'Tour Vendor',     hint: 'Where tour vendors are used' },
    { key: 'supplier',       label: 'Supplier',        hint: 'Accounts supplier' },
    { key: 'flights',        label: 'Flight Details',  hint: 'Arrival / departure + the day’s flights' },
    { key: 'vehicle',        label: 'Vehicle Type',    hint: 'Sri Lanka' },
    { key: 'ticketsControl', label: 'Tickets Control', hint: 'Vietnam' },
  ]},
  { title: 'Desk figures', cols: [
    { key: 'budgetKm',       label: 'Budget KM',       hint: 'Sri Lanka' },
    { key: 'actualKm',       label: 'Actual KM',       hint: 'Sri Lanka' },
    { key: 'packageCost',    label: 'Package Cost',    hint: 'Sri Lanka · LKR' },
    { key: 'budgetTransfer', label: 'Budget Transfer', hint: 'Singapore / Malaysia' },
  ]},
  { title: 'Guest care', cols: [
    { key: 'meal',           label: 'Meal Plan',       hint: 'BB / HB / FB badge' },
    { key: 'mealPref',       label: 'Meal Preference', hint: 'Veg / Jain / allergies' },
    { key: 'specialRequest', label: 'Special Request', hint: '' },
    { key: 'whatsappDaily', label: 'Daily WhatsApp', hint: 'Preview or send this movement’s guest plan' },
  ]},
]
const ALL_COLS: ColDef[] = COL_GROUPS.flatMap(g => g.cols)
const COL_KEYS = new Set<string>(ALL_COLS.map(c => c.key))
// Same key the old picker used — a layout saved before this picker still loads.
const HIDDEN_COLS_KEY = 'mc-report.hidden-cols'

/** Only keys that are still real columns survive a load. */
function sanitiseCols(v: unknown): Set<OptionalCol> {
  return new Set((Array.isArray(v) ? v : []).filter((k): k is OptionalCol => COL_KEYS.has(String(k))))
}

/** One-click layouts. "Compact" keeps what a phone-width desk check needs. */
const COL_PRESETS: { name: string; hint: string; hidden: OptionalCol[] }[] = [
  { name: 'Everything', hint: 'Every column on', hidden: [] },
  { name: 'Compact', hint: 'The movement at a glance',
    hidden: ['route', 'details', 'meal', 'mealPref', 'specialRequest', 'supplier',
             'flights', 'budgetKm', 'actualKm', 'packageCost', 'budgetTransfer'] },
  { name: 'Desk figures', hint: 'KM & cost entry',
    hidden: ['agent', 'route', 'details', 'meal', 'mealPref', 'specialRequest',
             'guide', 'tourVendor', 'ticketsControl', 'flights'] },
]

function fmtNum(n: number, digits = 2) {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits })
}

function mcNumber(row: MCRow, field: McFieldKey): number | null {
  const v = row.mcDetails?.[field]
  return typeof v === 'number' ? v : null
}

/** Actual − budget, only when both are typed. */
function kmVariance(row: MCRow): number | null {
  const b = mcNumber(row, 'budgetKm'), a = mcNumber(row, 'actualKm')
  return a != null && b != null ? Math.round((a - b) * 10) / 10 : null
}

/**
 * A chart row as the PDF prints it. Built here, from the row the desk is
 * looking at, so every on-screen rule (cancelled, no driver needed, the
 * vehicle hint) carries over. The driver rate is deliberately not copied.
 */
function toPdfRow(r: MCRow): McPdfRow {
  const flow = movementFlow(r)
  const sl = isSriLanka(r.operationCountry), sgmy = isSgMy(r.operationCountry)
  const transfer = sgmy ? mcNumber(r, 'budgetTransfer') : null
  const specialReq = [
    r.mcDetails?.specialRequest != null ? String(r.mcDetails.specialRequest) : '',
    bookingRequestsText(r.bookingRequests),
  ].filter(Boolean).join(' | ')
  return {
    id: r.id, date: r.date.slice(0, 10), time: flow.time ?? r.meetingTime,
    vnCode: r.vnCode, isNumber: r.isNumber, agentRef: r.agentBookingId,
    leadGuest: r.leadGuest, agent: r.agent, location: r.location, country: r.operationCountry,
    adults: r.paxAdults, children: r.paxChildren,
    from: r.fromPoint, to: r.toPoint, details: r.details, mealPlan: r.mealPlan,
    service: SERVICE_LABELS[r.serviceType] ?? r.serviceType,
    flow: flow.arrival && flow.departure ? 'both' : flow.arrival ? 'arrival' : flow.departure ? 'departure' : null,
    airport: flow.airport,
    flights: (r.flights ?? []).filter(f => !flow.flight || f.date === r.date.slice(0, 10) || f === flow.flight)
      .map(f => `${f.flightNo} · ${f.fromApt} ${f.depTime} → ${f.toApt} ${f.arrTime}`.trim()),
    leisure: r.isLeisure, hotelOnly: (r.isHotelOnly && !r.noDriverNeeded) || r.isHotelOnlyBooking,
    noDriver: r.isLeisure || r.isHotelOnly || r.isHotelOnlyBooking,
    vendor: r.vendor, driver: r.driverName, driverPhone: r.driverPhone,
    vehicle: r.vehicleType ?? r.vehicleTypeHint?.value ?? null, plate: r.vehiclePlate,
    guide: r.guideName, guidePhone: r.guidePhone, tourVendor: r.tourVendorName, tourVendorPhone: r.tourVendorPhone,
    mealPrefs: mealPrefsText(r.mealPrefs), specialReq,
    ticketsControl: r.ticketsControl ?? null,
    status: r.bookingStatus?.replace(/_/g, ' ') ?? '',
    cancelled: isCancelledRow(r), cancelPending: isCancelPendingRow(r), done: !!r.done,
    budgetKm: sl ? mcNumber(r, 'budgetKm') : null, actualKm: sl ? mcNumber(r, 'actualKm') : null,
    packageCost: sl ? mcNumber(r, 'packageCost') : null,
    budgetTransfer: transfer != null
      ? `${r.mcDetails?.currency ?? mcCurrencyFor(r.operationCountry, r.vnCode)} ${fmtNum(transfer)}` : null,
  }
}

function flightTime(f: McFlight) {
  // Arrivals are met at the arrival time, departures dropped for the departure.
  const t = f.direction === 'DEP' ? f.depTime : f.direction === 'ARR' ? f.arrTime : f.depTime
  return t ? to12h(t) ?? t : ''
}

const FLIGHT_TONE: Record<McFlight['direction'], { chip: string; Icon: typeof Plane; word: string }> = {
  ARR: { chip: 'bg-emerald-50 text-emerald-800 ring-emerald-200', Icon: PlaneLanding, word: 'Arrival' },
  DEP: { chip: 'bg-sky-50 text-sky-800 ring-sky-200',             Icon: PlaneTakeoff, word: 'Departure' },
  INT: { chip: 'bg-slate-50 text-slate-700 ring-slate-200',       Icon: Plane,        word: 'Flight' },
}

/**
 * Flight Details (Sri Lanka). A flight on this row's date is the headline:
 * a bold chip with the time the driver has to work to. The file's arrival and
 * departure on other days ride underneath, muted, so every row still answers
 * "when did they land / when do they leave" without opening the booking.
 */
function FlightCell({ row }: { row: MCRow }) {
  const flights = row.flights ?? []
  if (!flights.length) return <span className="text-slate-300 text-[10px]" title="No flights on this booking">No flights</span>
  const today = flights.filter(f => f.date === row.date)
  const other = flights.filter(f => f.date !== row.date && f.direction !== 'INT')
  const title = flights.map(f =>
    `${FLIGHT_TONE[f.direction].word}: ${f.flightNo} · ${formatDate(f.date)} · ${f.fromApt} ${f.depTime} → ${f.toApt} ${f.arrTime}${f.airline ? ` · ${f.airline}` : ''}`,
  ).join('\n')
  return (
    <div className="space-y-1 min-w-[150px]" title={title}>
      {today.map((f, i) => {
        const t = FLIGHT_TONE[f.direction]
        return (
          <div key={`t${i}`} className={cn('flex items-center gap-1.5 rounded-md px-1.5 py-1 ring-1', t.chip)}>
            <t.Icon className="w-3.5 h-3.5 flex-shrink-0" />
            <div className="leading-tight min-w-0">
              <div className="font-bold font-mono text-[11px] whitespace-nowrap">
                {f.flightNo} <span className="font-sans font-semibold">{flightTime(f)}</span>
              </div>
              <div className="text-[10px] opacity-80 whitespace-nowrap">{f.fromApt} → {f.toApt}</div>
            </div>
          </div>
        )
      })}
      {other.map((f, i) => {
        const t = FLIGHT_TONE[f.direction]
        return (
          <div key={`o${i}`} className="flex items-center gap-1 text-[10px] text-slate-500 whitespace-nowrap">
            <t.Icon className="w-3 h-3 text-slate-400 flex-shrink-0" />
            <span className="font-semibold">{f.direction === 'ARR' ? 'In' : 'Out'}</span>
            {formatDate(f.date).replace(/ \d{4}$/, '')}
            <span className="font-mono">{f.flightNo}</span>
            <span className="text-slate-400">{flightTime(f)}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Vehicle Type (Sri Lanka): the movement's own, else the best-known one, marked as such. */
function VehicleCell({ row }: { row: MCRow }) {
  if (row.vehicleType) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-slate-700 whitespace-nowrap">
        <Car className="w-3 h-3 text-slate-400" />{row.vehicleType}
      </span>
    )
  }
  if (row.vehicleTypeHint) {
    return (
      <span
        className="inline-flex items-center gap-1 italic text-slate-500 whitespace-nowrap"
        title={row.vehicleTypeHint.source === 'driver'
          ? "The assigned driver's registered vehicle — not set on this movement"
          : "From the Sri Lanka driver allocation board — not set on this movement"}
      >
        <Car className="w-3 h-3 text-slate-300" />{row.vehicleTypeHint.value}
      </span>
    )
  }
  return <span className="text-slate-300 text-[10px]">—</span>
}

async function saveMcField(rowId: string, field: McFieldKey, value: string): Promise<McDetails> {
  const res  = await fetch('/api/mc-report/details', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agendaItemId: rowId, field, value }),
  })
  const json = await res.json()
  if (!json.success) throw new Error(json.error)
  return json.data.details as McDetails
}

/**
 * One desk figure, edited in place — same behaviour as Tickets Control: Enter
 * or click away saves, Escape puts it back. Numbers are shown formatted and
 * edited raw.
 */
function McEditCell({
  row, field, canEdit, onSaved, prefix, suffix, hint,
}: {
  row: MCRow
  field: McFieldKey
  canEdit: boolean
  onSaved: (rowId: string, details: McDetails) => void
  prefix?: string
  suffix?: string
  /** Shown as the placeholder and tooltip, e.g. the whole-tour figure. */
  hint?: string
}) {
  const meta   = MC_FIELD_META[field]
  const isText = meta.kind === 'text'
  const value  = row.mcDetails?.[field] ?? null
  const raw    = value == null ? '' : String(value)
  const [draft, setDraft]   = useState(raw)
  const [focus, setFocus]   = useState(false)
  const [saving, setSaving] = useState(false)
  const cancelRef = useRef(false) // see TicketsControlCell
  useEffect(() => { if (!focus) setDraft(raw) }, [raw, focus])

  const shown = !focus && !isText && value != null
    ? `${prefix ? prefix + ' ' : ''}${fmtNum(Number(value), meta.kind === 'km' ? 1 : 2)}${suffix ? ' ' + suffix : ''}`
    : draft
  const who = row.mcDetails?.updatedByName ? `\nLast updated by ${row.mcDetails.updatedByName}` : ''

  if (!canEdit) {
    return value != null
      ? <span className={cn('text-slate-700', !isText && 'font-semibold tabular-nums whitespace-nowrap')} title={(hint ?? '') + who}>{shown}</span>
      : <span className="text-slate-300 text-[10px]" title={hint}>—</span>
  }

  async function save() {
    setFocus(false)
    if (cancelRef.current) { cancelRef.current = false; setDraft(raw); return }
    const next = draft.trim()
    if (next === raw) { setDraft(raw); return }
    setSaving(true)
    try {
      const details = await saveMcField(row.id, field, next)
      onSaved(row.id, details)
      toast.success(details[field] != null ? `${meta.label} saved` : `${meta.label} cleared`)
    } catch (err: unknown) {
      setDraft(raw)
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative" onClick={e => e.stopPropagation()}>
      <input
        value={shown}
        onChange={e => setDraft(e.target.value)}
        onFocus={() => { setFocus(true); setDraft(raw) }}
        onBlur={save}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') { cancelRef.current = true; (e.target as HTMLInputElement).blur() }
        }}
        inputMode={isText ? 'text' : 'decimal'}
        maxLength={isText ? SPECIAL_REQUEST_MAX : 16}
        disabled={saving}
        placeholder={hint ? hint : 'Add…'}
        title={(isText ? draft || meta.label : hint ?? meta.label) + who}
        className={cn(
          'w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-slate-700 placeholder:text-slate-300 hover:border-slate-200 focus:border-brand-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-200 disabled:opacity-60',
          isText ? 'min-w-[140px]' : 'min-w-[88px] text-right tabular-nums font-semibold',
        )}
      />
      {saving && <Loader2 className="absolute right-1 top-1.5 w-3 h-3 animate-spin text-slate-400" />}
    </div>
  )
}

/** Actual vs budget at a glance: over budget in rose, within it in emerald. */
function KmVarianceChip({ row }: { row: MCRow }) {
  const v = kmVariance(row)
  if (v == null) return null
  const over = v > 0
  return (
    <span className={cn(
      'mt-0.5 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap',
      over ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700',
    )} title={`Actual ${fmtNum(mcNumber(row, 'actualKm')!, 1)} km against a budget of ${fmtNum(mcNumber(row, 'budgetKm')!, 1)} km`}>
      {over ? `+${fmtNum(v, 1)} km over` : v === 0 ? 'on budget' : `${fmtNum(-v, 1)} km under`}
    </span>
  )
}

/** Meal Preference — passengers grouped by what they asked for. */
function MealPrefCell({ prefs }: { prefs: McMealPref[] | undefined }) {
  if (!prefs?.length) return <span className="text-slate-300 text-[10px]">—</span>
  return (
    <div className="flex flex-wrap gap-1 max-w-[170px]">
      {prefs.map(m => (
        <span key={m.label}
          className="inline-flex items-center gap-1 rounded-full bg-lime-50 px-2 py-0.5 text-[10px] font-semibold text-lime-800 ring-1 ring-lime-200"
          title={`${m.label}: ${m.names.join(', ')}`}>
          <Utensils className="w-2.5 h-2.5" />
          <span className="truncate max-w-[110px]">{m.label}</span>
          {m.count > 1 && <span className="text-lime-600">×{m.count}</span>}
        </span>
      ))}
    </div>
  )
}

/**
 * Special Request — two layers. The booking's own requests (client request,
 * occasion, passenger special notes) come from the file and show as a chip on
 * every movement; below it, a request that applies to this movement only can
 * be typed straight into the report.
 */
function SpecialRequestCell({
  row, canEdit, onSaved,
}: {
  row: MCRow
  canEdit: boolean
  onSaved: (rowId: string, details: McDetails) => void
}) {
  const reqs = row.bookingRequests ?? []
  return (
    <div className="space-y-1 min-w-[160px] max-w-[230px]">
      {reqs.length > 0 && (
        <div
          className="flex items-start gap-1 rounded-md bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-900 ring-1 ring-amber-200"
          title={reqs.map(r => `${r.source}: ${r.text}`).join('\n')}
        >
          <MessageSquareText className="w-3 h-3 mt-px flex-shrink-0 text-amber-600" />
          <span className="line-clamp-2">
            <span className="font-bold">{reqs[0].source}:</span> {reqs[0].text}
            {reqs.length > 1 && <span className="font-bold text-amber-700"> +{reqs.length - 1} more</span>}
          </span>
        </div>
      )}
      {row.isHotelOnlyBooking
        ? (reqs.length ? null : <span className="text-slate-300 text-[10px]">—</span>)
        : <McEditCell row={row} field="specialRequest" canEdit={canEdit} onSaved={onSaved}
            hint={reqs.length ? 'For this movement…' : undefined} />}
    </div>
  )
}

/**
 * Supplier — the Accounts supplier the movement is paid to, beside the driver
 * who drives it. Unset, it offers the supplier this driver was last paid
 * through on the chart (one click), else a picker.
 */
function SupplierCell({
  row, canEdit, suggestion, busy, onOpen, onQuick, query,
}: {
  row: MCRow
  canEdit: boolean
  suggestion: PickedSupplier | null
  busy: boolean
  onOpen: () => void
  onQuick: (s: PickedSupplier) => void
  query: string
}) {
  if (!isAssignable(row)) return <span className="text-slate-300 text-[10px]">—</span>
  const s = row.supplier
  if (s) {
    const q = query.trim().toLowerCase()
    return (
      <button
        onClick={e => { e.stopPropagation(); if (canEdit) onOpen() }}
        className={cn('flex items-center gap-1.5 max-w-full rounded-full pl-1 pr-2 py-0.5 -ml-1 text-left transition-colors',
          canEdit && 'hover:bg-indigo-50 hover:ring-1 hover:ring-indigo-200')}
        title={`${s.name}${s.country ? ` · ${s.country}` : ''} — Accounts supplier${s.by ? `, set by ${s.by}` : ''}`}
      >
        <span className={cn('w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0',
          s.source === 'driver' ? 'bg-sky-100 text-sky-700' : 'bg-indigo-100 text-indigo-700')}>
          <Building2 className="w-3 h-3" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium text-slate-700">
            {q && s.name.toLowerCase().includes(q) ? <Highlight text={s.name} query={query} /> : s.name}
          </span>
          <span className="block text-[9px] text-slate-400">{s.source === 'driver' ? 'driver payee' : 'supplier'}{s.country ? ` · ${s.country}` : ''}</span>
        </span>
      </button>
    )
  }
  if (!canEdit) return <span className="text-slate-300 text-[10px]">—</span>
  return (
    <div className="flex flex-col items-start gap-0.5">
      <button
        onClick={e => { e.stopPropagation(); onOpen() }}
        className="inline-flex items-center gap-1 rounded border border-dashed border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700 transition-colors"
      >
        <Building2 className="w-3 h-3" /> Select
      </button>
      {suggestion && (
        <button
          disabled={busy}
          onClick={e => { e.stopPropagation(); onQuick(suggestion) }}
          title={`${row.vendor} is paid through ${suggestion.name} on other movements — use it here too`}
          className="inline-flex max-w-[150px] items-center gap-1 rounded px-1 text-[9px] font-semibold text-violet-600 hover:bg-violet-50 disabled:opacity-50"
        >
          <Sparkles className="w-2.5 h-2.5 flex-shrink-0" /><span className="truncate">{suggestion.name}?</span>
        </button>
      )}
    </div>
  )
}

function PartnerCell({
  kind, name, phone, enabled, canAssign, onAssign, query,
}: {
  kind: PartnerKind
  name: string | null
  phone: string | null
  enabled: boolean
  canAssign: boolean
  onAssign: () => void
  query: string
}) {
  const config = PARTNER_CONFIG[kind]
  const Icon = kind === 'guide' ? Sparkles : Store
  const q = query.trim().toLowerCase()

  if (!enabled) {
    return (
      <span className="text-slate-300 text-[10px]" title={`${config.labelPlural} are not switched on for this country`}>
        n/a
      </span>
    )
  }

  if (!name) {
    return canAssign ? (
      <button
        onClick={e => { e.stopPropagation(); onAssign() }}
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-brand-700 rounded px-1.5 py-0.5 hover:bg-brand-50 transition-colors"
      >
        <UserPlus className="w-3 h-3" /> Assign
      </button>
    ) : <span className="text-slate-300 text-[10px]">—</span>
  }

  return (
    <button
      onClick={e => { e.stopPropagation(); if (canAssign) onAssign() }}
      className={cn(
        'flex items-center gap-1.5 max-w-full rounded-full pl-1 pr-2 py-0.5 -ml-1 transition-colors text-left',
        canAssign && 'hover:bg-slate-50 hover:ring-1 hover:ring-slate-200',
      )}
      title={phone ? `${name} · ${phone}` : name}
    >
      <span className={cn('w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0', config.accent.bg)}>
        <Icon className={cn('w-3 h-3', config.accent.text)} />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium text-slate-700">
          {q && name.toLowerCase().includes(q) ? <Highlight text={name} query={query} /> : name}
        </span>
        {phone && (
          <span className="flex items-center gap-0.5 text-[10px] text-slate-400">
            <Phone className="w-2.5 h-2.5" />{phone}
          </span>
        )}
      </span>
    </button>
  )
}

function SortTh({
  field, label, sort, onSort,
}: {
  field: SortField
  label: string
  sort: { field: SortField; dir: SortDir }
  onSort: (f: SortField) => void
}) {
  const active = sort.field === field
  return (
    <th
      onClick={() => onSort(field)}
      className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap cursor-pointer hover:text-slate-800 select-none group"
    >
      <span className="flex items-center gap-1">
        {label}
        <span className={cn('transition-opacity', active ? 'opacity-100' : 'opacity-0 group-hover:opacity-50')}>
          {active && sort.dir === 'asc' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </span>
      </span>
    </th>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

const ASSIGN_ROLES: UserRole[] = ['GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export default function MCReportPage() {
  const { countryFilter } = useCountryFilter()
  const { data: session } = useSession()
  const canAssign = ASSIGN_ROLES.includes(session?.user?.role as UserRole)
  const [rows, setRows]           = useState<MCRow[]>([])
  /**
   * Tours starting / ending in the range with no chart row on that day (mostly
   * no agenda yet). Counted on the Arrivals / Departures cards so the MC Report
   * agrees with the Ops Board and All Bookings, and listed so nobody misses them.
   */
  const [uncharted, setUncharted] = useState<UnchartedTour[]>([])
  /** Bumped on every fresh load (not on inline edits) — resets the row batch. */
  const [loadSeq, setLoadSeq]     = useState(0)
  const [loading, setLoading]     = useState(false)
  const [dateFrom, setDateFrom]   = useState('')
  const [dateTo, setDateTo]       = useState('')
  const [search, setSearch]       = useState('')
  const [deepSearch, setDeepSearch] = useState('')
  const [svcFilter, setSvcFilter]       = useState('')
  const [localCountry, setLocalCountry] = useState('')
  const [activeRange, setActiveRange]   = useState<string | null>(null)
  const [resetNonce, setResetNonce]     = useState(0)
  const [sort, setSort]           = useState<{ field: SortField; dir: SortDir }>({ field: 'date', dir: 'asc' })
  const [expandedRow, setExpandedRow] = useState<string | null>(null)
  /** Narrow the chart to movements on files awaiting a cancellation decision. */
  const [cancelOnly, setCancelOnly] = useState(false)
  // Sri Lanka "done" ticks: which rows are selected for a bulk mark, and which
  // slice of the chart to show.
  const [selected, setSelected]     = useState<Set<string>>(new Set())
  const [selectedDaily, setSelectedDaily] = useState<Set<string>>(new Set())
  const [showTestSend, setShowTestSend] = useState(false)
  const [dailyPreview, setDailyPreview] = useState<{ row: MCRow; text: string; attachments: number } | null>(null)
  const [dailyBusy, setDailyBusy] = useState(false)
  const [doneFilter, setDoneFilter] = useState<DoneFilter>('all')
  // Header chip: only the movements whose tickets still wait for a file.
  const [ticketsWaitingOnly, setTicketsWaitingOnly] = useState(false)
  // Arrivals / departures, time of day, allocation, airport… — see mc-report-filters.ts.
  const [adv, setAdv] = useState<AdvancedFilters>(EMPTY_FILTERS)
  const advReady = useRef(false)
  const [savingDone, setSavingDone] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)
  // Report Studio — PDF builder + saved templates.
  const [showStudio, setShowStudio] = useState(false)
  const [templates, setTemplates] = useState<SavedTemplate[]>([])
  const [exportingPdf, setExportingPdf] = useState(false)
  const studioConfig = useRef<McTemplateConfig>(DEFAULT_CONFIG)
  const [studioTemplateId, setStudioTemplateId] = useState<string | null>(null)
  const [downloadingXlsx, setDownloadingXlsx] = useState(false)
  const [driverModalRow, setDriverModalRow] = useState<MCRow | null>(null)
  const [assignRow, setAssignRow] = useState<MCRow | null>(null)
  const [supplierRow, setSupplierRow] = useState<MCRow | null>(null)
  const [savingSupplier, setSavingSupplier] = useState(false)
  // Which partner kinds each country operates with (Settings-driven), so the
  // guide / tour-vendor columns only appear where they are actually used.
  const [partnerCountries, setPartnerCountries] = useState<Record<PartnerKind, string[]>>({ guide: [], tourVendor: [] })
  const exportMenuRef = useRef<HTMLDivElement>(null)
  // Columns the viewer switched off. The browser copy paints instantly; the
  // per-user server copy wins when it arrives, so the layout follows the person.
  const [hiddenCols, setHiddenCols] = useState<Set<OptionalCol>>(new Set())
  const [showColMenu, setShowColMenu] = useState(false)
  const [colQuery, setColQuery] = useState('')
  const [colSave, setColSave] = useState<'idle' | 'saving' | 'saved' | 'offline'>('idle')
  const colMenuRef = useRef<HTMLDivElement>(null)
  const colSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    try {
      setHiddenCols(sanitiseCols(JSON.parse(localStorage.getItem(HIDDEN_COLS_KEY) ?? '[]')))
    } catch { /* private window / blocked storage — show everything */ }
    let gone = false
    fetch('/api/mc-report/columns')
      .then(r => r.json())
      .then(json => {
        if (gone || !json?.success) return
        const server = sanitiseCols(json.data?.hidden)
        setHiddenCols(server)
        try { localStorage.setItem(HIDDEN_COLS_KEY, JSON.stringify(Array.from(server))) } catch { /* ignore */ }
      })
      .catch(() => { /* the browser copy stands until the account is reachable */ })
    return () => { gone = true }
  }, [])

  /** Apply + remember a layout: browser copy at once, account copy debounced. */
  const setCols = useCallback((next: Set<OptionalCol>) => {
    setHiddenCols(next)
    try { localStorage.setItem(HIDDEN_COLS_KEY, JSON.stringify(Array.from(next))) } catch { /* ignore */ }
    if (colSaveTimer.current) clearTimeout(colSaveTimer.current)
    setColSave('saving')
    colSaveTimer.current = setTimeout(async () => {
      try {
        const res = await fetch('/api/mc-report/columns', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hidden: Array.from(next) }),
        })
        setColSave(res.ok ? 'saved' : 'offline')
      } catch { setColSave('offline') }
    }, 600)
  }, [])

  function toggleCol(key: OptionalCol) {
    const next = new Set(hiddenCols)
    if (next.has(key)) next.delete(key); else next.add(key)
    setCols(next)
  }

  const reloadTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/mc-report/templates')
      const json = await res.json()
      if (json.success) setTemplates(json.data)
    } catch { /* starters still work without the saved list */ }
  }, [])
  useEffect(() => { reloadTemplates() }, [reloadTemplates])

  useEffect(() => {
    fetch('/api/public/partner-settings')
      .then(r => r.json())
      .then(json => { if (json.success) setPartnerCountries(json.data) })
      .catch(() => { /* leave both off — the chart works exactly as before */ })
  }, [])

  // Close export menu on outside click
  useEffect(() => {
    function handle(e: MouseEvent) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node))
        setShowExportMenu(false)
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node))
        setShowColMenu(false)
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [])

  // ── Fetch ────────────────────────────────────────────────────────────────────

  // Clicking Today → This Week → This Month quickly used to leave several
  // requests in flight, and whichever answered last won — often an old range,
  // and every answer re-rendered the whole chart. Only the newest request may
  // update the page now; earlier ones are aborted.
  const loadAbort = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    loadAbort.current?.abort()
    const ctrl = new AbortController()
    loadAbort.current = ctrl
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (dateFrom)    params.set('dateFrom', dateFrom)
      if (dateTo)      params.set('dateTo',   dateTo)
      if (search)      params.set('search',   search)
      if (svcFilter)   params.set('serviceType', svcFilter)
      const effectiveCountry = localCountry || (countryFilter !== 'ALL' ? countryFilter : '')
      if (effectiveCountry) params.set('country', effectiveCountry)

      const res  = await fetch(`/api/mc-report?${params}`, { signal: ctrl.signal })
      const json = await res.json()
      if (ctrl.signal.aborted) return
      if (json.success) {
        setRows(json.data)
        setUncharted(Array.isArray(json.uncharted) ? json.uncharted : [])
        setLoadSeq(n => n + 1)
      } else {
        toast.error(json.error ?? 'Failed to load MC Report')
      }
    } catch {
      if (ctrl.signal.aborted) return
      toast.error('Failed to load MC Report')
    } finally {
      if (loadAbort.current === ctrl) setLoading(false)
    }
  }, [dateFrom, dateTo, search, svcFilter, localCountry, countryFilter])

  useEffect(() => () => loadAbort.current?.abort(), [])

  useEffect(() => {
    const today = todayISO()
    setDateFrom(today)
    setDateTo(today)
    setActiveRange('Today')
    // Read once on arrival rather than through `useSearchParams`, which would
    // force the whole page under a Suspense boundary at build time.
    setAdv(filtersFromParams(new URLSearchParams(window.location.search)))
    advReady.current = true
  }, [])

  // Keep the advanced filters in the address bar, so a view can be shared as a link.
  useEffect(() => {
    if (!advReady.current) return
    const url = new URL(window.location.href)
    filtersToParams(adv, url.searchParams)
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url)
  }, [adv])

  useEffect(() => {
    if (dateFrom && dateTo) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, svcFilter, localCountry, countryFilter, resetNonce])

  async function previewDaily(row: MCRow) {
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(row.vnCode)}/whatsapp-customer?message=briefing&date=${row.date}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Could not build daily plan')
      setDailyPreview({ row, text: json.data.current, attachments: json.data.attachments ?? 0 })
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not build daily plan') }
  }

  async function sendDaily(row: MCRow) {
    setDailyBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(row.vnCode)}/whatsapp-customer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'briefing', date: row.date }) })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Daily plan was not sent')
      toast.success(`Daily plan sent for ${row.vnCode}`)
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Daily plan was not sent') }
    finally { setDailyBusy(false) }
  }

  async function sendSelectedDaily() {
    const picked = Array.from(new Map(displayedRows.filter(r => selectedDaily.has(r.id)).map(r => [`${r.vnCode}|${r.date}`, { bookingRef: r.vnCode, date: r.date }])).values())
    if (!picked.length || dailyBusy) return
    if (!window.confirm(`Send daily WhatsApp plans for ${picked.length} selected movement${picked.length === 1 ? '' : 's'}?`)) return
    setDailyBusy(true)
    try {
      const res = await fetch('/api/mc-report/whatsapp-daily', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: picked }) })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Bulk send failed')
      toast.success(`${json.data.sent} daily plan${json.data.sent === 1 ? '' : 's'} sent${json.data.failed ? ` · ${json.data.failed} failed` : ''}`)
      setSelectedDaily(new Set())
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Bulk send failed') }
    finally { setDailyBusy(false) }
  }

  // ── Quick range ──────────────────────────────────────────────────────────────

  function applyRange(r: typeof QUICK_RANGES[number]) {
    setDateFrom(r.from())
    setDateTo(r.to())
    setActiveRange(r.label)
  }

  function clearFilters() {
    // Reset back to the default view (Today) rather than an empty range, so the
    // data list refreshes instead of staying on the previously-filtered result.
    const today = todayISO()
    setDateFrom(today); setDateTo(today); setSearch(''); setSvcFilter('')
    setLocalCountry(''); setActiveRange('Today'); setDeepSearch(''); setCancelOnly(false)
    setAdv(EMPTY_FILTERS)
    // Bump the nonce so the list always refetches with the cleared filters,
    // even when the date range was already Today (e.g. only a text search was set).
    setResetNonce(n => n + 1)
  }

  // ── Sort ─────────────────────────────────────────────────────────────────────

  function handleSort(field: SortField) {
    setSort(s => ({
      field,
      dir: s.field === field && s.dir === 'asc' ? 'desc' : 'asc',
    }))
  }

  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const dir = sort.dir === 'asc' ? 1 : -1
    switch (sort.field) {
      case 'date':        return dir * a.date.localeCompare(b.date)
      case 'vnCode':      return dir * a.vnCode.localeCompare(b.vnCode)
      case 'leadGuest':   return dir * (a.leadGuest ?? '').localeCompare(b.leadGuest ?? '')
      case 'agent':       return dir * (a.agent ?? '').localeCompare(b.agent ?? '')
      case 'location':    return dir * a.location.localeCompare(b.location)
      case 'serviceType': return dir * a.serviceType.localeCompare(b.serviceType)
      case 'meetingTime': return dir * (a.meetingTime ?? '').localeCompare(b.meetingTime ?? '')
      default:            return 0
    }
  }), [rows, sort])

  // Deep search — client-side filter on already-sorted rows. Filtered on a
  // deferred copy, so the box keeps up with typing while the chart catches up.
  const deferredDeepSearch = useDeferredValue(deepSearch)
  const preAdvancedRows = useMemo(() => {
    const q = deferredDeepSearch.trim().toLowerCase()
    let base = cancelOnly ? sorted.filter(isCancelPendingRow) : sorted
    if (doneFilter === 'pending') base = base.filter(r => isDoneableRow(r) && !r.done)
    if (doneFilter === 'done')    base = base.filter(r => !!r.done)
    if (ticketsWaitingOnly) base = base.filter(r => !!r.tickets && r.tickets.uploaded + r.tickets.onGround < r.tickets.total)
    if (!q) return base
    return base.filter(row => rowMatchesDeep(row, q))
  }, [sorted, deferredDeepSearch, cancelOnly, doneFilter, ticketsWaitingOnly])

  // Tickets on the chart, uploaded vs placed — the header chip.
  const ticketKpi = useMemo(() => {
    let total = 0, ready = 0, uploaded = 0, waitingRows = 0
    for (const r of rows) {
      if (!r.tickets) continue
      total += r.tickets.total
      uploaded += r.tickets.uploaded
      ready += r.tickets.uploaded + r.tickets.onGround
      if (r.tickets.uploaded + r.tickets.onGround < r.tickets.total) waitingRows++
    }
    return { total, ready, uploaded, waitingRows }
  }, [rows])

  // Advanced filters run last, and their chip counts are taken over the rows
  // every other filter left — so a count always says what a click would show.
  // "Show only these movements" on the cancel queue must win over the default
  // hiding of cancelled files, or it would open on an empty chart.
  const effectiveAdv  = useMemo<AdvancedFilters>(
    () => (cancelOnly && adv.cancelled === 'hide' ? { ...adv, cancelled: 'show' } : adv),
    [adv, cancelOnly],
  )
  const displayedRows = useMemo(() => applyAdvancedFilters(preAdvancedRows, effectiveAdv), [preAdvancedRows, effectiveAdv])
  // Uncharted tours follow the same deep search; the cancel-queue and done
  // views are about movements, so they leave them out.
  const unchartedInView = useMemo(() => {
    if (cancelOnly || doneFilter !== 'all') return []
    const q = deferredDeepSearch.trim().toLowerCase()
    if (!q) return uncharted
    return uncharted.filter(t => [t.vnCode, t.isNumber, t.leadGuest, t.agent]
      .some(v => (v ?? '').toLowerCase().includes(q)))
  }, [uncharted, cancelOnly, doneFilter, deferredDeepSearch])
  const advCounts     = useMemo(() => facetCounts(preAdvancedRows, effectiveAdv, unchartedInView), [preAdvancedRows, effectiveAdv, unchartedInView])
  const advActive     = activeFilterCount(adv)
  const isFiltered    = displayedRows.length !== rows.length

  // Each chart row is a heavy block (inline editors, badges, partner cells), and
  // a week or month across every country runs to thousands of rows. Mounting
  // them all at once froze the tab, so the table mounts a batch at a time and
  // adds the next as the desk scrolls near the end. Totals, exports, PDF and
  // bulk actions still read every displayed row, not just the mounted ones.
  // Back to the first batch on a new load or a filter / sort change — not on an
  // inline edit (KM, done tick, supplier), which also replaces `rows` and must
  // not unmount the row being edited.
  const [renderLimit, setRenderLimit] = useState(ROW_BATCH)
  useEffect(() => { setRenderLimit(ROW_BATCH) },
    [loadSeq, sort, deferredDeepSearch, cancelOnly, doneFilter, effectiveAdv])
  const renderedRows = useMemo(() => displayedRows.slice(0, renderLimit), [displayedRows, renderLimit])
  const hasMoreRows  = renderLimit < displayedRows.length
  const moreRowsRef  = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = moreRowsRef.current
    if (!el || !hasMoreRows || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setRenderLimit(n => n + ROW_BATCH)
    }, { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [hasMoreRows, renderedRows])

  // ── Report Studio wiring ─────────────────────────────────────────────────────
  const pdfRows = useMemo(() => displayedRows.map(toPdfRow), [displayedRows])
  const effectiveCountryForView = localCountry || (countryFilter !== 'ALL' ? countryFilter : '')
  const currentFilters = useMemo<McTemplateFilters>(() => ({
    adv, search, deepSearch, serviceType: svcFilter, country: localCountry, cancelOnly, doneFilter,
  }), [adv, search, deepSearch, svcFilter, localCountry, cancelOnly, doneFilter])
  const serviceLabel = useCallback((v: string) => SERVICE_LABELS[v] ?? v, [])
  const onStudioConfig = useCallback((c: McTemplateConfig) => { studioConfig.current = c }, [])

  /** Put a template's filters (and dates) on the chart. */
  const applyTemplate = useCallback((t: McReportTemplate) => {
    const f = t.config.filters
    if (t.builtIn) {
      // A starter says what *kind* of movement to print, not whose — keep the
      // driver / agent / city / text filters already on the chart.
      setAdv(cur => ({ ...f.adv, drivers: cur.drivers, agents: cur.agents, locations: cur.locations, airports: cur.airports }))
    } else {
      setAdv(f.adv)
      setSearch(f.search); setDeepSearch(f.deepSearch); setSvcFilter(f.serviceType)
      setLocalCountry(f.country); setCancelOnly(f.cancelOnly); setDoneFilter(f.doneFilter)
    }
    const range = rangeForDateMode(t.config.dateMode)
    if (range) { setDateFrom(range.from); setDateTo(range.to); setActiveRange(range.label) }
    // Search / country only reach the server on a reload.
    setResetNonce(n => n + 1)
  }, [])

  async function quickPdf() {
    setShowExportMenu(false)
    setExportingPdf(true)
    try {
      await downloadMcPdf(pdfRows, { ...studioConfig.current, filters: currentFilters }, {
        dateFrom, dateTo, generatedBy: session?.user?.name ?? null,
        filterChips: [
          ...describeFilters(currentFilters, serviceLabel),
          ...(effectiveCountryForView && !localCountry ? [`Country: ${effectiveCountryForView.replace(/_/g, ' ')}`] : []),
        ],
      })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'PDF failed')
    } finally {
      setExportingPdf(false)
    }
  }

  // ── Done ticks (Sri Lanka) ───────────────────────────────────────────────────

  // Counted over the loaded chart, not the filtered view, so switching to
  // "Pending" does not make the progress bar read 0 / n.
  const doneStats = useMemo(() => {
    const doneable = rows.filter(isDoneableRow)
    return { total: doneable.length, done: doneable.filter(r => r.done).length }
  }, [rows])
  const visibleDoneable = useMemo(() => displayedRows.filter(isDoneableRow), [displayedRows])
  const allVisibleSelected = visibleDoneable.length > 0 && visibleDoneable.every(r => selected.has(r.id))

  // A reload or a filter change can drop rows — never act on one out of sight.
  useEffect(() => {
    setSelected(prev => {
      const visible = new Set(visibleDoneable.map(r => r.id))
      const next = new Set(Array.from(prev).filter(id => visible.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [visibleDoneable])

  function toggleSelected(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    setSelected(allVisibleSelected ? new Set() : new Set(visibleDoneable.map(r => r.id)))
  }

  // ── Daily WhatsApp plan picks ──────────────────────────────────────────────
  // Only rows in view and not cancelled can be picked — a guest on a cancelled
  // file must never get a plan from a bulk "select all".
  const dailyPickable = useMemo(() => displayedRows.filter(r => !isCancelledRow(r)), [displayedRows])
  const dailyPickedInView = useMemo(() => dailyPickable.filter(r => selectedDaily.has(r.id)).length, [dailyPickable, selectedDaily])
  const dailyAllPicked  = dailyPickable.length > 0 && dailyPickedInView === dailyPickable.length
  const dailySomePicked = dailyPickedInView > 0 && !dailyAllPicked
  // A send goes out once per guest per day, so show how many messages it really is.
  const dailyMessageCount = useMemo(
    () => new Set(dailyPickable.filter(r => selectedDaily.has(r.id)).map(r => `${r.vnCode}|${r.date}`)).size,
    [dailyPickable, selectedDaily],
  )
  // The same picked plans, for "Test send" to staff numbers instead of guests.
  const dailyTestRows = useMemo<TestSendRow[]>(
    () => dailyPickable.filter(r => selectedDaily.has(r.id)).map(r => ({ bookingRef: r.vnCode, date: r.date, leadGuest: r.leadGuest, location: r.location })),
    [dailyPickable, selectedDaily],
  )

  useEffect(() => {
    setSelectedDaily(prev => {
      const visible = new Set(dailyPickable.map(r => r.id))
      const next = new Set(Array.from(prev).filter(id => visible.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [dailyPickable])

  function pickDaily(mode: 'all' | 'none' | 'invert' | { date: string } | { location: string }) {
    if (mode === 'all')  return setSelectedDaily(new Set(dailyPickable.map(r => r.id)))
    if (mode === 'none') return setSelectedDaily(new Set())
    if (mode === 'invert') return setSelectedDaily(prev => new Set(dailyPickable.filter(r => !prev.has(r.id)).map(r => r.id)))
    const match = 'date' in mode
      ? (r: MCRow) => r.date === mode.date
      : (r: MCRow) => (r.location || '—') === mode.location
    // Additive: tapping "Tomorrow" then "Hanoi" builds up a set instead of replacing it.
    setSelectedDaily(prev => {
      const next = new Set(prev)
      for (const r of dailyPickable) if (match(r)) next.add(r.id)
      return next
    })
  }

  async function markDone(ids: string[], done: boolean) {
    if (!ids.length || savingDone) return
    setSavingDone(true)
    try {
      const res  = await fetch('/api/mc-report/done', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agendaItemIds: ids, done }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Could not save')
      const marks = json.data.marks as Record<string, MCRow['done']>
      setRows(rs => rs.map(r => (r.id in marks ? { ...r, done: marks[r.id] } : r)))
      setSelected(new Set())
      const n = Object.keys(marks).length
      toast.success(done
        ? `${n} movement${n === 1 ? '' : 's'} marked done`
        : `${n} movement${n === 1 ? '' : 's'} back to pending`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSavingDone(false)
    }
  }

  // ── Guides / tour vendors ─────────────────────────────────────────────────────

  const guideEnabledFor      = useCallback(
    (row: MCRow) => isPartnerEnabledForCountry(partnerCountries.guide, row.operationCountry),
    [partnerCountries.guide],
  )
  const tourVendorEnabledFor = useCallback(
    (row: MCRow) => isPartnerEnabledForCountry(partnerCountries.tourVendor, row.operationCountry),
    [partnerCountries.tourVendor],
  )

  // The columns are only worth their width when something in view can use them:
  // a chart of Vietnam movements does not carry a tour-vendor column when
  // Vietnam does not book tour vendors.
  const guideColAvailable      = useMemo(
    () => displayedRows.some(r => guideEnabledFor(r) || r.guideName),
    [displayedRows, guideEnabledFor],
  )
  const tourVendorColAvailable = useMemo(
    () => displayedRows.some(r => tourVendorEnabledFor(r) || r.tourVendorName),
    [displayedRows, tourVendorEnabledFor],
  )

  // Tickets Control is a Vietnam-only column: shown when a Vietnam movement is in view.
  const ticketsControlColAvailable = useMemo(
    () => displayedRows.some(r => r.operationCountry === 'VIETNAM' && !r.isHotelOnlyBooking),
    [displayedRows],
  )
  const canEditTicketsControl = hasPermission(session?.user?.role as UserRole, 'agenda:edit')

  // Country-scoped MC columns: Sri Lanka's flight / vehicle / KM / package cost,
  // Singapore–Malaysia's budget transfer. Shown when such a movement is in view
  // (a Hotel Only stay is not a movement), and not switched off in Columns.
  const hasSlRows   = useMemo(() => displayedRows.some(r => isSriLanka(r.operationCountry) && !r.isHotelOnlyBooking), [displayedRows])
  const hasSgMyRows = useMemo(() => displayedRows.some(r => isSgMy(r.operationCountry) && !r.isHotelOnlyBooking), [displayedRows])
  // Flights ride on the booking whatever the destination — the column appears
  // wherever a file in view actually carries one.
  const flightsColAvailable = useMemo(() => displayedRows.some(r => (r.flights?.length ?? 0) > 0), [displayedRows])
  const colOn = (key: OptionalCol) => !hiddenCols.has(key)
  // A column shows when the viewer wants it AND something in view can fill it.
  const showLeadGuestCol    = colOn('leadGuest')
  const showAgentCol        = colOn('agent')
  const showLocationCol     = colOn('location')
  const showPaxCol          = colOn('pax')
  const showRouteCol        = colOn('route')
  const showDetailsCol      = colOn('details')
  const showMealCol         = colOn('meal')
  const showMeetTimeCol     = colOn('meetTime')
  const showServiceCol      = colOn('service')
  const showTicketsCol      = colOn('tickets')
  const showDriverVendorCol = colOn('driverVendor')
  const showGuideCol          = guideColAvailable && colOn('guide')
  const showTourVendorCol     = tourVendorColAvailable && colOn('tourVendor')
  const showTicketsControlCol = ticketsControlColAvailable && colOn('ticketsControl')
  // VN Services — same Vietnam rule as Tickets Control.
  const showVnServicesCol     = ticketsControlColAvailable && colOn('vnServices')
  const showFlightsCol     = flightsColAvailable && colOn('flights')
  const showVehicleCol     = hasSlRows && colOn('vehicle')
  const showBudgetKmCol    = hasSlRows && colOn('budgetKm')
  const showActualKmCol    = hasSlRows && colOn('actualKm')
  const showPackageCostCol = hasSlRows && colOn('packageCost')
  const showBudgetTransferCol = hasSgMyRows && colOn('budgetTransfer')
  const showMealPrefCol    = colOn('mealPref')
  const showSpecialReqCol  = colOn('specialRequest')
  const showWhatsappDailyCol = colOn('whatsappDaily')
  const showSupplierCol    = colOn('supplier')
  const showDoneCol = hasSlRows || doneFilter !== 'all'
  const columnCount = 2 // Date + VN Code always render
    + (showPaxCol ? 2 : 0) + (showRouteCol ? 2 : 0)
    + [showDoneCol, showLeadGuestCol, showAgentCol, showLocationCol, showDetailsCol, showMealCol,
       showMeetTimeCol, showServiceCol, showTicketsCol, showDriverVendorCol,
       showGuideCol, showTourVendorCol, showTicketsControlCol, showFlightsCol, showVehicleCol,
       showBudgetKmCol, showActualKmCol, showPackageCostCol, showBudgetTransferCol,
       showMealPrefCol, showSpecialReqCol, showSupplierCol, showWhatsappDailyCol, showVnServicesCol].filter(Boolean).length

  // What the Columns picker reports: a column whose country is not in view is
  // "not in view here" rather than silently absent.
  const colAvailable: Record<OptionalCol, boolean> = {
    leadGuest: true, agent: true, location: true, pax: true, route: true, details: true,
    meal: true, meetTime: true, service: true, tickets: true, driverVendor: true, supplier: true,
    mealPref: true, specialRequest: true,
    guide: guideColAvailable, tourVendor: tourVendorColAvailable, ticketsControl: ticketsControlColAvailable,
    vnServices: ticketsControlColAvailable,
    flights: flightsColAvailable, vehicle: hasSlRows, budgetKm: hasSlRows, actualKm: hasSlRows,
    packageCost: hasSlRows, budgetTransfer: hasSgMyRows,
    whatsappDaily: true,
  }
  const hiddenCount = ALL_COLS.filter(c => hiddenCols.has(c.key)).length

  // ── Supplier ─────────────────────────────────────────────────────────────────

  const vendorKey = (r: Pick<MCRow, 'vendor'>) => (r.vendor ?? '').trim().toLowerCase()

  /** The supplier each driver / vendor was most recently set to on the rows loaded. */
  const supplierByVendor = useMemo(() => {
    const m = new Map<string, NonNullable<MCRow['supplier']>>()
    for (const r of rows) {
      const k = vendorKey(r)
      if (!k || !r.supplier) continue
      const had = m.get(k)
      if (!had || r.supplier.at > had.at) m.set(k, r.supplier)
    }
    return m
  }, [rows])

  /** Same driver / vendor, still without a supplier — offered as "also set on". */
  const supplierSiblings = (row: MCRow) => {
    const k = vendorKey(row)
    if (!k) return []
    return displayedRows
      .filter(r => r.id !== row.id && !r.supplier && isAssignable(r) && !isCancelledRow(r) && vendorKey(r) === k)
      .slice(0, 60)
  }

  async function saveSupplier(ids: string[], supplier: PickedSupplier | null) {
    setSavingSupplier(true)
    try {
      const res = await fetch('/api/mc-report/supplier', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agendaItemIds: ids, supplier: supplier ? { source: supplier.source, id: supplier.id } : null }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.error(json?.error || 'Could not save the supplier'); return false }
      const saved = json.data.suppliers as Record<string, MCRow['supplier']>
      setRows(rs => rs.map(r => (r.id in saved ? { ...r, supplier: saved[r.id] ?? null } : r)))
      const lines = Number(json.data.sheetLines) || 0
      toast.success(`${json.message ?? 'Saved'}${lines ? ` · ${lines} Trans-Recon line${lines === 1 ? '' : 's'} updated` : ''}`)
      return true
    } catch {
      toast.error('Could not save the supplier')
      return false
    } finally {
      setSavingSupplier(false)
    }
  }

  function applyMcDetails(rowId: string, details: McDetails) {
    setRows(rs => rs.map(r => r.id === rowId ? { ...r, mcDetails: Object.keys(details).length ? details : null } : r))
  }

  function applyMeetingTime(rowId: string, value: string | null) {
    setRows(rs => rs.map(r => r.id === rowId ? { ...r, meetingTime: value } : r))
  }

  // ── Movement tickets drawer ─────────────────────────────────────────────────
  const [ticketsDrawer, setTicketsDrawer] = useState<DrawerMovement | null>(null)
  const openTicketsDrawer = useCallback((r: MCRow) => {
    setTicketsDrawer({
      id: r.id, bookingRef: r.vnCode, date: r.date.slice(0, 10), location: r.location,
      fromPoint: r.fromPoint, toPoint: r.toPoint, details: r.details,
      paxAdults: r.paxAdults, paxChildren: r.paxChildren, leadGuest: r.leadGuest ?? null,
    })
  }, [])
  const closeTicketsDrawer = useCallback(() => setTicketsDrawer(null), [])

  // ── VN Services (Vietnam movements) ─────────────────────────────────────────
  // Read for every Vietnam file in view in one call; added / edited through the
  // agenda's own editor, request panel and Several-days dialog (VnServicesDesk).
  const [vnSvc, setVnSvc] = useState<Record<string, VnService[]>>({})
  const [vnDesk, setVnDesk] = useState<VnDeskTarget | null>(null)
  const vnRefsKey = useMemo(() => showVnServicesCol
    ? Array.from(new Set(displayedRows
        .filter(r => r.operationCountry === 'VIETNAM' && !r.isHotelOnlyBooking)
        .map(r => r.vnCode))).sort().join(',')
    : '', [displayedRows, showVnServicesCol])
  useEffect(() => {
    if (!vnRefsKey) return
    let live = true
    fetch(`/api/mc-report/vn-services?refs=${encodeURIComponent(vnRefsKey)}`)
      .then(r => r.json())
      .then(j => { if (live && j.success) setVnSvc(j.data.byItem ?? {}) })
      .catch(() => { /* column just stays empty */ })
    return () => { live = false }
  }, [vnRefsKey, loadSeq])
  const applyVnServices = useCallback((ref: string, byItem: Record<string, VnService[]>) => {
    setVnSvc(cur => {
      const next = { ...cur }
      for (const r of rows) if (r.vnCode === ref) delete next[r.id]
      Object.assign(next, byItem)
      return next
    })
  }, [rows])
  const openVnDesk = useCallback((row: MCRow, action: VnDeskAction) => {
    setVnDesk({ bookingRef: row.vnCode, movementId: row.id, action, nonce: Date.now() })
  }, [])
  // The drawer re-counts the whole booking after every change; every row of
  // that booking takes its new numbers without reloading the chart.
  const applyTicketStats = useCallback((ref: string, byItem: Record<string, MovementTicketStat>, unplaced: number) => {
    setRows(rs => rs.map(r => r.vnCode === ref && !r.isHotelOnlyBooking
      ? { ...r, tickets: byItem[r.id] ?? null, unplacedTickets: unplaced }
      : r))
  }, [])

  function applyTicketsControl(rowId: string, value: string) {
    setRows(rs => rs.map(r => r.id === rowId ? { ...r, ticketsControl: value || null } : r))
  }

  /** Fold a saved assignment back into the row, so the chart updates in place. */
  function applyAssignment(rowId: string, next: MovementAssignment | null) {
    setRows(rs => rs.map(r => r.id !== rowId ? r : {
      ...r,
      driverId:       next?.driverId     ?? null,
      vendorId:       next?.vendorId     ?? null,
      driverName:     next?.driverName   ?? null,
      driverPhone:    next?.driverPhone  ?? null,
      vehicleType:    next?.vehicleType  ?? null,
      vehiclePlate:   next?.vehiclePlate ?? null,
      vendorName:     next?.vendorName   ?? null,
      vendor:         next?.vendorName   ?? next?.driverName ?? null,
      driverPhotoUrl: next?.driverId && next.driverId === r.driverId ? r.driverPhotoUrl : null,
      driverRate:     next?.driverRate   ?? null,
      rateCurrency:   next?.rateCurrency ?? null,
      guideId:         next?.guideId         ?? null,
      guideName:       next?.guideName       ?? null,
      guidePhone:      next?.guidePhone      ?? null,
      tourVendorId:    next?.tourVendorId    ?? null,
      tourVendorName:  next?.tourVendorName  ?? null,
      tourVendorPhone: next?.tourVendorPhone ?? null,
    }))
  }

  // ── Stats ─────────────────────────────────────────────────────────────────────

  // Cancelled movements stay in the table but out of every total: pax on a
  // cancelled file are not travelling and its transfers are not being driven.
  const liveRows      = useMemo(() => displayedRows.filter(r => !isCancelledRow(r)), [displayedRows])
  const cancelledRowCount = displayedRows.length - liveRows.length
  const cancelledBookingCount = useMemo(
    () => new Set(displayedRows.filter(isCancelledRow).map(r => r.vnCode)).size,
    [displayedRows],
  )

  /**
   * One entry per booking whose cancellation is sitting with accounts, with the
   * movements still charted against it.
   *
   * Built from the whole loaded chart rather than the filtered view: this is an
   * alert, and an alert that vanishes because somebody typed a hotel name into
   * deep search is one nobody can trust. Longest wait first — that request is
   * the one costing the most, because work has kept going on it all week.
   */
  const cancelQueue = useMemo(() => {
    const byBooking = new Map<string, {
      vnCode: string; isNumber: string | null; agent: string | null
      movements: number; adults: number; children: number
      firstDate: string; lastDate: string
      requestedAt: string | null; requestedBy: string | null
      reason: string | null; feeTotal: number | null
      heldAt: string | null; currency: string | null
      driversAssigned: number
      days: number | null
    }>()

    for (const r of rows) {
      if (!isCancelPendingRow(r)) continue
      const e = byBooking.get(r.vnCode)
      if (!e) {
        byBooking.set(r.vnCode, {
          vnCode: r.vnCode, isNumber: r.isNumber, agent: r.agent,
          movements: 1, adults: r.paxAdults, children: r.paxChildren,
          firstDate: r.date, lastDate: r.date,
          requestedAt: r.cancelRequestedAt, requestedBy: r.cancelRequestedBy,
          reason: r.cancelReason, feeTotal: r.cancelFeeTotal,
          heldAt: r.cancelHeldAt, currency: r.currency,
          driversAssigned: r.driverId || r.driverName ? 1 : 0,
          days: waitingDays(r.cancelRequestedAt),
        })
        continue
      }
      e.movements += 1
      // Pax are a property of the booking, not the movement — read once, from
      // the first row, so a five-day file does not report five times its pax.
      if (r.date < e.firstDate) e.firstDate = r.date
      if (r.date > e.lastDate)  e.lastDate  = r.date
      if (r.driverId || r.driverName) e.driversAssigned += 1
    }

    return Array.from(byBooking.values())
      .sort((a, b) => (b.days ?? 0) - (a.days ?? 0) || a.firstDate.localeCompare(b.firstDate))
  }, [rows])

  const cancelQueueMovements = cancelQueue.reduce((s, e) => s + e.movements, 0)
  const cancelQueuePax       = cancelQueue.reduce((s, e) => s + e.adults + e.children, 0)
  const cancelQueueDrivers   = cancelQueue.reduce((s, e) => s + e.driversAssigned, 0)
  const cancelQueueOldest    = cancelQueue.reduce<number | null>(
    (m, e) => e.days == null ? m : m == null ? e.days : Math.max(m, e.days), null)

  const totalAdults   = liveRows.reduce((s, r) => s + r.paxAdults, 0)
  const totalChildren = liveRows.reduce((s, r) => s + r.paxChildren, 0)
  const pvtCount      = liveRows.filter(r => isPrivateTransferType(r.serviceType)).length
  const sicCount      = liveRows.filter(r => isSicType(r.serviceType)).length
  const ownCount      = liveRows.filter(r => r.serviceType === 'OWN_ARRANGEMENT').length
  const leisureCount  = liveRows.filter(r => r.isLeisure).length
  const hotelOnlyCount = liveRows.filter(r => r.isHotelOnly && !r.noDriverNeeded).length
  // Distinct *bookings*, not rows: a five-night file across two properties is
  // one Hotel Only booking on this chart, however many stays it contributes.
  const hotelOnlyBookingCount = useMemo(
    () => new Set(displayedRows.filter(r => r.isHotelOnlyBooking).map(r => r.vnCode)).size,
    [displayedRows],
  )
  const hotelOnlyStayCount = displayedRows.filter(r => r.isHotelOnlyBooking).length

  // ── MC figures ──────────────────────────────────────────────────────────────
  // Live movements only, like every other total: a cancelled file's KM and
  // costs are not work we are running.
  const mcStats = useMemo(() => {
    const sl = liveRows.filter(r => isSriLanka(r.operationCountry) && !r.isHotelOnlyBooking)
    let budgetKm = 0, actualKm = 0, pairedBudget = 0, pairedActual = 0, kmRows = 0, overRows = 0, packageCost = 0, costRows = 0
    for (const r of sl) {
      const b = mcNumber(r, 'budgetKm'), a = mcNumber(r, 'actualKm'), c = mcNumber(r, 'packageCost')
      if (b != null) budgetKm += b
      if (a != null) actualKm += a
      if (a != null && b != null) { pairedBudget += b; pairedActual += a; kmRows += 1; if (a > b) overRows += 1 }
      if (c != null) { packageCost += c; costRows += 1 }
    }
    // Budget transfer can mix SGD and MYR, so it is summed per currency.
    const transfer = new Map<string, number>()
    let transferRows = 0
    for (const r of liveRows) {
      const v = mcNumber(r, 'budgetTransfer')
      if (v == null || !isSgMy(r.operationCountry)) continue
      const cur = r.mcDetails?.currency ?? mcCurrencyFor(r.operationCountry, r.vnCode)
      transfer.set(cur, (transfer.get(cur) ?? 0) + v)
      transferRows += 1
    }
    // Arrivals / departures landing inside the dates on screen, each flight once.
    const dates = new Set(liveRows.map(r => r.date))
    const seen  = new Set<string>()
    let arrivals = 0, departures = 0
    for (const r of liveRows) for (const f of r.flights ?? []) {
      const k = `${r.vnCode}|${f.flightNo}|${f.date}`
      if (seen.has(k) || !dates.has(f.date)) continue
      seen.add(k)
      // Arrival = tour start: a mid-tour landing is not counted as an arrival.
      if (f.direction === 'ARR' && !!r.arrivalDate && f.date === r.arrivalDate.slice(0, 10)) arrivals += 1
      // Departure = tour ending: a mid-tour flight out is not counted either.
      if (f.direction === 'DEP' && !!r.departureDate && f.date === r.departureDate.slice(0, 10)) departures += 1
    }
    const requestFiles = new Set(liveRows.filter(r => r.bookingRequests?.length).map(r => r.vnCode)).size
    const requestMoves = liveRows.filter(r => r.mcDetails?.specialRequest).length
    const mealFiles    = new Set(liveRows.filter(r => r.mealPrefs?.length).map(r => r.vnCode)).size
    return {
      slRows: sl.length, budgetKm, actualKm, pairedBudget, pairedActual, kmRows, overRows, packageCost, costRows,
      transfer, transferRows, arrivals, departures, requestFiles, requestMoves, mealFiles,
    }
  }, [liveRows])
  const transferText = Array.from(mcStats.transfer.entries()).map(([c, v]) => `${c} ${fmtNum(v)}`).join(' · ')

  // ── MC export columns (shared by CSV and Excel) ──────────────────────────────

  const MC_EXPORT_HEADERS = [
    'Arrival Flight', 'Departure Flight', 'Vehicle Type (resolved)',
    'Budget KM', 'Actual KM', 'KM Variance', 'Package Cost (LKR)',
    'Budget Transfer', 'Budget Transfer Currency',
    'Special Request (movement)', 'Special Requests (booking)', 'Meal Preference',
    'Supplier (Accounts)',
  ]
  function mcExportCells(r: MCRow): (string | number)[] {
    const flight = (dir: 'ARR' | 'DEP') => (r.flights ?? []).filter(f => f.direction === dir)
      .map(f => `${f.flightNo} ${f.date} ${f.fromApt} ${f.depTime} → ${f.toApt} ${f.arrTime}`).join('; ')
    const sl = isSriLanka(r.operationCountry), sgmy = isSgMy(r.operationCountry)
    const n  = (f: McFieldKey) => mcNumber(r, f) ?? ''
    return [
      sl ? flight('ARR') : '', sl ? flight('DEP') : '',
      sl ? (r.vehicleType ?? r.vehicleTypeHint?.value ?? '') : '',
      sl ? n('budgetKm') : '', sl ? n('actualKm') : '', sl ? kmVariance(r) ?? '' : '',
      sl ? n('packageCost') : '',
      sgmy ? n('budgetTransfer') : '',
      sgmy && mcNumber(r, 'budgetTransfer') != null ? (r.mcDetails?.currency ?? mcCurrencyFor(r.operationCountry, r.vnCode)) : '',
      r.mcDetails?.specialRequest != null ? String(r.mcDetails.specialRequest) : '',
      bookingRequestsText(r.bookingRequests),
      mealPrefsText(r.mealPrefs),
      r.supplier?.name ?? '',
    ]
  }

  // ── CSV Export ────────────────────────────────────────────────────────────────

  function downloadCSV() {
    if (displayedRows.length === 0) { toast.error('No data to export'); return }

    const headers = [
      'Date', 'Tour Ref', 'IS Number', 'Agent ID', 'Location', 'Adults', 'Children',
      'From', 'To', 'Details', 'Meal Plan', 'Meeting Time',
      'Booking Status', 'Cancelled', 'Cancel Approval', 'Cancel Requested On',
      'Cancel Requested By', 'Days Awaiting Approval', 'Cancel Reason', 'Cancellation Fee',
      'Service Type', 'Leisure Day', 'Hotel Only', 'Hotel Only Booking', 'Nights', 'Check Out',
      'Vendor', 'Driver', 'Vehicle Type', 'Plate',
      'Guide', 'Guide Phone', 'Tour Vendor', 'Tour Vendor Phone', 'Lead Guest', 'Agent',
      'Done', 'Done By', 'Tickets Control',
      ...MC_EXPORT_HEADERS,
    ]

    const csvRows = displayedRows.map(r => [
      r.date, r.vnCode, r.isNumber ?? '', r.agentBookingId ?? '',
      r.location, r.paxAdults, r.paxChildren,
      r.fromPoint ?? '', r.toPoint ?? '', r.details ?? '',
      r.mealPlan ?? '', r.meetingTime ?? '',
      r.bookingStatus?.replace(/_/g, ' ') ?? '',
      isCancelledRow(r) ? 'CANCELLED' : '',
      // Split out from 'Cancelled' above: a spreadsheet pivot has to be able to
      // tell a dead file from one still waiting on a decision.
      isCancelPendingRow(r) ? `REQUESTED TO CANCEL${isAppleSystemCancel(r) ? ' (AppleSystem)' : ''}` : r.bookingStatus === 'CANCELLED' ? 'Approved / cancelled' : '',
      r.cancelRequestedAt?.slice(0, 10) ?? '',
      r.cancelRequestedBy ?? '',
      isCancelPendingRow(r) ? waitingDays(r.cancelRequestedAt) ?? '' : '',
      r.cancelReason ?? '',
      r.cancelFeeTotal ?? '',
      SERVICE_LABELS[r.serviceType] ?? r.serviceType,
      r.isLeisure ? 'Yes' : '',
      r.isHotelOnly && !r.noDriverNeeded ? 'Yes' : r.noDriverNeeded ? 'No driver needed' : '',
      r.isHotelOnlyBooking ? 'Yes' : '',
      r.nights ?? '', r.checkOut ?? '',
      r.vendor ?? '', r.driverName ?? '', r.vehicleType ?? '', r.vehiclePlate ?? '',
      r.guideName ?? '', r.guidePhone ?? '',
      r.tourVendorName ?? '', r.tourVendorPhone ?? '',
      r.leadGuest ?? '', r.agent ?? '',
      r.done ? 'Yes' : '', r.done?.by ?? '',
      r.ticketsControl ?? '',
      ...mcExportCells(r),
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))

    const csv  = [headers.join(','), ...csvRows].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = `mc-report-${dateFrom || 'all'}${deepSearch ? `-search-${deepSearch}` : ''}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${displayedRows.length} rows as CSV`)
    setShowExportMenu(false)
  }

  // ── Excel Export ──────────────────────────────────────────────────────────────

  async function downloadExcel() {
    if (displayedRows.length === 0) { toast.error('No data to export'); return }
    setDownloadingXlsx(true)
    setShowExportMenu(false)
    try {
      const flight = (r: MCRow, dir: 'ARR' | 'DEP') => (r.flights ?? []).filter(f => f.direction === dir)
        .map(f => `${f.flightNo} ${f.date} ${f.fromApt} ${f.depTime} → ${f.toApt} ${f.arrTime}`).join('; ')
      const rows: McSheetRow[] = displayedRows.map(r => {
        const sl = isSriLanka(r.operationCountry), sgmy = isSgMy(r.operationCountry)
        const flow = movementFlow(r)
        const ds = driverState(r)
        const stages = tripStages(r)
        const pending = isCancelPendingRow(r)
        return {
          date: r.date, ref: r.vnCode, isNumber: r.isNumber ?? '', agentBookingId: r.agentBookingId ?? '',
          country: r.operationCountry?.replace(/_/g, ' ') ?? '',
          location: r.location, adults: r.paxAdults, children: r.paxChildren,
          from: r.fromPoint ?? '', to: r.toPoint ?? '', details: r.details ?? '',
          mealPlan: r.mealPlan ?? '', meetingTime: r.meetingTime ?? '', time: flow.time ?? '',
          service: SERVICE_LABELS[r.serviceType] ?? r.serviceType,
          serviceGroup: isPrivateTransferType(r.serviceType) ? 'Private' : isSicType(r.serviceType) ? 'SIC'
            : r.serviceType === 'OWN_ARRANGEMENT' ? 'Own arrangement' : r.serviceType === 'ACCOMMODATION' ? 'Accommodation' : 'Other',
          leisure: r.isLeisure, hotelOnly: r.isHotelOnly && !r.noDriverNeeded, hotelOnlyBooking: r.isHotelOnlyBooking,
          nights: r.nights, checkOut: r.checkOut ?? '',
          vendor: r.vendor ?? '', driver: r.driverName ?? '',
          vehicle: r.vehicleType ?? r.vehicleTypeHint?.value ?? '', plate: r.vehiclePlate ?? '',
          guide: r.guideName ?? '', guidePhone: r.guidePhone ?? '',
          tourVendor: r.tourVendorName ?? '', tourVendorPhone: r.tourVendorPhone ?? '',
          leadGuest: r.leadGuest ?? '', agent: r.agent ?? '',
          status: r.bookingStatus?.replace(/_/g, ' ') ?? '',
          cancelled: isCancelledRow(r), cancelPending: pending,
          cancelRequestedAt: r.cancelRequestedAt, cancelRequestedBy: r.cancelRequestedBy ?? '',
          waitingDays: pending ? waitingDays(r.cancelRequestedAt) : null,
          cancelReason: r.cancelReason ?? '', cancelFee: r.cancelFeeTotal, currency: r.currency ?? '',
          allocation: ds === 'needs' ? 'Needs allocation' : ds === 'assigned' ? 'Allocated' : 'N/A',
          flow: flow.arrival && flow.departure ? 'Arrival + departure' : flow.arrival ? 'Arrival' : flow.departure ? 'Departure' : '',
          airport: flow.airport ?? '', flight: flow.flight?.flightNo ?? '',
          tripStage: stages.map(x => (x === 'first' ? 'First day' : x === 'last' ? 'Last day' : 'Mid-tour')).join(' + '),
          done: !!r.done, doneBy: r.done?.by ?? '', ticketsControl: r.ticketsControl ?? '',
          arrFlights: sl ? flight(r, 'ARR') : '', depFlights: sl ? flight(r, 'DEP') : '',
          budgetKm: sl ? mcNumber(r, 'budgetKm') : null, actualKm: sl ? mcNumber(r, 'actualKm') : null,
          kmVariance: sl ? kmVariance(r) : null, packageCost: sl ? mcNumber(r, 'packageCost') : null,
          budgetTransfer: sgmy ? mcNumber(r, 'budgetTransfer') : null,
          transferCurrency: sgmy && mcNumber(r, 'budgetTransfer') != null ? (r.mcDetails?.currency ?? mcCurrencyFor(r.operationCountry, r.vnCode)) : '',
          specialRequest: r.mcDetails?.specialRequest != null ? String(r.mcDetails.specialRequest) : '',
          bookingRequests: bookingRequestsText(r.bookingRequests),
          mealPrefs: mealPrefsText(r.mealPrefs),
        }
      })
      const filterLabel = [
        deepSearch ? `deep search “${deepSearch}”` : null,
        search ? `search “${search}”` : null,
        advActive ? `${advActive} advanced filter${advActive === 1 ? '' : 's'}` : null,
      ].filter(Boolean).join(' · ')
      const { downloadMcWorkbook } = await import('@/lib/mc-report-workbook')
      await downloadMcWorkbook({ rows, dateFrom, dateTo, filterLabel }, `mc-report-${dateFrom || 'all'}${dateTo && dateTo !== dateFrom ? `_to_${dateTo}` : ''}.xlsx`)
      toast.success(`Exported ${displayedRows.length} rows as Excel`)
    } catch (err) {
      console.error('[mc-report] excel export failed', err)
      toast.error('Excel export failed')
    } finally {
      setDownloadingXlsx(false)
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  // Same deferred value the filter uses, so highlights always match the rows shown.
  const q = deferredDeepSearch.trim().toLowerCase()

  return (
    <div>
      <Header
        title="MC Report"
        subtitle="Movement & Coordination — one row per agenda item"
        actions={
          <div className="flex items-center gap-2">
            <button onClick={load} disabled={loading} className="btn btn-secondary btn-sm">
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
              Refresh
            </button>

            <button onClick={() => setShowStudio(true)} className="btn btn-secondary btn-sm"
              title="Build a PDF from this view and save it as a template">
              <Sparkles className="w-4 h-4 text-brand-500" />
              Report Studio
              {templates.length > 0 && <span className="text-[10px] font-bold bg-brand-100 text-brand-700 rounded-full px-1.5">{templates.length}</span>}
            </button>

            <AutomateButton view={{ deepSearch, search, serviceType: svcFilter, country: localCountry, adv, range: activeRange }} />

            {/* Export dropdown */}
            <div className="relative" ref={exportMenuRef}>
              <button
                onClick={() => setShowExportMenu(v => !v)}
                className="btn btn-primary btn-sm flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                Export
                <ChevronDownIcon className="w-3 h-3" />
              </button>
              {showExportMenu && (
                <div className="absolute right-0 top-10 z-30 w-56 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider px-4 pt-3 pb-1">
                    {displayedRows.length} row{displayedRows.length !== 1 ? 's' : ''}{isFiltered ? ' · filtered' : ''}
                  </p>
                  <div className="border-t border-slate-100 divide-y divide-slate-100">
                    <button onClick={downloadCSV}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-slate-50 text-sm text-slate-700 text-left transition-colors">
                      <FileText className="w-4 h-4 text-slate-400" />
                      <div>
                        <p className="font-semibold">CSV</p>
                        <p className="text-xs text-slate-400">Comma-separated values</p>
                      </div>
                    </button>
                    <button onClick={downloadExcel} disabled={downloadingXlsx}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-emerald-50 text-sm text-emerald-800 text-left transition-colors disabled:opacity-60">
                      {downloadingXlsx
                        ? <Loader2 className="w-4 h-4 text-emerald-500 animate-spin" />
                        : <FileSpreadsheet className="w-4 h-4 text-emerald-500" />}
                      <div>
                        <p className="font-semibold">{downloadingXlsx ? 'Generating…' : 'Excel (.xlsx)'}</p>
                        <p className="text-xs text-emerald-600">2 sheets: movements + summary</p>
                      </div>
                    </button>
                    <button onClick={quickPdf} disabled={exportingPdf}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-blue-50 text-sm text-blue-800 text-left transition-colors disabled:opacity-60">
                      {exportingPdf
                        ? <Loader2 className="w-4 h-4 text-blue-500 animate-spin" />
                        : <Printer className="w-4 h-4 text-blue-500" />}
                      <div>
                        <p className="font-semibold">{exportingPdf ? 'Generating…' : 'PDF — this view'}</p>
                        <p className="text-xs text-blue-500">Exactly the filtered rows{studioTemplateId ? ' · last Studio layout' : ''}</p>
                      </div>
                    </button>
                    <button onClick={() => { setShowExportMenu(false); setShowStudio(true) }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-amber-50 text-sm text-amber-900 text-left transition-colors">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <div>
                        <p className="font-semibold">Report Studio…</p>
                        <p className="text-xs text-amber-600">Pick columns, layout & save templates</p>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        }
      />

      <div className="p-6 space-y-5">

        {/* ── Filter Panel ───────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Filter className="w-4 h-4 text-slate-400" /> Filters
            </h3>
          </CardHeader>
          <CardBody>
            {/* Quick date ranges */}
            <div className="flex flex-wrap gap-2 mb-4">
              {QUICK_RANGES.map(r => (
                <button
                  key={r.label}
                  onClick={() => applyRange(r)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-medium border transition-all',
                    activeRange === r.label
                      ? 'bg-brand-500 text-white border-brand-500 shadow-sm shadow-brand-500/30'
                      : 'border-slate-200 text-slate-600 hover:border-brand-400 hover:text-brand-600',
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {/* Input filters — row 1 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-3">
              <div>
                <label className="form-label flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" /> Date From
                </label>
                <input type="date" className="form-input" value={dateFrom}
                  onChange={e => { setDateFrom(e.target.value); setActiveRange(null) }} />
              </div>
              <div>
                <label className="form-label flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" /> Date To
                </label>
                <input type="date" className="form-input" value={dateTo}
                  onChange={e => { setDateTo(e.target.value); setActiveRange(null) }} />
              </div>
              <div>
                <label className="form-label flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-slate-400" /> Tour Ref / IS / Agent ID
                </label>
                <input type="text" className="form-input"
                  placeholder="e.g. VN19785, IS48375…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && load()} />
              </div>
              <div>
                <label className="form-label flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-slate-400" /> Service Type
                </label>
                <select className="form-select" value={svcFilter}
                  onChange={e => setSvcFilter(e.target.value)}>
                  {SERVICE_TYPE_OPTIONS.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-slate-400" /> Country
                </label>
                <select className="form-select" value={localCountry}
                  onChange={e => setLocalCountry(e.target.value)}>
                  {COUNTRY_OPTIONS.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Deep search — row 2 */}
            <div className="relative mb-3">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-violet-400 pointer-events-none" />
              <input
                type="text"
                className="form-input pl-9 pr-9 border-violet-200 focus:border-violet-400 focus:ring-violet-200 placeholder:text-violet-300"
                placeholder="Deep search — location, from/to, details, hotel, driver, vendor, vehicle plate…"
                value={deepSearch}
                onChange={e => setDeepSearch(e.target.value)}
              />
              {deepSearch && (
                <button type="button" onClick={() => setDeepSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {deepSearch && (
              <p className="text-[11px] text-violet-600 mb-3 flex items-center gap-1">
                <Search className="w-3 h-3" />
                Showing <strong>{displayedRows.length}</strong> of {rows.length} movements matching &ldquo;<strong>{deepSearch}</strong>&rdquo;
              </p>
            )}

            {cancelOnly && (
              <p className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold text-orange-700">
                <Ban className="h-3 w-3" />
                Showing only movements on files awaiting a cancellation decision —
                <button type="button" onClick={() => setCancelOnly(false)} className="underline hover:text-orange-900">
                  show everything
                </button>
              </p>
            )}

            {/* Smart filters — arrivals / departures, time, allocation, airport… */}
            <div className="mb-4 border-t border-slate-100 pt-4">
              <AdvancedFilterPanel
                filters={adv}
                onChange={setAdv}
                counts={advCounts}
                shown={displayedRows.length}
                total={rows.length}
              />
              {(() => {
                // Tours counted on the Arrivals / Departures card that have no
                // movement to show — listed, so the card's tour count and the
                // chart below can be reconciled at a glance.
                const list = adv.flow === 'arrivals' ? advCounts.uncharted.arrivals
                  : adv.flow === 'departures' ? advCounts.uncharted.departures
                  : adv.flow === 'airport'
                    ? Array.from(new Map([...advCounts.uncharted.arrivals, ...advCounts.uncharted.departures].map(t => [t.vnCode, t])).values())
                    : []
                if (list.length === 0) return null
                const noAgenda = list.filter(t => !t.hasAgenda).length
                const what = adv.flow === 'arrivals' ? 'starting' : adv.flow === 'departures' ? 'ending' : 'starting or ending'
                return (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-[11px] text-amber-900">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                      {list.length} tour{list.length === 1 ? '' : 's'} {what} in this range {list.length === 1 ? 'has' : 'have'} no movement on that day
                      {noAgenda > 0 && <span className="font-normal text-amber-700">· {noAgenda} with no agenda yet</span>}
                      <span className="font-normal text-amber-700">— counted in the tours above, not in the chart</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {list.map(t => (
                        <a key={t.vnCode} href={`/dashboard/bookings/${t.vnCode}`} target="_blank" rel="noreferrer"
                          title={`${t.leadGuest ?? 'No lead guest'} · ${t.agent ?? 'No agent'} · ${t.paxAdults + t.paxChildren} pax · ${t.arrivalDate} → ${t.departureDate}${t.hasAgenda ? ' · agenda has nothing on this day' : ' · no agenda yet'}`}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono font-semibold ring-1 hover:bg-amber-100',
                            t.hasAgenda ? 'ring-amber-200 text-amber-800' : 'ring-rose-200 text-rose-700',
                          )}>
                          {t.vnCode}
                          <span className="font-sans font-normal text-slate-500">{t.paxAdults + t.paxChildren} pax</span>
                          {t.bookingStatus === 'CANCELLED' && <span className="font-sans text-rose-600">cancelled</span>}
                        </a>
                      ))}
                    </div>
                  </div>
                )
              })()}
            </div>

            <div className="flex items-center gap-2">
              <button onClick={load} disabled={loading} className="btn btn-primary btn-sm">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Filter className="w-4 h-4" />}
                Apply
              </button>
              <button onClick={clearFilters} className="btn btn-secondary btn-sm">
                <X className="w-4 h-4" /> Clear
              </button>
              {rows.length > 0 && (
                <span className="ml-auto text-xs text-slate-400">
                  {displayedRows.length}{isFiltered ? ` / ${rows.length}` : ''} movement{displayedRows.length !== 1 ? 's' : ''}
                </span>
              )}
            </div>
          </CardBody>
        </Card>

        {/* ── Cancellation approvals pending ────────────────────────────── */}
        {/*
            Above the chart, not inside it. Every movement listed here is still
            scheduled — a driver is expected to turn up, a ticket may already be
            issued — while somebody has asked for the file to be cancelled and
            accounts has not answered. The chart cannot let that sit as one
            struck-through row halfway down a 400-row table.
        */}
        {cancelQueue.length > 0 && (
          <div className={cn(
            'relative overflow-hidden rounded-2xl border-2 bg-white shadow-sm',
            waitTone(cancelQueueOldest).border,
          )}>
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
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                      Requested to cancel — awaiting accounts
                      <span className={cn(
                        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold',
                        waitTone(cancelQueueOldest).chip,
                      )}>
                        {cancelQueue.length} booking{cancelQueue.length === 1 ? '' : 's'}
                      </span>
                    </h3>
                    <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-slate-600">
                      A cancellation has been requested on {cancelQueue.length === 1 ? 'this file' : 'these files'} and
                      the accounts team has not decided yet. The movements below are still on the chart until the
                      decision comes back. <strong className="text-slate-800">New drivers and vendors are locked</strong> on
                      these files; removing a driver and issuing tickets still work.
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Table2 className="h-3 w-3 text-slate-400" />
                        <strong className="text-slate-800">{cancelQueueMovements}</strong> movement{cancelQueueMovements === 1 ? '' : 's'} on the chart
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3 w-3 text-slate-400" />
                        <strong className="text-slate-800">{cancelQueuePax}</strong> pax
                      </span>
                      {cancelQueueDrivers > 0 && (
                        <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                          <Truck className="h-3 w-3" />
                          {cancelQueueDrivers} already allocated a driver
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
                  onClick={() => setCancelOnly(v => !v)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-colors',
                    cancelOnly
                      ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
                  )}
                >
                  {cancelOnly ? 'Show all movements' : 'Show only these movements'}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                {cancelQueue.map(e => {
                  const tone = waitTone(e.days)
                  return (
                    <div key={e.vnCode}
                      className={cn('rounded-xl border bg-white/90 p-3 shadow-sm transition-shadow hover:shadow-md', tone.border)}>
                      <div className="flex items-center justify-between gap-2">
                        <a
                          href={`/dashboard/bookings/${e.vnCode}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-sm font-bold text-brand-700 hover:underline"
                        >
                          {e.vnCode}
                          <ExternalLink className="h-3 w-3 text-slate-400" />
                        </a>
                        <span className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                          tone.chip,
                        )}>
                          <Clock className="h-2.5 w-2.5" />
                          {waitLabel(e.days)}
                        </span>
                      </div>

                      <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
                        <div className="truncate">
                          {e.isNumber || '—'}
                          <span className="text-slate-400"> · {e.agent || 'no agent'}</span>
                        </div>
                        <div>
                          {formatDate(e.firstDate)}{e.lastDate !== e.firstDate ? ` → ${formatDate(e.lastDate)}` : ''}
                          <span className="text-slate-400">
                            {' '}· {e.movements} movement{e.movements === 1 ? '' : 's'} · {e.adults + e.children} pax
                          </span>
                        </div>
                        <div className="truncate text-slate-400">
                          {e.requestedBy === 'AppleSystem'
                            ? <span className="font-semibold text-violet-700">Cancelled in AppleSystem</span>
                            : <>Requested by {e.requestedBy || 'unknown'}</>}
                          {e.heldAt ? ` · held at ${e.heldAt.replace(/_/g, ' ').toLowerCase()}` : ''}
                        </div>
                      </div>

                      {e.reason && (
                        <p className="mt-2 rounded-lg bg-slate-50 px-2 py-1.5 text-[11px] italic text-slate-600 line-clamp-2"
                          title={e.reason}>
                          &ldquo;{e.reason}&rdquo;
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {e.feeTotal != null && e.feeTotal > 0 && (
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            Fee {formatCurrency(e.feeTotal, e.currency ?? 'USD')}
                          </span>
                        )}
                        {/* The number that decides whether somebody picks up the
                            phone right now: a driver already told to be there. */}
                        {e.driversAssigned > 0 && (
                          <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                            {e.driversAssigned} driver{e.driversAssigned === 1 ? '' : 's'} allocated
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ── Stats Bar ─────────────────────────────────────────────────── */}
        {displayedRows.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              // Movements counts every charted row; the subtitle owns up to how
              // many of them belong to a cancelled file, since the pax and
              // service tiles beside it exclude those.
              { icon: <Table2 className="w-4 h-4" />,  label: 'Movements', value: displayedRows.length, sub: cancelledRowCount > 0 ? `${cancelledRowCount} cancelled` : undefined, color: 'text-slate-900', bg: 'bg-slate-50' },
              { icon: <Users className="w-4 h-4" />,   label: 'Adults',    value: totalAdults,           color: 'text-blue-700',  bg: 'bg-blue-50' },
              { icon: <Users className="w-4 h-4" />,   label: 'Children',  value: totalChildren,         color: 'text-violet-700', bg: 'bg-violet-50' },
              { icon: <Truck className="w-4 h-4" />,   label: 'Private',   value: pvtCount,              color: 'text-emerald-700', bg: 'bg-emerald-50' },
              { icon: <Truck className="w-4 h-4" />,   label: 'SIC / Own', value: `${sicCount} / ${ownCount}`, color: 'text-amber-700', bg: 'bg-amber-50' },
              { icon: <Palmtree className="w-4 h-4" />, label: 'Leisure',  value: leisureCount,          color: 'text-amber-700', bg: 'bg-amber-50' },
              { icon: <Hotel className="w-4 h-4" />, label: 'Hotel Only', value: hotelOnlyCount,       color: 'text-pink-700', bg: 'bg-pink-50' },
              // Bookings, not rows — see `hotelOnlyBookingCount`. The stay count
              // rides along as a subtitle so the two are never confused.
              { icon: <Hotel className="w-4 h-4" />, label: 'Hotel Only Bookings', value: hotelOnlyBookingCount, sub: `${hotelOnlyStayCount} stay${hotelOnlyStayCount === 1 ? '' : 's'}`, color: 'text-amber-800', bg: 'bg-amber-50' },
              ...(cancelledBookingCount > 0
                ? [{ icon: <XCircle className="w-4 h-4" />, label: 'Cancelled', value: cancelledBookingCount, sub: `${cancelledRowCount} movement${cancelledRowCount === 1 ? '' : 's'}`, color: 'text-rose-700', bg: 'bg-rose-50' }]
                : []),
              // Counted over the whole loaded chart, like the panel above it —
              // the tile and the alert must never disagree about how many files
              // are waiting on accounts.
              // MC figures — each tile only when the chart has something for it.
              // Every country, not just Sri Lanka's flights: a Hanoi pickup from
              // Noi Bai is an arrival too. Clicking a tile filters the chart to it.
              ...(advCounts.tours.arrivals + advCounts.tours.departures > 0 ? [
                { icon: <PlaneLanding className="w-4 h-4" />, label: 'Arrivals (Tour Start)', value: advCounts.flow.arrivals,
                  sub: `${advCounts.arrivalPax} pax · ${advCounts.tours.arrivals} tour${advCounts.tours.arrivals === 1 ? '' : 's'}${mcStats.arrivals ? ` · ${mcStats.arrivals} flight${mcStats.arrivals === 1 ? '' : 's'}` : ''}`,
                  color: 'text-emerald-700', bg: 'bg-emerald-50',
                  active: adv.flow === 'arrivals',
                  onClick: () => setAdv(a => ({ ...a, flow: a.flow === 'arrivals' ? 'all' : 'arrivals' })) },
                { icon: <PlaneTakeoff className="w-4 h-4" />, label: 'Departures (Tour Ending)', value: advCounts.flow.departures,
                  sub: `${advCounts.departurePax} pax · ${advCounts.tours.departures} tour${advCounts.tours.departures === 1 ? '' : 's'}${mcStats.departures ? ` · ${mcStats.departures} flight${mcStats.departures === 1 ? '' : 's'}` : ''}`,
                  color: 'text-sky-700', bg: 'bg-sky-50',
                  active: adv.flow === 'departures',
                  onClick: () => setAdv(a => ({ ...a, flow: a.flow === 'departures' ? 'all' : 'departures' })) },
              ] : []),
              // TE agenda confirmation over the Arrivals (Tour Start) tours that
              // need one — Draft, cancelled, Hotel / Flight Only left out. Same
              // rule and dates as the Agenda Confirmation desk and the daily
              // report's "Agenda confirms" tile; follows every filter but flow.
              ...(advCounts.agenda.total > 0 ? [
                { icon: <ShieldCheck className="w-4 h-4" />, label: 'Agenda Confirmed',
                  value: `${advCounts.agenda.confirmed} / ${advCounts.agenda.total}`,
                  sub: `${advCounts.agenda.pending} pending · tours starting`,
                  color: advCounts.agenda.pending === 0 ? 'text-emerald-700' : 'text-teal-700',
                  bg: advCounts.agenda.pending === 0 ? 'bg-emerald-50' : 'bg-teal-50' },
              ] : []),
              // Guest reconfirmation over the same tours starting — the
              // Reconfirmation desk's verdict: AI call, or the final agenda by
              // WhatsApp / email when the calls could not work (call request
              // not allowed, no WhatsApp number, no answer).
              ...(advCounts.reconfirm.total > 0 ? [
                { icon: <PhoneCall className="w-4 h-4" />, label: 'Guest Reconfirmed',
                  value: `${advCounts.reconfirm.done} / ${advCounts.reconfirm.total}`,
                  sub: [
                    advCounts.reconfirm.call && `🤖 ${advCounts.reconfirm.call} call`,
                    advCounts.reconfirm.message && `💬 ${advCounts.reconfirm.message} WA / email`,
                    advCounts.reconfirm.manual && `🤝 ${advCounts.reconfirm.manual} staff`,
                    `${advCounts.reconfirm.pending} pending`,
                  ].filter(Boolean).join(' · '),
                  color: advCounts.reconfirm.pending === 0 ? 'text-emerald-700' : 'text-violet-700',
                  bg: advCounts.reconfirm.pending === 0 ? 'bg-emerald-50' : 'bg-violet-50' },
              ] : []),
              ...(mcStats.kmRows > 0 || mcStats.budgetKm > 0 || mcStats.actualKm > 0
                ? [{
                    icon: <Gauge className="w-4 h-4" />, label: 'KM Actual / Budget',
                    value: `${fmtNum(mcStats.actualKm, 1)} / ${fmtNum(mcStats.budgetKm, 1)}`,
                    sub: mcStats.kmRows === 0 ? 'no movement has both yet'
                      : mcStats.pairedActual > mcStats.pairedBudget
                        ? `+${fmtNum(mcStats.pairedActual - mcStats.pairedBudget, 1)} km over · ${mcStats.overRows} movement${mcStats.overRows === 1 ? '' : 's'}`
                        : `within budget on ${mcStats.kmRows} movement${mcStats.kmRows === 1 ? '' : 's'}`,
                    color: mcStats.pairedActual > mcStats.pairedBudget ? 'text-rose-700' : 'text-teal-700',
                    bg: mcStats.pairedActual > mcStats.pairedBudget ? 'bg-rose-50' : 'bg-teal-50',
                  }]
                : []),
              ...(mcStats.costRows > 0
                ? [{ icon: <Wallet className="w-4 h-4" />, label: 'Package Cost', value: `LKR ${fmtNum(mcStats.packageCost)}`, sub: `${mcStats.costRows} of ${mcStats.slRows} SL movements`, color: 'text-emerald-800', bg: 'bg-emerald-50' }]
                : []),
              ...(mcStats.transferRows > 0
                ? [{ icon: <Wallet className="w-4 h-4" />, label: 'Budget Transfer', value: transferText, sub: `${mcStats.transferRows} SG / MY movement${mcStats.transferRows === 1 ? '' : 's'}`, color: 'text-indigo-700', bg: 'bg-indigo-50' }]
                : []),
              ...(mcStats.requestFiles + mcStats.requestMoves > 0
                ? [{ icon: <MessageSquareText className="w-4 h-4" />, label: 'Special Requests', value: mcStats.requestFiles, sub: `bookings${mcStats.requestMoves ? ` · ${mcStats.requestMoves} on movements` : ''}`, color: 'text-amber-800', bg: 'bg-amber-50' }]
                : []),
              ...(mcStats.mealFiles > 0
                ? [{ icon: <Utensils className="w-4 h-4" />, label: 'Meal Preferences', value: mcStats.mealFiles, sub: 'bookings with a preference', color: 'text-lime-800', bg: 'bg-lime-50' }]
                : []),
              ...(cancelQueue.length > 0
                ? [{ icon: <Ban className="w-4 h-4" />, label: 'Cancel Pending', value: cancelQueue.length, sub: `${cancelQueueMovements} movement${cancelQueueMovements === 1 ? '' : 's'} · awaiting accounts`, color: 'text-orange-700', bg: 'bg-orange-50' }]
                : []),
            ].map((stat: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: string; color: string; bg: string; active?: boolean; onClick?: () => void }) => (
              <div
                key={stat.label}
                {...(stat.onClick ? {
                  role: 'button', tabIndex: 0, onClick: stat.onClick,
                  onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stat.onClick!() } },
                  title: stat.active ? 'Showing only these — click to show everything' : `Show only ${stat.label.toLowerCase()}`,
                } : {})}
                className={cn(
                  'rounded-xl p-4 border border-slate-200 flex items-center gap-3 shadow-sm', stat.bg,
                  stat.onClick && 'cursor-pointer transition-all hover:shadow-md hover:-translate-y-px',
                  stat.active && 'ring-2 ring-offset-1 ring-current border-transparent',
                  stat.active && stat.color,
                )}
              >
                <div className={cn('flex-shrink-0', stat.color)}>{stat.icon}</div>
                <div>
                  <div className="text-[10px] text-slate-500 uppercase tracking-wide font-semibold">{stat.label}</div>
                  <div className={cn('text-lg font-bold leading-tight', stat.color)}>{stat.value}</div>
                  {'sub' in stat && stat.sub ? (
                    <div className="text-[10px] text-slate-400 leading-tight">{stat.sub}</div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── Table ────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader
            action={
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <div className="relative" ref={colMenuRef}>
                  <button
                    onClick={() => setShowColMenu(v => !v)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-all',
                      hiddenCount
                        ? 'border-brand-300 bg-brand-50 text-brand-700 shadow-sm'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50',
                      showColMenu && 'ring-2 ring-brand-100',
                    )}
                  >
                    <Columns3 className="w-3.5 h-3.5" />
                    Columns
                    {hiddenCount > 0 && (
                      <span className="rounded-full bg-brand-600 px-1.5 py-px text-[9px] font-bold text-white tabular-nums">
                        {hiddenCount} off
                      </span>
                    )}
                  </button>
                  {showColMenu && (
                    <div className="absolute right-0 top-9 z-30 w-[340px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
                      {/* Header — whose layout this is, and whether it has landed */}
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-brand-50/60 via-white to-white px-4 py-3">
                        <div>
                          <p className="text-xs font-bold text-slate-800">Your columns</p>
                          <p className="text-[10px] text-slate-400">
                            {ALL_COLS.length - hiddenCount} of {ALL_COLS.length} showing · saved to your account
                          </p>
                        </div>
                        {colSave === 'saving' && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
                        {colSave === 'saved' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            <Check className="h-3 w-3" /> Saved
                          </span>
                        )}
                        {colSave === 'offline' && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700"
                            title="The account copy could not be written — this layout is remembered on this device only until the next change goes through">
                            This device only
                          </span>
                        )}
                      </div>

                      {/* Search + one-click layouts */}
                      <div className="px-3 pt-2.5">
                        <div className="relative">
                          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-300" />
                          <input
                            value={colQuery}
                            onChange={e => setColQuery(e.target.value)}
                            placeholder="Find a column…"
                            className="w-full rounded-lg border border-slate-200 bg-slate-50/60 py-1.5 pl-8 pr-2 text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-100"
                          />
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {COL_PRESETS.map(p => {
                            const active = p.hidden.length === hiddenCols.size && p.hidden.every(k => hiddenCols.has(k))
                            return (
                              <button
                                key={p.name}
                                onClick={() => setCols(new Set(p.hidden))}
                                title={p.hint}
                                className={cn(
                                  'rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors',
                                  active
                                    ? 'border-brand-500 bg-brand-600 text-white shadow-sm'
                                    : 'border-slate-200 text-slate-500 hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700',
                                )}
                              >
                                {p.name}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {/* Grouped switches */}
                      <div className="mt-1 max-h-[320px] overflow-y-auto px-1.5 pb-2">
                        {(() => {
                          const cq = colQuery.trim().toLowerCase()
                          const groups = COL_GROUPS
                            .map(g => ({
                              title: g.title,
                              cols: g.cols.filter(c => !cq || c.label.toLowerCase().includes(cq) || c.hint.toLowerCase().includes(cq)),
                            }))
                            .filter(g => g.cols.length > 0)
                          if (groups.length === 0) {
                            return <p className="px-3 py-4 text-center text-[11px] text-slate-400">No column matches &ldquo;{colQuery}&rdquo;</p>
                          }
                          return groups.map(g => (
                            <div key={g.title}>
                              <p className="px-2.5 pb-0.5 pt-2 text-[9px] font-bold uppercase tracking-widest text-slate-400">{g.title}</p>
                              {g.cols.map(c => {
                                const on = colOn(c.key)
                                return (
                                  <button
                                    key={c.key}
                                    onClick={() => toggleCol(c.key)}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-slate-50"
                                  >
                                    <span className={cn(
                                      'relative inline-flex h-4 w-7 flex-shrink-0 rounded-full transition-colors duration-200',
                                      on ? 'bg-brand-500' : 'bg-slate-200',
                                    )}>
                                      <span className={cn(
                                        'absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform duration-200',
                                        on ? 'translate-x-3.5' : 'translate-x-0.5',
                                      )} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                      <span className={cn('block text-xs font-medium', on ? 'text-slate-800' : 'text-slate-400')}>{c.label}</span>
                                      {c.hint && <span className="block truncate text-[10px] text-slate-400">{c.hint}</span>}
                                    </span>
                                    {!colAvailable[c.key] && (
                                      <span
                                        className="flex-shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400"
                                        title="No movement in view carries this column — it appears when one does"
                                      >
                                        not in view
                                      </span>
                                    )}
                                  </button>
                                )
                              })}
                            </div>
                          ))
                        })()}
                      </div>
                      <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[10px] leading-snug text-slate-400">
                        Date, VN Code and the done tick always stay. Country columns appear when that country&apos;s movements are in view.
                      </p>
                    </div>
                  )}
                </div>
                {ticketKpi.total > 0 && (
                  <button
                    type="button"
                    onClick={() => setTicketsWaitingOnly(v => !v)}
                    title={ticketsWaitingOnly
                      ? 'Showing only movements whose tickets still wait for a file — click to show all'
                      : `${ticketKpi.uploaded} of ${ticketKpi.total} placed tickets uploaded`
                        + (ticketKpi.ready > ticketKpi.uploaded ? ` (+${ticketKpi.ready - ticketKpi.uploaded} on ground)` : '')
                        + ` — click to show the ${ticketKpi.waitingRows} movement${ticketKpi.waitingRows === 1 ? '' : 's'} still waiting`}
                    className={cn(
                      'mr-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold ring-1 transition-colors',
                      ticketsWaitingOnly
                        ? 'bg-violet-600 text-white ring-violet-600'
                        : ticketKpi.ready >= ticketKpi.total
                          ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100'
                          : 'bg-violet-50 text-violet-700 ring-violet-200 hover:bg-violet-100',
                    )}
                  >
                    <TicketIcon className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{ticketKpi.uploaded}/{ticketKpi.total}</span> tickets uploaded
                    {ticketsWaitingOnly && <X className="w-3 h-3" />}
                  </button>
                )}
                <ClipboardList className="w-3.5 h-3.5" />
                {loading ? 'Loading…' : `${displayedRows.length} row${displayedRows.length !== 1 ? 's' : ''}`}
                {isFiltered && (
                  <span className="text-violet-500 font-medium">· filtered</span>
                )}
              </div>
            }
          >
            <h3 className="text-sm font-semibold text-slate-900">Movement Items</h3>
          </CardHeader>
          <CardBody className="p-0">
            {/* Sri Lanka done progress + All / Pending / Done */}
            {doneStats.total > 0 && (() => {
              const pct = Math.round((doneStats.done / doneStats.total) * 100)
              const complete = doneStats.done === doneStats.total
              return (
                <div className="flex flex-wrap items-center gap-4 px-5 py-3 border-b border-slate-100 bg-gradient-to-r from-emerald-50/60 via-white to-white">
                  <div className="flex items-center gap-3 min-w-[240px] flex-1">
                    <div className={cn(
                      'flex items-center justify-center w-9 h-9 rounded-xl shadow-sm transition-colors',
                      complete ? 'bg-emerald-600 text-white' : 'bg-white text-emerald-600 ring-1 ring-emerald-200',
                    )}>
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="flex-1 max-w-sm">
                      <div className="flex items-baseline justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          {complete ? 'Every Sri Lanka movement is done' : 'Sri Lanka movements done'}
                        </span>
                        <span className="text-xs font-bold text-emerald-700 tabular-nums">
                          {doneStats.done} / {doneStats.total}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-600 transition-all duration-700 ease-out"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                    {([
                      ['all',     'All',     rows.length],
                      ['pending', 'Pending', doneStats.total - doneStats.done],
                      ['done',    'Done',    doneStats.done],
                    ] as const).map(([key, label, count]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDoneFilter(key)}
                        className={cn(
                          'flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-all',
                          doneFilter === key
                            ? key === 'done' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-500 hover:text-slate-800',
                        )}
                      >
                        {label}
                        <span className={cn(
                          'rounded-full px-1.5 text-[10px] tabular-nums',
                          doneFilter === key && key === 'done' ? 'bg-white/25' : 'bg-slate-200/70 text-slate-600',
                        )}>{count}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })()}
            {loading ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3">
                <Loader2 className="w-7 h-7 text-brand-500 animate-spin" />
                <p className="text-sm text-slate-400">Loading movement data…</p>
              </div>
            ) : displayedRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-400">
                <MapPin className="w-8 h-8 opacity-30" />
                <p className="text-sm font-medium">
                  {deepSearch ? `No movements contain "${deepSearch}"`
                    : advActive > 0 && rows.length > 0 ? 'No movements match these filters'
                    : 'No movement items found'}
                </p>
                <p className="text-xs">
                  {deepSearch ? 'Try a different keyword or clear the deep search'
                    : advActive > 0 && rows.length > 0 ? `${rows.length} movement${rows.length === 1 ? '' : 's'} loaded for these dates — loosen a filter to see them`
                    : 'Try adjusting the date range or clearing filters'}
                </p>
                {advActive > 0 && rows.length > 0 && (
                  <button type="button" onClick={() => setAdv(EMPTY_FILTERS)} className="btn btn-secondary btn-sm mt-1">
                    <X className="w-4 h-4" /> Reset smart filters
                  </button>
                )}
              </div>
            ) : (
              /* Own scroll box capped at the visible screen height: the horizontal
                 scrollbar stays on screen (no scrolling down past every row to reach
                 it) and the column headers stay pinned while scrolling rows. */
              <div className="overflow-auto overscroll-x-contain max-h-[calc(100vh-130px)]">
                <table className="w-full text-xs min-w-[1200px]">
                  <thead className="sticky top-0 z-10 shadow-[0_1px_0_0_rgb(226_232_240)]">
                    <tr className="bg-slate-50 border-b border-slate-200">
                      {showDoneCol && (
                        <th className="pl-4 pr-1 py-2.5 w-[64px]">
                          <input
                            type="checkbox"
                            aria-label="Select every Sri Lanka movement in view"
                            checked={allVisibleSelected}
                            disabled={!canEditTicketsControl || visibleDoneable.length === 0}
                            onChange={toggleSelectAll}
                            className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:opacity-40"
                          />
                        </th>
                      )}
                      <SortTh field="date"        label="Date"      sort={sort} onSort={handleSort} />
                      <SortTh field="vnCode"      label="VN Code"   sort={sort} onSort={handleSort} />
                      {showLeadGuestCol && <SortTh field="leadGuest" label="Lead Guest" sort={sort} onSort={handleSort} />}
                      {showAgentCol    && <SortTh field="agent"     label="Agent"     sort={sort} onSort={handleSort} />}
                      {showLocationCol && <SortTh field="location"  label="Location"  sort={sort} onSort={handleSort} />}
                      {showFlightsCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Flight Details</th>}
                      {showPaxCol && (
                        <>
                          <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Adults</th>
                          <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Child</th>
                        </>
                      )}
                      {showRouteCol && (
                        <>
                          <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">From</th>
                          <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">To</th>
                        </>
                      )}
                      {showDetailsCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px]">Details</th>}
                      {showMealCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Meal</th>}
                      {showMealPrefCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Meal Pref</th>}
                      {showMeetTimeCol && <SortTh field="meetingTime" label="Meet Time" sort={sort} onSort={handleSort} />}
                      {showServiceCol  && <SortTh field="serviceType" label="Service"   sort={sort} onSort={handleSort} />}
                      {showTicketsCol && (
                        <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap" title="Ticket files uploaded / tickets placed on the movement">
                          Tickets
                        </th>
                      )}
                      {showVnServicesCol && (
                        <th className="text-left px-3 py-2.5 font-semibold text-indigo-500 uppercase tracking-wide text-[10px] whitespace-nowrap" title="Vietnam: transport, restaurant, hotel, day cruise and tickets booked on the movement — click + to add">
                          VN Services
                        </th>
                      )}
                      {showGuideCol && (
                        <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">
                          {PARTNER_CONFIG.guide.label}
                        </th>
                      )}
                      {showTourVendorCol && (
                        <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">
                          {PARTNER_CONFIG.tourVendor.label}
                        </th>
                      )}
                      {showDriverVendorCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Driver / Vendor</th>}
                      {showSupplierCol && (
                        <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap"
                          title="The Accounts supplier (Suppliers Manage) this movement is paid to">Supplier</th>
                      )}
                      {showVehicleCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Vehicle Type</th>}
                      {showBudgetKmCol && <th className="text-right px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Budget KM</th>}
                      {showActualKmCol && <th className="text-right px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Actual KM</th>}
                      {showPackageCostCol && <th className="text-right px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Package Cost <span className="normal-case text-slate-400">(LKR)</span></th>}
                      {showBudgetTransferCol && <th className="text-right px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Budget Transfer</th>}
                      {showSpecialReqCol && <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Special Request</th>}
                      {showWhatsappDailyCol && (
                        <th className="text-left px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">
                          <DailyPickHeader
                            rows={dailyPickable}
                            selected={selectedDaily}
                            all={dailyAllPicked}
                            some={dailySomePicked}
                            onPick={pickDaily}
                          />
                        </th>
                      )}
                      {showTicketsControlCol && (
                        <th className="text-left px-3 py-2.5 font-semibold text-slate-500 uppercase tracking-wide text-[10px] whitespace-nowrap">Tickets Control</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {renderedRows.map(row => {
                      const isExpanded = expandedRow === row.id
                      const matchedFields = q ? getMatchedFields(row, q) : []

                      // For cells: use getSnippet when deepSearch matches inside truncated text
                      const detailsText = row.details ?? null
                      const showDetailSnippet = q && detailsText && detailsText.toLowerCase().includes(q)
                      const fromText  = row.fromPoint ?? null
                      const toText    = row.toPoint   ?? null
                      // Which country columns this row fills in; the rest read "—".
                      const slRow   = isSriLanka(row.operationCountry) && !row.isHotelOnlyBooking
                      const sgMyRow = isSgMy(row.operationCountry) && !row.isHotelOnlyBooking

                      return (
                        <>
                          <tr
                            key={row.id}
                            onClick={() => setExpandedRow(isExpanded ? null : row.id)}
                            className={cn(
                              'transition-colors duration-500 cursor-pointer group',
                              isExpanded
                                ? 'bg-brand-50/60 border-l-2 border-l-brand-400'
                                // Ticked off by the desk — green, edged, and it
                                // stays green on hover so it never reads as pending.
                                : row.done
                                  ? 'bg-gradient-to-r from-emerald-100/80 via-emerald-50/70 to-emerald-50/30 border-l-4 border-l-emerald-500 hover:from-emerald-100 hover:via-emerald-50'
                                : selected.has(row.id)
                                  ? 'bg-sky-50/70 border-l-2 border-l-sky-400 hover:bg-sky-50'
                                // Awaiting a decision — kept at full strength, in
                                // orange. This movement is still expected to run,
                                // so greying it out like a dead file would be the
                                // wrong instruction to give the desk.
                                : isCancelPendingRow(row)
                                  ? 'bg-orange-50/60 border-l-2 border-l-orange-400 hover:bg-orange-50'
                                // Cancelled file — greyed and edged in rose so it
                                // cannot be mistaken for a movement to run.
                                : isCancelledRow(row)
                                  ? 'bg-rose-50/40 border-l-2 border-l-rose-400 text-slate-400 hover:bg-rose-50/70'
                                  // A stay, not a movement — tinted and edged so it
                                  // reads as a different kind of row at a glance.
                                  : row.isHotelOnlyBooking
                                    ? 'bg-amber-50/50 border-l-2 border-l-amber-400 hover:bg-amber-50'
                                    : 'hover:bg-slate-50/80',
                            )}
                          >
                            {/* Select + one-click done toggle (Sri Lanka movements) */}
                            {showDoneCol && (
                              <td className="pl-4 pr-1 py-2.5" onClick={e => e.stopPropagation()}>
                                {isDoneableRow(row) ? (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="checkbox"
                                      aria-label={`Select ${row.vnCode} on ${row.date}`}
                                      checked={selected.has(row.id)}
                                      disabled={!canEditTicketsControl}
                                      onChange={() => toggleSelected(row.id)}
                                      className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:opacity-40"
                                    />
                                    <button
                                      type="button"
                                      disabled={!canEditTicketsControl || savingDone}
                                      onClick={() => markDone([row.id], !row.done)}
                                      title={row.done ? 'Done — click to undo' : 'Mark done'}
                                      className={cn(
                                        'rounded-full transition-all duration-300 disabled:cursor-not-allowed',
                                        row.done
                                          ? 'text-emerald-600 scale-110 drop-shadow-[0_0_6px_rgba(16,185,129,0.45)]'
                                          : 'text-slate-300 hover:text-emerald-500 hover:scale-110',
                                      )}
                                    >
                                      {row.done ? <CheckCircle2 className="w-5 h-5" /> : <Circle className="w-5 h-5" />}
                                    </button>
                                  </div>
                                ) : <span className="text-slate-200 pl-1">—</span>}
                              </td>
                            )}

                            {/* Date — a stay spans nights, so it shows the span */}
                            <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-800">
                              <div className="flex items-center gap-1.5">
                                <Calendar className="w-3 h-3 text-slate-400 flex-shrink-0" />
                                {formatDate(row.date)}
                              </div>
                              {row.done && (
                                <div
                                  className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white shadow-sm"
                                  title={`Done${row.done.by ? ` by ${row.done.by}` : ''} · ${new Date(row.done.at).toLocaleString()}`}
                                >
                                  <Check className="w-2.5 h-2.5" strokeWidth={3} />
                                  Done{row.done.by ? ` · ${row.done.by.split(' ')[0]}` : ''}
                                </div>
                              )}
                              {row.isHotelOnlyBooking && row.checkOut && (
                                <div className="mt-0.5 text-[10px] text-amber-700 font-semibold">
                                  → {formatDate(row.checkOut)}
                                  {row.nights ? ` · ${row.nights}N` : ''}
                                </div>
                              )}
                            </td>

                            {/* Booking Ref / IS / Agent ID */}
                            <td className="px-3 py-2.5">
                              <a href={`/dashboard/bookings/${row.vnCode}`} target="_blank" rel="noreferrer"
                                onClick={e => e.stopPropagation()}
                                className={cn(
                                  'font-mono font-semibold hover:underline whitespace-nowrap block',
                                  isCancelPendingRow(row) ? 'text-orange-800'
                                    : isCancelledRow(row) ? 'text-slate-500 line-through' : 'text-brand-700',
                                )}>
                                {q ? <Highlight text={row.vnCode} query={deepSearch} /> : row.vnCode}
                              </a>
                              {/* A pending request gets its own badge, carrying how
                                  long it has waited: "Cancelling" alone reads as a
                                  settled fact, and this one is a decision nobody
                                  has taken yet. */}
                              {isCancelPendingRow(row) ? (
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-0.5 mt-0.5 text-[10px] font-bold uppercase tracking-wide border px-1.5 py-0.5 rounded whitespace-nowrap',
                                    waitTone(waitingDays(row.cancelRequestedAt)).chip,
                                  )}
                                  title={
                                    'Cancellation requested — awaiting the accounts team\'s approval. '
                                    + `${waitLabel(waitingDays(row.cancelRequestedAt))}`
                                    + (row.cancelRequestedBy ? `, raised by ${row.cancelRequestedBy}` : '')
                                    + '. The movement is still scheduled until the decision comes back. '
                                    + (row.cancelReason ? `Reason: ${row.cancelReason}` : 'No reason recorded.')
                                  }
                                >
                                  <Ban className="w-2.5 h-2.5" />
                                  Requested to cancel
                                  {waitingDays(row.cancelRequestedAt)
                                    ? ` · ${waitingDays(row.cancelRequestedAt)}d`
                                    : ''}
                                </span>
                              ) : isCancelledRow(row) && (
                                <span
                                  className="inline-flex items-center gap-0.5 mt-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-800 bg-rose-100 border border-rose-300 px-1.5 py-0.5 rounded whitespace-nowrap"
                                  title={`This booking is ${row.bookingStatus?.replace(/_/g, ' ').toLowerCase()} — do not run this movement. It is excluded from the pax and service totals.`}
                                >
                                  Cancelled
                                </span>
                              )}
                              {isCancelledRow(row) && isAppleSystemCancel(row) && (
                                <span
                                  className="inline-flex items-center mt-0.5 text-[9px] font-bold uppercase tracking-wide text-violet-800 bg-violet-50 border border-violet-200 px-1.5 py-0.5 rounded whitespace-nowrap"
                                  title="Cancelled in AppleSystem (status 3) — raised automatically by the AppleSystem cancellation check"
                                >
                                  AppleSystem
                                </span>
                              )}
                              {row.isNumber && (
                                <span className="inline-flex items-center mt-0.5 text-[10px] font-semibold font-mono text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  IS: {q ? <Highlight text={row.isNumber} query={deepSearch} /> : row.isNumber}
                                </span>
                              )}
                              {row.agentBookingId && (
                                <span className="inline-flex items-center mt-0.5 ml-1 text-[10px] font-semibold font-mono text-purple-700 bg-purple-50 border border-purple-200 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  {q ? <Highlight text={row.agentBookingId} query={deepSearch} /> : row.agentBookingId}
                                </span>
                              )}
                              {/* Guest reconfirmed — by AI call, or by the final agenda on
                                  WhatsApp / email when the calls could not work. Only the
                                  done ones: the tile above carries the pending count. */}
                              {isReconfirmed(row.reconfirm) && (
                                <span
                                  className={cn('flex w-fit items-center gap-0.5 mt-0.5 text-[9px] font-bold border px-1.5 py-0.5 rounded whitespace-nowrap', RECONFIRM_MARK_META[row.reconfirm!].chip)}
                                  title={`${RECONFIRM_MARK_META[row.reconfirm!].label}${row.reconfirmHow ? ` (${row.reconfirmHow})` : ''}`}
                                >
                                  Reconfirmed · {row.reconfirmHow ?? '✓'}
                                </span>
                              )}
                            </td>

                            {/* Lead guest — the name the driver and desk ask for */}
                            {showLeadGuestCol && (
                            <td className="px-3 py-2.5 max-w-[160px]">
                              {row.leadGuest ? (
                                <div className="min-w-0">
                                  <span className="block truncate font-medium text-slate-800" title={row.leadGuest}>
                                    {q ? <Highlight text={row.leadGuest} query={deepSearch} /> : row.leadGuest}
                                  </span>
                                  <GuestNumberChip whatsapp={row.guestWhatsapp ?? null} phone={row.leadGuestPhone} bookingRef={row.vnCode} />
                                </div>
                              ) : <span className="text-slate-300">—</span>}
                            </td>
                            )}

                            {/* Agent — who sold the file; operations reads it beside the ref */}
                            {showAgentCol && (
                            <td className="px-3 py-2.5 max-w-[140px]">
                              {row.agent ? (
                                <span className="block truncate font-medium text-slate-700" title={row.agent}>
                                  {q ? <Highlight text={row.agent} query={deepSearch} /> : row.agent}
                                </span>
                              ) : <span className="text-slate-300">—</span>}
                            </td>
                            )}

                            {/* Location */}
                            {showLocationCol && (
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-1.5 whitespace-nowrap">
                                <MapPin className="w-3 h-3 text-slate-400 flex-shrink-0" />
                                <span className="text-slate-700 font-medium">
                                  {q ? <Highlight text={row.location} query={deepSearch} /> : row.location}
                                </span>
                              </div>
                            </td>
                            )}

                            {/* Flight Details — Sri Lanka */}
                            {showFlightsCol && (
                              <td className="px-3 py-2">
                                {row.isHotelOnlyBooking
                                  ? <span className="text-slate-300 text-[10px]">—</span>
                                  : <FlightCell row={row} />}
                              </td>
                            )}

                            {/* Adults / Children */}
                            {showPaxCol && (
                            <>
                            <td className="px-3 py-2.5 text-center">
                              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-blue-100 text-blue-700 font-bold text-[11px]">
                                {row.paxAdults}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <span className={cn(
                                'inline-flex items-center justify-center w-6 h-6 rounded-full font-bold text-[11px]',
                                row.paxChildren > 0 ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-400',
                              )}>
                                {row.paxChildren}
                              </span>
                            </td>
                            </>
                            )}

                            {/* From / To */}
                            {showRouteCol && (
                            <>
                            <td className="px-3 py-2.5 text-slate-600 max-w-[120px]">
                              {fromText ? (
                                <span className="block truncate" title={fromText}>
                                  {q && fromText.toLowerCase().includes(q)
                                    ? <Highlight text={getSnippet(fromText, deepSearch, 20)} query={deepSearch} />
                                    : fromText}
                                </span>
                              ) : <span className="text-slate-300">—</span>}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 max-w-[120px]">
                              {toText ? (
                                <span className="block truncate" title={toText}>
                                  {q && toText.toLowerCase().includes(q)
                                    ? <Highlight text={getSnippet(toText, deepSearch, 20)} query={deepSearch} />
                                    : toText}
                                </span>
                              ) : <span className="text-slate-300">—</span>}
                            </td>
                            </>
                            )}

                            {/* Details — show snippet around match when deep-searching */}
                            {showDetailsCol && (
                            <td className="px-3 py-2.5 text-slate-500 max-w-[200px]">
                              {detailsText ? (
                                showDetailSnippet ? (
                                  <span className="block text-[11px] leading-snug" title={detailsText}>
                                    <Highlight text={getSnippet(detailsText, deepSearch, 35)} query={deepSearch} />
                                  </span>
                                ) : (
                                  <span className="block truncate" title={detailsText}>
                                    {detailsText.length > 45 ? detailsText.slice(0, 45) + '…' : detailsText}
                                  </span>
                                )
                              ) : <span className="text-slate-300">—</span>}
                            </td>
                            )}

                            {/* Meal Plan */}
                            {showMealCol && (
                            <td className="px-3 py-2.5">
                              {row.mealPlan
                                ? <MealBadge plan={row.mealPlan} />
                                : <span className="text-slate-300 text-[10px]">—</span>}
                            </td>
                            )}

                            {/* Meal Preference — every destination */}
                            {showMealPrefCol && (
                              <td className="px-3 py-2.5"><MealPrefCell prefs={row.mealPrefs} /></td>
                            )}

                            {/* Meeting Time */}
                            {showMeetTimeCol && (
                            <td className="px-3 py-2.5">
                              <MeetTimeCell row={row} canEdit={canEditTicketsControl} onSaved={applyMeetingTime} />
                            </td>
                            )}

                            {/* Service Type */}
                            {showServiceCol && (
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {/* The booking-level mark replaces the movement
                                    badges — on a stay row they would only repeat
                                    the same "no driver" point three times. */}
                                {row.isHotelOnlyBooking ? (
                                  <HotelOnlyBookingBadge />
                                ) : (
                                  <>
                                    <ServiceBadge type={row.serviceType} />
                                    <FlowBadge {...movementFlow(row)} />
                                    {row.isLeisure && <LeisureBadge />}
                                    {row.isHotelOnly && !row.noDriverNeeded && <HotelOnlyBadge />}
                                  </>
                                )}
                              </div>
                            </td>
                            )}

                            {/* Tickets — uploaded / total; opens the movement's tickets drawer */}
                            {showTicketsCol && (
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <MovementTicketsCell row={row} onOpen={openTicketsDrawer} />
                              </td>
                            )}

                            {/* VN Services — Vietnam movements: beads per service + quick add */}
                            {showVnServicesCol && (
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {row.operationCountry === 'VIETNAM' && !row.isHotelOnlyBooking ? (
                                  <VnServicesCell
                                    bookingRef={row.vnCode}
                                    movement={{
                                      id: row.id, date: row.date.slice(0, 10), location: row.location,
                                      fromPoint: row.fromPoint, toPoint: row.toPoint, details: row.details,
                                      mealPlan: row.mealPlan, meetingTime: row.meetingTime, serviceType: row.serviceType,
                                    }}
                                    services={vnSvc[row.id]}
                                    canEdit={canAssign && !isCancelledRow(row)}
                                    onAction={a => openVnDesk(row, a)}
                                  />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Guide — assignable straight from the chart */}
                            {showGuideCol && (
                              <td className="px-3 py-2.5 text-slate-600 max-w-[150px]">
                                {isAssignable(row) ? (
                                  <PartnerCell
                                    kind="guide"
                                    name={row.guideName}
                                    phone={row.guidePhone}
                                    enabled={guideEnabledFor(row)}
                                    canAssign={canAssign}
                                    onAssign={() => setAssignRow(row)}
                                    query={deepSearch}
                                  />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Tour Vendor */}
                            {showTourVendorCol && (
                              <td className="px-3 py-2.5 text-slate-600 max-w-[150px]">
                                {isAssignable(row) ? (
                                  <PartnerCell
                                    kind="tourVendor"
                                    name={row.tourVendorName}
                                    phone={row.tourVendorPhone}
                                    enabled={tourVendorEnabledFor(row)}
                                    canAssign={canAssign && !isCancelledRow(row)}
                                    onAssign={() => setAssignRow(row)}
                                    query={deepSearch}
                                  />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Driver / Vendor */}
                            {showDriverVendorCol && (
                            <td className="px-3 py-2.5 text-slate-600 max-w-[160px]">
                              {row.isHotelOnlyBooking ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 whitespace-nowrap"
                                  title="Hotel Only booking — no transport is sold on this file">
                                  <Hotel className="w-3 h-3 text-amber-600" />
                                  Accommodation only
                                </span>
                              ) : row.isHotelOnly ? (
                                <span className={`inline-flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap ${row.noDriverNeeded ? 'text-slate-600' : 'text-pink-700'}`}>
                                  <Hotel className="w-3 h-3 text-pink-500" />
                                  No driver needed
                                </span>
                              ) : row.isLeisure ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 whitespace-nowrap">
                                  <Palmtree className="w-3 h-3 text-amber-500" />
                                  No driver needed
                                </span>
                              ) : row.vendor || row.driverId || row.vendorId ? (
                                <div className="flex items-center gap-1 max-w-full">
                                <button
                                  onClick={e => { e.stopPropagation(); setDriverModalRow(row) }}
                                  className="flex items-center gap-1.5 min-w-0 rounded-full pl-1 pr-2.5 py-1 -ml-1 hover:bg-brand-50 hover:ring-1 hover:ring-brand-200 transition-colors group"
                                >
                                  {row.driverPhotoUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={row.driverPhotoUrl} alt={row.driverName ?? 'Driver'}
                                      className="w-5 h-5 rounded-full object-cover flex-shrink-0 ring-1 ring-white" />
                                  ) : (
                                    <span className="w-5 h-5 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center flex-shrink-0">
                                      <Truck className="w-3 h-3" />
                                    </span>
                                  )}
                                  <span className="truncate text-slate-700 group-hover:text-brand-700 font-medium" title={row.vendor ?? ''}>
                                    {q && row.vendor && row.vendor.toLowerCase().includes(q)
                                      ? <Highlight text={row.vendor} query={deepSearch} />
                                      : row.vendor ?? 'View details'}
                                  </span>
                                  <ChevronDown className="w-3 h-3 text-slate-300 group-hover:text-brand-400 flex-shrink-0 -rotate-90" />
                                </button>
                                {/* Viewing and re-assigning are different jobs,
                                    so they are different buttons — clicking the
                                    driver still opens their details. */}
                                {canAssign && !isCancelledRow(row) && (
                                  <button
                                    onClick={e => { e.stopPropagation(); setAssignRow(row) }}
                                    title="Re-assign this movement"
                                    className="flex-shrink-0 p-1 rounded text-slate-300 hover:text-brand-600 hover:bg-brand-50 transition-colors"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                </div>
                              ) : canAssign && isCancelledRow(row) ? (
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-orange-700 whitespace-nowrap"
                                  title={isCancelPendingRow(row)
                                    ? 'Requested to cancel — drivers and vendors cannot be assigned until accounts reject the cancellation. Tickets can still be issued.'
                                    : 'Cancelled — drivers and vendors cannot be assigned.'}
                                >
                                  <Ban className="w-3 h-3" /> Assign locked
                                </span>
                              ) : canAssign ? (
                                <button
                                  onClick={e => { e.stopPropagation(); setAssignRow(row) }}
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-brand-700 rounded px-1.5 py-0.5 hover:bg-brand-50 transition-colors"
                                >
                                  <UserPlus className="w-3 h-3" /> Assign
                                </button>
                              ) : <span className="text-slate-300 text-[10px]">—</span>}
                            </td>
                            )}

                            {/* Supplier — from Accounts → Suppliers Manage */}
                            {showSupplierCol && (
                              <td className="px-3 py-2.5 text-slate-600 max-w-[170px]">
                                <SupplierCell
                                  row={row}
                                  canEdit={canEditTicketsControl}
                                  suggestion={!row.supplier && !isCancelledRow(row) ? supplierByVendor.get(vendorKey(row)) ?? null : null}
                                  busy={savingSupplier}
                                  onOpen={() => setSupplierRow(row)}
                                  onQuick={s => saveSupplier([row.id], s)}
                                  query={deepSearch}
                                />
                              </td>
                            )}

                            {/* Guest daily-plan preview/send controls */}
                            {showWhatsappDailyCol && (
                              <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                                <div className="flex items-center gap-1.5 whitespace-nowrap">
                                  <input
                                    type="checkbox"
                                    aria-label={`Select daily WhatsApp plan for ${row.vnCode} on ${row.date}`}
                                    checked={selectedDaily.has(row.id)}
                                    onChange={() => setSelectedDaily(prev => { const next = new Set(prev); next.has(row.id) ? next.delete(row.id) : next.add(row.id); return next })}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                  />
                                  <button type="button" onClick={() => void previewDaily(row)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600 hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700" title="Preview the daily plan"><Eye className="h-3 w-3" />View</button>
                                  <button type="button" disabled={dailyBusy} onClick={() => void sendDaily(row)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40" title="Send daily plan to guest"><Send className="h-3 w-3" />Send</button>
                                </div>
                              </td>
                            )}

                            {/* Vehicle Type — Sri Lanka */}
                            {showVehicleCol && (
                              <td className="px-3 py-2.5 text-slate-600">
                                {slRow ? <VehicleCell row={row} /> : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Budget / Actual KM — Sri Lanka */}
                            {showBudgetKmCol && (
                              <td className="px-2 py-2 text-right">
                                {slRow ? (
                                  <McEditCell row={row} field="budgetKm" canEdit={canEditTicketsControl} onSaved={applyMcDetails} suffix="km"
                                    hint={row.tourFigures?.budgetKm != null ? `Tour ${fmtNum(row.tourFigures.budgetKm, 1)}` : undefined} />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}
                            {showActualKmCol && (
                              <td className="px-2 py-2 text-right">
                                {slRow ? (
                                  <>
                                    <McEditCell row={row} field="actualKm" canEdit={canEditTicketsControl} onSaved={applyMcDetails} suffix="km"
                                      hint={row.tourFigures?.actualKm != null ? `Tour ${fmtNum(row.tourFigures.actualKm, 1)}` : undefined} />
                                    <KmVarianceChip row={row} />
                                  </>
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Package Cost — Sri Lanka */}
                            {showPackageCostCol && (
                              <td className="px-2 py-2 text-right">
                                {slRow ? (
                                  <McEditCell row={row} field="packageCost" canEdit={canEditTicketsControl} onSaved={applyMcDetails}
                                    hint={row.tourFigures?.packageCost != null ? `Tour ${fmtNum(row.tourFigures.packageCost)}` : undefined} />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Budget Transfer — Singapore / Malaysia */}
                            {showBudgetTransferCol && (
                              <td className="px-2 py-2 text-right">
                                {sgMyRow ? (
                                  <McEditCell row={row} field="budgetTransfer" canEdit={canEditTicketsControl} onSaved={applyMcDetails}
                                    prefix={row.mcDetails?.currency ?? mcCurrencyFor(row.operationCountry, row.vnCode)} />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}

                            {/* Special Request — every destination */}
                            {showSpecialReqCol && (
                              <td className="px-3 py-2 text-slate-600">
                                <SpecialRequestCell row={row} canEdit={canEditTicketsControl} onSaved={applyMcDetails} />
                              </td>
                            )}

                            {/* Tickets Control — Vietnam movements only */}
                            {showTicketsControlCol && (
                              <td className="px-3 py-2 text-slate-600 max-w-[200px]">
                                {row.operationCountry === 'VIETNAM' && !row.isHotelOnlyBooking ? (
                                  <TicketsControlCell
                                    rowId={row.id}
                                    value={row.ticketsControl ?? null}
                                    canEdit={canEditTicketsControl}
                                    onSaved={applyTicketsControl}
                                  />
                                ) : <span className="text-slate-300 text-[10px]">—</span>}
                              </td>
                            )}
                          </tr>

                          {/* Expanded detail row */}
                          {isExpanded && (
                            <tr key={`${row.id}-detail`} className="bg-brand-50/40 border-l-2 border-l-brand-400">
                              <td colSpan={columnCount} className="px-4 py-3">
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                                  {[
                                    { label: 'Tour Ref',       value: row.vnCode },
                                    { label: 'IS Number',      value: row.isNumber },
                                    { label: 'Agent ID',       value: row.agentBookingId },
                                    { label: 'Lead Guest',     value: row.leadGuest },
                                    { label: 'Agent',          value: row.agent },
                                    { label: 'Full Details',   value: row.details },
                                    { label: 'Driver',         value: row.driverName },
                                    { label: 'Vehicle Type',   value: row.vehicleType },
                                    { label: 'Vehicle Plate',  value: row.vehiclePlate },
                                    { label: 'Booking Status', value: row.bookingStatus?.replace(/_/g, ' ') },
                                    { label: 'Pax',            value: `${row.paxAdults} Adults, ${row.paxChildren} Children` },
                                    { label: 'Driver / Vendor', value: row.vendor },
                                    { label: PARTNER_CONFIG.guide.label,      value: row.guideName },
                                    { label: 'Guide Phone',                   value: row.guidePhone },
                                    { label: PARTNER_CONFIG.tourVendor.label, value: row.tourVendorName },
                                    { label: 'Tour Vendor Phone',             value: row.tourVendorPhone },
                                  ].map(item =>
                                    item.value ? (
                                      <div key={item.label}>
                                        <p className="text-[10px] uppercase tracking-wide text-slate-400 font-semibold mb-0.5">{item.label}</p>
                                        <p className="text-slate-700 font-medium font-mono">
                                          {q ? <Highlight text={item.value} query={deepSearch} /> : item.value}
                                        </p>
                                      </div>
                                    ) : null
                                  )}
                                </div>

                                {/* Booking context — everything the MC columns
                                    summarise, in full. */}
                                {((row.flights?.length ?? 0) > 0 || (row.mealPrefs?.length ?? 0) > 0
                                  || (row.bookingRequests?.length ?? 0) > 0 || row.tourFigures || row.mcDetails) && (
                                  <div className="mt-3 grid grid-cols-1 gap-3 border-t border-brand-100 pt-3 md:grid-cols-3">
                                    {(row.flights?.length ?? 0) > 0 && (
                                      <div>
                                        <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sky-700">
                                          <Plane className="h-3 w-3" /> Flights
                                        </p>
                                        <div className="space-y-1">
                                          {row.flights!.map((f, i) => {
                                            const t = FLIGHT_TONE[f.direction]
                                            return (
                                              <div key={i} className={cn('flex items-center gap-2 rounded-md px-2 py-1 text-[11px] ring-1', t.chip)}>
                                                <t.Icon className="h-3.5 w-3.5 flex-shrink-0" />
                                                <span className="font-bold font-mono">{f.flightNo}</span>
                                                <span>{formatDate(f.date)}</span>
                                                <span className="opacity-80">{f.fromApt} {f.depTime} → {f.toApt} {f.arrTime}</span>
                                                {f.airline && <span className="ml-auto truncate opacity-70">{f.airline}</span>}
                                              </div>
                                            )
                                          })}
                                        </div>
                                      </div>
                                    )}
                                    {((row.bookingRequests?.length ?? 0) > 0 || row.mcDetails?.specialRequest) && (
                                      <div>
                                        <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                                          <MessageSquareText className="h-3 w-3" /> Special requests
                                        </p>
                                        <ul className="space-y-1 text-[11px] text-slate-700">
                                          {row.mcDetails?.specialRequest && (
                                            <li><span className="font-bold text-amber-800">This movement:</span> {String(row.mcDetails.specialRequest)}</li>
                                          )}
                                          {row.bookingRequests?.map((r, i) => (
                                            <li key={i} className="whitespace-pre-wrap"><span className="font-bold">{r.source}:</span> {r.text}</li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}
                                    {((row.mealPrefs?.length ?? 0) > 0 || row.tourFigures || row.mcDetails) && (
                                      <div className="space-y-3">
                                        {(row.mealPrefs?.length ?? 0) > 0 && (
                                          <div>
                                            <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-lime-700">
                                              <Utensils className="h-3 w-3" /> Meal preferences
                                            </p>
                                            <ul className="space-y-0.5 text-[11px] text-slate-700">
                                              {row.mealPrefs!.map(m => (
                                                <li key={m.label}><span className="font-bold">{m.label}</span> — {m.names.join(', ')}</li>
                                              ))}
                                            </ul>
                                          </div>
                                        )}
                                        {row.tourFigures && (
                                          <div>
                                            <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                                              <Wallet className="h-3 w-3" /> Whole tour — transport settlement sheet
                                            </p>
                                            <p className="text-[11px] text-slate-700">
                                              Package {row.tourFigures.packageCost != null ? `LKR ${fmtNum(row.tourFigures.packageCost)}` : '—'}
                                              {' · '}Max mileage {row.tourFigures.budgetKm != null ? `${fmtNum(row.tourFigures.budgetKm, 1)} km` : '—'}
                                              {' · '}Km run {row.tourFigures.actualKm != null ? `${fmtNum(row.tourFigures.actualKm, 1)} km` : '—'}
                                            </p>
                                          </div>
                                        )}
                                        {row.mcDetails?.updatedByName && (
                                          <p className="text-[10px] text-slate-400">
                                            MC figures last updated by {row.mcDetails.updatedByName}
                                            {row.mcDetails.updatedAt ? ` · ${new Date(row.mcDetails.updatedAt).toLocaleString('en-GB')}` : ''}
                                          </p>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* The request in full, for the row somebody opened
                                    because of the badge on it. */}
                                {isCancelPendingRow(row) && (
                                  <div className={cn(
                                    'mt-3 rounded-xl border p-3',
                                    waitTone(waitingDays(row.cancelRequestedAt)).border,
                                    'bg-orange-50/70',
                                  )}>
                                    <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-orange-800">
                                      <Ban className="w-3 h-3" />
                                      Requested to cancel — awaiting accounts approval
                                      {isAppleSystemCancel(row) ? ' · cancelled in AppleSystem' : ''}
                                    </p>
                                    <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-slate-600 sm:grid-cols-4">
                                      <div>
                                        <span className="text-slate-400">Requested on:</span>{' '}
                                        {row.cancelRequestedAt ? formatDate(row.cancelRequestedAt.slice(0, 10)) : '—'}
                                      </div>
                                      <div><span className="text-slate-400">Requested by:</span> {row.cancelRequestedBy || '—'}</div>
                                      <div>
                                        <span className="text-slate-400">Waiting:</span>{' '}
                                        <span className={cn('font-semibold', waitTone(waitingDays(row.cancelRequestedAt)).text)}>
                                          {waitLabel(waitingDays(row.cancelRequestedAt))}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-slate-400">Cancellation fee:</span>{' '}
                                        {row.cancelFeeTotal != null
                                          ? formatCurrency(row.cancelFeeTotal, row.currency ?? 'USD')
                                          : '—'}
                                      </div>
                                    </div>
                                    <p className="mt-2 whitespace-pre-wrap text-[11px] text-slate-700">
                                      <span className="text-slate-400">Reason: </span>
                                      {row.cancelReason || 'No reason recorded.'}
                                    </p>
                                    <p className="mt-2 text-[10px] font-semibold text-orange-800">
                                      This movement is still scheduled. Do not stand the driver down until the
                                      accounts team approves the cancellation.
                                    </p>
                                  </div>
                                )}

                                {/* Matched-in chips when deep search is active */}
                                {q && matchedFields.length > 0 && (
                                  <div className="mt-3 pt-3 border-t border-brand-100">
                                    <p className="text-[10px] uppercase tracking-wide text-violet-500 font-semibold mb-2 flex items-center gap-1">
                                      <Search className="w-3 h-3" /> Matched in:
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {matchedFields.map((f, fi) => (
                                        <span key={fi} className="inline-flex items-start gap-1 px-2 py-1 rounded border border-violet-200 bg-violet-50 text-[11px] text-violet-800 leading-snug max-w-xs">
                                          <span className="font-bold flex-shrink-0">{f.label}:</span>
                                          <span className="break-words min-w-0">
                                            <Highlight text={f.value} query={deepSearch} />
                                          </span>
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </>
                      )
                    })}
                  </tbody>
                </table>
                {hasMoreRows && (
                  <div ref={moreRowsRef} className="flex items-center justify-center gap-3 py-4 text-xs text-slate-500">
                    <span>Showing {renderedRows.length} of {displayedRows.length} movements</span>
                    <button type="button" className="btn btn-secondary btn-sm"
                      onClick={() => setRenderLimit(n => n + ROW_BATCH)}>
                      Show {Math.min(ROW_BATCH, displayedRows.length - renderedRows.length)} more
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm"
                      onClick={() => setRenderLimit(displayedRows.length)}>
                      Show all
                    </button>
                  </div>
                )}
              </div>
            )}
          </CardBody>
        </Card>

      </div>

      <DriverVendorModal
        open={driverModalRow !== null}
        onClose={() => setDriverModalRow(null)}
        driverId={driverModalRow?.driverId}
        vendorId={driverModalRow?.vendorId}
        fallback={{
          driverName:   driverModalRow?.driverName,
          driverPhone:  driverModalRow?.driverPhone,
          vehicleType:  driverModalRow?.vehicleType,
          vehiclePlate: driverModalRow?.vehiclePlate,
          vendorName:   driverModalRow?.vendor,
        }}
      />

      {/* Assigning from the chart itself — the same dialog the booking's
          movement chart uses, so the save, the allocation-board sync and the
          driver's WhatsApp all behave identically. */}
      {supplierRow && (
        <SupplierPicker
          context={<>
            <b className="font-mono text-slate-700">{supplierRow.vnCode}</b> · {formatDate(supplierRow.date)}
            {supplierRow.meetingTime ? ` ${to12h(supplierRow.meetingTime) ?? supplierRow.meetingTime}` : ''} · {supplierRow.fromPoint ?? '—'} → {supplierRow.toPoint ?? '—'}
            {supplierRow.vendor && <> · driver <b className="text-slate-700">{supplierRow.vendor}</b></>}
          </>}
          country={supplierRow.operationCountry}
          hint={supplierRow.vendor}
          current={supplierRow.supplier ?? null}
          siblings={supplierSiblings(supplierRow).map(r => ({
            id: r.id,
            label: `${formatDate(r.date)} · ${r.vnCode}`,
            sub: `${r.fromPoint ?? '—'} → ${r.toPoint ?? '—'}`,
          }))}
          siblingsLabel={supplierRow.vendor ? `Also set on ${supplierRow.vendor}'s other movements with no supplier` : undefined}
          saving={savingSupplier}
          onPick={async (s, also) => { if (await saveSupplier([supplierRow.id, ...also], s)) setSupplierRow(null) }}
          onClose={() => setSupplierRow(null)}
        />
      )}

      <MovementTicketsDrawer movement={ticketsDrawer} onClose={closeTicketsDrawer} onStatsChange={applyTicketStats} />

      <VnServicesDesk target={vnDesk} canEdit={canAssign} myEmail={session?.user?.email ?? null} onServices={applyVnServices} />

      {assignRow && (
        <AssignMovementModal
          open
          onClose={() => setAssignRow(null)}
          bookingRef={assignRow.vnCode}
          agendaItemId={assignRow.id}
          date={assignRow.date}
          country={assignRow.operationCountry}
          assignment={{
            driverId:        assignRow.driverId,
            vendorId:        assignRow.vendorId,
            vendorName:      assignRow.vendorName,
            driverName:      assignRow.driverName,
            driverPhone:     assignRow.driverPhone,
            vehicleType:     assignRow.vehicleType,
            vehiclePlate:    assignRow.vehiclePlate,
            driverRate:      assignRow.driverRate,
            rateCurrency:    assignRow.rateCurrency,
            guideId:         assignRow.guideId,
            guideName:       assignRow.guideName,
            guidePhone:      assignRow.guidePhone,
            tourVendorId:    assignRow.tourVendorId,
            tourVendorName:  assignRow.tourVendorName,
            tourVendorPhone: assignRow.tourVendorPhone,
          }}
          onSaved={next => applyAssignment(assignRow.id, next)}
          // Sri Lanka round tours run one driver for the whole file — offer to
          // copy the assignment onto the booking's other drivable movements.
          // Built from the full loaded chart, not the filtered view, so a date
          // filter never silently shrinks "whole tour".
          tourSiblings={isSriLanka(assignRow.operationCountry)
            ? rows
                .filter(r => r.vnCode === assignRow.vnCode && r.id !== assignRow.id
                  && isAssignable(r) && !isCancelledRow(r))
                .map(r => ({ id: r.id, date: r.date }))
            : undefined}
          onSavedTour={(ids, next) => ids.forEach(id => applyAssignment(id, next))}
          onMarkedNoDriver={mark => {
            // The server released any held driver along with the mark — fold
            // both into the row so it flips to its badge in place.
            const id = assignRow.id
            applyAssignment(id, null)
            setRows(rs => rs.map(r => r.id === id
              ? { ...r, isLeisure: mark.isLeisure, isHotelOnly: mark.isHotelOnly, noDriverNeeded: mark.noDriverNeeded }
              : r))
          }}
        />
      )}

      {/* Bulk done bar — floats while Sri Lanka movements are selected */}
      {selected.size > 0 && (() => {
        const picked  = rows.filter(r => selected.has(r.id))
        const toDo    = picked.filter(r => !r.done).map(r => r.id)
        const toUndo  = picked.filter(r => r.done).map(r => r.id)
        return (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-32px)] max-w-xl">
            <div className="animate-slide-up flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900/90 backdrop-blur-md px-4 py-3 text-white shadow-2xl ring-1 ring-white/10">
              <span className="flex items-center gap-2 text-sm font-semibold mr-auto">
                <span className="flex items-center justify-center min-w-[26px] h-[26px] rounded-full bg-emerald-500 text-xs font-bold tabular-nums">
                  {selected.size}
                </span>
                selected
              </span>
              <button
                type="button"
                disabled={savingDone || toDo.length === 0}
                onClick={() => markDone(toDo, true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold hover:bg-emerald-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {savingDone ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Mark done{toDo.length ? ` (${toDo.length})` : ''}
              </button>
              {toUndo.length > 0 && (
                <button
                  type="button"
                  disabled={savingDone}
                  onClick={() => markDone(toUndo, false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 transition-colors disabled:opacity-40"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Undo ({toUndo.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                aria-label="Clear selection"
                className="rounded-lg p-2 text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )
      })()}

      {selectedDaily.size > 0 && (
        <div className="fixed bottom-6 left-1/2 z-50 w-[calc(100%-32px)] max-w-3xl -translate-x-1/2">
          <div className="animate-slide-up flex flex-wrap items-center gap-2 rounded-2xl bg-slate-950/95 px-4 py-3 text-white shadow-2xl ring-1 ring-emerald-400/30 backdrop-blur-md">
            <span className="mr-auto flex items-center gap-2.5 text-sm font-semibold">
              <ProgressRing value={dailyPickedInView} total={dailyPickable.length} />
              <span className="leading-tight">
                <span className="block">{dailyPickedInView} of {dailyPickable.length} picked</span>
                <span className="block text-[10px] font-normal text-slate-400">{dailyMessageCount} WhatsApp message{dailyMessageCount === 1 ? '' : 's'} · one per guest per day</span>
              </span>
            </span>
            {dailyAllPicked ? (
              <button type="button" onClick={() => pickDaily('none')} className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20">Deselect all</button>
            ) : (
              <button type="button" onClick={() => pickDaily('all')} className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20">Select all {dailyPickable.length}</button>
            )}
            <button type="button" onClick={() => pickDaily('invert')} title="Swap picked and unpicked rows" className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20">Invert</button>
            <button type="button" disabled={dailyBusy || !dailyMessageCount} onClick={() => setShowTestSend(true)}
              title="Send these daily plans to your saved test number(s) instead of the guests"
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500/90 px-3 py-2 text-xs font-bold hover:bg-violet-400 disabled:opacity-40">
              <FlaskConical className="h-3.5 w-3.5" />Test send
            </button>
            <button type="button" disabled={dailyBusy} onClick={() => void sendSelectedDaily()} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold hover:bg-emerald-400 disabled:opacity-40">{dailyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Send {dailyMessageCount}</button>
            <button type="button" aria-label="Clear selection" onClick={() => setSelectedDaily(new Set())} className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {dailyPreview && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm" onClick={() => setDailyPreview(null)}>
          <div className="max-h-[86vh] w-full max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-emerald-50 to-white px-5 py-4"><div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700"><MessageCircle className="h-5 w-5" /></span><div><p className="text-sm font-bold text-slate-900">Daily plan preview</p><p className="text-xs text-slate-500">{dailyPreview.row.vnCode} · {formatDate(dailyPreview.row.date)} · {dailyPreview.row.leadGuest ?? 'Guest'}</p></div></div><button type="button" onClick={() => setDailyPreview(null)} className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button></div>
            <div className="max-h-[58vh] overflow-y-auto bg-slate-50/70 p-5"><pre className="whitespace-pre-wrap font-sans text-sm leading-6 text-slate-700">{dailyPreview.text}</pre></div>
            <div className="flex items-center justify-between border-t border-slate-100 px-5 py-4"><p className="text-xs text-slate-400">{dailyPreview.attachments ? `${dailyPreview.attachments} ticket attachment${dailyPreview.attachments === 1 ? '' : 's'} included` : 'Text plan only'}</p><span className="flex items-center gap-2"><button type="button" onClick={() => { void navigator.clipboard.writeText(dailyPreview.text).then(() => toast.success('Message copied'), () => toast.error('Could not copy')) }} title="Copy the message exactly as the guest gets it" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 shadow-sm hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"><Copy className="h-3.5 w-3.5" />Copy message</button><button type="button" disabled={dailyBusy} onClick={() => { void sendDaily(dailyPreview.row); setDailyPreview(null) }} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"><Send className="h-3.5 w-3.5" />Send to guest</button></span></div>
          </div>
        </div>
      )}

      <TestSendStudio open={showTestSend} onClose={() => setShowTestSend(false)} rows={dailyTestRows} />

      <ReportStudio
        open={showStudio}
        onClose={() => setShowStudio(false)}
        rows={pdfRows}
        totalRows={rows.length}
        loading={loading}
        filters={currentFilters}
        dateFrom={dateFrom}
        dateTo={dateTo}
        userName={session?.user?.name ?? null}
        serviceLabel={serviceLabel}
        onApplyTemplate={applyTemplate}
        onConfigChange={onStudioConfig}
        initialConfig={studioConfig.current}
        initialTemplateId={studioTemplateId}
        onTemplateIdChange={setStudioTemplateId}
        templates={templates}
        reloadTemplates={reloadTemplates}
      />
    </div>
  )
}

// ── Daily WhatsApp: select-all header + smart picks ─────────────────────────

type DailyPickMode = 'all' | 'none' | 'invert' | { date: string } | { location: string }

/** Small ring that fills as rows are picked — sits in the floating send bar. */
function ProgressRing({ value, total }: { value: number; total: number }) {
  const r = 13
  const c = 2 * Math.PI * r
  const pct = total ? Math.min(1, value / total) : 0
  return (
    <span className="relative flex h-8 w-8 shrink-0 items-center justify-center">
      <svg viewBox="0 0 32 32" className="absolute inset-0 -rotate-90">
        <circle cx="16" cy="16" r={r} fill="none" stroke="currentColor" strokeWidth="3" className="text-white/10" />
        <circle
          cx="16" cy="16" r={r} fill="none" strokeWidth="3" strokeLinecap="round"
          stroke="currentColor" className="text-emerald-400 transition-[stroke-dashoffset] duration-300"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)}
        />
      </svg>
      <span className="text-[10px] font-bold tabular-nums">{value}</span>
    </span>
  )
}

function DailyPickHeader({ rows, selected, all, some, onPick }: {
  rows: MCRow[]
  selected: Set<string>
  all: boolean
  some: boolean
  onPick: (mode: DailyPickMode) => void
}) {
  const boxRef  = useRef<HTMLInputElement>(null)
  const btnRef  = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => { if (boxRef.current) boxRef.current.indeterminate = some }, [some])

  // The table sits in an overflow box, so the menu is fixed to the viewport.
  useEffect(() => {
    if (!pos) return
    const close = (e: Event) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return
      setPos(null)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPos(null) }
    document.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', esc)
    }
  }, [pos])

  function openMenu() {
    if (pos) return setPos(null)
    const b = btnRef.current?.getBoundingClientRect()
    if (!b) return
    const width = 288
    setPos({ top: b.bottom + 6, left: Math.max(12, Math.min(b.right - width, window.innerWidth - width - 12)) })
  }

  const today    = todayISO()
  const tomorrow = offsetISO(1)

  // Group counts: [label, total, picked]
  const tally = (key: (r: MCRow) => string) => {
    const m = new Map<string, { total: number; picked: number }>()
    for (const r of rows) {
      const k = key(r)
      const v = m.get(k) ?? { total: 0, picked: 0 }
      v.total++
      if (selected.has(r.id)) v.picked++
      m.set(k, v)
    }
    return m
  }
  const byDate     = tally(r => r.date)
  const byLocation = Array.from(tally(r => r.location || '—')).sort((a, b) => b[1].total - a[1].total)
  const otherDates = Array.from(byDate.keys()).filter(d => d !== today && d !== tomorrow).sort()

  const pickedTotal = rows.filter(r => selected.has(r.id)).length

  const Chip = ({ label, total, picked, onClick, accent }: {
    label: string; total: number; picked: number; onClick: () => void; accent?: boolean
  }) => {
    const full = total > 0 && picked === total
    return (
      <button
        type="button"
        disabled={total === 0 || full}
        onClick={onClick}
        className={cn(
          'group inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold normal-case tracking-normal transition-all',
          full
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : accent
              ? 'border-sky-200 bg-sky-50 text-sky-700 hover:border-sky-300 hover:bg-sky-100'
              : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700',
          'disabled:cursor-default disabled:opacity-100',
          total === 0 && 'opacity-40',
        )}
      >
        {full ? <Check className="h-3 w-3" /> : <span className="text-[10px] opacity-60 group-hover:opacity-100">+</span>}
        {label}
        <span className={cn('rounded-full px-1.5 text-[10px] tabular-nums', full ? 'bg-emerald-100' : 'bg-slate-100 text-slate-500')}>
          {picked > 0 && !full ? `${picked}/` : ''}{total}
        </span>
      </button>
    )
  }

  return (
    <div className="flex items-center gap-1.5">
      <input
        ref={boxRef}
        type="checkbox"
        aria-label={all ? 'Deselect every daily plan in view' : 'Select every daily plan in view'}
        title={all ? 'Deselect all' : `Select all ${rows.length} in view`}
        checked={all}
        disabled={rows.length === 0}
        onChange={() => onPick(all || some ? 'none' : 'all')}
        className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-40"
      />
      <button
        ref={btnRef}
        type="button"
        onClick={openMenu}
        disabled={rows.length === 0}
        aria-haspopup="menu"
        aria-expanded={!!pos}
        className={cn(
          'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 uppercase tracking-wide transition-colors',
          pos ? 'bg-emerald-50 text-emerald-700' : 'hover:bg-slate-100 hover:text-slate-700',
        )}
      >
        Daily WhatsApp
        {pickedTotal > 0 && (
          <span className="rounded-full bg-emerald-500 px-1.5 text-[9px] font-bold text-white tabular-nums">{pickedTotal}</span>
        )}
        <ChevronDown className={cn('h-3 w-3 transition-transform', pos && 'rotate-180')} />
      </button>

      {pos && (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: pos.top, left: pos.left, width: 288 }}
          className="animate-slide-up fixed z-[60] overflow-hidden rounded-2xl border border-slate-200 bg-white text-left font-normal normal-case tracking-normal text-slate-700 shadow-2xl ring-1 ring-black/5"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 bg-gradient-to-r from-emerald-50 to-white px-3.5 py-2.5">
            <Sparkles className="h-4 w-4 text-emerald-600" />
            <div className="mr-auto">
              <p className="text-xs font-bold text-slate-900">Smart pick</p>
              <p className="text-[10px] text-slate-500">{pickedTotal} of {rows.length} in view · cancelled files skipped</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-3">
            <button type="button" disabled={all} onClick={() => onPick('all')} className="flex flex-col items-center gap-0.5 rounded-xl border border-slate-200 py-2 text-[11px] font-semibold hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-40">
              <CheckCircle2 className="h-4 w-4" />All
            </button>
            <button type="button" onClick={() => onPick('invert')} className="flex flex-col items-center gap-0.5 rounded-xl border border-slate-200 py-2 text-[11px] font-semibold hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700">
              <RefreshCw className="h-4 w-4" />Invert
            </button>
            <button type="button" disabled={pickedTotal === 0} onClick={() => onPick('none')} className="flex flex-col items-center gap-0.5 rounded-xl border border-slate-200 py-2 text-[11px] font-semibold hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40">
              <Circle className="h-4 w-4" />None
            </button>
          </div>

          <div className="max-h-[50vh] overflow-y-auto px-3 pb-3">
            <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400"><Calendar className="h-3 w-3" />By day <span className="font-normal normal-case">— adds to your picks</span></p>
            <div className="mb-3 flex flex-wrap gap-1.5">
              <Chip accent label="Today"    total={byDate.get(today)?.total ?? 0}    picked={byDate.get(today)?.picked ?? 0}    onClick={() => onPick({ date: today })} />
              <Chip accent label="Tomorrow" total={byDate.get(tomorrow)?.total ?? 0} picked={byDate.get(tomorrow)?.picked ?? 0} onClick={() => onPick({ date: tomorrow })} />
              {otherDates.map(d => (
                <Chip key={d} label={formatDate(d)} total={byDate.get(d)!.total} picked={byDate.get(d)!.picked} onClick={() => onPick({ date: d })} />
              ))}
            </div>

            {byLocation.length > 1 && (
              <>
                <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400"><MapPin className="h-3 w-3" />By location</p>
                <div className="flex flex-wrap gap-1.5">
                  {byLocation.map(([loc, v]) => (
                    <Chip key={loc} label={loc} total={v.total} picked={v.picked} onClick={() => onPick({ location: loc })} />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Guest number chip ────────────────────────────────────────────────────────

/**
 * Which number the guest automations will dial for this row's booking:
 *   green — the assigned guest WhatsApp (daily plan, feedback & AI calls use it)
 *   amber — WhatsApp has no country code (WhatsApp can't deliver until it's fixed)
 *   amber — no WhatsApp, phone only (shown in a different colour, call-only)
 *   red   — neither: AI calls and guest messages are not working; links to the
 *           booking page, where the number can be assigned
 */
function GuestNumberChip({ whatsapp, phone, bookingRef }: {
  whatsapp: string | null; phone: string | null; bookingRef: string
}) {
  const stop = (e: React.MouseEvent) => e.stopPropagation()
  const base = 'mt-1 inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 transition-colors'

  if (whatsapp) {
    const v = checkPhone(whatsapp)
    const ok = v.state === 'valid'
    const shown = ok ? v.pretty : whatsapp
    return ok ? (
      <a href={`https://wa.me/${v.digits}`} target="_blank" rel="noreferrer" onClick={stop}
        className={`${base} bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100 hover:text-emerald-900`}
        title={`Guest WhatsApp · ${shown}\nDaily plan, feedback & AI calls go to this number`}>
        <MessageCircle className="h-2.5 w-2.5 flex-shrink-0 text-emerald-500" />
        <span className="truncate tabular-nums">{shown}</span>
      </a>
    ) : (
      <a href={`/dashboard/bookings/${bookingRef}`} target="_blank" rel="noreferrer" onClick={stop}
        className={`${base} bg-amber-50 text-amber-800 ring-amber-200 hover:bg-amber-100`}
        title={`Guest WhatsApp ${whatsapp} has no country code — WhatsApp messages & AI calls cannot reach it. Open the booking to fix.`}>
        <AlertTriangle className="h-2.5 w-2.5 flex-shrink-0 text-amber-500" />
        <span className="truncate tabular-nums">{whatsapp}</span>
        <span className="flex-shrink-0 text-amber-600">· no country code</span>
      </a>
    )
  }

  if (phone) {
    return (
      <a href={`tel:${phone}`} onClick={stop}
        className={`${base} bg-orange-50 text-orange-700 ring-orange-200 hover:bg-orange-100 hover:text-orange-900`}
        title={`No WhatsApp on this booking — phone only · ${phone}\nAssign a WhatsApp number so daily plans & AI calls reach the guest`}>
        <Phone className="h-2.5 w-2.5 flex-shrink-0 text-orange-500" />
        <span className="truncate tabular-nums">{phone}</span>
        <span className="flex-shrink-0 rounded bg-orange-100 px-1 text-[9px] uppercase tracking-wide">phone</span>
      </a>
    )
  }

  return (
    <a href={`/dashboard/bookings/${bookingRef}`} target="_blank" rel="noreferrer" onClick={stop}
      className="mt-1 flex max-w-full items-start gap-1 rounded-md bg-red-50 px-1.5 py-1 text-[10px] leading-tight text-red-700 ring-1 ring-red-200 hover:bg-red-100"
      title="Open the booking to assign the guest's WhatsApp number">
      <AlertTriangle className="mt-px h-3 w-3 flex-shrink-0 text-red-500" />
      <span>
        <span className="font-semibold">Customer WhatsApp number is missing</span>
        <span className="block text-red-600/80">AI calls &amp; messages are not working for this booking</span>
      </span>
    </a>
  )
}
