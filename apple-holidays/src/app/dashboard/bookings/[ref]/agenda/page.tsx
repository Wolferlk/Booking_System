'use client'

import { Fragment, useCallback, useEffect, useMemo, useState, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import {
  Plus, Trash2, Save, Loader2, Wand2, Car, MapPin, Upload,
  Search, X, CheckCircle2, Phone, AlertTriangle, Users, Plane,
  Hotel, ShieldAlert, ChevronDown, ChevronUp, UsersRound,
  Sparkles, Eye, Mail, Info, Building2, Pencil,
  FileDown, MessageCircle, Send, ChevronRight, GripVertical, FileText,
  ClipboardList, Bus, Ticket, Hash, UserCheck, Palmtree, UserX, Store, Utensils,
  FileType, Settings2, RefreshCw, FileCheck2, Lock, ShieldCheck, BusFront, Columns2,
} from 'lucide-react'
import BookingMailThread, { type MailAgendaDay } from '@/components/mail-thread/booking-mail-thread'
import { canUseMailbox } from '@/lib/mailbox/access'
import { CountryFlag } from '@/components/ui/country-flag'
import Header from '@/components/layout/header'
import { Card } from '@/components/ui/card'
import Button from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import Modal from '@/components/ui/modal'
import ConfirmationDescriptionsModal, { type DescChange } from '@/components/agenda/confirmation-descriptions-modal'
import { matchSourceDescriptions } from '@/lib/agenda-source-match'
import DriverVendorModal from '@/components/shared/driver-vendor-modal'
import PartnerAssignPicker, { EMPTY_SELECTION, type PartnerSelection } from '@/components/partners/partner-assign-picker'
import { isPartnerEnabledForCountry, PARTNER_CONFIG, type PartnerKind } from '@/lib/partner-directory'
import { formatDate } from '@/lib/utils'
import { matchLeisureDay, resolveIsLeisure } from '@/lib/leisure-day'
import { SERVICE_TYPE_LABELS, isSicType, isBuiltInServiceType, normaliseServiceType, matchBuiltInServiceType, serviceTypeLabel } from '@/lib/service-types'
import { resolveIsHotelOnly, resolveNoDriverNeeded, NO_DRIVER_NEEDED_LABEL } from '@/lib/driver-requirement'
import type { UserRole } from '@prisma/client'
import LogoSpinner from '@/components/shared/logo-spinner'
import JourneyMap from '@/components/bookings/journey-map'
import BookingVehicleCard from '@/components/bookings/booking-vehicle-card'
import SoldLineStrip from '@/components/agenda/sold-line-strip'
import { matchSoldLines, type SoldLine } from '@/lib/b2c-sold-lines'
import { ComboInput } from '@/components/ui/combo-input'
import { TimeInput } from '@/components/ui/time-input'
import { MEAL_PLAN_OPTIONS, seedSuggestions, mergeSuggestions, mealPlanFullName } from '@/lib/agenda-suggestions'
import { passengerNameKey } from '@/lib/passenger-note-key'
import { isDietaryNote, mealPreferenceList } from '@/lib/passenger-meal'
import { range12h, to12h } from '@/lib/clock-time'
import { flightLine, linkFlight, removeTransferDescription, transferDescription, type LinkableFlight } from '@/lib/agenda-flight-link'
import { DEFAULT_FLIGHT_PICKUP_RULES, type FlightPickupRules } from '@/lib/flight-pickup-rules'
import { DEFAULT_SIC_TIMING_SETTINGS, applySicTimings, removeSicTimings, sicTimingState, type SicBefore, type SicTimingSettings } from '@/lib/sic-timing-rules'
import { SIC_PICKUP_TYPES, isSicPickupType, noSicStayFor, noSicSwapFor, stayKeyOf, staysForRow } from '@/lib/no-sic-stays'
import NoSicStaysPanel, { useNoSicStays } from '@/components/agenda/no-sic-stays-panel'
import IncludePicker, { IncludeChips, UnplacedIncludesNotice } from '@/components/agenda/include-picker'
import MovementWhatsAppModal, { MovementWhatsAppButton, type MovementSendSummary } from '@/components/agenda/movement-whatsapp-modal'
import { type VendorSyncUpdate } from '@/components/agenda/vn-vendor-sync-panel'
import { takesIncludes, type AgendaInclude } from '@/lib/vn-includes/shared'
import { TYPE_ICON, TYPE_LOOK } from '@/components/agenda/service-type-look'
import { typeKey, type TypeLook } from '@/lib/service-type-list'
import AgendaSettingsButton from '@/components/agenda/agenda-settings-drawer'
import SectionLogsButton from '@/components/logs/section-logs-button'
import ExcelMcGenerate, { type ExcelMcApply } from '@/components/agenda/excel-mc-generate'
import { itemFromLine, type McSheetLine } from '@/lib/vn-mc-import/shared'
import { countryLabel, type OperationCountry } from '@/lib/country-detection'
import FlightTimeFillPanel, { type LocalFill } from '@/components/agenda/flight-time-fill-panel'
import AgendaSealCard from '@/components/agenda/agenda-seal-card'
import AgendaReleaseCard from '@/components/agenda/agenda-release-card'
import AgendaPagePdfStrip from '@/components/agenda/agenda-page-pdf-strip'
import { rowKey as flightTimeRowKey } from '@/lib/agenda-flight-time-plan'
import { useVnServices } from '@/components/agenda/vn-services/use-vn-services'
import MovementServices from '@/components/agenda/vn-services/movement-services'
import ServicesBoard from '@/components/agenda/vn-services/services-board'
import ServiceEditor, { type EditorTarget } from '@/components/agenda/vn-services/service-editor'
import RequestPanel, { type PanelTarget, type SendTarget } from '@/components/agenda/vn-services/request-panel'
import BulkServices, { type BulkTarget } from '@/components/agenda/vn-services/bulk-services'
import type { BookingContext as VnBookingContext, VnService } from '@/lib/vn-services/shared'
import CcEmailField, { type AgendaEmailDefaults } from '@/components/agenda/cc-email-field'

/** Stored codes ("B", "BL") read as their full name — see mealPlanFullName. */
function normalizeMealPlan(raw: string | null | undefined): string {
  return mealPlanFullName(raw)
}

/** Strip everything except digits so numbers are WhatsApp-ready: "+91 7715805191" → "917715805191". */
function normalizeWhatsApp(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '')
}

const SERVICE_TYPES = [
  { value: 'SIC_TOUR',              label: SERVICE_TYPE_LABELS.SIC_TOUR,              color: 'green'  as const, icon: Bus },
  { value: 'PVT_TOUR',              label: SERVICE_TYPE_LABELS.PVT_TOUR,              color: 'blue'   as const, icon: Car },
  { value: 'PVT_TRANSFER',          label: SERVICE_TYPE_LABELS.PVT_TRANSFER,          color: 'blue'   as const, icon: Car },
  { value: 'PVT_TRANSFER_TICKET',   label: SERVICE_TYPE_LABELS.PVT_TRANSFER_TICKET,   color: 'purple' as const, icon: Ticket },
  { value: 'PVT_TRANSFER_SPA',      label: SERVICE_TYPE_LABELS.PVT_TRANSFER_SPA,      color: 'teal'   as const, icon: Sparkles },
  { value: 'INTERNAL_TOUR',         label: SERVICE_TYPE_LABELS.INTERNAL_TOUR,         color: 'purple' as const, icon: Ticket },
  { value: 'ACCOMMODATION',         label: SERVICE_TYPE_LABELS.ACCOMMODATION,         color: 'amber'  as const, icon: Hotel },
  { value: 'MEAL_COUPON',           label: SERVICE_TYPE_LABELS.MEAL_COUPON,           color: 'orange' as const, icon: Utensils },
  { value: 'PVT_TRANSFER_SIC_TOUR', label: SERVICE_TYPE_LABELS.PVT_TRANSFER_SIC_TOUR, color: 'teal'   as const, icon: Bus },
  { value: 'OWN_ARRANGEMENT',       label: SERVICE_TYPE_LABELS.OWN_ARRANGEMENT,       color: 'gray'   as const, icon: Users },
  { value: 'SIC_TRANSFER',          label: SERVICE_TYPE_LABELS.SIC_TRANSFER,          color: 'green'  as const, icon: Bus },
  { value: 'PVT_TRANSFER_MEAL',     label: SERVICE_TYPE_LABELS.PVT_TRANSFER_MEAL,     color: 'orange' as const, icon: Utensils },
]

const SERVICE_STRIP: Record<string, { bg: string; iconBg: string; iconColor: string; icon: typeof Car }> = {
  PVT_TRANSFER:          { bg: 'bg-blue-400',   iconBg: 'bg-blue-100',   iconColor: 'text-blue-600',   icon: Car },
  PVT_TOUR:              { bg: 'bg-blue-400',   iconBg: 'bg-blue-100',   iconColor: 'text-blue-600',   icon: Car },
  PVT_TRANSFER_TICKET:   { bg: 'bg-purple-400', iconBg: 'bg-purple-100', iconColor: 'text-purple-600', icon: Ticket },
  PVT_TRANSFER_SPA:      { bg: 'bg-teal-400',   iconBg: 'bg-teal-100',   iconColor: 'text-teal-600',   icon: Sparkles },
  PVT_TRANSFER_SIC_TOUR: { bg: 'bg-teal-400',   iconBg: 'bg-teal-100',   iconColor: 'text-teal-600',   icon: Bus },
  PVT_TRANSFER_MEAL:     { bg: 'bg-orange-400', iconBg: 'bg-orange-100', iconColor: 'text-orange-600', icon: Utensils },
  SIC_TRANSFER:          { bg: 'bg-green-400',  iconBg: 'bg-green-100',  iconColor: 'text-green-600',  icon: Bus },
  SIC_TOUR:              { bg: 'bg-green-400',  iconBg: 'bg-green-100',  iconColor: 'text-green-600',  icon: Bus },
  MEAL_COUPON:           { bg: 'bg-orange-400', iconBg: 'bg-orange-100', iconColor: 'text-orange-600', icon: Utensils },
  FLIGHT:                { bg: 'bg-indigo-400', iconBg: 'bg-indigo-100', iconColor: 'text-indigo-600', icon: Plane },
  INTERNAL_TOUR:         { bg: 'bg-purple-400', iconBg: 'bg-purple-100', iconColor: 'text-purple-600', icon: Ticket },
  ACCOMMODATION:         { bg: 'bg-amber-400',  iconBg: 'bg-amber-100',  iconColor: 'text-amber-600',  icon: Hotel },
  OWN_ARRANGEMENT:       { bg: 'bg-slate-300',  iconBg: 'bg-slate-100',  iconColor: 'text-slate-500',  icon: Users },
}

/** A movement needs a driver unless it is a leisure day or hotel only. */
function needsDriver(item: { isLeisure: boolean; isHotelOnly: boolean }) {
  return !item.isLeisure && !item.isHotelOnly
}

/**
 * A movement counts as allocated once it has a driver, a transport vendor or a
 * tour vendor — any one of them covers it. Some movements carry both.
 */
function isMovementAllocated(a?: {
  driverName?: string | null; vendorId?: string | null
  tourVendorId?: string | null; tourVendorName?: string | null
} | null) {
  return !!(a?.driverName || a?.vendorId || a?.tourVendorId || a?.tourVendorName)
}

type NoDriverKind = 'leisure' | 'hotel' | 'none'

/** "Auto" tag on a leisure banner that Settings → Leisure Days set while editing. */
function LeisureAutoChip({ phrase }: { phrase?: string | null }) {
  if (!phrase) return null
  return (
    <span
      title={`Marked automatically because the movement reads "${phrase}" (Settings → Leisure Days). Click "Leisure Day" to undo.`}
      className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">
      <Sparkles className="w-2.5 h-2.5" />
      Auto · “{phrase}”
    </span>
  )
}

/**
 * A saved row that reads as a free day but is not marked (saved before the
 * auto-mark, or switched off by someone). Never changes anything by itself —
 * one click marks it, same as the "It's Leisure Day" button.
 */
function LeisureHint({ item, onMark }: { item: { toPoint: string; location: string; details: string; serviceType: string }; onMark: () => void }) {
  const m = matchLeisureDay(item, { broad: true })
  if (!m.leisure) return null
  return (
    <button
      type="button"
      onClick={onMark}
      title="This movement reads as a free / at-leisure day. Click to mark it a leisure day — no driver will be allocated."
      className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-100 transition-colors">
      <Palmtree className="w-3 h-3" />
      Looks like a leisure day{m.phrase ? ` (“${m.phrase}”)` : ''} — mark it
    </button>
  )
}

/**
 * The three "this movement needs no driver" toggles — Leisure Day, Hotel Only
 * and No Driver Needed (the ground team does not drive it: a tour vendor, the
 * hotel or a partner covers it). Any one marks the movement as requiring no
 * allocation, which is what completes the file on the Sri Lanka Driver
 * Allocation board; they are mutually exclusive, so the others are hidden while
 * one is on. No Driver Needed is stored as both flags — see driver-requirement.ts.
 */
function NoDriverButtons({
  item, onToggle,
}: {
  item: { isLeisure: boolean; isHotelOnly: boolean }
  onToggle: (kind: NoDriverKind) => void
}) {
  const noDriver = resolveNoDriverNeeded(item)
  return (
    <>
      {!item.isLeisure && !item.isHotelOnly || noDriver ? (
        <button
          type="button"
          onClick={() => onToggle('none')}
          title={noDriver
            ? 'The ground team does not drive this movement. Click to make it a normal movement that needs a driver.'
            : 'No driver needed from the ground team — a tour vendor, the hotel or a partner covers this movement. It is left out of the driver allocation count.'}
          className={`btn btn-sm flex items-center gap-1.5 ${
            noDriver
              ? 'bg-slate-600 text-white border border-slate-700 hover:bg-slate-700'
              : 'btn-secondary'
          }`}
        >
          <UserX className="w-3.5 h-3.5" />
          {NO_DRIVER_NEEDED_LABEL}
        </button>
      ) : null}
      {!item.isHotelOnly && (
        <button
          type="button"
          onClick={() => onToggle('leisure')}
          title={item.isLeisure
            ? 'This day is marked as a leisure day. Click to make it a normal movement that needs a driver.'
            : 'Mark this as a free / at-leisure day — no driver will be allocated.'}
          className={`btn btn-sm flex items-center gap-1.5 ${
            item.isLeisure
              ? 'bg-amber-500 text-white border border-amber-600 hover:bg-amber-600'
              : 'btn-secondary'
          }`}
        >
          <Palmtree className="w-3.5 h-3.5" />
          {item.isLeisure ? 'Leisure Day' : "It's Leisure Day"}
        </button>
      )}
      {!item.isLeisure && !noDriver && (
        <button
          type="button"
          onClick={() => onToggle('hotel')}
          title={item.isHotelOnly
            ? 'This movement is hotel only. Click to make it a normal movement that needs a driver.'
            : 'Mark this as hotel only — accommodation or the guest’s own transport, so no driver will be allocated.'}
          className={`btn btn-sm flex items-center gap-1.5 ${
            item.isHotelOnly
              ? 'bg-pink-500 text-white border border-pink-600 hover:bg-pink-600'
              : 'btn-secondary'
          }`}
        >
          <Hotel className="w-3.5 h-3.5" />
          Hotel Only
        </button>
      )}
    </>
  )
}

/**
 * The "×" that sits on an allocated driver / transport-vendor chip. Two-step on
 * purpose: the first click arms it (the chip turns red and asks), the second
 * removes. It disarms itself after a few seconds so a stray click is harmless.
 * The removal saves straight to the movement, so PDF / Word / Excel MC pick it
 * up at once — no Excel resync, no full "Save changes" needed.
 */
function RemoveDriverChip({ onRemove, busy }: { onRemove: () => void; busy: boolean }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])

  if (busy) {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-2 text-[11px] font-medium text-red-600">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Removing…
      </span>
    )
  }
  if (armed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 pl-2 pr-1 py-1 text-[11px] font-medium text-red-700">
        Remove driver?
        <button type="button" onClick={() => { setArmed(false); onRemove() }}
          className="rounded-md bg-red-600 px-2 py-1 text-white hover:bg-red-700">
          Remove
        </button>
        <button type="button" onClick={() => setArmed(false)}
          className="rounded-md px-2 py-1 text-red-600 hover:bg-red-100">
          Keep
        </button>
      </span>
    )
  }
  return (
    <button type="button" onClick={() => setArmed(true)}
      title="Remove this driver allocation (guide / tour vendor are kept)"
      aria-label="Remove driver allocation"
      className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:border-red-300 hover:bg-red-50 hover:text-red-600 transition-colors">
      <X className="w-3.5 h-3.5" />
    </button>
  )
}

interface AgendaItem {
  id?: string
  date: string
  location: string
  fromPoint: string
  toPoint: string
  details: string
  mealPlan: string
  meetingTime: string
  timeFrom: string
  timeTo: string
  serviceType: string
  /** Free day — no driver is allocated and the allocation controls are hidden. */
  isLeisure: boolean
  /**
   * Hotel only — accommodation, or the guest's own transport. Like a leisure day
   * it needs no driver, so the Sri Lanka Driver Allocation board counts the file
   * as allocated rather than pending. Mutually exclusive with `isLeisure`.
   */
  isHotelOnly: boolean
  /**
   * Client only. Set when Settings → Leisure Days auto-marked this row because
   * its text became a free day ("Day at leisure"); holds the words that did it.
   * Auto-marks undo themselves if the text stops reading as a free day.
   */
  leisureAuto?: string | null
  /** Client only. Someone clicked a no-driver button here — auto-mark stays off this row. */
  leisureLocked?: boolean
  /**
   * Vietnam SIC Transfer / Private Tour only — the products this movement is
   * made of, each paid separately in Accounts. Undefined when the chart was not
   * loaded with includes (so a save can never wipe ones it never showed).
   */
  includes?: AgendaInclude[]
  assignment?: {
    driverId?: string | null
    vendorId?: string | null
    vendorName?: string | null
    driverName?: string
    driverPhone?: string
    vehicleType?: string
    vehiclePlate?: string
    driverRate?: number | null
    rateCurrency?: string | null
    /** Tour guide — `guideId` set when picked from the directory, null when typed in. */
    guideId?: string | null
    guideName?: string | null
    guidePhone?: string | null
    /** Local tour vendor / supplier for this movement. */
    tourVendorId?: string | null
    tourVendorName?: string | null
    tourVendorPhone?: string | null
  } | null
}

/**
 * Guide / tour-vendor chips for a movement. Rendered next to the driver
 * allocation in both the edit and read views, so who is running the movement
 * reads as one line rather than being buried in the assign dialog.
 */
function PartnerChips({ assignment, vendorFromSheet = false }: { assignment: AgendaItem['assignment']; vendorFromSheet?: boolean }) {
  if (!assignment?.guideName && !assignment?.tourVendorName) return null

  const chips = [
    assignment.guideName && {
      key: 'guide',
      icon: <Sparkles className="w-3 h-3 text-indigo-500" />,
      label: PARTNER_CONFIG.guide.label,
      name: assignment.guideName,
      phone: assignment.guidePhone,
      className: 'bg-indigo-50 border-indigo-100 text-indigo-700',
    },
    assignment.tourVendorName && {
      key: 'tourVendor',
      icon: <Store className="w-3 h-3 text-teal-500" />,
      label: PARTNER_CONFIG.tourVendor.label,
      name: assignment.tourVendorName,
      phone: assignment.tourVendorPhone,
      className: 'bg-teal-50 border-teal-100 text-teal-700',
      fromSheet: vendorFromSheet,
    },
  ].filter(Boolean) as {
    key: string; icon: React.ReactNode; label: string
    name: string; phone?: string | null; className: string; fromSheet?: boolean
  }[]

  return (
    <>
      {chips.map(chip => (
        <div key={chip.key} className={`flex items-center gap-2 text-xs border rounded-lg px-3 py-2 w-fit ${chip.className}`}>
          {chip.icon}
          <span className="text-[10px] font-bold uppercase tracking-wide opacity-60">{chip.label}</span>
          <span className="font-medium text-slate-700">{chip.name}</span>
          {chip.phone && (
            <span className="text-slate-500 flex items-center gap-1">
              <Phone className="w-3 h-3" />{chip.phone}
            </span>
          )}
          {chip.fromSheet && (
            <span title="Filled from the VN desk's Excel checklist by VN Vendor Sync"
              className="rounded bg-emerald-100 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-emerald-700">Excel</span>
          )}
        </div>
      ))}
    </>
  )
}

interface PnlRateSuggestion {
  activity: string
  mmtRate: number
  category: string
}

interface Driver {
  id: string
  name: string
  phone: string
  email?: string | null
  licenseNo?: string | null
  photoUrl?: string | null
  isActive: boolean
  isBusyOnDate?: boolean
  busyBookings?: string[]
  vehicle: {
    plateNo: string
    type: string
    brand?: string | null
    model?: string | null
    capacity?: number | null
    description?: string | null
    photoInside?: string | null
    photoOutside?: string | null
    vendor?: { name: string } | null
  } | null
}

interface Vendor {
  id: string
  name: string
  phone: string | null
  country: string | null
}

interface BookingDetails {
  bookingRef: string
  agent: string
  agentBookingId?: string | null
  isNumber?: string | null
  cntlNumber?: string | null
  tourDestination?: string | null
  operationCountry?: string | null
  /** Hotel Only booking — no transport sold or needed. */
  hotelOnly?: boolean | null
  contactEmail?: string | null
  contactPhone?: string | null
  contactWhatsapp?: string | null
  paxAdults: number
  paxChildren: number
  paxInfants: number
  arrivalDate: string
  departureDate: string
  passengers: { id: string; name: string; type: string; age?: number | null; passport?: string | null; nationality?: string | null; contact?: string | null; isLead?: boolean; mealPreference?: string | null }[]
  flights: { id: string; flightNo: string; date: string; fromApt: string; depTime?: string | null; toApt: string; arrTime?: string | null; airline?: string | null }[]
  accommodations: { id: string; hotel: string; city: string; checkIn: string; checkOut: string; nights: number; roomType?: string | null; mealType?: string | null }[]
  emergencyContacts: { id: string; name: string; phone?: string | null; role?: string | null }[]
  itineraryItems: { id: string; dayNo: number; date: string; title: string; description?: string | null }[]
}

/** Mirrors AutoGenStatus in lib/agenda-auto-generate.ts (server-only module). */
type AutoGenStatus = {
  state: 'running' | 'done' | 'exists' | 'failed' | 'waiting'
  trigger: 'sweep' | 'page-open' | 'cron-http'
  attempts: number
  startedAt: string
  finishedAt?: string | null
  items?: number
  descriptions?: number
  error?: string | null
  nextAttemptAt?: string | null
}
type AutoGenInfo = {
  status: AutoGenStatus | null
  enabled: boolean
  chartItems: number
  createdAt: string
  scheduledAt: string | null
}

// What the generator does, in order, with roughly when each step starts (s).
// The timing is indicative — the card only shows where a typical run would be.
const BUILD_STEPS: { at: number; label: string }[] = [
  { at: 0,  label: 'Reading the itinerary, flights and hotels' },
  { at: 6,  label: 'Planning every movement, day by day' },
  { at: 24, label: 'Applying airport pickup rules and meeting times' },
  { at: 38, label: 'Matching descriptions from the confirmation' },
  { at: 52, label: 'Saving the movement chart' },
]

function AgendaBuildingCard({ startedAt, background }: { startedAt: string | null; background: boolean }) {
  const [mountedAt] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const since = startedAt ? Date.parse(startedAt) : mountedAt
  const elapsed = Math.max(0, Math.floor((now - (Number.isFinite(since) ? since : mountedAt)) / 1000))
  const current = BUILD_STEPS.reduce((acc, s, i) => (elapsed >= s.at ? i : acc), 0)
  const pct = Math.min(95, Math.round((elapsed / 65) * 100))

  return (
    <Card className="p-8">
      <div className="max-w-md mx-auto">
        <div className="flex items-center justify-center gap-2 mb-1">
          <Sparkles className="w-5 h-5 text-violet-500 animate-pulse" />
          <p className="text-slate-700 font-semibold">AI is building the movement chart…</p>
        </div>
        <p className="text-center text-slate-400 text-sm">
          {background
            ? 'Started automatically after this booking was created — you can leave this page, it keeps going.'
            : 'Applying airport transfer rules, meeting times and meal plans'}
        </p>

        <div className="mt-5 h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div className="h-full rounded-full bg-gradient-to-r from-violet-400 to-brand-500 transition-all duration-1000" style={{ width: `${pct}%` }} />
        </div>

        <ol className="mt-5 space-y-2">
          {BUILD_STEPS.map((step, i) => (
            <li key={step.label} className={`flex items-center gap-2.5 text-sm ${i < current ? 'text-slate-400' : i === current ? 'text-slate-800 font-medium' : 'text-slate-300'}`}>
              {i < current
                ? <CheckCircle2 className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                : i === current
                  ? <Loader2 className="w-4 h-4 text-brand-500 animate-spin flex-shrink-0" />
                  : <span className="w-4 h-4 rounded-full border-2 border-slate-200 flex-shrink-0" />}
              {step.label}
            </li>
          ))}
        </ol>

        <p className="mt-5 text-center text-xs text-slate-400 tabular-nums">
          {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${String(elapsed % 60).padStart(2, '0')}s`} elapsed · usually under a minute
        </p>
      </div>
    </Card>
  )
}

export default function AgendaPage() {
  const { ref } = useParams<{ ref: string }>()
  const router = useRouter()
  const { data: session } = useSession()
  const role = session?.user?.role as UserRole

  const [items,          setItems]          = useState<AgendaItem[]>([])
  // Settings → Leisure Days. ON (the default): a row whose text becomes a free
  // day ("Day at leisure at the Hotel!") is marked a leisure day as you type.
  const [leisureAutoOn,  setLeisureAutoOn]  = useState(true)
  const [booking,        setBooking]        = useState<BookingDetails | null>(null)
  // Vietnam includes: whether the server delivered them (tables present), and
  // any a rebuilt chart could not re-attach to a movement.
  const [includesReady,   setIncludesReady]   = useState(false)
  const [unplacedIncludes, setUnplacedIncludes] = useState<(AgendaInclude & { itemDate: string; itemActivity: string | null })[]>([])
  const [discardIncludeIds, setDiscardIncludeIds] = useState<Set<string>>(new Set())
  const [drivers,        setDrivers]        = useState<Driver[]>([])
  const [vendors,        setVendors]        = useState<Vendor[]>([])
  const [loading,        setLoading]        = useState(true)
  const [saving,         setSaving]         = useState(false)
  // Saved charts open as a calm, read-only document. Editors explicitly opt in
  // so a casual click cannot change the movement chart accidentally.
  const [editMode,       setEditMode]       = useState(false)
  // Agenda Confirmed seal (components/agenda/agenda-seal-card.tsx): a chart TE
  // confirmed is read-only here until it is slid back open.
  const [agendaSealed,   setAgendaSealed]   = useState(false)
  const [agendaLoads,    setAgendaLoads]    = useState(0)
  const sealCardRef = useRef<HTMLDivElement>(null)
  const [manualGenerating, setGenerating]   = useState(false)
  // Background auto-generate (lib/agenda-auto-generate.ts): the sweep builds a
  // new booking's chart ~1 min after creation; this tracks that run on screen.
  const [autoGen,        setAutoGen]        = useState<AutoGenStatus | null>(null)
  const [autoGenBusy,    setAutoGenBusy]    = useState(false)
  const autoGenPosting = useRef(false)
  // Any chart build in progress — a manual AI Generate or the background one.
  const generating = manualGenerating || autoGenBusy
  const [showUpload,     setShowUpload]     = useState(false)
  const [assigningIdx,   setAssigningIdx]   = useState<number | null>(null)
  const [assignMode,     setAssignMode]     = useState<'driver' | 'vendor'>('driver')
  const [driverSearch,   setDriverSearch]   = useState('')
  const [loadingDrivers, setLoadingDrivers] = useState(false)
  const [photoLightbox,  setPhotoLightbox]  = useState<{ url: string; label: string } | null>(null)
  const [selectedVendorId, setSelectedVendorId] = useState('')
  const [vendorDriverForm, setVendorDriverForm] = useState({ driverName: '', driverPhone: '', vehicleType: '', vehiclePlate: '' })
  const [vendorDrivers, setVendorDrivers]         = useState<Driver[]>([])
  const [loadingVendorDrivers, setLoadingVendorDrivers] = useState(false)
  const [expandedSection, setExpandedSection] = useState<string | null>('passengers')
  // Per-item expandable details (read mode)
  const [expandedDetails, setExpandedDetails] = useState<Set<number>>(new Set())
  // Per-item AI describe loading
  const [describingIdx,  setDescribingIdx]  = useState<number | null>(null)
  // Per-item AppleSystem source-description refresh loading
  const [sourceDescribingIdx, setSourceDescribingIdx] = useState<number | null>(null)
  // "Confirmation Descriptions" — every movement's AppleSystem description at once
  const [confDescOpen, setConfDescOpen] = useState(false)
  // Drag-to-reorder state
  const [dragIndex,      setDragIndex]      = useState<number | null>(null)
  const [dragOverIndex,  setDragOverIndex]  = useState<number | null>(null)
  // Movement WhatsApp — which row's dialog is open, and the per-row send badges
  const [waItemIdx,      setWaItemIdx]      = useState<number | null>(null)
  const [waEnabled,      setWaEnabled]      = useState(false)
  const [waSummary,      setWaSummary]      = useState<Record<string, MovementSendSummary>>({})
  // Driver / vendor view modal
  const [driverModalTarget, setDriverModalTarget] = useState<AgendaItem['assignment'] | null>(null)

  // Agenda send modal
  const [sendModal,       setSendModal]      = useState(false)
  const [sendMode,        setSendMode]       = useState<'whatsapp' | 'email'>('whatsapp')
  // Attachment format — PDF is the default; Word ships the same .docx as "Download Word".
  const [sendFormat,      setSendFormat]     = useState<'pdf' | 'word'>('pdf')
  const [sendDrivers,     setSendDrivers]    = useState(true)
  const [sendTo,          setSendTo]         = useState('')
  // Email CC chips — Settings → Agenda Email defaults + the file handler, editable.
  const [sendCc,          setSendCc]         = useState<string[]>([])
  const [ccDefaults,      setCcDefaults]     = useState<AgendaEmailDefaults | null>(null)
  const [ccLoading,       setCcLoading]      = useState(false)
  const [sendMessage,     setSendMessage]    = useState('')
  const [sendSubject,     setSendSubject]    = useState('')
  const [sending,         setSending]        = useState(false)
  const [showPdfMenu,     setShowPdfMenu]    = useState(false)
  const [downloadingWord, setDownloadingWord] = useState(false)
  const [editPassengersModal, setEditPassengersModal] = useState(false)
  const [editingPaxAdults, setEditingPaxAdults] = useState('')
  const [editingPaxChildren, setEditingPaxChildren] = useState('')
  const [editingPaxInfants, setEditingPaxInfants] = useState('')
  const [savingPassengers, setSavingPassengers] = useState(false)
  // Rate input for driver assignment
  const [rateInput,         setRateInput]        = useState('')
  const [rateCurrencyInput, setRateCurrencyInput] = useState('USD')
  const [pnlRates,          setPnlRates]         = useState<PnlRateSuggestion[]>([])
  const [vendorSearch,      setVendorSearch]      = useState('')
  // Which partner kinds this booking's country operates with (Settings-driven).
  const [partnerCountries,  setPartnerCountries]  = useState<Record<PartnerKind, string[]>>({ guide: [], tourVendor: [] })
  const [guideSel,          setGuideSel]          = useState<PartnerSelection>(EMPTY_SELECTION)
  const [tourVendorSel,     setTourVendorSel]     = useState<PartnerSelection>(EMPTY_SELECTION)

  // Airport pickup / arrivals timings from Settings — shipped defaults until loaded.
  const [pickupRules,       setPickupRules]       = useState<FlightPickupRules>(DEFAULT_FLIGHT_PICKUP_RULES)
  // VN SIC tour pickup windows from Settings — the "SIC times" ON/OFF switch.
  const [sicTimings,        setSicTimings]        = useState<SicTimingSettings>(DEFAULT_SIC_TIMING_SETTINGS)
  // This booking's hotel stays marked "No SIC pickup" (QA #24): SIC Tour / SIC
  // Transfer not offered on their agenda lines. Hovered stay card → its lines light up.
  const noSicStays = useNoSicStays(ref)
  const [noSicHoverKey,     setNoSicHoverKey]     = useState<string | null>(null)
  // Rows whose meeting time the late-flight auto-fill wrote (rowKey → time), for the row badge.
  const [autoFlightRows,    setAutoFlightRows]    = useState<Map<string, string>>(() => new Map())

  const fileInputRef  = useRef<HTMLInputElement>(null)
  const autoGenFired  = useRef(false)
  const pdfMenuRef    = useRef<HTMLDivElement>(null)

  // Close PDF dropdown on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (pdfMenuRef.current && !pdfMenuRef.current.contains(e.target as Node)) {
        setShowPdfMenu(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const canEdit   = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
  const isEditing  = canEdit && !agendaSealed && (editMode || items.length === 0 || items.some(item => !item.id))
  // Settings is admin-only, so only they get the link from a flight chip to its timings.
  const isAdmin   = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
  const canAssign = ['GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)

  // ── Agenda check with mail ── split view: the chart stays on the left (fully
  // editable), the booking's ERP mail thread docks on the right. Opened by the
  // toolbar button or ?mail=1 in the URL.
  const [mailSplit, setMailSplit] = useState(false)
  const [mailWide, setMailWide] = useState(false)
  const [mailTop, setMailTop] = useState(72)
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('mail') === '1') setMailSplit(true)
    setMailWide(localStorage.getItem('agendaMailWide') === '1')
  }, [])
  useEffect(() => {
    if (!mailSplit) return
    // The panel starts under the page's sticky header, whatever its height.
    const measure = () => {
      const h = document.querySelector('main header') as HTMLElement | null
      setMailTop(Math.max(0, Math.round(h?.getBoundingClientRect().bottom ?? 72)))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [mailSplit])
  const toggleMailSplit = () => {
    setMailSplit(open => {
      const next = !open
      const url = new URL(window.location.href)
      if (next) url.searchParams.set('mail', '1'); else url.searchParams.delete('mail')
      window.history.replaceState(null, '', url.toString())
      return next
    })
  }
  // The rows as they are on screen, unsaved edits included — the check follows the desk.
  const mailLiveDays = useMemo<MailAgendaDay[]>(() => items.map(i => ({
    date: i.date, serviceType: i.serviceType, location: i.location ?? '', fromPoint: i.fromPoint ?? '',
    toPoint: i.toPoint ?? '', details: i.details ?? '', isLeisure: !!i.isLeisure,
  })), [items])
  const jumpToAgendaDate = useCallback((date: string) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(`[data-agenda-date="${date}"]`))
    if (!nodes.length) { toast.info('No agenda row on this day yet — add one in Edit agenda'); return }
    nodes[0].scrollIntoView({ behavior: 'smooth', block: 'center' })
    nodes.forEach(n => {
      n.classList.add('ring-4', 'ring-indigo-300', 'rounded-xl', 'transition-shadow')
      setTimeout(() => n.classList.remove('ring-4', 'ring-indigo-300'), 1800)
    })
  }, [])

  // VN Services — transport, restaurant, hotel, day cruise and tickets booked
  // per movement (Vietnam only). Saved straight away through their own API, like
  // a driver assignment; a chart Save carries them to the recreated rows.
  const isVnBooking = Boolean(booking && (booking.operationCountry === 'VIETNAM' || (!booking.operationCountry && /^VN/i.test(ref))))
  const vnServices  = useVnServices(ref, isVnBooking, items.map(i => i.id))
  const [svcTarget, setSvcTarget] = useState<EditorTarget | null>(null)
  const [requestPanel, setRequestPanel] = useState<PanelTarget | null>(null)
  /** "Several days" — one kind of service from one supplier on many movements, one email. */
  const [bulkTarget, setBulkTarget] = useState<BulkTarget | null>(null)
  /** Board / editor → the right-side request panel, composing to that supplier. */
  const openSupplierRequest = (t: SendTarget) => {
    setSvcTarget(null)
    setRequestPanel({ providerName: t.providerName, preselect: t.preselect })
  }
  /** Email one service's supplier — the request panel on that supplier. */
  const emailVnSupplier = (s: VnService) => {
    const name = s.providerName?.trim()
    const m = items.find(x => x.id && x.id === s.agendaItemId)
    setSvcTarget(null)
    setRequestPanel({
      movement: m?.id ? { id: m.id, date: String(m.date).slice(0, 10), activity: m.toPoint || m.location || '' } : null,
      providerName: name || null,
      preselect: [s.id],
    })
  }
  const vnBookingCtx = useMemo<VnBookingContext>(() => {
    const pax  = booking?.passengers ?? []
    const lead = pax.find(p => p.isLead) ?? pax[0]
    return {
      bookingRef:  ref,
      leadName:    lead?.name ?? null,
      agent:       booking?.agent ?? null,
      paxAdults:   booking?.paxAdults ?? null,
      paxChildren: booking?.paxChildren ?? null,
      childAges:   pax.filter(p => /child/i.test(p.type) && p.age != null).map(p => `${p.age} yrs`).join(', ') || null,
      accommodations: booking?.accommodations ?? [],
      flights:     booking?.flights ?? [],
    }
  }, [booking, ref])
  const openVnService = (s: VnService) => {
    const m = items.find(x => x.id && x.id === s.agendaItemId)
    setSvcTarget({ type: 'edit', service: s, movement: m ?? null })
  }
  // VN Suppliers board → "Request" / "Open request" lands here with ?vnRequest=<serviceId>:
  // open the request panel on that part once the services have loaded (once).
  const vnDeepLinked = useRef(false)
  useEffect(() => {
    if (vnDeepLinked.current || !vnServices.all.length || typeof window === 'undefined') return
    const id = new URLSearchParams(window.location.search).get('vnRequest')
    if (!id) { vnDeepLinked.current = true; return }
    const s = vnServices.all.find(x => x.id === id)
    if (!s) return
    vnDeepLinked.current = true
    if (s.status === 'PLANNED' && s.providerName) { emailVnSupplier(s); return }
    const m = items.find(x => x.id && x.id === s.agendaItemId)
    setRequestPanel({ movement: m?.id ? { id: m.id, date: String(m.date).slice(0, 10), activity: m.toPoint || m.location || '' } : null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vnServices.all])

  // Rules this page applies itself. Re-read after the Agenda settings gear saves.
  const loadAgendaRules = useCallback(() => {
    fetch('/api/settings/flight-pickup')
      .then(r => r.json())
      .then(json => { if (json.success && json.data) setPickupRules(json.data) })
      .catch(() => {})
    fetch('/api/settings/sic-timing')
      .then(r => r.json())
      .then(json => { if (json.success && json.data) setSicTimings(json.data) })
      .catch(() => {})
    fetch('/api/settings/leisure-auto')
      .then(r => r.json())
      .then(j => { if (j?.success && typeof j.data?.enabled === 'boolean') setLeisureAutoOn(j.data.enabled) })
      .catch(() => { /* keep the default */ })
  }, [])
  useEffect(() => { loadAgendaRules() }, [loadAgendaRules])

  /**
   * "SIC times" switch — Settings → VN SIC Pickup Times on this chart's SIC rows.
   * New charts are built with them ON (lib/agenda-ai-generate.ts). Green = every
   * SIC row holds its condition's times; dull = not. A click flips it as a draft
   * change: the operator sees the times and presses Save.
   */
  const sicState = useMemo(() => sicTimingState(items, sicTimings, isSicType), [items, sicTimings])
  // What each SIC row held before the switch turned it ON this session, so OFF
  // puts those back (a chart built ON clears the times instead).
  const sicBefore = useRef<Map<string, SicBefore>>(new Map())
  const sicRowKey = (it: AgendaItem) => [String(it.date).slice(0, 10), it.fromPoint, it.toPoint, it.serviceType].join('|')

  function toggleSicTimes() {
    if (!sicTimings.enabled) {
      toast.info('VN SIC Pickup Times are switched off in Settings')
      return
    }
    if (sicState === 'none') {
      toast.info('No SIC tour on this chart fits a VN SIC Pickup Times condition')
      return
    }
    if (!isEditing) setEditMode(true)
    if (sicState === 'on') {
      const res = removeSicTimings(items, sicTimings, {
        isSic: isSicType,
        blank: '',
        restore: it => sicBefore.current.get(sicRowKey(it)),
      })
      setItems(res.items)
      if (res.removed) setExpandedDetails(new Set())
      sicBefore.current.clear()
      toast.success(
        `SIC times OFF — ${res.cleared} movement${res.cleared === 1 ? '' : 's'} back to ${res.cleared ? 'their own times' : 'as they were'}${res.removed ? `, ${res.removed} added row${res.removed === 1 ? '' : 's'} taken out` : ''} — review and Save`,
      )
      return
    }
    const res = applySicTimings(items, sicTimings, {
      mode: 'existing',
      isSic: isSicType,
      blank: '',
      makeExtra: (parent, extra, toPoint) => ({
        date: parent.date, location: parent.location, fromPoint: extra.fromPoint, toPoint,
        details: extra.details, mealPlan: '', meetingTime: extra.time, timeFrom: '', timeTo: '',
        serviceType: parent.serviceType, isLeisure: false, isHotelOnly: false,
      }),
    })
    // Date / From / To / type are not changed by the rules, so the key still finds the row after.
    for (const c of res.changes) sicBefore.current.set(sicRowKey(items[c.index]), c.before)
    setItems(res.items)
    // Added rows shift the indices, so close the open detail editors rather than point them at the wrong rows.
    if (res.added) setExpandedDetails(new Set())
    const names = Array.from(new Set(res.changes.map(c => c.ruleName)))
    toast.success(
      `SIC times ON — set on ${res.changes.length} movement${res.changes.length === 1 ? '' : 's'}${res.added ? ` + ${res.added} row${res.added === 1 ? '' : 's'} added` : ''} — review and Save`,
      { description: names.slice(0, 6).join(' · ') + (names.length > 6 ? ' …' : '') },
    )
  }

  // Guides / tour vendors are only used in some countries, so the controls
  // appear on a movement only when this booking's country is switched on.
  useEffect(() => {
    fetch('/api/public/partner-settings')
      .then(r => r.json())
      .then(json => { if (json.success) setPartnerCountries(json.data) })
      .catch(() => { /* leave both off — the chart works exactly as before */ })
  }, [])

  const partnerCountry     = booking?.operationCountry ?? null
  const guidesEnabled      = isPartnerEnabledForCountry(partnerCountries.guide, partnerCountry)
  const tourVendorsEnabled = isPartnerEnabledForCountry(partnerCountries.tourVendor, partnerCountry)

  /**
   * Route / activity suggestions for this booking's country. Curated seed list
   * first, then whatever the desk has actually used on past agendas (fetched
   * below). Every field stays free text — a tour that is not on the list is
   * simply typed in and saved as typed.
   */
  const [routeOptions, setRouteOptions] = useState<{ location: string[]; fromPoint: string[]; toPoint: string[] }>({
    location: [], fromPoint: [], toPoint: [],
  })
  /** Service types the desk has typed in on past agendas (any country). */
  const [savedCustomServiceTypes, setSavedCustomServiceTypes] = useState<string[]>([])
  /** Types made in Agenda settings, and the names renamed or removed there. */
  const [addedServiceTypes, setAddedServiceTypes] = useState<TypeLook[]>([])
  const [retiredServiceTypes, setRetiredServiceTypes] = useState<string[]>([])
  const [suggestionsVersion, setSuggestionsVersion] = useState(0)
  /** Meal plans used on past agendas (any country), as full names. */
  const [savedMealPlans, setSavedMealPlans] = useState<string[]>([])

  /**
   * Service Type dropdown: the built-in list, then the types made in Agenda
   * settings, then custom types saved on past agendas, then ones typed on this chart but not saved yet — so a new type
   * typed on one movement can be picked on the next straight away.
   */
  const addedTypeByKey = new Map(addedServiceTypes.map(t => [typeKey(t.name), t]))
  const retiredTypeKeys = new Set(retiredServiceTypes.map(typeKey))
  const serviceTypeOptions = Array.from(new Set([
    ...SERVICE_TYPES.map(s => s.label),
    ...addedServiceTypes.map(t => t.name),
    // A near-miss of a built-in label ("…another vendo") is that type, not a
    // second option (QA 18 Dec 2026).
    ...savedCustomServiceTypes.filter(v => !matchBuiltInServiceType(v)),
    ...items.map(x => (x.serviceType ?? '').trim()).filter(v => v && !isBuiltInServiceType(v) && !matchBuiltInServiceType(v)
      && !addedTypeByKey.has(typeKey(v)) && !retiredTypeKeys.has(typeKey(v))),
  ]))
  /** Labels left out of the dropdown on a movement at a hotel with no SIC pickup. */
  const sicPickupLabels = new Set<string>(SIC_PICKUP_TYPES.map(t => SERVICE_TYPE_LABELS[t]))

  /**
   * SIC lines at a stay marked "No SIC pickup" → the private alternative, in the
   * draft only (SIC Tour → Private Transfer + SIC Tour, SIC Transfer → Private
   * Transfer). `onlyIndex` switches one line; otherwise every line at the stay.
   */
  function switchNoSicLines(stayKey: string | null, onlyIndex?: number) {
    if (agendaSealed) { toast.info('Agenda is confirmed — unlock it to change service types'); return }
    if (!booking) return
    let n = 0
    const next = items.map((it, j) => {
      if (onlyIndex !== undefined && j !== onlyIndex) return it
      const swap = noSicSwapFor(it.serviceType)
      if (!swap) return it
      if (stayKey && !staysForRow(it, booking.accommodations).some(s => stayKeyOf(s) === stayKey)) return it
      n++
      return { ...it, serviceType: swap }
    })
    if (!n) { toast.info('No SIC line to switch'); return }
    if (!isEditing) setEditMode(true)
    setItems(next)
    toast.success(`${n} line${n === 1 ? '' : 's'} switched to private — review and Save`)
  }

  /**
   * Meal Plan dropdown, same idea: the built-in list, then meal plans typed on
   * past agendas, then ones typed on this chart — a new one is offered at once.
   */
  const builtInMealPlans = new Set(MEAL_PLAN_OPTIONS.map(o => o.value.toLowerCase()))
  const extraMealPlans = mergeSuggestions(
    savedMealPlans,
    items.map(x => (x.mealPlan ?? '').trim()),
  ).filter(v => !builtInMealPlans.has(v.toLowerCase()))
  const isNewMealPlan = (v: string) => !!v.trim()
    && !builtInMealPlans.has(v.trim().toLowerCase())
    && !savedMealPlans.some(m => m.toLowerCase() === v.trim().toLowerCase())

  useEffect(() => {
    const country = booking?.operationCountry
    if (!country) return
    // Seed immediately so the dropdowns work before the history call lands.
    setRouteOptions({
      location:  seedSuggestions('location',  country),
      fromPoint: seedSuggestions('fromPoint', country),
      toPoint:   seedSuggestions('toPoint',   country),
    })
    let live = true
    fetch(`/api/agenda/suggestions?country=${encodeURIComponent(country)}`)
      .then(r => r.json())
      .then(json => {
        if (!live || !json.success) return
        setSavedCustomServiceTypes(Array.isArray(json.data.serviceTypes) ? json.data.serviceTypes : [])
        setAddedServiceTypes(Array.isArray(json.data.addedServiceTypes) ? json.data.addedServiceTypes : [])
        setRetiredServiceTypes(Array.isArray(json.data.retiredServiceTypes) ? json.data.retiredServiceTypes : [])
        setSavedMealPlans(Array.isArray(json.data.mealPlans) ? json.data.mealPlans : [])
        setRouteOptions(o => ({
          location:  mergeSuggestions(json.data.location,  o.location),
          fromPoint: mergeSuggestions(json.data.fromPoint, o.fromPoint),
          toPoint:   mergeSuggestions(json.data.toPoint,   o.toPoint),
        }))
      })
      .catch(() => { /* keep the seed list — suggestions are a convenience */ })
    return () => { live = false }
  }, [booking?.operationCountry, suggestionsVersion])

  async function loadCcDefaults() {
    setCcLoading(true)
    try {
      const j = await fetch(`/api/bookings/${encodeURIComponent(ref)}/agenda/email-defaults`).then(r => r.json())
      if (j?.success) {
        const d = j.data as AgendaEmailDefaults
        setCcDefaults(d)
        setSendCc(d.cc)
      }
    } catch { /* CC defaults are a convenience — the desk can still type them */ }
    finally { setCcLoading(false) }
  }

  async function sendAgenda() {
    // WhatsApp numbers must be digits-only (no "+" / spaces); e-mail keeps its raw value.
    const recipient = sendMode === 'whatsapp' ? normalizeWhatsApp(sendTo) : sendTo.trim()
    if (!recipient) { toast.error(sendMode === 'whatsapp' ? 'Enter a WhatsApp number' : 'Enter an email address'); return }
    if (sendMode === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) { toast.error('Enter a valid email address'); return }
    if (sendMode === 'whatsapp' && recipient.startsWith('0')) {
      toast.error('WhatsApp number needs the country code instead of the leading 0 (e.g. 60… Malaysia, 65… Singapore).')
      return
    }

    const subject = sendMode === 'email'
      ? (sendSubject.trim() || `Tour Confirmation — ${ref}`)   // auto subject fallback
      : undefined

    setSending(true)
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode:        sendMode,
          format:      sendFormat,
          showDrivers: sendDrivers,
          to:          recipient,
          ...(sendMode === 'email' ? { cc: sendCc } : {}),
          message:     sendMessage || undefined,
          subject,
        }),
      })

      // The server may return an empty/non-JSON body on a hard failure (timeout, crash) —
      // read the text first and only then attempt to parse, so we surface a real message.
      const raw = await res.text()
      let json: { success?: boolean; error?: string; data?: { includesWarning?: string | null; via?: string } } = {}
      if (raw) { try { json = JSON.parse(raw) } catch { /* non-JSON body */ } }

      if (!res.ok || !json.success) {
        throw new Error(json.error || `Send failed (${res.status} ${res.statusText})`)
      }
      if (json.data?.via === 'template-word-link') {
        toast.success('Sent via WhatsApp: PDF movement chart + Word download link', {
          description: 'The guest has not messaged in the last 24 hours, so WhatsApp cannot carry the .docx itself.',
        })
      } else {
        toast.success(`Agenda ${sendFormat === 'word' ? 'Word file' : 'PDF'} sent via ${sendMode === 'whatsapp' ? 'WhatsApp' : 'Email'}!`)
      }
      setSendModal(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally { setSending(false) }
  }

  async function downloadWord() {
    setDownloadingWord(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/agenda/word`)
      if (!res.ok) {
        let detail = ''
        try { const j = await res.json(); detail = j?.error || j?.message || '' } catch { /* non-JSON body */ }
        throw new Error(detail ? `Failed to generate Word file: ${detail}` : `Failed to generate Word file (${res.status})`)
      }
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `${ref}.docx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Download failed')
    } finally { setDownloadingWord(false) }
  }

  // When the chart on screen was read — sent with a save so the server can say
  // when the Excel auto-update changed the chart in the meantime.
  const loadedAgendaAt = useRef<string | null>(null)

  const loadAgenda = useCallback(async () => {
    try {
      const [agendaRes, bookingRes] = await Promise.all([
        fetch(`/api/bookings/${ref}/agenda`),
        fetch(`/api/bookings/${ref}`),
      ])
      const [agendaJson, bookingJson] = await Promise.all([agendaRes.json(), bookingRes.json()])

      if (agendaJson.success && agendaJson.data) {
        loadedAgendaAt.current = typeof agendaJson.data.updatedAt === 'string' ? agendaJson.data.updatedAt : null
        setAgendaLoads(n => n + 1)
        setItems((agendaJson.data.items ?? []).map((raw: unknown) => {
          const i = raw as Partial<{
            id: string; date: string; location: string; fromPoint: string
            toPoint: string; details: string; mealPlan: string
            meetingTime: string; timeFrom: string; timeTo: string
            serviceType: string; isLeisure: boolean | null; isHotelOnly: boolean | null
            assignment: AgendaItem['assignment']
            includes: AgendaInclude[]
          }>
          const serviceType = i.serviceType ?? 'PVT_TRANSFER'
          return {
            id: i.id, date: i.date?.slice(0, 10) ?? '', location: i.location ?? '',
            fromPoint: i.fromPoint ?? '', toPoint: i.toPoint ?? '',
            details: i.details ?? '', mealPlan: normalizeMealPlan(i.mealPlan),
            meetingTime: i.meetingTime ?? '', timeFrom: i.timeFrom ?? '',
            timeTo: i.timeTo ?? '', serviceType,
            // Agendas saved before the isLeisure column existed come back null —
            // fall back to text detection so they still read as leisure days.
            isLeisure: resolveIsLeisure({
              isLeisure: i.isLeisure, serviceType,
              location: i.location, toPoint: i.toPoint, details: i.details,
            }),
            isHotelOnly: resolveIsHotelOnly({ isHotelOnly: i.isHotelOnly }),
            assignment: i.assignment,
            includes: Array.isArray(i.includes) ? i.includes : undefined,
          }
        }))
        setIncludesReady(agendaJson.data.includesInstalled === true)
        setUnplacedIncludes(Array.isArray(agendaJson.data.unplacedIncludes) ? agendaJson.data.unplacedIncludes : [])
        setDiscardIncludeIds(new Set())
      }
      if (bookingJson.success && bookingJson.data) setBooking(bookingJson.data)
    } finally {
      setLoading(false)
    }
  }, [ref])

  // ── Passenger meal needs ───────────────────────────────────────────────────
  // Meal chips (passenger.mealPreference) and Special Notes ("Only veg") are
  // edited on the booking page. Read both, and re-read them whenever this tab
  // comes back into focus, so a change made on the booking page shows here
  // without a manual reload. Read-only, and only the light passengers route.
  const [passengerNotes, setPassengerNotes] = useState<Record<string, { note: string; updatedByName: string | null; updatedAt: string }>>({})
  const lastPaxRefresh = useRef(0)
  // Hotels and meal plans as last seen ("id=hotel=mealType|…"). A change made on the
  // booking page is carried onto the movements server-side, so when it moves
  // the chart is re-read too — unless the desk is mid-edit here.
  const hotelMealSig = useRef<string | null>(null)
  const editModeRef = useRef(false)
  editModeRef.current = editMode
  const refreshPassengers = useCallback(async () => {
    lastPaxRefresh.current = Date.now()
    try {
      const res  = await fetch(`/api/bookings/${ref}/passengers`)
      const json = await res.json()
      if (!json.success || !json.data) return
      setPassengerNotes(json.data.notes ?? {})
      if (Array.isArray(json.data.passengers)) {
        setBooking(b => b ? { ...b, passengers: json.data.passengers } : b)
      }
      if (Array.isArray(json.data.accommodations)) {
        const accs = json.data.accommodations as BookingDetails['accommodations']
        setBooking(b => b ? { ...b, accommodations: accs } : b)
        const sig = accs.map(a => `${a.id}=${a.hotel}=${a.mealType ?? ''}`).join('|')
        const changed = hotelMealSig.current !== null && hotelMealSig.current !== sig
        hotelMealSig.current = sig
        if (changed && !editModeRef.current) void loadAgenda()
      }
    } catch { /* non-fatal — the chart works without it */ }
  }, [ref, loadAgenda])

  useEffect(() => {
    void refreshPassengers()
    const onFocus = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastPaxRefresh.current < 10_000) return
      void refreshPassengers()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refreshPassengers])

  /** Each passenger's meal chips, Special Note, and whether the note is about food. */
  const paxMeals = (booking?.passengers ?? []).map(p => {
    const note = passengerNotes[passengerNameKey(p.name)]?.note ?? null
    return { id: p.id, name: p.name, prefs: mealPreferenceList(p.mealPreference), note, dietNote: isDietaryNote(note) ? note : null }
  })
  const paxWithDiet = paxMeals.filter(g => g.prefs.length > 0 || g.dietNote)
  /** "Vegetarian ×2 · Only veg" — shown on meal movements so nobody plans a meal blind. */
  const dietTally = (() => {
    const counts = new Map<string, number>()
    for (const g of paxWithDiet) for (const label of [...g.prefs, ...(g.dietNote ? [g.dietNote] : [])]) {
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    return Array.from(counts, ([label, n]) => (n > 1 ? `${label} ×${n}` : label))
  })()
  const dietBadgeText = dietTally.slice(0, 2).join(' · ') + (dietTally.length > 2 ? ` +${dietTally.length - 2}` : '')
  const dietTooltip = paxWithDiet
    .map(g => `${g.name}: ${[...g.prefs, ...(g.dietNote ? [g.dietNote] : [])].join(', ')}`)
    .join('\n')

  // What the Aahaas order sold for each movement (vehicle and seats, package,
  // hours, remark). Read on its own: a slow store never holds the chart, and
  // nothing here is saved with it.
  const [soldLines, setSoldLines] = useState<SoldLine[]>([])
  useEffect(() => {
    setSoldLines([])
    const ctl = new AbortController()
    fetch(`/api/bookings/${encodeURIComponent(ref)}/sold-lines`, { signal: ctl.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (Array.isArray(j?.data?.lines)) setSoldLines(j.data.lines) })
      .catch(() => { /* the chart works without it */ })
    return () => ctl.abort()
  }, [ref])
  const soldByRow = useMemo(() => (soldLines.length ? matchSoldLines(items, soldLines) : []), [items, soldLines])

  // VN Vendor Sync wrote (or undid) a tour vendor on the server: carry it into
  // the chart's own state, so it shows at once and the next Save keeps it.
  // Only the three tour-vendor fields are touched, and only on movements that
  // already have an id; everything else on the movement stays as edited.
  const [sheetVendorIds, setSheetVendorIds] = useState<Set<string>>(new Set())
  const applyVendorSync = useCallback((updates: VendorSyncUpdate[]) => {
    const byId = new Map(updates.map(u => [u.agendaItemId, u]))
    setSheetVendorIds(new Set(updates.filter(u => u.fromSheet).map(u => u.agendaItemId)))
    setItems(is => is.map(x => {
      const u = x.id ? byId.get(x.id) : undefined
      if (!u) return x
      const a = x.assignment ?? {}
      if ((a.tourVendorName ?? null) === u.tourVendorName && (a.tourVendorId ?? null) === u.tourVendorId
        && (a.tourVendorPhone ?? null) === u.tourVendorPhone) return x
      return { ...x, assignment: { ...a, tourVendorId: u.tourVendorId, tourVendorName: u.tourVendorName, tourVendorPhone: u.tourVendorPhone } }
    }))
  }, [])

  const loadWaSummary = useCallback(async () => {
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda/whatsapp-sent`)
      const json = await res.json()
      if (json.success) {
        setWaEnabled(json.data.enabled === true)
        setWaSummary(json.data.summary ?? {})
      }
    } catch { /* badges are a convenience — the chart works without them */ }
  }, [ref])

  useEffect(() => { void loadWaSummary() }, [loadWaSummary])

  // Restrict driver/vendor lists to the booking's operation country.
  // Drivers/vendors without a specific country are shown for every country's bookings.
  function bookingCountry() {
    return booking?.operationCountry || ''
  }

  async function loadVendors() {
    try {
      const c    = bookingCountry()
      const res  = await fetch(`/api/ground/vendors${c ? `?country=${encodeURIComponent(c)}` : ''}`)
      const json = await res.json()
      if (json.success) setVendors(json.data)
    } catch { /* non-critical */ }
  }

  async function loadVendorDrivers(vendorId: string) {
    if (!vendorId) { setVendorDrivers([]); return }
    setLoadingVendorDrivers(true)
    try {
      const res  = await fetch(`/api/ground/drivers?vendorId=${vendorId}`)
      const json = await res.json()
      if (json.success) setVendorDrivers(json.data)
    } catch { /* non-critical */ }
    finally { setLoadingVendorDrivers(false) }
  }

  async function loadDriversForDate(date: string) {
    setLoadingDrivers(true)
    try {
      const params = new URLSearchParams()
      if (date) { params.set('date', date); params.set('excludeRef', ref) }
      const c = bookingCountry()
      if (c) params.set('country', c)
      const qs   = params.toString()
      const url  = qs ? `/api/ground/drivers?${qs}` : '/api/ground/drivers'
      const res  = await fetch(url)
      const json = await res.json()
      if (json.success) setDrivers(json.data)
    } finally {
      setLoadingDrivers(false)
    }
  }

  useEffect(() => { loadAgenda() }, [loadAgenda])

  // OPS_AI "open agenda, generating if needed": when opened with ?generate=1 and
  // the booking has no movement items yet, auto-run the standard generate+save
  // once, then strip the flag so a refresh doesn't re-trigger it.
  const [wantsGenerate, setWantsGenerate] = useState(false)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      setWantsGenerate(new URLSearchParams(window.location.search).get('generate') === '1')
    }
  }, [])
  const autoGenRef     = useRef(false)
  useEffect(() => {
    if (!wantsGenerate || autoGenRef.current) return
    if (loading || generating || !booking) return
    if (items.length > 0) {
      // Already has an agenda — nothing to generate; just clean the URL.
      autoGenRef.current = true
      router.replace(`/dashboard/bookings/${ref}/agenda`)
      return
    }
    if (!canEdit) return
    // An empty chart is built by the auto-generate effect below (one server-side
    // run, shared with the background sweep) — just clean the URL.
    autoGenRef.current = true
    router.replace(`/dashboard/bookings/${ref}/agenda`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsGenerate, loading, generating, booking, items.length, canEdit, ref])

  // Opening an empty chart no longer builds it in the browser. The background
  // sweep normally has it ready before anyone looks; if not, ask the server to
  // build it now — the same per-booking claim, so if the sweep is mid-run this
  // just follows that run instead of starting a second AI call.
  useEffect(() => {
    if (loading || autoGenFired.current) return
    autoGenFired.current = true
    if (items.length === 0 && canEdit) {
      void kickAutoGenerate()
    } else if (items.length > 0) {
      // Only for the "built automatically" note above the chart.
      void fetchAutoGenStatus().then(s => { if (s?.status) setAutoGen(s.status) })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading])

  async function fetchAutoGenStatus(): Promise<AutoGenInfo | null> {
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda/auto-generate`, { cache: 'no-store' })
      const json = await res.json()
      return json.success ? json.data as AutoGenInfo : null
    } catch { return null }
  }

  async function settleAutoGen(st: AutoGenStatus | null) {
    setAutoGen(st)
    if (st?.state === 'running') return            // still going — the poll follows it
    setAutoGenBusy(false)
    if (!st) return
    if (st.state === 'done' || st.state === 'exists') {
      await Promise.all([loadAgenda(), loadWaSummary()])
      if (st.state === 'done') {
        toast.success(`Movement chart ready — ${st.items ?? 0} movement${st.items === 1 ? '' : 's'} built by AI`, {
          description: st.descriptions ? `${st.descriptions} description${st.descriptions === 1 ? '' : 's'} taken from the confirmation` : undefined,
        })
      }
    } else if (st.state === 'failed') {
      toast.error(`Auto-generate failed: ${st.error ?? 'unknown error'}`, { description: 'Use “AI Generate” to try again, or upload the TQ file.' })
    } else if (st.state === 'waiting') {
      toast.info(st.error ?? 'No itinerary yet — the chart will be built once it arrives.')
    }
  }

  async function kickAutoGenerate() {
    setAutoGenBusy(true)
    const info = await fetchAutoGenStatus()
    if (info && info.chartItems > 0) {
      await settleAutoGen(info.status ?? { state: 'exists', trigger: 'sweep', attempts: 0, startedAt: new Date().toISOString() })
      return
    }
    if (info?.status?.state === 'running') { setAutoGen(info.status); return }   // the sweep is on it — follow it

    setAutoGen({ state: 'running', trigger: 'page-open', attempts: 1, startedAt: new Date().toISOString() })
    autoGenPosting.current = true
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda/auto-generate`, { method: 'POST' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || `Generation failed (${res.status})`)
      await settleAutoGen(json.data.status as AutoGenStatus)
    } catch (err: unknown) {
      setAutoGenBusy(false)
      setAutoGen(null)
      toast.error(err instanceof Error ? err.message : 'Generation failed')
    } finally {
      autoGenPosting.current = false
    }
  }

  // Following a run this page did not start (the background sweep): poll until it lands.
  useEffect(() => {
    if (!autoGenBusy || autoGen?.state !== 'running') return
    const t = setInterval(async () => {
      if (autoGenPosting.current) return
      const info = await fetchAutoGenStatus()
      if (!info) return
      if (info.chartItems > 0 || (info.status && info.status.state !== 'running')) {
        clearInterval(t)
        await settleAutoGen(info.status ?? { state: 'exists', trigger: 'sweep', attempts: 0, startedAt: new Date().toISOString() })
      }
    }, 4000)
    return () => clearInterval(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenBusy, autoGen?.state])

  /**
   * Settings → Leisure Days auto-mark, applied to a row whose text was just
   * edited. Marks it when the text now reads as a free day (broad rule, see
   * lib/leisure-day.ts) and nobody is allocated to it; lifts a mark it set
   * itself when the text no longer does. Never touches a row someone toggled
   * by hand, a Hotel Only / No Driver Needed row, or a staffed one.
   */
  function withLeisureAuto(x: AgendaItem): AgendaItem {
    if (!leisureAutoOn || x.leisureLocked || x.isHotelOnly) return x
    const m = matchLeisureDay(x, { broad: true })
    const staffed = Boolean(x.assignment?.driverName || x.assignment?.driverId || x.assignment?.vendorId)
    if (m.leisure && !x.isLeisure && !staffed) return { ...x, isLeisure: true, leisureAuto: m.phrase ?? 'leisure', assignment: null }
    if (!m.leisure && x.isLeisure && x.leisureAuto) return { ...x, isLeisure: false, leisureAuto: null }
    if (m.leisure && x.isLeisure && x.leisureAuto && m.phrase && x.leisureAuto !== m.phrase) return { ...x, leisureAuto: m.phrase }
    return x
  }

  /** Edit one field of row `idx`, then let leisure auto-mark have its say. */
  function editRowText(idx: number, patch: Partial<Pick<AgendaItem, 'location' | 'toPoint' | 'details' | 'serviceType'>>) {
    setItems(is => is.map((x, j) => {
      if (j !== idx) return x
      // Switching a transfer to Own Arrangement drops the transfer's meet time:
      // VN43244 12 Dec kept the AI's 08:00 and the guest plan read it as our
      // pick-up. Staff can still type a time back (e.g. another vendor's bus).
      const toOwn = patch.serviceType === 'OWN_ARRANGEMENT' && x.serviceType !== 'OWN_ARRANGEMENT'
      return withLeisureAuto({ ...x, ...patch, ...(toOwn ? { meetingTime: '' } : {}) })
    }))
  }

  function normaliseItems(raw: AgendaItem[]): AgendaItem[] {
    return raw.map(item => {
      const serviceType = item.serviceType ?? 'PVT_TRANSFER'
      return {
        ...item,
        date: (item.date as string)?.slice(0, 10) ?? '',
        fromPoint: item.fromPoint ?? '', toPoint: item.toPoint ?? '',
        details: item.details ?? '', mealPlan: normalizeMealPlan(item.mealPlan),
        meetingTime: item.meetingTime ?? '', timeFrom: (item as any).timeFrom ?? '',
        timeTo: (item as any).timeTo ?? '', serviceType,
        isLeisure: resolveIsLeisure({ ...item, serviceType }),
        isHotelOnly: resolveIsHotelOnly(item),
      }
    })
  }

  // Excel MC Generate: a sheet import loaded into the editor but not saved yet.
  // The next Save carries its log tag and WhatsApp choice, then records the
  // sheet baseline so later Excel edits can be told apart from OPS edits.
  const pendingExcel = useRef<Omit<ExcelMcApply<AgendaItem>, 'items' | 'save'> | null>(null)

  const makeExcelItem = useCallback((line: McSheetLine): AgendaItem => itemFromLine(line, f => {
    const isLeisure = f.isHotelOnly ? false
      : leisureAutoOn ? matchLeisureDay(f, { broad: true }).leisure
      : resolveIsLeisure({ ...f, isLeisure: null })
    return {
      ...f,
      mealPlan: normalizeMealPlan(f.mealPlan),
      isLeisure,
      assignment: isLeisure ? null : (f.assignment as AgendaItem['assignment']) ?? null,
    } as AgendaItem
  }), [leisureAutoOn])

  async function recordExcelBaseline(p: { keys: string[]; title: string | null }) {
    try {
      const res = await fetch(`/api/bookings/${ref}/agenda/mc-sheet`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys: p.keys, title: p.title }),
      })
      if (!res.ok) throw new Error(String(res.status))
    } catch {
      toast.warning('Chart saved, but the Excel baseline was not recorded — the next "Sheet updated" check may tick more than it needs to')
    }
  }

  async function applyExcel(r: ExcelMcApply<AgendaItem>) {
    const { items: next, save, ...meta } = r
    if (!save) {
      setItems(next)
      setEditMode(true)
      pendingExcel.current = meta
      toast.success('Sheet loaded into the editor — check it, then press Save changes')
      return
    }
    setSaving(true)
    try {
      await persistItems(next, true, { notifyDrivers: meta.notifyDrivers, origin: meta.origin })
      await recordExcelBaseline(meta)
      pendingExcel.current = null
      setEditMode(false)
      toast.success(`Movement chart saved from Excel — +${meta.origin.added} added, ${meta.origin.updated} updated, ${meta.origin.removed} removed`)
    } finally { setSaving(false) }
  }

  async function persistItems(
    itemsToSave: AgendaItem[], silent = false,
    opts: { notifyDrivers?: boolean; origin?: ExcelMcApply<AgendaItem>['origin']; overrideExcelAuto?: boolean } = {},
  ) {
    // Caught here as well as on the server: a date the database will reject
    // should never leave the browser, since saving rewrites the whole chart.
    const badDate = itemsToSave.findIndex(it => {
      if (!it.date) return true
      const y = Number(String(it.date).slice(0, 4))
      return !Number.isFinite(y) || y < 1900 || y > 2200 || Number.isNaN(new Date(it.date).getTime())
    })
    if (badDate !== -1) {
      throw new Error(`Movement ${badDate + 1} has a missing or invalid date (${itemsToSave[badDate].date || 'blank'}) — fix it and save again`)
    }

    // Includes travel only when the chart was loaded with them — otherwise a
    // save could replace includes this screen never showed with nothing. A
    // freshly generated chart carries none at all, and the server then leaves
    // the stored ones to re-attach by date and activity rather than wiping them.
    const payloadItems = includesReady
      ? itemsToSave
      : itemsToSave.map(({ includes: _omit, ...it }) => it)
    const keepIncludeIds = unplacedIncludes
      .map(u => u.id)
      .filter((id): id is string => Boolean(id) && !discardIncludeIds.has(id as string))

    const res  = await fetch(`/api/bookings/${ref}/agenda`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: payloadItems, keepIncludeIds,
        ...(opts.notifyDrivers === false ? { notifyDrivers: false } : {}),
        ...(opts.origin ? { origin: opts.origin } : {}),
        ...(loadedAgendaAt.current ? { baseUpdatedAt: loadedAgendaAt.current } : {}),
        ...(opts.overrideExcelAuto ? { overrideExcelAuto: true } : {}),
      }),
    })
    // A server crash returns an empty or HTML body; parsing it blindly surfaces
    // the useless "Unexpected end of JSON input" instead of the real failure.
    const raw  = await res.text()
    let json: { success?: boolean; error?: string; code?: string; data?: { includesWarning?: string | null } }
    try {
      json = raw ? JSON.parse(raw) : {}
    } catch {
      throw new Error(`Save failed (${res.status}). The server returned an unexpected response.`)
    }
    if (res.status === 409 && json.code === 'EXCEL_AUTO_CONFLICT') {
      throw Object.assign(new Error(json.error || 'The Excel updated this chart while you were editing'), { code: 'EXCEL_AUTO_CONFLICT' })
    }
    if (!res.ok || !json.success) throw new Error(json.error || `Save failed (${res.status})`)
    if (!silent) toast.success('Movement chart saved!')
    if (json.data?.includesWarning) toast.warning(json.data.includesWarning)
    // Every movement gets a new id on save — refresh the WhatsApp badges with it.
    await Promise.all([loadAgenda(), loadWaSummary()])
  }

  function confDescNote(data: { confirmationDescriptions?: { replaced?: number } } | undefined) {
    const n = data?.confirmationDescriptions?.replaced ?? 0
    return n ? `${n} description${n === 1 ? '' : 's'} taken from the confirmation` : undefined
  }

  async function generateFromFile(file: File) {
    pendingExcel.current = null
    setGenerating(true); setShowUpload(false)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res  = await fetch(`/api/bookings/${ref}/agenda/generate`, { method: 'POST', body: formData })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const normalised = normaliseItems(json.data.items as AgendaItem[])
      setItems(normalised)
      await persistItems(normalised, true)
      toast.success(`Generated & saved ${normalised.length} movement items`, { description: confDescNote(json.data) })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Generation failed')
    } finally { setGenerating(false) }
  }

  async function generateFromBooking() {
    pendingExcel.current = null
    setGenerating(true)
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda/generate`, { method: 'POST' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const normalised = normaliseItems(json.data.items as AgendaItem[])
      setItems(normalised)
      await persistItems(normalised, true)
      toast.success(`Generated & saved ${normalised.length} movement items`, { description: confDescNote(json.data) })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Generation failed')
    } finally { setGenerating(false) }
  }

  async function saveAgenda(overrideExcelAuto: boolean = false) {
    overrideExcelAuto = overrideExcelAuto === true   // never a click event
    setSaving(true)
    try {
      const excel = pendingExcel.current
      await persistItems(items, false, {
        ...(excel ? { notifyDrivers: excel.notifyDrivers, origin: excel.origin } : {}),
        ...(overrideExcelAuto ? { overrideExcelAuto: true } : {}),
      })
      if (excel) {
        pendingExcel.current = null
        await recordExcelBaseline(excel)
      }
      setEditMode(false)
    } catch (err: unknown) {
      if ((err as { code?: string } | null)?.code === 'EXCEL_AUTO_CONFLICT') {
        // Nothing was saved. The operator decides: see the Excel's changes, or keep theirs.
        toast.warning((err as Error).message, {
          duration: 30_000,
          description: 'Reload shows the updated chart (your unsaved edits are dropped). Save anyway keeps your version — the auto-update will then leave fields you edited alone.',
          action: { label: 'Save anyway', onClick: () => { void saveAgenda(true) } },
          cancel: { label: 'Reload', onClick: () => { pendingExcel.current = null; setEditMode(false); void loadAgenda() } },
        })
      } else {
        toast.error(err instanceof Error ? err.message : 'Save failed')
      }
    } finally { setSaving(false) }
  }

  function openPassengerCountEditor() {
    if (!booking) return
    setEditingPaxAdults(String(booking.paxAdults ?? 0))
    setEditingPaxChildren(String(booking.paxChildren ?? 0))
    setEditingPaxInfants(String(booking.paxInfants ?? 0))
    setEditPassengersModal(true)
  }

  async function savePassengerCounts() {
    if (!booking) return
    const adults = Number(editingPaxAdults)
    const children = Number(editingPaxChildren)

    if (!Number.isInteger(adults) || adults < 0) {
      toast.error('Adults must be a whole number')
      return
    }
    if (!Number.isInteger(children) || children < 0) {
      toast.error('Children must be a whole number')
      return
    }
    const infants = Number(editingPaxInfants)
    if (!Number.isInteger(infants) || infants < 0) {
      toast.error('Infants must be a whole number')
      return
    }

    setSavingPassengers(true)
    try {
      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paxAdults: adults,
          paxChildren: children,
          paxInfants: infants,
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Passenger counts updated')
      setEditPassengersModal(false)
      await loadAgenda()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSavingPassengers(false)
    }
  }

  async function saveAssignment(itemId: string, idx: number, overrideAssignment?: AgendaItem['assignment']) {
    const item = items[idx]
    if (!item) return
    const assignment = overrideAssignment !== undefined ? overrideAssignment : item.assignment
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, assignment }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      // Update local state with what was saved
      if (overrideAssignment !== undefined) {
        setItems(is => is.map((x, j) => j === idx ? { ...x, assignment: overrideAssignment } : x))
      }
      // The server reports whether the driver's WhatsApp actually went out.
      toast.success(json.message || 'Assignment saved!')
      setAssigningIdx(null)
      if (item.date) loadDriversForDate(item.date)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save assignment')
    }
  }

  async function setDriverForAllTours(driver: Driver) {
    const assignment = {
      driverId: driver.id, vendorId: null, vendorName: null,
      driverName: driver.name, driverPhone: driver.phone,
      vehicleType: driver.vehicle?.type ?? '', vehiclePlate: driver.vehicle?.plateNo ?? '',
    }
    // Leisure and hotel-only movements are skipped — they carry no driver by definition.
    const target = items.filter(needsDriver).length
    setItems(is => is.map(x => needsDriver(x) ? { ...x, assignment } : x))
    const skipped = items.length - target
    toast.success(
      `${driver.name} set as driver for ${target} item${target !== 1 ? 's' : ''}`
      + (skipped > 0 ? ` (${skipped} no-driver day${skipped !== 1 ? 's' : ''} skipped)` : '')
      + ' — save to confirm',
    )
    setAssigningIdx(null)
  }

  /**
   * Take the driver / transport vendor off one movement, in place. Guide and
   * tour vendor stay — only the transport half is released. A saved movement is
   * written immediately through the per-item endpoint (the same one the assign
   * dialog uses), so the downloads read the change straight from the database;
   * the rest of the unsaved draft is left exactly as the operator has it.
   */
  const [removingDriverIdx, setRemovingDriverIdx] = useState<number | null>(null)
  async function removeDriver(idx: number) {
    const item = items[idx]
    if (!item?.assignment) return
    const a = item.assignment
    const keepsPartner = Boolean(a.guideName || a.tourVendorName || a.guideId || a.tourVendorId)
    const next: AgendaItem['assignment'] = keepsPartner
      ? {
          ...a,
          driverId: null, vendorId: null, vendorName: null,
          // Omitted fields are stored as null by the agenda PUT.
          driverName: undefined, driverPhone: undefined, vehicleType: undefined, vehiclePlate: undefined,
          driverRate: null,
        }
      : null
    const who = a.driverName || a.vendorName || 'Driver'
    const reassign = { label: 'Re-assign', onClick: () => openAssignPanel(idx) }

    if (!item.id) {
      setItems(is => is.map((x, j) => j === idx ? { ...x, assignment: next } : x))
      toast.success(`${who} removed — save to confirm`, { action: reassign })
      return
    }

    setRemovingDriverIdx(idx)
    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: item.id, assignment: next }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      // Patch only this row — the id is checked so a reorder mid-request can't
      // land the change on a different movement.
      setItems(is => is.map(x => x.id === item.id ? { ...x, assignment: next } : x))
      toast.success(`${who} removed from ${formatDate(item.date)}`, {
        description: 'Saved — PDF, Word and Excel MC already show it unassigned.',
        action: reassign,
        duration: 8000,
      })
      if (item.date) loadDriversForDate(item.date)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove the driver')
    } finally {
      setRemovingDriverIdx(null)
    }
  }

  function openAssignPanel(idx: number) {
    const existing = items[idx]?.assignment
    setAssigningIdx(idx)
    setDriverSearch('')
    setAssignMode(existing?.vendorId ? 'vendor' : 'driver')
    const vid = existing?.vendorId ?? ''
    setSelectedVendorId(vid)
    setVendorDrivers([])
    setVendorDriverForm({
      driverName:  existing?.driverName  ?? '',
      driverPhone: existing?.driverPhone ?? '',
      vehicleType: existing?.vehicleType ?? '',
      vehiclePlate: existing?.vehiclePlate ?? '',
    })
    setRateInput(existing?.driverRate != null ? String(existing.driverRate) : '')
    setRateCurrencyInput(existing?.rateCurrency ?? 'USD')
    setGuideSel({
      id:    existing?.guideId    ?? null,
      name:  existing?.guideName  ?? '',
      phone: existing?.guidePhone ?? '',
    })
    setTourVendorSel({
      id:    existing?.tourVendorId    ?? null,
      name:  existing?.tourVendorName  ?? '',
      phone: existing?.tourVendorPhone ?? '',
    })
    loadDriversForDate(items[idx]?.date ?? '')
    loadVendors()
    if (vid) loadVendorDrivers(vid)
    // Load PNL rates from booking data already fetched
    if (booking) {
      const pnl = (booking as any).pnl
      if (pnl?.lineItems?.length) {
        const suggestions: PnlRateSuggestion[] = pnl.lineItems
          .filter((li: any) => li.category === 'TRANSPORT' && Number(li.mmtRate) > 0)
          .map((li: any) => ({ activity: li.activity, mmtRate: Number(li.mmtRate), category: li.category }))
          .slice(0, 6)
        setPnlRates(suggestions)
      }
    }
  }

  function applyVendorAssignment(idx: number) {
    if (!selectedVendorId) { toast.error('Select a vendor first'); return }
    const vendor = vendors.find(v => v.id === selectedVendorId)
    setItems(is => is.map((x, j) => j === idx ? {
      ...x,
      assignment: {
        driverId:    null,
        vendorId:    selectedVendorId,
        vendorName:  vendor?.name ?? '',
        driverName:  vendorDriverForm.driverName  || undefined,
        driverPhone: vendorDriverForm.driverPhone || undefined,
        vehicleType: vendorDriverForm.vehicleType || undefined,
        vehiclePlate: vendorDriverForm.vehiclePlate || undefined,
        driverRate:   rateInput ? Number(rateInput) : null,
        rateCurrency: rateCurrencyInput || 'USD',
      },
    } : x))
  }

  async function aiDescribeItem(idx: number) {
    const item = items[idx]
    setDescribingIdx(idx)
    try {
      // Hand the model the real flight rather than letting it infer one. It was
      // otherwise inventing plausible-looking departure times for airport days,
      // which is the one number on the page a guest acts on.
      const link = linkFlight(item, (booking?.flights ?? []) as LinkableFlight[], pickupRules)
      const res  = await fetch(`/api/bookings/${ref}/agenda/describe`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date:            item.date,
          location:        item.location,
          fromPoint:       item.fromPoint,
          toPoint:         item.toPoint,
          meetingTime:     item.meetingTime,
          serviceType:     item.serviceType,
          mealPlan:        item.mealPlan,
          existingDetails: item.details,
          flight: link ? {
            role:            link.role,
            line:            flightLine(link.flight),
            suggestedPickup: link.suggestedPickup,
            bufferMinutes:   link.bufferMinutes,
            international:   link.international,
          } : null,
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setItems(is => is.map((x, j) => j === idx ? { ...x, details: json.data.description } : x))
      toast.success('AI description generated')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'AI describe failed')
    } finally { setDescribingIdx(null) }
  }

  /**
   * Pull the latest official itinerary prose from AppleSystem into this draft.
   * It deliberately updates React state only; no database write happens until
   * the operator chooses Save changes. Matching uses date first and then the
   * complete activity title, with a day-number fallback for older charts.
   */
  async function refreshSourceDescription(idx: number) {
    const item = items[idx]
    if (!item) return
    setSourceDescribingIdx(idx)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}/agenda/source-description`)
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to fetch API description')

      const sourceItems = Array.isArray(json.data?.items) ? json.data.items : []
      // Matched against the whole chart, so this movement gets the same text
      // "Confirmation Descriptions" would give it (and never a sibling's).
      const match = matchSourceDescriptions(items, sourceItems, booking?.arrivalDate).byItem.get(idx)
      // B2C answers with the Aahaas admin's product text, everyone else with AppleSystem.
      const sourceName = typeof json.data?.source === 'string' && json.data.source ? json.data.source : 'AppleSystem'
      if (!match) throw new Error(`${sourceName} has no description for this movement's date and activity`)

      setItems(current => current.map((x, j) => j === idx ? { ...x, details: match.description } : x))
      toast.success(match.confidence === 'check'
        ? `Loaded "${match.title || 'that day'}" — please check it is the right activity`
        : `${sourceName} loaded into this draft`)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'API description refresh failed')
    } finally {
      setSourceDescribingIdx(null)
    }
  }

  /** Load the ticked confirmation descriptions into the draft, with an Undo. */
  function applyConfirmationDescriptions(changes: DescChange[]) {
    const before = new Map<number, string>()
    const after = new Map<number, string>()
    let skipped = 0
    for (const c of changes) {
      const x = items[c.idx]
      // The row must still be the same movement it was matched as.
      if (!x || x.date !== c.expect.date || x.toPoint !== c.expect.toPoint) { skipped++; continue }
      before.set(c.idx, x.details)
      after.set(c.idx, c.details)
    }
    setItems(current => current.map((x, j) => (after.has(j) ? { ...x, details: after.get(j)! } : x)))
    setConfDescOpen(false)
    const n = after.size
    toast.success(`${n} description${n === 1 ? '' : 's'} replaced from the confirmation — press Save changes to keep`, {
      description: skipped ? `${skipped} skipped: the movement changed while the preview was open` : undefined,
      duration: 10_000,
      action: n ? {
        label: 'Undo',
        // Only puts back rows still holding the text this load wrote.
        onClick: () => setItems(current => current.map((x, j) => (before.has(j) && x.details === after.get(j) ? { ...x, details: before.get(j)! } : x))),
      } : undefined,
    })
  }

  function fillFromItinerary() {
    if (!booking?.itineraryItems?.length) {
      toast.error('No itinerary data available for this booking')
      return
    }
    // Some imports store only the day number and leave the date null, which
    // would otherwise drop the whole entry — derive the date from the booking's
    // arrival date (day 1) so those entries still land on the right movement.
    const arrival = booking.arrivalDate?.slice(0, 10)
    const dateForDay = (dayNo: number) => {
      if (!arrival || !Number.isFinite(dayNo) || dayNo < 1) return ''
      const d = new Date(`${arrival}T00:00:00Z`)
      if (Number.isNaN(d.getTime())) return ''
      d.setUTCDate(d.getUTCDate() + (dayNo - 1))
      return d.toISOString().slice(0, 10)
    }

    // Group itinerary entries by date, preserving day order. A single date can
    // hold several movements (e.g. a departure transfer AND an arrival transfer),
    // so we must keep every entry — not collapse them into one description per date.
    const itinByDate = new Map<string, { title: string; description: string }[]>()
    for (const it of [...booking.itineraryItems].sort((a, b) => a.dayNo - b.dayNo)) {
      const d = it.date?.slice(0, 10) || dateForDay(it.dayNo)
      if (d && it.description?.trim()) {
        const list = itinByDate.get(d) ?? []
        list.push({ title: it.title ?? '', description: it.description.trim() })
        itinByDate.set(d, list)
      }
    }
    if (itinByDate.size === 0) {
      toast.error('No descriptions found in the itinerary')
      return
    }

    // Token-overlap score between an itinerary title and an agenda movement's
    // endpoints, so the right description lands on the right movement even when
    // several movements share a date or the agenda has been reordered.
    const tokenize = (s: string) =>
      new Set(
        (s || '')
          .toLowerCase()
          .replace(/[^a-z0-9 ]+/g, ' ')
          .split(/\s+/)
          .filter(t => t.length > 2),
      )
    const score = (title: string, item: AgendaItem) => {
      const itemTokens = tokenize(`${item.fromPoint} ${item.toPoint} ${item.location}`)
      let hits = 0
      tokenize(title).forEach(t => { if (itemTokens.has(t)) hits++ })
      return hits
    }

    // Track which itinerary entry (per date) has already been consumed so two
    // agenda movements on the same day don't both grab the same description.
    const used = new Map<string, Set<number>>()
    let replaced = 0

    const next = items.map(item => {
      const d = item.date?.slice(0, 10)
      if (!d) return item
      const candidates = itinByDate.get(d)
      if (!candidates?.length) return item

      const usedIdx = used.get(d) ?? new Set<number>()
      used.set(d, usedIdx)
      // Pick the best-scoring unused itinerary entry for this movement.
      let bestIdx = -1
      let bestScore = -1
      candidates.forEach((c, i) => {
        if (usedIdx.has(i)) return
        const sc = score(c.title, item)
        if (sc > bestScore) { bestScore = sc; bestIdx = i }
      })
      // Fall back to the first unused entry (positional order) if nothing matched.
      if (bestIdx === -1) {
        bestIdx = candidates.findIndex((_, i) => !usedIdx.has(i))
      }
      if (bestIdx === -1) return item

      usedIdx.add(bestIdx)
      replaced++
      return { ...item, details: candidates[bestIdx].description }
    })

    // A day can carry more itinerary entries than it has movements (two tours on
    // one day, one transfer row). Those leftovers used to be silently dropped —
    // append them to that day's last movement so the full day's text survives.
    const lastIdxByDate = new Map<string, number>()
    next.forEach((item, i) => {
      const d = item.date?.slice(0, 10)
      if (d) lastIdxByDate.set(d, i)
    })
    let appended = 0
    itinByDate.forEach((candidates, d) => {
      const target = lastIdxByDate.get(d)
      if (target === undefined) return
      const usedIdx = used.get(d) ?? new Set<number>()
      const leftovers = candidates.filter((_, i) => !usedIdx.has(i)).map(c => c.description)
      if (!leftovers.length) return
      const existing = next[target].details?.trim()
      next[target] = {
        ...next[target],
        details: [existing, ...leftovers].filter(Boolean).join('\n\n'),
      }
      appended += leftovers.length
    })

    setItems(next)
    toast.success(
      `Filled descriptions from itinerary (${replaced} item${replaced !== 1 ? 's' : ''} updated`
      + (appended ? `, ${appended} extra entr${appended !== 1 ? 'ies' : 'y'} appended` : '')
      + ')',
    )
  }

  function openDriverView(assignment: AgendaItem['assignment']) {
    setDriverModalTarget(assignment ?? {})
  }

  /**
   * Flip a movement between one of the two "no driver needed" marks — leisure
   * day (a free day) or hotel only (accommodation / the guest's own transport) —
   * and a normal serviced movement.
   *
   * Turning either on releases any driver already allocated and clears the other
   * mark: a movement carries one reason for having no driver, not two. Turning it
   * off puts the allocation controls back. Both marks feed the Sri Lanka Driver
   * Allocation board, which counts a file whose every movement is marked as
   * allocated rather than pending.
   */
  async function toggleNoDriver(idx: number, kind: NoDriverKind) {
    const item = items[idx]
    if (!item) return

    const label    = kind === 'leisure' ? 'Leisure day' : kind === 'hotel' ? 'Hotel only' : NO_DRIVER_NEEDED_LABEL
    const next     = kind === 'none' ? !resolveNoDriverNeeded(item)
                   : kind === 'leisure' ? !item.isLeisure : !item.isHotelOnly
    const previous = { isLeisure: item.isLeisure, isHotelOnly: item.isHotelOnly, assignment: item.assignment }

    setItems(is => is.map((x, j) => j === idx
      ? {
          ...x,
          // No Driver Needed is both flags on; off clears both.
          isLeisure:   kind === 'none' ? next : kind === 'leisure' ? next : (next ? false : x.isLeisure),
          isHotelOnly: kind === 'none' ? next : kind === 'hotel'   ? next : (next ? false : x.isHotelOnly),
          assignment:  next ? null : x.assignment,
          // A person decided — auto-mark leaves this row alone from now on.
          leisureLocked: true, leisureAuto: null,
        }
      : x))
    if (next && assigningIdx === idx) setAssigningIdx(null)

    // Rows that have never been saved have no server id yet — the flag rides
    // along with the next full Save instead.
    if (!item.id) {
      toast.success(next ? `Marked as ${label.toLowerCase()} — save to confirm` : `${label} removed — save to confirm`)
      return
    }

    try {
      const res  = await fetch(`/api/bookings/${ref}/agenda`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'none'
          ? { itemId: item.id, noDriverNeeded: next }
          : { itemId: item.id, [kind === 'leisure' ? 'isLeisure' : 'isHotelOnly']: next }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(next
        ? (kind === 'none' ? 'Marked as no driver needed — left out of the driver count' : `Marked as ${label.toLowerCase()} — no driver required`)
        : `${label} removed — a driver can now be assigned`)
      if (!next && item.date) loadDriversForDate(item.date)
    } catch (err: unknown) {
      setItems(is => is.map((x, j) => j === idx ? { ...x, ...previous } : x))
      toast.error(err instanceof Error ? err.message : `Failed to update ${label.toLowerCase()}`)
    }
  }

  // Reorder a movement item from one position to another.
  // Each item keeps its OWN date — only the display order changes.
  function moveItem(from: number, to: number) {
    if (from === to || from < 0 || to < 0) return
    setItems(prev => {
      if (from >= prev.length || to >= prev.length) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  // Insert a fresh movement item at a specific position (between two existing items,
  // or at the very top / bottom). The new item inherits the date & service type of the
  // item just above it so a "same-day" stop slots in without re-typing the date.
  function insertItemAt(index: number) {
    setItems(prev => {
      const above = prev[index - 1]
      const below = prev[index]
      const dateHint = above?.date || below?.date || ''
      const svcHint  = above?.serviceType || 'PVT_TRANSFER'
      const next = [...prev]
      next.splice(index, 0, {
        date: dateHint, location: '', fromPoint: above?.toPoint || '', toPoint: '',
        details: '', mealPlan: '', meetingTime: '', timeFrom: '', timeTo: '', serviceType: svcHint,
        isLeisure: false, isHotelOnly: false,
      })
      return next
    })
    // Keep any already-expanded detail editors open by shifting their indices past the insert
    setExpandedDetails(prev => {
      const shifted = new Set<number>()
      prev.forEach(x => shifted.add(x >= index ? x + 1 : x))
      return shifted
    })
    toast.success('New movement item inserted')
  }

  function toggleDetails(idx: number) {
    setExpandedDetails(prev => {
      const next = new Set(prev)
      next.has(idx) ? next.delete(idx) : next.add(idx)
      return next
    })
  }

  const filteredDrivers = drivers.filter(d =>
    d.isActive && (
      d.name.toLowerCase().includes(driverSearch.toLowerCase()) ||
      d.phone.includes(driverSearch) ||
      d.vehicle?.plateNo?.toLowerCase().includes(driverSearch.toLowerCase())
    )
  )

  const filteredVendors = vendors.filter(v =>
    v.name.toLowerCase().includes(vendorSearch.toLowerCase()) ||
    (v.phone && v.phone.includes(vendorSearch))
  )

  function toggleSection(key: string) {
    setExpandedSection(s => s === key ? null : key)
  }

  // Creative "insert here" affordance rendered between movement items. A thin line
  // that expands on hover to reveal an "Insert stop" pill — click to slot a new item
  // exactly at that position.
  function renderInsertZone(index: number) {
    if (!isEditing || generating) return null
    return (
      <div className="group relative -my-1 flex items-center justify-center py-1.5 transition-all">
        <div className="absolute inset-x-10 top-1/2 h-px bg-transparent group-hover:bg-brand-200 transition-colors" />
        <button
          type="button"
          onClick={() => insertItemAt(index)}
          title="Insert a movement item here"
          className="relative z-10 flex items-center gap-1.5 rounded-full border border-dashed border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-300 opacity-0 shadow-sm transition-all duration-200 hover:scale-105 group-hover:border-brand-400 group-hover:text-brand-600 group-hover:opacity-100"
        >
          <Plus className="w-3.5 h-3.5" /> Insert stop
        </button>
      </div>
    )
  }

  if (loading) return (
    <div className="flex flex-col items-center justify-center h-64 gap-3">
      <LogoSpinner size={48} label="Loading movement chart…" />
    </div>
  )

  return (
    <div>
      <Header
        title={`Movement Chart — ${ref}`}
        subtitle={generating ? 'Generating…' : <span className="inline-flex items-center gap-2 flex-wrap">{agendaSealed && (
          <button type="button" onClick={() => sealCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-200"
            title="Confirmed by Travel Experience — locked against automatic changes">
            <ShieldCheck className="w-3 h-3" /> Confirmed
          </button>
        )}{(() => {
          const label = `${items.length} item${items.length !== 1 ? 's' : ''}`
          // Driver allocation: only movements that need a driver count.
          const driverItems = items.filter(needsDriver)
          const total = driverItems.length
          if (total === 0) return label
          const allocated = driverItems.filter(i => isMovementAllocated(i.assignment)).length
          const pending = total - allocated
          return (
            <span className="inline-flex items-center gap-2 flex-wrap">
              <span>{label}</span>
              <span className="text-slate-300">·</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${pending === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}`}
                title={`${allocated} of ${total} movements that need a driver have a driver, vendor or tour vendor`}
              >
                Drivers {allocated}/{total} allocated
              </span>
              {pending > 0 && (
                <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">
                  {pending} pending
                </span>
              )}
            </span>
          )
        })()}</span>}
        toolbar={
          <div className="flex gap-2 flex-wrap">
            <SectionLogsButton bookingRef={ref} section="agenda" label="Movement chart" className="h-8 w-8 self-center" />
            {role && role !== 'CLIENT' && (
              <AgendaSettingsButton
                bookingRef={ref}
                hotels={(booking?.accommodations ?? []).map(a => a.hotel)}
                onSaved={() => { loadAgendaRules(); noSicStays.reload(); setSuggestionsVersion(v => v + 1) }}
                className="self-center"
              />
            )}
            {/* Agenda check with mail — split screen: chart left, ERP mail thread right */}
            {role && canUseMailbox(role) && (
              <button
                type="button"
                onClick={toggleMailSplit}
                aria-pressed={mailSplit}
                title="Check the movement chart against the booking's confirmation mail, side by side — and reply in that thread"
                className={`btn btn-sm flex items-center gap-1.5 border transition-all ${
                  mailSplit
                    ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white border-indigo-700 shadow-md'
                    : 'bg-gradient-to-r from-indigo-50 to-violet-50 text-indigo-700 border-indigo-200 hover:from-indigo-100 hover:to-violet-100'
                }`}
              >
                <Columns2 className="w-4 h-4" />
                {mailSplit ? 'Close mail check' : 'Agenda check with mail'}
              </button>
            )}
            {/* PDF Download — all users, full details */}
            <div className="relative" ref={pdfMenuRef}>
              <button
                onClick={() => setShowPdfMenu(v => !v)}
                className="btn btn-secondary btn-sm flex items-center gap-1.5"
              >
                <FileDown className="w-4 h-4" />
                Download PDF
                <ChevronRight className="w-3 h-3 rotate-90" />
              </button>
              {showPdfMenu && (
                <div className="absolute right-0 top-10 z-30 w-60 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider px-4 pt-3 pb-1">Full Details</p>
                  <div className="border-t border-slate-100">
                    <button
                      onClick={() => { setShowPdfMenu(false); window.open(`/print/agenda/${ref}?drivers=true`, '_blank') }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-slate-50 text-sm text-slate-600 transition-colors"
                    >
                      <Eye className="w-4 h-4 text-slate-400" /> Download with all details
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Word Download */}
            <button
              onClick={downloadWord}
              disabled={downloadingWord}
              className="btn btn-secondary btn-sm flex items-center gap-1.5 disabled:opacity-60"
            >
              {downloadingWord ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              Download Word
            </button>

            {/* WhatsApp — all users */}
            <button
              onClick={() => {
                setSendMode('whatsapp')
                setSendDrivers(true)
                // Prefer the booking's known WhatsApp/phone, then the lead passenger's contact.
                setSendTo(normalizeWhatsApp(
                  booking?.contactWhatsapp
                  || booking?.contactPhone
                  || booking?.passengers.find(p => p.isLead)?.contact
                  || ''
                ))
                setSendMessage(`📋 Movement Chart for your booking ${ref}. Please find the agenda attached.`)
                setSendSubject('')
                setSendModal(true)
              }}
              className="btn btn-sm bg-green-600 text-white border border-green-700 hover:bg-green-700 flex items-center gap-1.5"
            >
              <MessageCircle className="w-4 h-4" /> WhatsApp
            </button>

            {/* Email — all users */}
            <button
              onClick={() => {
                setSendMode('email')
                setSendDrivers(false)
                setSendTo(booking?.contactEmail?.trim() ?? '')
                setSendMessage('')
                setSendSubject(`Tour Confirmation — ${ref}`)
                setSendCc([])
                void loadCcDefaults()
                setSendModal(true)
              }}
              className="btn btn-sm bg-blue-600 text-white border border-blue-700 hover:bg-blue-700 flex items-center gap-1.5"
            >
              <Send className="w-4 h-4" /> Email
            </button>

            {canEdit && (
              <>
                {/* Excel MC Generate — Vietnam (VN…) bookings only. Shown outside
                    edit mode too, so "Sheet updated" is seen without editing. */}
                {booking && (booking.operationCountry === 'VIETNAM' || (!booking.operationCountry && /^VN/i.test(ref))) && (
                  <ExcelMcGenerate<AgendaItem>
                    bookingRef={ref}
                    booking={booking}
                    items={items}
                    canEdit={canEdit && !agendaSealed && !saving && !generating}
                    makeItem={makeExcelItem}
                    onApply={applyExcel}
                    editing={isEditing || Boolean(pendingExcel.current)}
                    onServerChanged={() => { void loadAgenda() }}
                  />
                )}
                {/* SIC times switch — Vietnam only. Green = SIC rows carry the Settings →
                    VN SIC Pickup Times (default for a new chart); dull = off. */}
                {booking && (booking.operationCountry === 'VIETNAM' || (!booking.operationCountry && /^VN/i.test(ref))) && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sicState === 'on'}
                    onClick={toggleSicTimes}
                    disabled={agendaSealed || saving || generating || sicState === 'none' || !sicTimings.enabled}
                    className={`btn btn-sm flex items-center gap-2 border transition-colors disabled:cursor-not-allowed ${
                      sicState === 'on'
                        ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
                        : 'bg-slate-100 text-slate-400 border-slate-200 hover:bg-slate-200 hover:text-slate-500'
                    } ${sicState === 'none' || !sicTimings.enabled ? 'opacity-60' : ''}`}
                    title={
                      !sicTimings.enabled ? 'VN SIC Pickup Times are switched off in Settings'
                      : sicState === 'none' ? 'No SIC tour on this chart fits a VN SIC Pickup Times condition'
                      : agendaSealed ? 'Agenda is confirmed — unlock it to change SIC times'
                      : sicState === 'on' ? 'SIC times are ON (from Settings → VN SIC Pickup Times). Click to switch OFF — draft, review and Save'
                      : 'SIC times are OFF. Click to set every SIC tour\'s pickup window and meal from Settings — draft, review and Save'
                    }
                  >
                    <Bus className="w-4 h-4" />
                    SIC times
                    <span className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${sicState === 'on' ? 'bg-white/30' : 'bg-slate-300'}`}>
                      <span className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${sicState === 'on' ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
                    </span>
                    <span className="text-[10px] font-bold tracking-wide">{sicState === 'on' ? 'ON' : 'OFF'}</span>
                  </button>
                )}
                {isEditing && (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfDescOpen(true)}
                      disabled={!items.length}
                      className="btn btn-sm flex items-center gap-1.5 border border-sky-200 bg-gradient-to-r from-sky-50 to-cyan-50 text-sky-700 hover:from-sky-100 hover:to-cyan-100 disabled:opacity-50"
                      title="Replace every movement's description with the official one from the AppleSystem confirmation — preview first, draft only"
                    >
                      <FileCheck2 className="w-4 h-4" />
                      Confirmation Descriptions
                    </button>
                    <button
                      onClick={fillFromItinerary}
                      className="btn btn-secondary btn-sm flex items-center gap-1.5"
                      title="Fill movement descriptions from itinerary raw data"
                    >
                      <ClipboardList className="w-4 h-4" />
                      Get Raw Data
                    </button>
                    <div className="relative">
                      <Button variant="secondary" size="sm" loading={generating}
                        icon={<Wand2 className="w-4 h-4" />}
                        onClick={() => setShowUpload(v => !v)}>
                        AI Generate
                      </Button>
                      {showUpload && (
                        <div className="absolute right-0 top-10 z-20 w-80 bg-white border border-slate-200 rounded-xl shadow-lg p-4">
                          <p className="text-sm font-semibold text-slate-800 mb-1">Generate Movement Chart with AI</p>
                          <p className="text-xs text-slate-500 mb-3">
                            Upload a Travel Quotation or TC document — day topics, descriptions, and flight details are auto-extracted.
                          </p>
                          <input ref={fileInputRef} type="file" accept=".docx,.txt" className="hidden"
                            onChange={e => { const f = e.target.files?.[0]; if (f) generateFromFile(f); e.target.value = '' }} />
                          <div className="space-y-2">
                            <button onClick={() => fileInputRef.current?.click()}
                              className="w-full flex items-center gap-2 p-3 rounded-lg border-2 border-dashed border-brand-200 hover:border-brand-400 hover:bg-brand-50 transition-colors text-sm font-medium text-brand-600">
                              <Upload className="w-4 h-4" />
                              <span>Upload Travel Quotation / TC (.docx)</span>
                            </button>
                            <button onClick={() => { setShowUpload(false); generateFromBooking() }}
                              className="w-full flex items-center gap-2 p-3 rounded-lg bg-slate-50 hover:bg-slate-100 transition-colors text-sm text-slate-600">
                              <Wand2 className="w-4 h-4" /> Generate from Booking Data (uses stored TQ itinerary)
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
                {isEditing ? (
                  <Button size="sm" loading={saving} icon={<Save className="w-4 h-4" />} onClick={() => saveAgenda()}>
                    Save changes
                  </Button>
                ) : agendaSealed ? (
                  <button
                    type="button"
                    onClick={() => sealCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    className="btn btn-sm flex items-center gap-1.5 border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    title="Travel Experience confirmed this agenda. Slide the seal back open to edit it."
                  >
                    <Lock className="w-4 h-4" /> Locked · confirmed
                  </button>
                ) : (
                  <Button size="sm" icon={<Pencil className="w-4 h-4" />} onClick={() => setEditMode(true)}>
                    Edit agenda
                  </Button>
                )}
              </>
            )}
          </div>
        }
      />

      {/* Agenda check with mail — the mail thread docks on the right; the chart
          keeps the left side and stays fully editable. */}
      {mailSplit && (
        <aside
          style={{ top: mailTop }}
          className={`fixed bottom-0 right-0 z-[15] flex w-full flex-col border-l border-indigo-100 bg-white shadow-[-12px_0_32px_-16px_rgba(79,70,229,0.35)] animate-slide-up lg:animate-none ${
            mailWide ? 'lg:w-[56vw]' : 'lg:w-[44vw]'
          }`}
        >
          <BookingMailThread
            bookingRef={ref}
            variant="panel"
            liveDays={mailLiveDays}
            onJumpToDate={jumpToAgendaDate}
            onClose={toggleMailSplit}
            expanded={mailWide}
            onToggleExpand={() => setMailWide(w => { localStorage.setItem('agendaMailWide', w ? '0' : '1'); return !w })}
          />
        </aside>
      )}

      <div className={`p-8 space-y-4 transition-[margin] duration-300 ${mailSplit ? (mailWide ? 'lg:mr-[56vw] lg:p-5' : 'lg:mr-[44vw] lg:p-5') : ''}`}>

        {/* ── BOOKING INFO PANELS ── */}
        {booking && (
          <div className="space-y-2">
            {/* Booking Details — key identifiers for the movement chart */}
            <Card className="overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-brand-50 to-white border-b border-slate-100">
                <FileText className="w-4 h-4 text-brand-500" />
                <span className="text-sm font-semibold text-slate-800">Booking Details</span>
                {booking.operationCountry && (
                  <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                    <CountryFlag country={booking.operationCountry} className="w-4 h-3" />
                    {booking.tourDestination?.trim() || (booking.operationCountry !== 'ALL' ? countryLabel(booking.operationCountry as OperationCountry) : '')}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-4 gap-y-3 px-4 py-3">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5 flex items-center gap-1"><Hash className="w-3 h-3" /> Tour Ref</p>
                  <p className="text-sm font-mono font-bold text-slate-900">{booking.bookingRef}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">IS Number</p>
                  {booking.isNumber
                    ? <p className="text-sm font-mono font-semibold text-brand-600">{booking.isNumber}</p>
                    : <p className="text-sm text-slate-300">—</p>}
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">CNTL No.</p>
                  {booking.cntlNumber
                    ? <p className="text-sm font-mono font-semibold text-violet-600">{booking.cntlNumber}</p>
                    : <p className="text-sm text-slate-300">—</p>}
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5 flex items-center gap-1"><UserCheck className="w-3 h-3" /> Agent</p>
                  {booking.agent
                    ? <p className="text-sm font-semibold text-slate-800 truncate" title={booking.agent}>{booking.agent}</p>
                    : <p className="text-sm text-slate-300">—</p>}
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Agent ID</p>
                  {booking.agentBookingId
                    ? <p className="text-sm font-mono text-slate-700">{booking.agentBookingId}</p>
                    : <p className="text-sm text-slate-300">—</p>}
                </div>
              </div>
            </Card>

            {/* Agenda Confirmed seal — TE slides to confirm; locked until slid back. */}
            <div ref={sealCardRef}>
              <AgendaSealCard
                bookingRef={ref}
                refreshKey={agendaLoads}
                onChange={sealed => { setAgendaSealed(sealed); if (sealed) setEditMode(false) }}
              />
            </div>

            {/* Guest delivery — the confirmed agenda goes to the guest from D-3;
                nothing goes before TE confirms (lib/agenda-release). */}
            <AgendaReleaseCard bookingRef={ref} refreshKey={`${agendaLoads}:${agendaSealed}`} />

            {/* The guest PDF = this page's "Download with all details", drawn here
                in the background so automatic sends attach the same document
                (lib/agenda-page-pdf.ts). */}
            <AgendaPagePdfStrip
              bookingRef={ref}
              refreshKey={`${agendaLoads}:${agendaSealed}`}
              enabled={!!role && role !== 'CLIENT' && items.length > 0}
            />

            {/* Vehicle & Driver — same card as the booking page: the vehicle quoted
                (AppleSystem) / sold (Aahaas store) and the drivers assigned. */}
            <BookingVehicleCard bookingRef={ref} hotelOnly={!!booking.hotelOnly} className="" />

            {/* Passengers */}
            {booking.passengers.length > 0 && (
              <Card className="overflow-hidden">
                <div className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 transition-colors">
                  <button
                    type="button"
                    onClick={() => toggleSection('passengers')}
                    className="flex items-center gap-2 text-left"
                  >
                    <Users className="w-4 h-4 text-brand-500" />
                    <span className="text-sm font-semibold text-slate-800">Passengers</span>
                    <span className="inline-flex items-center gap-1 text-xs text-slate-400 font-normal">
                      {booking.paxAdults} adult{booking.paxAdults !== 1 ? 's' : ''}{booking.paxChildren > 0 ? ` · ${booking.paxChildren} child${booking.paxChildren !== 1 ? 'ren' : ''}` : ''}{booking.paxInfants > 0 ? ` · ${booking.paxInfants} infant${booking.paxInfants !== 1 ? 's' : ''}` : ''}
                    </span>
                  </button>
                  {isEditing && (
                    <button
                      type="button"
                      onClick={openPassengerCountEditor}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 font-normal hover:text-brand-600 transition-colors ml-3"
                      aria-label="Edit passenger counts"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit
                    </button>
                  )}
                  {expandedSection === 'passengers' ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                </div>
                {/* Dietary needs — always visible, even with the card collapsed */}
                {paxWithDiet.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 px-4 py-2 border-t border-emerald-100 bg-gradient-to-r from-emerald-50 via-lime-50 to-amber-50">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 mr-1">
                      <Utensils className="w-3.5 h-3.5" />
                      {paxWithDiet.length} guest{paxWithDiet.length !== 1 ? 's' : ''} with meal needs
                    </span>
                    {paxWithDiet.map(g => (
                      <span key={g.id} className="inline-flex items-center gap-1 text-[11px] bg-white/80 border border-emerald-200 rounded-full px-2 py-0.5 text-slate-700">
                        <span className="font-semibold">{g.name}</span>
                        <span className="text-emerald-700">{[...g.prefs, ...(g.dietNote ? [g.dietNote] : [])].join(' · ')}</span>
                      </span>
                    ))}
                  </div>
                )}
                {expandedSection === 'passengers' && (
                  <div className="border-t border-slate-100 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-xs text-slate-500 uppercase tracking-wide">
                          <th className="px-4 py-2 text-left font-semibold">Name</th>
                          <th className="px-4 py-2 text-left font-semibold">Type</th>
                          {booking.passengers.some(p => p.type === 'CHILD' && p.age != null) && (
                            <th className="px-4 py-2 text-left font-semibold">Age</th>
                          )}
                          <th className="px-4 py-2 text-left font-semibold">Meal Preference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {booking.passengers.map(p => (
                          <tr key={p.id} className={p.isLead ? 'bg-brand-50' : ''}>
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {p.name}{p.isLead && <span className="ml-1.5 text-[10px] font-bold text-brand-600 bg-brand-100 px-1.5 py-0.5 rounded">LEAD</span>}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500">{p.type ?? 'ADULT'}</td>
                            {booking.passengers.some(p => p.type === 'CHILD' && p.age != null) && (
                              <td className="px-4 py-2.5 text-slate-500">
                                {p.type === 'CHILD' && p.age != null
                                  ? <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">{p.age} yrs</span>
                                  : '—'}
                              </td>
                            )}
                            <td className="px-4 py-2.5 text-slate-500">
                              {(() => {
                                const m = paxMeals.find(x => x.id === p.id)
                                if (!m || (m.prefs.length === 0 && !m.note)) return '—'
                                return (
                                  <div className="flex flex-col gap-1">
                                    {m.prefs.length > 0 && (
                                      <div className="flex flex-wrap gap-1">
                                        {m.prefs.map(v => (
                                          <span key={v} className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">{v}</span>
                                        ))}
                                      </div>
                                    )}
                                    {m.note && (
                                      <span className="inline-flex items-start gap-1 text-xs text-amber-800 bg-gradient-to-r from-amber-50 to-rose-50 border border-amber-200 px-1.5 py-0.5 rounded max-w-xs whitespace-pre-line">
                                        <Sparkles className="w-3 h-3 mt-0.5 flex-shrink-0 text-amber-500" />
                                        <span><span className="font-semibold">Special note:</span> {m.note}</span>
                                      </span>
                                    )}
                                  </div>
                                )
                              })()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}

            {/* Flights */}
            {booking.flights.length > 0 && (
              <Card className="overflow-hidden">
                <button onClick={() => toggleSection('flights')}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-2">
                    <Plane className="w-4 h-4 text-sky-500" />
                    <span className="text-sm font-semibold text-slate-800">Flights</span>
                    <span className="text-xs text-slate-400 font-normal">{booking.flights.length} segment{booking.flights.length !== 1 ? 's' : ''}</span>
                  </div>
                  {expandedSection === 'flights' ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                </button>
                {expandedSection === 'flights' && (
                  <div className="border-t border-slate-100 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-xs text-slate-500 uppercase tracking-wide">
                          <th className="px-4 py-2 text-left font-semibold">Flight</th>
                          <th className="px-4 py-2 text-left font-semibold">Date</th>
                          <th className="px-4 py-2 text-left font-semibold">From</th>
                          <th className="px-4 py-2 text-left font-semibold">Dep.</th>
                          <th className="px-4 py-2 text-left font-semibold">To</th>
                          <th className="px-4 py-2 text-left font-semibold">Arr.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {booking.flights.map(f => (
                          <tr key={f.id}>
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{f.flightNo}</td>
                            <td className="px-4 py-2.5 text-slate-600">{formatDate(f.date)}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{f.fromApt}</td>
                            <td className="px-4 py-2.5 text-slate-600">{f.depTime ?? '—'}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{f.toApt}</td>
                            <td className="px-4 py-2.5 text-slate-600">{f.arrTime ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}

            {/* Accommodations */}
            {booking.accommodations.length > 0 && (
              <Card className="overflow-hidden">
                <button onClick={() => toggleSection('accommodations')}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-2">
                    <Hotel className="w-4 h-4 text-indigo-500" />
                    <span className="text-sm font-semibold text-slate-800">Accommodation</span>
                    <span className="text-xs text-slate-400 font-normal">{booking.accommodations.length} hotel{booking.accommodations.length !== 1 ? 's' : ''}</span>
                  </div>
                  {expandedSection === 'accommodations' ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                </button>
                {expandedSection === 'accommodations' && (
                  <div className="border-t border-slate-100 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-xs text-slate-500 uppercase tracking-wide">
                          <th className="px-4 py-2 text-left font-semibold">Hotel</th>
                          <th className="px-4 py-2 text-left font-semibold">City</th>
                          <th className="px-4 py-2 text-left font-semibold">Check-in</th>
                          <th className="px-4 py-2 text-left font-semibold">Check-out</th>
                          <th className="px-4 py-2 text-left font-semibold">Nights</th>
                          <th className="px-4 py-2 text-left font-semibold">Room</th>
                          {/* Meal column only shown if any accommodation has mealType set */}
                          {booking.accommodations.some(a => a.mealType) && (
                            <th className="px-4 py-2 text-left font-semibold">Meal</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {booking.accommodations.map(a => (
                          <tr key={a.id}>
                            <td className="px-4 py-2.5 font-medium text-slate-900">{a.hotel}</td>
                            <td className="px-4 py-2.5 text-slate-600">{a.city}</td>
                            <td className="px-4 py-2.5 text-slate-600">{formatDate(a.checkIn)}</td>
                            <td className="px-4 py-2.5 text-slate-600">{formatDate(a.checkOut)}</td>
                            <td className="px-4 py-2.5 text-slate-500">{a.nights}</td>
                            <td className="px-4 py-2.5 text-slate-500">{a.roomType ?? '—'}</td>
                            {booking.accommodations.some(ac => ac.mealType) && (
                              <td className="px-4 py-2.5 text-slate-500">{a.mealType ?? '—'}</td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}

            {/* Emergency Contacts */}
            {booking.emergencyContacts.length > 0 && (
              <Card className="overflow-hidden">
                <button onClick={() => toggleSection('emergency')}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-red-500" />
                    <span className="text-sm font-semibold text-slate-800">Emergency Contacts</span>
                    <span className="text-xs text-slate-400 font-normal">{booking.emergencyContacts.length} contact{booking.emergencyContacts.length !== 1 ? 's' : ''}</span>
                  </div>
                  {expandedSection === 'emergency' ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                </button>
                {expandedSection === 'emergency' && (
                  <div className="border-t border-slate-100">
                    <div className="px-4 py-3 flex flex-wrap gap-3">
                      {booking.emergencyContacts.map(ec => (
                        <div key={ec.id} className="flex items-center gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                          <Phone className="w-3.5 h-3.5 text-red-400" />
                          <div>
                            <p className="text-sm font-semibold text-red-800">{ec.name}</p>
                            <p className="text-xs text-red-600">{ec.phone ?? '—'}{ec.role ? ` · ${ec.role}` : ''}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            )}
          </div>
        )}

        {/* ── AI GENERATING OVERLAY ── */}
        {generating && (
          <AgendaBuildingCard
            startedAt={autoGenBusy ? autoGen?.startedAt ?? null : null}
            background={autoGenBusy && autoGen?.trigger !== 'page-open'}
          />
        )}

        {/* ── BUILT AUTOMATICALLY NOTE ── (until someone saves over it) */}
        {!generating && items.length > 0 && autoGen?.state === 'done' && autoGen.finishedAt
          && (!loadedAgendaAt.current || Date.parse(loadedAgendaAt.current) <= Date.parse(autoGen.finishedAt) + 5_000) && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-violet-200 bg-gradient-to-r from-violet-50 to-white px-4 py-2.5 text-sm">
            <Sparkles className="w-4 h-4 text-violet-500 flex-shrink-0" />
            <span className="text-violet-900 font-medium">Built automatically by AI</span>
            <span className="text-violet-700/80">
              {autoGen.trigger === 'page-open' ? 'when this chart was first opened' : 'in the background after the booking was created'}
              {' · '}{new Date(autoGen.finishedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              {typeof autoGen.items === 'number' ? ` · ${autoGen.items} movements` : ''}
            </span>
            <span className="ml-auto text-xs text-violet-500">Review times &amp; points before reconfirming</span>
          </div>
        )}

        {/* ── LATE FLIGHT DETAILS → EMPTY AIRPORT MEETING TIMES ──
            lib/agenda-flight-time-sync.ts. Only ever fills an empty time. */}
        {!generating && items.length > 0 && (
          <FlightTimeFillPanel
            bookingRef={ref}
            items={items}
            isEditing={isEditing}
            canEdit={canEdit}
            isAdmin={isAdmin}
            onReload={() => { void loadAgenda() }}
            onAutoRows={setAutoFlightRows}
            onApplyLocal={(fills: LocalFill[]) => {
              const byId = new Map(fills.map(f => [f.itemId, f]))
              setItems(is => is.map(x => {
                const f = x.id ? byId.get(x.id) : undefined
                if (!f || x.meetingTime.trim()) return x
                return {
                  ...x,
                  meetingTime: f.meetingTime,
                  ...(f.timeTo !== undefined && !x.timeFrom && !x.timeTo ? { timeFrom: f.timeFrom ?? '', timeTo: f.timeTo ?? '' } : {}),
                }
              }))
            }}
          />
        )}

        {/* ── SIC PICKUP BY HOTEL ── lib/no-sic-stays.ts (QA #24) */}
        {!generating && booking && booking.accommodations.length > 0 && (
          <NoSicStaysPanel
            stays={booking.accommodations}
            items={items}
            state={noSicStays}
            onHover={setNoSicHoverKey}
            onSwitch={key => switchNoSicLines(key)}
          />
        )}

        {/* ── EMPTY STATE ── */}
        {!generating && items.length === 0 && (
          <Card className="p-12 text-center">
            <MapPin className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-slate-500 font-medium mb-2">No movement items yet</p>
            {isEditing && <p className="text-slate-400 text-sm">Use &quot;AI Generate&quot; above to regenerate, or add items manually</p>}
          </Card>
        )}

        {/* Includes an amendment / regenerate left without a movement. */}
        {!generating && unplacedIncludes.length > 0 && (
          <UnplacedIncludesNotice
            items={unplacedIncludes.filter(u => !u.id || !discardIncludeIds.has(u.id))}
            onDiscard={isEditing ? id => setDiscardIncludeIds(prev => new Set(prev).add(id)) : undefined}
          />
        )}

        {/* VN Vendor Sync panel (Excel checklist → Tour Vendor) retired 2026-11-12. */}

        {/* VN Services board — the trip's transport / restaurants / hotels / cruises / tickets. */}
        {!generating && isVnBooking && items.some(x => x.id) && (
          <ServicesBoard
            state={vnServices}
            booking={vnBookingCtx}
            movements={items}
            canEdit={canAssign}
            onOpen={openVnService}
            onSendEmail={openSupplierRequest}
            onBulk={() => setBulkTarget({})}
          />
        )}
        {isVnBooking && (
          <BulkServices
            target={bulkTarget}
            onClose={() => setBulkTarget(null)}
            movements={items}
            booking={vnBookingCtx}
            state={vnServices}
            bookingRef={ref}
            myEmail={session?.user?.email ?? null}
            onEditEmail={(providerName, ids) => setRequestPanel({ providerName, preselect: ids })}
          />
        )}
        {isVnBooking && (
          <ServiceEditor
            myEmail={session?.user?.email ?? null}
            target={svcTarget}
            onClose={() => setSvcTarget(null)}
            booking={vnBookingCtx}
            state={vnServices}
            canEdit={canAssign}
            onSendEmail={emailVnSupplier}
          />
        )}
        {isVnBooking && (
          <RequestPanel
            target={requestPanel}
            onClose={() => setRequestPanel(null)}
            state={vnServices}
            bookingRef={ref}
            myEmail={session?.user?.email ?? null}
            canEdit={canAssign}
            onOpenService={openVnService}
          />
        )}

        {/* ── MOVEMENT ITEMS ── */}
        {!generating && items.map((item, i) => {
          // A type made in Agenda settings has its own colour and icon; one typed
          // straight into a line is a plain badge.
          const addedType  = isBuiltInServiceType(item.serviceType) ? undefined : addedTypeByKey.get(typeKey(item.serviceType))
          const svcType    = SERVICE_TYPES.find(s => s.value === item.serviceType)
            ?? (item.serviceType.trim()
              ? { value: item.serviceType, label: item.serviceType, color: addedType?.color ?? 'gray' as const, icon: addedType ? TYPE_ICON[addedType.icon] : MapPin }
              : undefined)
          const isAssigning = assigningIdx === i
          // Stay marked "No SIC pickup" on this booking → SIC Tour / SIC Transfer not offered.
          const noSic = booking ? noSicStayFor(item, booking.accommodations, noSicStays.marks) : null
          const noSicHovered = !!noSicHoverKey && !!booking
            && staysForRow(item, booking.accommodations).some(s => stayKeyOf(s) === noSicHoverKey)
          const detailsOpen = expandedDetails.has(i)

          return (
           <Fragment key={i}>
            {/* Insert-between affordance (also covers inserting before the first item) */}
            {renderInsertZone(i)}
            {/* data-agenda-date: the mail check's "show this day" jumps here */}
            <div data-agenda-date={item.date} className="scroll-mt-32">
            <Card
              className={`overflow-hidden transition-all ${
                dragIndex === i ? 'opacity-40' : ''
              } ${
                dragOverIndex === i && dragIndex !== null && dragIndex !== i
                  ? 'ring-2 ring-brand-400 ring-offset-1'
                  : noSicHovered ? `ring-2 ring-offset-1 ${noSic ? 'ring-rose-300' : 'ring-sky-300'}` : ''
              }`}
            >
              <div
                className="flex"
                onDragOver={isEditing ? (e) => { e.preventDefault(); if (dragOverIndex !== i) setDragOverIndex(i) } : undefined}
                onDrop={isEditing ? (e) => {
                  e.preventDefault()
                  if (dragIndex !== null) moveItem(dragIndex, i)
                  setDragIndex(null); setDragOverIndex(null)
                } : undefined}
              >
                {isEditing && (
                  <div
                    draggable
                    onDragStart={(e) => { setDragIndex(i); e.dataTransfer.effectAllowed = 'move' }}
                    onDragEnd={() => { setDragIndex(null); setDragOverIndex(null) }}
                    title="Drag to reorder — dates stay with the position"
                    className="w-7 flex-shrink-0 flex items-center justify-center bg-slate-50 border-r border-slate-100 cursor-grab active:cursor-grabbing hover:bg-slate-100 transition-colors"
                  >
                    <GripVertical className="w-4 h-4 text-slate-300" />
                  </div>
                )}
                {(() => {
                  const strip = SERVICE_STRIP[item.serviceType]
                    ?? (addedType ? { ...TYPE_LOOK[addedType.color], icon: TYPE_ICON[addedType.icon] } : undefined)
                  return (
                    <div className={`w-9 flex-shrink-0 flex items-start justify-center pt-4 ${strip?.bg ?? 'bg-slate-200'}`}>
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center ${strip?.iconBg ?? 'bg-slate-100'} ${strip?.iconColor ?? 'text-slate-500'}`}>
                        {strip ? <strip.icon className="w-3.5 h-3.5" /> : <MapPin className="w-3.5 h-3.5" />}
                      </span>
                    </div>
                  )
                })()}

                <div className="flex-1 p-5">
                  {isEditing ? (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                        <div>
                          <label className="form-label text-xs">Date</label>
                          {/* min/max keep the year to four digits — the browser
                              otherwise accepts a stray keystroke as year 82026,
                              which the database cannot store. */}
                          <input type="date" className="form-input text-sm py-1.5" value={item.date}
                            min="1900-01-01" max="2200-12-31"
                            onChange={e => setItems(is => is.map((x, j) => j === i ? { ...x, date: e.target.value } : x))} />
                        </div>
                        <div>
                          <label className="form-label text-xs">Meeting Time</label>
                          {/* Explicit AM/PM rather than <input type="time">, which
                              renders on the browser's locale — the same pickup
                              read as "15:45" on one desk and "3:45 PM" on another. */}
                          <TimeInput
                            className="form-input text-sm py-1.5 w-full"
                            value={item.meetingTime}
                            onChange={v => setItems(is => is.map((x, j) => j === i ? { ...x, meetingTime: v } : x))}
                          />
                        </div>
                        <div>
                          <label className="form-label text-xs">Service Type</label>
                          {/* Type to search, or type a new one — a type that is not
                              in the list is saved as typed and offered to the whole
                              desk from then on (see lib/service-types). */}
                          <ComboInput
                            className="form-input text-sm py-1.5"
                            selectOnFocus
                            placeholder="Type or pick a service type"
                            // Near-miss rows (the 40 "…another vendo" ones) read as the real label.
                            value={serviceTypeLabel(item.serviceType) || item.serviceType}
                            // This row's own half-typed text is not a suggestion.
                            options={serviceTypeOptions.filter(o =>
                              (o !== item.serviceType.trim() || savedCustomServiceTypes.includes(o) || addedTypeByKey.has(typeKey(o))) &&
                              !(noSic && sicPickupLabels.has(o)))}
                            onChange={text => {
                              // A built-in label (any case) becomes its code; anything
                              // else is kept exactly as typed — the server tidies it.
                              const code = normaliseServiceType(text)
                              const next = code && isBuiltInServiceType(code) ? code
                                // Same for a type made in settings; a trailing space is still being typed.
                                : text === text.trim() ? addedTypeByKey.get(typeKey(text))?.name ?? text : text
                              editRowText(i, { serviceType: next })
                            }}
                          />
                          {item.serviceType.trim() && !isBuiltInServiceType(item.serviceType) && !addedType && (
                            <p className="mt-0.5 text-[10px] text-amber-600">{retiredTypeKeys.has(typeKey(item.serviceType))
                              ? 'No longer in the list. This line keeps it until you change it.'
                              : 'Custom type — saved as typed and added to the list'}</p>
                          )}
                          {noSic && (
                            isSicPickupType(item.serviceType)
                              ? (
                                <p className="mt-0.5 text-[10px] font-semibold text-rose-600" title={noSic.mark.note || undefined}>
                                  No SIC pickup at {noSic.stay.hotel}
                                  {noSicSwapFor(item.serviceType) && (
                                    <button type="button" onClick={() => switchNoSicLines(null, i)}
                                      className="ml-1 underline underline-offset-2 hover:text-rose-800">
                                      → {SERVICE_TYPE_LABELS[noSicSwapFor(item.serviceType)!]}
                                    </button>
                                  )}
                                </p>
                              )
                              : <p className="mt-0.5 text-[10px] text-slate-500" title={noSic.mark.note || undefined}>SIC not offered — no SIC pickup at {noSic.stay.hotel}</p>
                          )}
                        </div>
                        {isSicType(item.serviceType) && (
                          <>
                            <div>
                              <label className="form-label text-xs">Time From</label>
                              <TimeInput
                                className="form-input text-sm py-1.5 w-full"
                                value={item.timeFrom}
                                onChange={v => setItems(is => is.map((x, j) => j === i ? { ...x, timeFrom: v } : x))}
                              />
                            </div>
                            <div>
                              <label className="form-label text-xs">Time To</label>
                              <TimeInput
                                className="form-input text-sm py-1.5 w-full"
                                value={item.timeTo}
                                onChange={v => setItems(is => is.map((x, j) => j === i ? { ...x, timeTo: v } : x))}
                              />
                            </div>
                          </>
                        )}
                        <div>
                          <label className="form-label text-xs">Meal Plan</label>
                          {/* Type to search (full name or code — "BL" finds
                              "Breakfast, Lunch"), or type a new one: it is saved
                              as typed and offered in this list from then on. */}
                          <ComboInput
                            className="form-input text-sm py-1.5"
                            selectOnFocus
                            value={item.mealPlan}
                            onChange={v => setItems(is => is.map((x, j) => j === i ? { ...x, mealPlan: v } : x))}
                            // This row's own half-typed text is not a suggestion.
                            options={[
                              ...MEAL_PLAN_OPTIONS,
                              ...extraMealPlans.filter(o => o !== item.mealPlan.trim() || !isNewMealPlan(o)),
                            ]}
                            placeholder="Breakfast / Lunch / Dinner"
                          />
                          {isNewMealPlan(item.mealPlan) && (
                            <p className="mt-0.5 text-[10px] text-amber-600">New meal plan — saved as typed and added to the list</p>
                          )}
                        </div>

                        {/* Route & activity — given their own full-width band because
                            activity names for multi-attraction packages run long. */}
                        <div className="col-span-full grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 mt-1 border-t border-slate-100">
                          <div>
                            <label className="form-label text-xs">Location</label>
                            <ComboInput className="form-input text-sm py-1.5" value={item.location}
                              options={routeOptions.location}
                              onChange={v => editRowText(i, { location: v })} />
                          </div>
                          <div>
                            <label className="form-label text-xs">From</label>
                            <ComboInput className="form-input text-sm py-1.5" value={item.fromPoint}
                              options={routeOptions.fromPoint}
                              onChange={v => setItems(is => is.map((x, j) => j === i ? { ...x, fromPoint: v } : x))} />
                          </div>

                          <div className="sm:col-span-2">
                            <div className="flex items-baseline justify-between mb-1">
                              <label className="form-label text-xs mb-0">To / Activity</label>
                              <span className={`text-[11px] tabular-nums ${item.toPoint.length > 400 ? 'text-amber-600' : 'text-slate-400'}`}>
                                {item.toPoint.length} chars
                              </span>
                            </div>
                            <ComboInput
                              multiline
                              className="form-textarea text-sm py-1.5 leading-relaxed"
                              value={item.toPoint}
                              options={routeOptions.toPoint}
                              onChange={v => editRowText(i, { toPoint: v })}
                              placeholder="Destination, or the full activity / package name — type anything; the list is only a shortcut"
                            />
                            <SoldLineStrip line={soldByRow[i]} className="mt-1.5" />
                          </div>
                        </div>

                        {/* Details / Timings — expandable with AI button */}
                        <div className="col-span-2 sm:col-span-3 lg:col-span-4">
                          <div className="flex items-center justify-between mb-1">
                            <label className="form-label text-xs mb-0">Details / Timings (Pickup &amp; Drop)</label>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => refreshSourceDescription(i)}
                                disabled={sourceDescribingIdx === i}
                                title="Fetch the latest official description — from AppleSystem, or for an Aahaas B2C booking the product description shown on the Aahaas admin. This only changes the unsaved draft."
                                className="flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:text-sky-800 disabled:opacity-50"
                              >
                                {sourceDescribingIdx === i
                                  ? <Loader2 className="w-3 h-3 animate-spin" />
                                  : <RefreshCw className="w-3 h-3" />}
                                Refresh API
                              </button>
                              <button
                                type="button"
                                onClick={() => aiDescribeItem(i)}
                                disabled={describingIdx === i}
                                className="flex items-center gap-1 text-[11px] font-medium text-violet-600 hover:text-violet-800 disabled:opacity-50"
                              >
                                {describingIdx === i
                                  ? <Loader2 className="w-3 h-3 animate-spin" />
                                  : <Sparkles className="w-3 h-3" />}
                                AI Describe
                              </button>
                            </div>
                          </div>
                          <textarea
                            className="form-textarea text-sm py-1.5 resize h-auto"
                            rows={2}
                            value={item.details}
                            onChange={e => editRowText(i, { details: e.target.value })}
                            placeholder="Describe pickup time, drop-off location, transfer details…"
                          />

                          {/* Linked flight — matched live from the booking's flight
                              table by date and airport, never stored on the item, so
                              an airline reschedule is reflected the moment the flight
                              row is corrected. See lib/agenda-flight-link.ts. */}
                          {(() => {
                            const link = linkFlight(item, (booking?.flights ?? []) as LinkableFlight[], pickupRules)
                            if (!link) return null
                            const transfer = transferDescription(link)
                            const already = item.details.includes(link.flight.flightNo.trim())
                            return (
                              <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-500">
                                      <Plane className="w-3 h-3" />
                                      {link.role === 'departure' ? 'Departure flight'
                                        : link.role === 'arrival' ? 'Arrival flight'
                                        : 'Flight sector'}
                                    </p>
                                    <p className="text-xs font-medium text-indigo-900 mt-0.5 break-words">
                                      {flightLine(link.flight)}
                                    </p>
                                    {link.suggestedPickup && (
                                      <p className="text-[11px] text-indigo-700 mt-0.5 flex flex-wrap items-center gap-1">
                                        {link.role === 'arrival' ? 'Suggested meeting' : 'Suggested pickup'} {to12h(link.suggestedPickup)} ·
                                        {/* The buffer comes from Settings → Airport Pickup Timings; admins can jump there. */}
                                        {isAdmin ? (
                                          <a
                                            href="/dashboard/admin/config#setting-airport-pickup"
                                            target="_blank"
                                            rel="noreferrer"
                                            title="Change in Settings → Airport Pickup Timings"
                                            className="inline-flex items-center gap-0.5 rounded px-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-800 font-medium"
                                          >
                                            {link.bufferLabel} {link.role === 'arrival' ? 'after landing' : 'before departure'}
                                            <Settings2 className="w-2.5 h-2.5" />
                                          </a>
                                        ) : (
                                          <span>{link.bufferLabel} {link.role === 'arrival' ? 'after landing' : 'before departure'}</span>
                                        )}
                                        {link.airportRule && (
                                          <span
                                            title="A city / airport exception on Settings → Airport Pickup Timings set this buffer"
                                            className="inline-flex items-center gap-0.5 rounded-full px-1.5 bg-amber-100 text-amber-800 text-[10px] font-semibold"
                                          >
                                            <MapPin className="w-2.5 h-2.5" /> {link.airportRule} rule
                                          </span>
                                        )}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex flex-col items-end gap-1 flex-shrink-0">
                                    {already ? (
                                      <button
                                        type="button"
                                        onClick={() => setItems(is => is.map((x, j) => j === i
                                          ? { ...x, details: removeTransferDescription(x.details, link) }
                                          : x))}
                                        className="text-[11px] font-medium text-rose-600 hover:text-rose-800 whitespace-nowrap"
                                        title="Remove the flight wording from Details / Timings"
                                      >
                                        Remove from details
                                      </button>
                                    ) : transfer && (
                                      <button
                                        type="button"
                                        onClick={() => setItems(is => is.map((x, j) => j === i
                                          ? { ...x, details: [x.details.trim(), transfer].filter(Boolean).join(' ') }
                                          : x))}
                                        className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
                                      >
                                        Add to details
                                      </button>
                                    )}
                                    {link.suggestedPickup && item.meetingTime !== link.suggestedPickup && (
                                      <button
                                        type="button"
                                        onClick={() => setItems(is => is.map((x, j) => j === i
                                          ? { ...x, meetingTime: link.suggestedPickup as string }
                                          : x))}
                                        className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
                                      >
                                        Use as meeting time
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )
                          })()}
                        </div>

                        {/* Includes — Vietnam SIC Transfer / Private Tour only. Sits in
                            the two columns the Details box leaves free on a wide
                            screen; each include is paid separately in Accounts. */}
                        {takesIncludes(item.serviceType, booking?.operationCountry) && (
                          <div className="col-span-2 sm:col-span-3 lg:col-span-2">
                            {includesReady ? (
                              <IncludePicker
                                value={item.includes ?? []}
                                onChange={next => setItems(is => is.map((x, j) => j === i ? { ...x, includes: next } : x))}
                                activity={item.toPoint}
                                bookingRef={ref}
                              />
                            ) : (
                              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2 text-[11px] text-slate-400">
                                Includes are not available yet — the includes tables have not been set up on this database.
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex items-start gap-2 justify-end col-span-full mt-1">
                          <button onClick={() => setItems(is => is.filter((_, j) => j !== i))}
                            className="text-red-400 hover:text-red-600 mb-1">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {canAssign && (
                        <div className="mt-3 pt-3 border-t border-slate-100 flex items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                          {resolveNoDriverNeeded(item) ? (
                            <span className="flex items-center gap-2 text-xs bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-slate-700 font-medium">
                              <UserX className="w-3.5 h-3.5 text-slate-500" />
                              No driver needed from the ground team
                            </span>
                          ) : item.isHotelOnly ? (
                            <span className="flex items-center gap-2 text-xs bg-pink-50 border border-pink-200 rounded-lg px-3 py-2 text-pink-700 font-medium">
                              <Hotel className="w-3.5 h-3.5 text-pink-500" />
                              Hotel only — no driver required
                            </span>
                          ) : item.isLeisure ? (
                            <span className="flex items-center gap-2 text-xs bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-amber-700 font-medium">
                              <Palmtree className="w-3.5 h-3.5 text-amber-500" />
                              Leisure day — no driver required
                              <LeisureAutoChip phrase={item.leisureAuto} />
                            </span>
                          ) : (item.assignment?.driverName || item.assignment?.vendorId) ? (
                            item.assignment.vendorId ? (
                              <div className="flex items-center gap-2 text-xs bg-violet-50 border border-violet-100 rounded-lg px-3 py-2">
                                <Building2 className="w-3.5 h-3.5 text-violet-500 flex-shrink-0" />
                                <span className="font-semibold text-violet-700">{item.assignment.vendorName}</span>
                                {item.assignment.driverName ? (
                                  <>
                                    <span className="text-slate-400">·</span>
                                    <span className="font-medium text-slate-700">{item.assignment.driverName}</span>
                                  </>
                                ) : (
                                  <span className="text-violet-400 italic">Awaiting driver</span>
                                )}
                                {item.assignment.driverPhone && (
                                  <span className="text-slate-500 flex items-center gap-1">
                                    <Phone className="w-3 h-3" />{item.assignment.driverPhone}
                                  </span>
                                )}
                                {item.assignment.vehiclePlate && (
                                  <span className="font-mono text-slate-600">{item.assignment.vehicleType} {item.assignment.vehiclePlate}</span>
                                )}
                                {item.assignment.driverRate != null && (
                                  <span className="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">
                                    {item.assignment.rateCurrency ?? 'USD'} {Number(item.assignment.driverRate).toFixed(0)}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <button
                                onClick={() => openDriverView(item.assignment)}
                                className="flex items-center gap-3 text-xs bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 hover:bg-blue-100 transition-colors"
                              >
                                <Car className="w-3.5 h-3.5 text-blue-500" />
                                <span className="font-medium text-blue-700">{item.assignment.driverName}</span>
                                {item.assignment.driverPhone && (
                                  <span className="text-slate-500 flex items-center gap-1">
                                    <Phone className="w-3 h-3" />{item.assignment.driverPhone}
                                  </span>
                                )}
                                {item.assignment.vehiclePlate && (
                                  <span className="font-mono text-slate-600">{item.assignment.vehicleType} {item.assignment.vehiclePlate}</span>
                                )}
                                {item.assignment.driverRate != null && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">
                                    {item.assignment.rateCurrency ?? 'USD'} {Number(item.assignment.driverRate).toFixed(0)}
                                  </span>
                                )}
                                <Eye className="w-3 h-3 text-blue-400" />
                              </button>
                            )
                          ) : (
                            <span className="text-xs text-slate-400 italic">No driver assigned</span>
                          )}
                          {!item.isLeisure && !item.isHotelOnly && !item.leisureLocked && (
                            <LeisureHint item={item} onMark={() => toggleNoDriver(i, 'leisure')} />
                          )}
                          {needsDriver(item) && (item.assignment?.driverName || item.assignment?.vendorId) && (
                            <RemoveDriverChip busy={removingDriverIdx === i} onRemove={() => removeDriver(i)} />
                          )}
                          {needsDriver(item) && <PartnerChips assignment={item.assignment} vendorFromSheet={Boolean(item.id && sheetVendorIds.has(item.id))} />}
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {waEnabled && (
                              <MovementWhatsAppButton
                                summary={item.id ? waSummary[item.id] : undefined}
                                disabledReason={item.id ? null : 'Save the chart first — a new movement has nothing saved to send yet'}
                                onClick={() => setWaItemIdx(i)}
                              />
                            )}
                            <NoDriverButtons item={item} onToggle={kind => toggleNoDriver(i, kind)} />
                            {needsDriver(item) && (
                              <Button variant="secondary" size="sm" icon={<Car className="w-3.5 h-3.5" />}
                                onClick={() => openAssignPanel(i)}>
                                {(item.assignment?.driverName || item.assignment?.vendorId) ? 'Re-assign' : 'Assign Driver'}
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    // ── READ-ONLY VIEW ──
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">
                            {formatDate(item.date)} · {item.location}
                          </span>
                          {svcType && (
                            <Badge color={svcType.color}>
                              <span className="flex items-center gap-1">
                                <svcType.icon className="w-3 h-3" />
                                {svcType.label}
                              </span>
                            </Badge>
                          )}
                          {noSic && (
                            <span
                              title={`${noSic.stay.hotel} ${noSic.mark.fromList ? 'is on the no-SIC list in Agenda settings' : 'is marked "No SIC pickup" on this booking'}${noSic.mark.note ? ` — ${noSic.mark.note}` : ''}`}
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                                isSicPickupType(item.serviceType)
                                  ? 'bg-rose-100 text-rose-700 border-rose-300'
                                  : 'bg-rose-50 text-rose-600 border-rose-200'
                              }`}
                            >
                              <BusFront className="w-3 h-3" />
                              {isSicPickupType(item.serviceType) ? 'No SIC pickup here — change type' : 'No SIC pickup'}
                            </span>
                          )}
                          {resolveNoDriverNeeded(item) && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-300">
                              <UserX className="w-3 h-3" />
                              {NO_DRIVER_NEEDED_LABEL}
                            </span>
                          )}
                          {item.isLeisure && !resolveNoDriverNeeded(item) && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                              <Palmtree className="w-3 h-3" />
                              Leisure Day
                            </span>
                          )}
                          {item.isHotelOnly && !resolveNoDriverNeeded(item) && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-pink-100 text-pink-700 border border-pink-200">
                              <Hotel className="w-3 h-3" />
                              Hotel Only
                            </span>
                          )}
                          {/* Only show meal plan badge if it has a value */}
                          {normalizeMealPlan(item.mealPlan) && (
                            <Badge color="amber">{normalizeMealPlan(item.mealPlan)}</Badge>
                          )}
                          {/* Meal movement → remind whoever books it about the guests' diets */}
                          {paxWithDiet.length > 0 && (normalizeMealPlan(item.mealPlan) || /MEAL/.test(item.serviceType ?? '')) && (
                            <span
                              title={dietTooltip}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
                            >
                              <Utensils className="w-3 h-3" />
                              {dietBadgeText}
                            </span>
                          )}
                          {item.meetingTime && (
                            <span className="text-xs text-slate-500">Meet: {to12h(item.meetingTime)}</span>
                          )}
                          {item.meetingTime && autoFlightRows.get(flightTimeRowKey(item)) === item.meetingTime && (
                            <span
                              title="Set automatically from the flight details when they were added (Settings → Airport Pickup Timings)"
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200"
                            >
                              <Plane className="w-2.5 h-2.5" /> from flight
                            </span>
                          )}
                          {isSicType(item.serviceType) && (item.timeFrom || item.timeTo) && (
                            <span className="text-xs text-slate-500">{range12h(item.timeFrom, item.timeTo)}</span>
                          )}
                        </div>

                        {item.toPoint && (
                          <p className="text-sm text-slate-700 mt-1">
                            {item.fromPoint && <span className="text-slate-400">{item.fromPoint} → </span>}
                            {item.toPoint}
                          </p>
                        )}

                        <SoldLineStrip line={soldByRow[i]} className="mt-1.5" />

                        {takesIncludes(item.serviceType, booking?.operationCountry) && (
                          <IncludeChips value={item.includes ?? []} />
                        )}

                        {/* Same derived flight link the editor shows, read-only. */}
                        {(() => {
                          const link = linkFlight(item, (booking?.flights ?? []) as LinkableFlight[], pickupRules)
                          if (!link) return null
                          return (
                            <p className="mt-1 flex items-start gap-1.5 text-xs text-indigo-700">
                              <Plane className="w-3 h-3 mt-0.5 flex-shrink-0" />
                              <span className="break-words">
                                {flightLine(link.flight)}
                                {link.suggestedPickup && ` · ${link.role === 'arrival' ? 'meet' : 'pickup'} ${to12h(link.suggestedPickup)}`}
                              </span>
                            </p>
                          )
                        })()}

                        {/* Expandable Details & Timings section */}
                        {item.details && item.details.trim() !== '' && (
                          <div className="mt-2">
                            <button
                              onClick={() => toggleDetails(i)}
                              className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700 transition-colors"
                            >
                              <Info className="w-3.5 h-3.5" />
                              Details &amp; Timings
                              {detailsOpen
                                ? <ChevronUp className="w-3 h-3" />
                                : <ChevronDown className="w-3 h-3" />}
                            </button>
                            {detailsOpen && (
                              <p className="mt-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2 leading-relaxed">
                                {item.details}
                              </p>
                            )}
                          </div>
                        )}

                        {resolveNoDriverNeeded(item) && (
                          <div className="mt-2 flex items-center gap-2 text-xs bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 w-fit text-slate-700 font-medium">
                            <UserX className="w-3.5 h-3.5 text-slate-500" />
                            No driver needed from the ground team
                          </div>
                        )}

                        {item.isLeisure && !resolveNoDriverNeeded(item) && (
                          <div className="mt-2 flex items-center gap-2 text-xs bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 w-fit text-amber-700 font-medium">
                            <Palmtree className="w-3.5 h-3.5 text-amber-500" />
                            Leisure day — no driver required
                            <LeisureAutoChip phrase={item.leisureAuto} />
                          </div>
                        )}

                        {item.isHotelOnly && !resolveNoDriverNeeded(item) && (
                          <div className="mt-2 flex items-center gap-2 text-xs bg-pink-50 border border-pink-200 rounded-lg px-3 py-2 w-fit text-pink-700 font-medium">
                            <Hotel className="w-3.5 h-3.5 text-pink-500" />
                            Hotel only — no driver required
                          </div>
                        )}

                        {/* Allocated driver — clickable to view full info */}
                        {needsDriver(item) && (item.assignment?.driverName || item.assignment?.vendorId) && (
                          item.assignment.vendorId ? (
                            <div className="mt-2 flex items-center gap-2 text-xs bg-violet-50 border border-violet-100 rounded-lg px-3 py-2 w-fit">
                              <Building2 className="w-3.5 h-3.5 text-violet-500 flex-shrink-0" />
                              <span className="font-semibold text-violet-700">{item.assignment.vendorName}</span>
                              {item.assignment.driverName ? (
                                <>
                                  <span className="text-slate-400">·</span>
                                  <span className="font-medium text-slate-700">{item.assignment.driverName}</span>
                                </>
                              ) : (
                                <span className="text-violet-400 italic">Awaiting driver</span>
                              )}
                              {item.assignment.driverPhone && (
                                <span className="text-slate-500 flex items-center gap-1">
                                  <Phone className="w-3 h-3" />{item.assignment.driverPhone}
                                </span>
                              )}
                              {item.assignment.vehiclePlate && (
                                <span className="font-mono text-slate-600">{item.assignment.vehicleType} {item.assignment.vehiclePlate}</span>
                              )}
                              {item.assignment.driverRate != null && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">
                                  {item.assignment.rateCurrency ?? 'USD'} {Number(item.assignment.driverRate).toFixed(0)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <button
                              onClick={() => openDriverView(item.assignment)}
                              className="mt-2 flex items-center gap-3 text-xs bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 w-fit hover:bg-blue-100 transition-colors"
                            >
                              <Car className="w-3.5 h-3.5 text-blue-500" />
                              <span className="font-medium text-blue-700">{item.assignment.driverName}</span>
                              {item.assignment.driverPhone && (
                                <span className="text-slate-500 flex items-center gap-1">
                                  <Phone className="w-3 h-3" />{item.assignment.driverPhone}
                                </span>
                              )}
                              {item.assignment.vehiclePlate && (
                                <span className="font-mono text-slate-600">{item.assignment.vehicleType} {item.assignment.vehiclePlate}</span>
                              )}
                              {item.assignment.driverRate != null && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">
                                  {item.assignment.rateCurrency ?? 'USD'} {Number(item.assignment.driverRate).toFixed(0)}
                                </span>
                              )}
                              <Eye className="w-3 h-3 text-blue-400" />
                            </button>
                          )
                        )}
                        {canAssign && needsDriver(item) && (item.assignment?.driverName || item.assignment?.vendorId) && (
                          <div className="mt-1.5">
                            <RemoveDriverChip busy={removingDriverIdx === i} onRemove={() => removeDriver(i)} />
                          </div>
                        )}

                        {needsDriver(item) && (item.assignment?.guideName || item.assignment?.tourVendorName) && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <PartnerChips assignment={item.assignment} vendorFromSheet={Boolean(item.id && sheetVendorIds.has(item.id))} />
                          </div>
                        )}
                      </div>
                      {canAssign && (
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {waEnabled && (
                            <MovementWhatsAppButton
                              summary={item.id ? waSummary[item.id] : undefined}
                              disabledReason={item.id ? null : 'Save the chart first — a new movement has nothing saved to send yet'}
                              onClick={() => setWaItemIdx(i)}
                            />
                          )}
                          {isEditing && <NoDriverButtons item={item} onToggle={kind => toggleNoDriver(i, kind)} />}
                          {needsDriver(item) && (
                            <Button variant="secondary" size="sm" icon={<Car className="w-3.5 h-3.5" />}
                              onClick={() => openAssignPanel(i)}>
                              {(item.assignment?.driverName || item.assignment?.vendorId) ? 'Re-assign' : 'Assign Driver'}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* VN Services on this movement — same place in edit and read-only view. */}
                  {isVnBooking && (
                    <div className="mt-3">
                      <MovementServices
                        movement={item}
                        services={item.id ? vnServices.byItem[item.id] ?? [] : []}
                        state={vnServices}
                        canEdit={canAssign}
                        compact={!canAssign}
                        onAdd={kind => { if (item.id) setSvcTarget({ type: 'create', kind, movement: { ...item, id: item.id } }) }}
                        onOpen={openVnService}
                        onRequest={item.id ? () => setRequestPanel({
                          movement: { id: item.id!, date: String(item.date).slice(0, 10), activity: item.toPoint || item.location || '' },
                        }) : undefined}
                        onBulk={item.id ? () => setBulkTarget({ preselect: [item.id!] }) : undefined}
                      />
                    </div>
                  )}
                </div>
              </div>
            </Card>
            </div>
           </Fragment>
          )
        })}

        {isEditing && !generating && (
          <Button variant="secondary" icon={<Plus className="w-4 h-4" />}
            onClick={() => setItems(is => [...is, {
              date: '', location: '', fromPoint: '', toPoint: '',
              details: '', mealPlan: '', meetingTime: '', timeFrom: '', timeTo: '', serviceType: 'PVT_TRANSFER',
              isLeisure: false, isHotelOnly: false,
            }])}>
            Add Movement Item
          </Button>
        )}

        {/* ── THE CHART AS A MAP ──
            Keep the geographic overview after the agenda rows so the movement
            details are the first thing operators work through. */}
        <JourneyMap bookingRef={ref} source="agenda" />
      </div>

      {/* ── WHATSAPP ONE MOVEMENT ── */}
      {waItemIdx !== null && items[waItemIdx]?.id && (
        <MovementWhatsAppModal
          bookingRef={ref}
          itemId={items[waItemIdx].id!}
          local={items[waItemIdx]}
          isAdmin={isAdmin}
          onClose={() => setWaItemIdx(null)}
          onSent={() => void loadWaSummary()}
          onNumbersSaved={saved => {
            // The number is already in the database — carry it into the chart's
            // own copy so it shows at once and the next Save does not write the
            // old number back. Only this movement's phone fields are touched.
            const id = items[waItemIdx].id
            setItems(is => is.map(x => {
              if (!id || x.id !== id || !x.assignment) return x
              const patch: Partial<NonNullable<AgendaItem['assignment']>> = {}
              for (const s of saved) patch[s.field] = s.phone
              return { ...x, assignment: { ...x.assignment, ...patch } }
            }))
          }}
        />
      )}

      {/* ── ASSIGN DRIVER / VENDOR MODAL ── */}
      {assigningIdx !== null && (
        <Modal
          open
          onClose={() => setAssigningIdx(null)}
          title="Assign Driver"
          size="2xl"
          footer={
            <div className="flex items-center justify-between w-full">
              <div>
                {(items[assigningIdx]?.assignment?.driverName
                  || items[assigningIdx]?.assignment?.vendorId
                  || items[assigningIdx]?.assignment?.guideName
                  || items[assigningIdx]?.assignment?.tourVendorName) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      const idx = assigningIdx
                      const it  = items[idx]
                      setGuideSel(EMPTY_SELECTION)
                      setTourVendorSel(EMPTY_SELECTION)
                      if (!it?.id) {
                        setItems(is => is.map((x, j) => j === idx ? { ...x, assignment: null } : x))
                        setAssigningIdx(null)
                        return
                      }
                      saveAssignment(it.id, idx, null)
                    }}
                  >
                    Remove Assignment
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => setAssigningIdx(null)}>Cancel</Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const idx = assigningIdx
                    const it  = items[idx]
                    if (!it?.id) { toast.error('Save the agenda first before assigning'); return }

                    // The guide / tour-vendor pickers hold their own state, so
                    // their values are merged in here rather than in the item —
                    // both modes must carry them or switching tabs would drop
                    // a guide the user had already chosen.
                    const partnerFields = {
                      guideId:         guideSel.id,
                      guideName:       guideSel.name.trim()  || null,
                      guidePhone:      guideSel.phone.trim() || null,
                      tourVendorId:    tourVendorSel.id,
                      tourVendorName:  tourVendorSel.name.trim()  || null,
                      tourVendorPhone: tourVendorSel.phone.trim() || null,
                    }

                    let next: AgendaItem['assignment']
                    if (assignMode === 'vendor' && selectedVendorId) {
                      const vendor = vendors.find(v => v.id === selectedVendorId)
                      next = {
                        driverId:     null,
                        vendorId:     selectedVendorId,
                        vendorName:   vendor?.name ?? '',
                        driverName:   vendorDriverForm.driverName  || undefined,
                        driverPhone:  vendorDriverForm.driverPhone || undefined,
                        vehicleType:  vendorDriverForm.vehicleType || undefined,
                        vehiclePlate: vendorDriverForm.vehiclePlate || undefined,
                        driverRate:   rateInput ? Number(rateInput) : null,
                        rateCurrency: rateCurrencyInput || 'USD',
                        ...partnerFields,
                      }
                    } else {
                      next = { ...(it.assignment ?? {}), ...partnerFields }
                    }

                    // Nobody left on the movement — clear it rather than saving
                    // an empty row, which is also what releases a dropped driver.
                    const isEmpty = !next.driverId && !next.vendorId && !next.driverName
                      && !next.guideName && !next.tourVendorName
                    saveAssignment(it.id, idx, isEmpty ? null : next)
                  }}
                >
                  Save Assignment
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            {/* Availability check subtitle */}
            {items[assigningIdx]?.date && (
              <p className="text-xs text-slate-400 -mt-2">
                Availability check for <strong className="text-slate-600">{formatDate(items[assigningIdx].date)}</strong>
              </p>
            )}

            {/* ── Guide / tour vendor ──
                Shown only for countries Settings has switched them on for, and
                kept above the driver tabs because they apply to the movement
                whichever way transport is arranged. */}
            {(guidesEnabled || tourVendorsEnabled) && (
              <div className="space-y-2">
                {guidesEnabled && (
                  <PartnerAssignPicker
                    kind="guide" country={partnerCountry}
                    value={guideSel} onChange={setGuideSel}
                  />
                )}
                {tourVendorsEnabled && (
                  <PartnerAssignPicker
                    kind="tourVendor" country={partnerCountry}
                    value={tourVendorSel} onChange={setTourVendorSel}
                  />
                )}
              </div>
            )}

            {/* Mode tabs */}
            <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                onClick={() => setAssignMode('driver')}
                className={`flex-1 flex items-center justify-center gap-1.5 text-sm py-1.5 rounded-md font-medium transition-colors ${
                  assignMode === 'driver' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Car className="w-3.5 h-3.5" /> Driver
              </button>
              <button
                onClick={() => setAssignMode('vendor')}
                className={`flex-1 flex items-center justify-center gap-1.5 text-sm py-1.5 rounded-md font-medium transition-colors ${
                  assignMode === 'vendor' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" /> Vendor
              </button>
            </div>

            {/* Rate input */}
            <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
              <p className="text-[11px] font-semibold text-emerald-700 mb-2">💰 Driver Rate (MMT Cost)</p>
              {pnlRates.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-2">
                  {pnlRates.map((r, ri) => (
                    <button key={ri} onClick={() => setRateInput(String(r.mmtRate))}
                      className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-emerald-200 hover:bg-emerald-100 text-emerald-700 font-medium transition-colors">
                      {r.activity.length > 22 ? r.activity.slice(0, 22) + '…' : r.activity} · {r.mmtRate}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <select value={rateCurrencyInput} onChange={e => setRateCurrencyInput(e.target.value)}
                  className="form-select text-xs py-1 w-20">
                  {['USD','VND','SGD','MYR','LKR','AUD','GBP'].map(c => <option key={c}>{c}</option>)}
                </select>
                <input type="number" value={rateInput} onChange={e => setRateInput(e.target.value)}
                  placeholder="0.00" className="form-input text-sm flex-1 py-1" step="0.01" min="0" />
              </div>
            </div>

            {assignMode === 'driver' ? (
              <>
                {/* Driver search */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                  <input value={driverSearch} onChange={e => setDriverSearch(e.target.value)}
                    placeholder="Search by name, phone, or plate…"
                    className="form-input pl-9 text-sm py-2" />
                </div>

                {loadingDrivers ? (
                  <div className="flex justify-center py-6">
                    <Loader2 className="w-5 h-5 text-brand-400 animate-spin" />
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-72 overflow-y-auto">
                    {filteredDrivers.length === 0 ? (
                      <p className="text-sm text-slate-400 text-center py-4">No active drivers found</p>
                    ) : (
                      filteredDrivers.map(d => {
                        const idx        = assigningIdx
                        const isSelected = items[idx]?.assignment?.driverId === d.id
                        const isBusy     = d.isBusyOnDate ?? false
                        return (
                          <div key={d.id} className="space-y-1">
                            <button
                              onClick={() => setItems(is => is.map((x, j) => j === idx ? {
                                ...x,
                                assignment: {
                                  driverId: d.id, vendorId: null, vendorName: null,
                                  driverName: d.name, driverPhone: d.phone,
                                  vehicleType: d.vehicle?.type ?? '', vehiclePlate: d.vehicle?.plateNo ?? '',
                                  driverRate: rateInput ? Number(rateInput) : null,
                                  rateCurrency: rateCurrencyInput || 'USD',
                                },
                              } : x))}
                              className={`w-full flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                                isSelected ? 'bg-brand-50 border-2 border-brand-300' :
                                isBusy     ? 'bg-red-50 border border-red-200 hover:bg-red-100' :
                                             'bg-slate-50 hover:bg-slate-100 border border-transparent'
                              }`}
                            >
                              <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${isBusy ? 'bg-red-100' : 'bg-blue-100'}`}>
                                <span className={`font-bold text-sm ${isBusy ? 'text-red-700' : 'text-blue-700'}`}>{d.name.slice(0, 1)}</span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <p className="font-semibold text-sm text-slate-800">{d.name}</p>
                                  {isBusy && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-100 text-red-700">
                                      <AlertTriangle className="w-3 h-3" /> BUSY {d.busyBookings?.join(', ')}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500">
                                  {d.phone}{d.vehicle && ` · ${d.vehicle.brand ?? ''} ${d.vehicle.model ?? ''} ${d.vehicle.plateNo}`.trim()}
                                </p>
                              </div>
                              {isSelected && <CheckCircle2 className="w-4 h-4 text-brand-500 flex-shrink-0" />}
                            </button>
                            {isSelected && (
                              <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-3 space-y-3">
                                {/* Driver header with photo */}
                                <div className="flex items-start gap-3">
                                  <button
                                    type="button"
                                    onClick={() => d.photoUrl && setPhotoLightbox({ url: d.photoUrl, label: `${d.name} — Driver` })}
                                    className={`w-16 h-16 rounded-xl overflow-hidden flex-shrink-0 bg-blue-100 flex items-center justify-center ${d.photoUrl ? 'cursor-zoom-in hover:ring-2 hover:ring-brand-400' : ''}`}
                                  >
                                    {d.photoUrl
                                      ? <img src={d.photoUrl} alt={d.name} className="w-full h-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />
                                      : <span className="font-bold text-lg text-blue-700">{d.name.slice(0, 1)}</span>}
                                  </button>
                                  <div className="flex-1 min-w-0 text-xs space-y-0.5">
                                    <p className="font-semibold text-sm text-slate-800">{d.name}</p>
                                    <p className="text-slate-500 flex items-center gap-1"><Phone className="w-3 h-3" /> {d.phone}</p>
                                    {d.email && <p className="text-slate-500 flex items-center gap-1"><Mail className="w-3 h-3" /> {d.email}</p>}
                                    {d.licenseNo && <p className="text-slate-500">🪪 License: {d.licenseNo}</p>}
                                  </div>
                                </div>

                                {/* Vehicle details */}
                                {d.vehicle ? (
                                  <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-2">
                                    <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5"><Car className="w-3.5 h-3.5" /> Vehicle</p>
                                    <div className="text-xs text-slate-700 space-y-0.5">
                                      <p className="font-medium">{[d.vehicle.brand, d.vehicle.model].filter(Boolean).join(' ') || d.vehicle.type}</p>
                                      <p className="text-slate-500">
                                        {d.vehicle.type}
                                        {d.vehicle.plateNo && ` · ${d.vehicle.plateNo}`}
                                        {d.vehicle.capacity ? ` · ${d.vehicle.capacity} seats` : ''}
                                      </p>
                                      {d.vehicle.vendor?.name && <p className="text-slate-500">Fleet: {d.vehicle.vendor.name}</p>}
                                      {d.vehicle.description && <p className="text-slate-400">{d.vehicle.description}</p>}
                                    </div>
                                    {(d.vehicle.photoOutside || d.vehicle.photoInside) && (
                                      <div className="flex gap-2">
                                        {d.vehicle.photoOutside && (
                                          <button
                                            type="button"
                                            onClick={() => setPhotoLightbox({ url: d.vehicle!.photoOutside!, label: `${d.name} — Vehicle (Outside)` })}
                                            className="relative w-24 h-16 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 cursor-zoom-in hover:ring-2 hover:ring-brand-400"
                                          >
                                            <img src={d.vehicle.photoOutside} alt="Vehicle outside" className="w-full h-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />
                                            <span className="absolute bottom-0 inset-x-0 text-[9px] text-white bg-black/50 text-center">Outside</span>
                                          </button>
                                        )}
                                        {d.vehicle.photoInside && (
                                          <button
                                            type="button"
                                            onClick={() => setPhotoLightbox({ url: d.vehicle!.photoInside!, label: `${d.name} — Vehicle (Inside)` })}
                                            className="relative w-24 h-16 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 cursor-zoom-in hover:ring-2 hover:ring-brand-400"
                                          >
                                            <img src={d.vehicle.photoInside} alt="Vehicle inside" className="w-full h-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />
                                            <span className="absolute bottom-0 inset-x-0 text-[9px] text-white bg-black/50 text-center">Inside</span>
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <p className="text-xs text-slate-400 italic">No vehicle assigned to this driver</p>
                                )}
                              </div>
                            )}
                            {isSelected && items.length > 1 && (
                              <button onClick={() => setDriverForAllTours(d)}
                                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition-colors">
                                <UsersRound className="w-3.5 h-3.5" />
                                Set {d.name} for All {items.length} Tour Items
                              </button>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </>
            ) : (
              /* ── VENDOR MODE ── */
              <div className="space-y-3">
                {/* Vendor list with search */}
                <div>
                  <div className="relative mb-2">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                    <input
                      value={vendorSearch}
                      onChange={e => setVendorSearch(e.target.value)}
                      placeholder="Search vendors…"
                      className="form-input pl-9 text-sm py-2"
                    />
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {filteredVendors.length === 0 ? (
                      <p className="text-sm text-slate-400 text-center py-4">No vendors found</p>
                    ) : (
                      filteredVendors.map(v => {
                        const isVendorSelected = selectedVendorId === v.id
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => {
                              setSelectedVendorId(v.id)
                              setVendorDriverForm({ driverName: '', driverPhone: '', vehicleType: '', vehiclePlate: '' })
                              loadVendorDrivers(v.id)
                            }}
                            className={`w-full flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                              isVendorSelected
                                ? 'bg-brand-50 border-2 border-brand-300'
                                : 'bg-slate-50 hover:bg-slate-100 border border-transparent'
                            }`}
                          >
                            <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${isVendorSelected ? 'bg-brand-100' : 'bg-violet-100'}`}>
                              <span className={`font-bold text-sm ${isVendorSelected ? 'text-brand-700' : 'text-violet-700'}`}>{v.name.slice(0, 1)}</span>
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-sm text-slate-800">{v.name}</p>
                              <p className="text-xs text-slate-500">{v.phone ?? '—'}{v.country ? ` · ${v.country}` : ''}</p>
                            </div>
                            {isVendorSelected && <CheckCircle2 className="w-4 h-4 text-brand-500 flex-shrink-0" />}
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>

                {/* Vendor's registered drivers */}
                {selectedVendorId && (
                  <div>
                    <label className="form-label text-xs">Select Driver (from vendor fleet)</label>
                    {loadingVendorDrivers ? (
                      <div className="flex items-center gap-2 py-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-400" />
                        <span className="text-xs text-slate-400">Loading drivers…</span>
                      </div>
                    ) : vendorDrivers.length > 0 ? (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {vendorDrivers.map(d => {
                          const isSelected = vendorDriverForm.driverName === d.name && vendorDriverForm.driverPhone === d.phone
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => setVendorDriverForm({
                                driverName:   d.name,
                                driverPhone:  d.phone,
                                vehicleType:  d.vehicle?.type    ?? '',
                                vehiclePlate: d.vehicle?.plateNo ?? '',
                              })}
                              className={`w-full flex items-center gap-3 p-2.5 rounded-xl text-left text-sm transition-all ${
                                isSelected
                                  ? 'bg-brand-50 border-2 border-brand-300'
                                  : 'bg-slate-50 hover:bg-slate-100 border border-transparent'
                              }`}
                            >
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-brand-100' : 'bg-blue-100'}`}>
                                <span className={`font-bold text-xs ${isSelected ? 'text-brand-700' : 'text-blue-700'}`}>{d.name.slice(0,1)}</span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="font-semibold text-slate-800 text-sm">{d.name}</p>
                                <p className="text-xs text-slate-500">{d.phone}{d.vehicle ? ` · ${d.vehicle.type} ${d.vehicle.plateNo}` : ''}</p>
                              </div>
                              {isSelected && <CheckCircle2 className="w-4 h-4 text-brand-500 flex-shrink-0" />}
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 py-1 italic">No registered drivers for this vendor — enter details manually below</p>
                    )}
                  </div>
                )}

                {/* Manual driver details */}
                <div>
                  <label className="form-label text-xs">{selectedVendorId && vendorDrivers.length > 0 ? 'Override / Manual Entry' : 'Driver Details'}</label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="form-label text-xs">Driver Name</label>
                      <input className="form-input text-sm py-1.5" placeholder="Driver full name"
                        value={vendorDriverForm.driverName}
                        onChange={e => setVendorDriverForm(f => ({ ...f, driverName: e.target.value }))} />
                    </div>
                    <div>
                      <label className="form-label text-xs">Driver Phone</label>
                      <input className="form-input text-sm py-1.5" placeholder="+94 …"
                        value={vendorDriverForm.driverPhone}
                        onChange={e => setVendorDriverForm(f => ({ ...f, driverPhone: e.target.value }))} />
                    </div>
                    <div>
                      <label className="form-label text-xs">Vehicle Type</label>
                      <input className="form-input text-sm py-1.5" placeholder="Van, Bus, Car…"
                        value={vendorDriverForm.vehicleType}
                        onChange={e => setVendorDriverForm(f => ({ ...f, vehicleType: e.target.value }))} />
                    </div>
                    <div>
                      <label className="form-label text-xs">Plate No</label>
                      <input className="form-input text-sm py-1.5 font-mono" placeholder="CA-1234"
                        value={vendorDriverForm.vehiclePlate}
                        onChange={e => setVendorDriverForm(f => ({ ...f, vehiclePlate: e.target.value }))} />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* ── DRIVER / VEHICLE PHOTO LIGHTBOX ── */}
      {photoLightbox && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPhotoLightbox(null)}
        >
          <button
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20"
            onClick={() => setPhotoLightbox(null)}
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-3xl w-full" onClick={e => e.stopPropagation()}>
            <img src={photoLightbox.url} alt={photoLightbox.label} className="w-full max-h-[80vh] object-contain rounded-xl" />
            <p className="text-center text-white/80 text-sm mt-3">{photoLightbox.label}</p>
          </div>
        </div>
      )}

      <ConfirmationDescriptionsModal
        open={confDescOpen}
        onClose={() => setConfDescOpen(false)}
        bookingRef={ref}
        items={items}
        arrivalDate={booking?.arrivalDate}
        onApply={applyConfirmationDescriptions}
      />

      {/* ── SEND AGENDA MODAL ── */}
      <Modal
        open={sendModal}
        onClose={() => setSendModal(false)}
        title={`Send Movement Chart — ${ref}`}
      >
        <div className="space-y-4">
          {/* Confirmation status — automatic sends only ever carry a confirmed
              agenda; a manual send is the desk's call, so this warns, not blocks. */}
          {agendaSealed ? (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <span className="text-base leading-none">🛡️</span>
              <span><strong>Confirmed by TE.</strong> This is the version the guest gets from D-3. Sending it here also counts — the automatic copy will not repeat it to the same number / address.</span>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span className="text-base leading-none">⚠️</span>
              <span><strong>Not confirmed by TE yet.</strong> Automatic sends hold this agenda until it is confirmed. You can still send it by hand — make sure it is right.</span>
            </div>
          )}
          {/* Mode toggle */}
          <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              onClick={() => { setSendMode('whatsapp'); setSendTo(prev => normalizeWhatsApp(prev)) }}
              className={`flex-1 flex items-center justify-center gap-1.5 text-sm py-2 rounded-md font-medium transition-colors ${sendMode === 'whatsapp' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <MessageCircle className="w-4 h-4 text-green-500" /> WhatsApp
            </button>
            <button
              onClick={() => { setSendMode('email'); if (!ccDefaults) void loadCcDefaults() }}
              className={`flex-1 flex items-center justify-center gap-1.5 text-sm py-2 rounded-md font-medium transition-colors ${sendMode === 'email' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <Mail className="w-4 h-4 text-blue-500" /> Email
            </button>
          </div>

          {/* Attachment format */}
          <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200">
            <div>
              <p className="text-sm font-semibold text-slate-800">Attachment Format</p>
              <p className="text-xs text-slate-400 mt-0.5">
                {sendFormat === 'word'
                  ? 'Sends the editable .docx movement chart'
                  : 'Sends the print-ready PDF movement chart'}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setSendFormat('pdf')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${sendFormat === 'pdf' ? 'bg-rose-500 text-white border-rose-600' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}
              >
                <FileText className="w-3 h-3 inline mr-1" />PDF
              </button>
              <button
                onClick={() => setSendFormat('word')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${sendFormat === 'word' ? 'bg-blue-600 text-white border-blue-700' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}
              >
                <FileType className="w-3 h-3 inline mr-1" />Word
              </button>
            </div>
          </div>

          {/* Driver toggle */}
          <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200">
            <div>
              <p className="text-sm font-semibold text-slate-800">Include Driver Allocation</p>
              <p className="text-xs text-slate-400 mt-0.5">Show driver names, phones, and vehicle info in the {sendFormat === 'word' ? 'document' : 'PDF'}</p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setSendDrivers(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${sendDrivers ? 'bg-sky-500 text-white border-sky-600' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}
              >
                <Car className="w-3 h-3 inline mr-1" />With Drivers
              </button>
              <button
                onClick={() => setSendDrivers(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${!sendDrivers ? 'bg-slate-700 text-white border-slate-800' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}
              >
                Without Drivers
              </button>
            </div>
          </div>

          {/* To field */}
          <div>
            <label className="form-label text-xs">
              {sendMode === 'whatsapp' ? 'WhatsApp Number (no +)' : 'Email Address'}
            </label>
            <input
              className="form-input"
              type={sendMode === 'email' ? 'email' : 'tel'}
              placeholder={sendMode === 'whatsapp' ? '94771234567' : 'recipient@example.com'}
              value={sendTo}
              onChange={e => setSendTo(sendMode === 'whatsapp' ? normalizeWhatsApp(e.target.value) : e.target.value)}
            />
          </div>

          {/* CC (email only): default CCs + file handler, editable */}
          {sendMode === 'email' && (
            <CcEmailField value={sendCc} onChange={setSendCc} defaults={ccDefaults} loading={ccLoading} />
          )}

          {/* Subject (email only) */}
          {sendMode === 'email' && (
            <div>
              <label className="form-label text-xs">Subject</label>
              <input
                className="form-input"
                placeholder={`Tour Confirmation — ${ref}`}
                value={sendSubject}
                onChange={e => setSendSubject(e.target.value)}
              />
            </div>
          )}

          {/* How a WhatsApp send delivers. The PDF goes out on the approved
              `aahaas_booking_details` template, which lands cold — Word cannot,
              because Meta only carries a PDF in a template attachment. */}
          {sendMode === 'whatsapp' && (
            <div className={`rounded-xl border px-3 py-2.5 ${sendFormat === 'word' ? 'border-amber-200 bg-amber-50' : 'border-green-200 bg-green-50'}`}>
              {sendFormat === 'word' ? (
                <p className="text-xs text-amber-800 leading-relaxed">
                  <strong>Word always delivers.</strong> If the guest messaged us in the last 24 hours they get the
                  .docx file itself. Otherwise WhatsApp can&apos;t carry a .docx, so the guest gets the PDF movement chart
                  on the approved template with a download link to the Word file in the message.
                </p>
              ) : (
                <p className="text-xs text-green-800 leading-relaxed">
                  <strong>Sends immediately.</strong> Goes out on the approved WhatsApp Business template{' '}
                  <code className="font-mono">aahaas_booking_details</code> with the movement chart attached — no
                  24-hour window and no waiting for a reply.
                </p>
              )}
            </div>
          )}

          {/* Message */}
          <div>
            <label className="form-label text-xs">
              {sendMode === 'email' ? 'Extra note (optional)' : 'Your note to the customer (optional)'}
            </label>
            <textarea
              className="form-textarea resize-none text-sm"
              rows={sendMode === 'email' ? 3 : 2}
              maxLength={sendMode === 'email' ? undefined : 280}
              value={sendMessage}
              onChange={e => setSendMessage(
                sendMode === 'email' ? e.target.value : e.target.value.replace(/[\r\n\t]+/g, ' '),
              )}
              placeholder={sendMode === 'email'
                ? 'Added on top of the standard tour confirmation message…'
                : 'e.g. Your driver details are on page 1 — please check the pickup times.'}
            />
            {sendMode === 'whatsapp' && sendFormat !== 'word' && (
              <p className="text-xs text-slate-400 mt-1">
                One line, inside the approved template. Guest, reference, dates and party size are filled from
                the booking.
              </p>
            )}
          </div>

          <div className="flex gap-2 pt-1">
            <Button loading={sending} onClick={sendAgenda} className="flex-1">
              <Send className="w-4 h-4" />
              {sending ? 'Sending…' : `Send ${sendFormat === 'word' ? 'Word' : 'PDF'} via ${sendMode === 'whatsapp' ? 'WhatsApp' : 'Email'}`}
            </Button>
            <Button variant="ghost" onClick={() => setSendModal(false)}>Cancel</Button>
          </div>
        </div>
      </Modal>

      {/* ── DRIVER / VENDOR VIEW MODAL ── */}
      <DriverVendorModal
        open={driverModalTarget !== null}
        onClose={() => setDriverModalTarget(null)}
        driverId={driverModalTarget?.driverId}
        vendorId={driverModalTarget?.vendorId}
        fallback={{
          driverName:   driverModalTarget?.driverName,
          driverPhone:  driverModalTarget?.driverPhone,
          vehicleType:  driverModalTarget?.vehicleType,
          vehiclePlate: driverModalTarget?.vehiclePlate,
          vendorName:   driverModalTarget?.vendorName,
        }}
      />

      <Modal
        open={editPassengersModal}
        onClose={() => setEditPassengersModal(false)}
        title="Edit Passenger Counts"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditPassengersModal(false)}>Cancel</Button>
            <Button loading={savingPassengers} onClick={savePassengerCounts}>Save Changes</Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-500">
            Update the passenger summary shown on the agenda and in exported documents.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Adults</span>
              <input
                type="number"
                min="0"
                step="1"
                value={editingPaxAdults}
                onChange={e => setEditingPaxAdults(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Children</span>
              <input
                type="number"
                min="0"
                step="1"
                value={editingPaxChildren}
                onChange={e => setEditingPaxChildren(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Infants</span>
              <input
                type="number"
                min="0"
                step="1"
                value={editingPaxInfants}
                onChange={e => setEditingPaxInfants(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </label>
          </div>
        </div>
      </Modal>
    </div>
  )
}
