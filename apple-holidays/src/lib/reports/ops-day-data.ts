/**
 * Operations day board — "what is happening on the ground on a given date, and
 * is it ready?"
 *
 * This is the data behind `/dashboard/accounts/reports`. It deliberately carries
 * **no money**: no quote, no cost, no profit, no balance. The page it feeds is
 * read on the operations floor, where the only questions are whether a driver is
 * allocated, whether the guest has been reconfirmed, whether tickets are issued
 * and how far QC has got.
 *
 * One query, three views. A booking is *on ground* on date D when
 * `arrivalDate <= D <= departureDate`; the arrivals and departures lists are
 * subsets of that same set, so the whole board comes from a single fetch and the
 * three tabs can never disagree with one another.
 *
 * The checklist itself is `computeReadiness()` — the same rules the booking QC
 * panel and the daily mail use, so the board cannot contradict either.
 *
 * Reconfirmation has three independent signals and the page shows all three:
 *   • **Client confirm** — the booking status reached "Client Confirmed"
 *     (`GT_VERIFIED`) or beyond. Comes from the readiness checklist.
 *   • **Pre-tour call** — a row in `tbl_te_reconfirmation`, written by the TE
 *     call agent when the pre-tour reconfirmation call actually happened. That
 *     table belongs to the TE stack and may be absent on some environments, so
 *     the lookup is defensive: a missing table degrades to "no call data"
 *     instead of failing the board.
 *   • **WhatsApp call request** — the customer has to accept a WhatsApp message
 *     before the bot may place an automated call at all. Without it the call
 *     above can never happen, so ops needs to see the two apart: a booking
 *     stuck on permission is a different job from one waiting on a dial.
 *     Resolved from the approval ledger (`te_call_approvals`) plus evidence
 *     from the call schedule, and equally defensive.
 *   • **Reconfirmation desk** — the desk closed the case as reconfirmed
 *     (`reconfirm_case:<REF>` stage DONE): by AI call, or by the final agenda on
 *     WhatsApp / email when the calls could not work (call request not allowed,
 *     no WhatsApp number, no answer). Counts exactly like a logged call
 *     (15 Dec 2026 — VN41779 read "Not reconfirmed" here after the desk had
 *     reconfirmed it on WhatsApp).
 *
 * **Hotel Only** bookings (`src/lib/hotel-only.ts`) sit on the board like any
 * other file — the guest is on the ground and ops needs to see them — but every
 * check reads `NA` and both reconfirmation signals are out of scope, because
 * there is no tour to allocate, ticket, QC or run the guest through. They are
 * badged and separately filterable rather than hidden: a room-only guest is
 * still a guest, and the desk must be able to both find them and, more often,
 * take them out of the list of tours it is actually working.
 *
 * Everything here is read-only. The board derives, it never writes.
 */
import { prisma } from '@/lib/prisma'
import { countryLabel, countryScope, type OperationCountry } from '@/lib/country-detection'
import { computeReadiness, type ReadinessCheck, type ReadinessState, type QcStage } from '@/lib/booking-readiness'
import { readAgendaSeals, type AgendaSeal } from '@/lib/agenda-confirm'
import { getPendingUpdates, type PendingUpdate } from '@/lib/as-update-log'
import { needsAgendaConfirm } from '@/lib/agenda-confirmation/shared'
import { STATUS_LABELS } from '@/lib/state-machine'
import { checkLivePermissions, getApprovalLedger, resolveApprovalState, type ApprovalEntry } from '@/lib/te/call-approvals'
import { normalizePhone } from '@/lib/te/te-api'
import {
  classifyReconfirm, loadReconfirmDelays,
  type ReconfirmDelay, type ReconfirmStanding,
} from '@/lib/reconfirm-delay'
import { countFacets, type CallApprovalState, type ReconfirmFacet } from './reconfirm-filters'
import {
  DEFAULT_REPORT_TZ, dateInTz, formatReportDate, shiftDate, zonedDayStart,
} from './report-window'
import type { BookingStatus, Prisma } from '@prisma/client'
import { loadTicketSendStatus, type TicketSendStatus } from '@/lib/ticket-sends'
import { loadGuestComms, type DriverBrief, type GuestCalls } from './ops-guest-comms'
import { testBookingRefs } from '@/lib/test-bookings'
import { loadB2cFlightOrders } from '@/lib/b2c-flight-orders'
import { TEST_REGISTER_FIELD, callApplies } from './ops-board-states'
import { OPS_BOARD_SETTINGS_KEY, parseOpsBoardSettings, type OpsBoardSettings } from './ops-board-settings'
import { loadDeskSignals } from '@/lib/reconfirmation/desk-done'
import { journeysForRefs } from '@/lib/trip-journey-server'
import { applyJourneyQc, type TripJourney } from '@/lib/trip-journey'
import type { DeskProgress, DeskReconfirm } from '@/lib/reconfirmation/desk-done-shared'

// ─── Types ────────────────────────────────────────────────────────────────────

/** The outcome of the pre-tour reconfirmation call, when one was logged. */
export interface PreTourCall {
  /** `yyyy-mm-dd` the call row was written. */
  at: string
  /** Upstream outcome word — "completed", "no_answer", … Empty when not set. */
  outcome: string
  sentiment: string
  summary: string
  /** Each answered as "yes" / "no" / null by the call agent. */
  datesOk: string | null
  flightOk: string | null
  paxOk: string | null
  contactOk: string | null
  requestedChange: string | null
}

/**
 * Where the automated reconfirmation call stands for one booking — permission
 * first, then the dial.
 *
 * The bot cannot call a number the customer has not approved over WhatsApp, so
 * `approval` is the gate and `scheduleStatus` is what happens behind it. When
 * the TE stack is not reachable every field degrades to its neutral value and
 * `approval` becomes `unknown`, which no filter treats as a refusal.
 */
export interface ReconfirmCallInfo {
  /** The booking is registered with the AI call service. */
  registered: boolean
  /** Digits-only number the bot dials, when one is on file. */
  phone: string | null
  approval: CallApprovalState
  /** ISO timestamp the WhatsApp request was last sent from ops. */
  approvalRequestedAt: string | null
  /** ISO timestamp the customer accepted. */
  approvedAt: string | null
  /** When the pre-tour call is (or was) due — ISO, null when none is scheduled. */
  scheduledAt: string | null
  /** Raw upstream schedule status: `pending`, `done`, `missed`, … */
  scheduleStatus: string | null
  attempts: number
  /** A reconfirmation call ran and was written up. */
  completed: boolean
}

/**
 * A cancellation request as the board needs to show it: who asked, when, why,
 * what it costs and how long accounts has been sitting on it.
 */
export interface OpsCancellation {
  /** ISO timestamp the request was raised. */
  requestedAt: string | null
  requestedBy: string | null
  reason: string | null
  /** Server-computed sum of the fee lines on the request form. */
  feeTotal: number | null
  currency: string | null
  /** Status the file was held at while it waits — where it returns if rejected. */
  heldAtLabel: string | null
  /** Whole days the request has been waiting for a decision. */
  waitingDays: number | null
  /** ISO timestamp accounts decided, on rows that have been decided. */
  decidedAt: string | null
}

export interface OpsDayRow {
  bookingRef: string
  agent: string | null
  fileHandler: string | null
  leadPassenger: string | null
  country: string
  countryLabel: string
  destination: string | null
  status: BookingStatus
  statusLabel: string
  arrivalDate: string
  departureDate: string
  pax: number
  paxAdults: number
  paxChildren: number
  paxInfants: number
  /** 1-based day of the tour that the board date falls on. */
  dayNo: number
  totalDays: number
  /** The guest lands on the board date. */
  isArrival: boolean
  /** The guest leaves on the board date. */
  isDeparture: boolean

  driver: ReadinessCheck
  tickets: ReadinessCheck
  /**
   * QC read off the Trip Journey (same rule as the booking page): QC1 = drivers
   * + reconfirmed + agenda sent, QC2 = tickets purchased. `qc1Pass` / `qc2Pass`
   * are separate because tickets can be bought before the agenda goes out.
   * Absent only when the journey could not be read (falls back to the status).
   */
  qc: ReadinessCheck & { stage: QcStage; qc1Pass?: boolean; qc2Pass?: boolean }
  /**
   * Accommodation-only file. Every check above reads `NA` on these rows, and
   * both reconfirmation signals are out of scope — the guest has no tour to be
   * run through. Kept on the row rather than inferred so the board can badge it
   * and filter on it. See `src/lib/hotel-only.ts`.
   *
   * Also true for a **Flight Only** file (`src/lib/flight-only.ts`): every
   * reduced-checklist rule here applies to both marks. `flightOnly` says which
   * one it was, so a screen can label the row correctly.
   */
  hotelOnly: boolean
  /** Air-tickets-only file. When true, `hotelOnly` is true as well. */
  flightOnly: boolean
  /**
   * A flight booking: the manual Flight Only mark, or a B2C store order whose
   * lines are flight tickets only (auto-detected, `b2c-flight-orders.ts`). No
   * WhatsApp call request applies, so it is left out of every Call Request
   * count. Nothing else on the row changes for the auto-detected ones.
   */
  flightBooking: boolean
  /** Board setting `callRequestHotelOnly`: Hotel Only files count under Call Request. */
  callHotelOnly: boolean
  /**
   * The booking was cancelled. The row is still listed — ops asked to see
   * cancellations on the board rather than have them vanish, because a guest who
   * silently disappears from the chart is the one a driver still turns up for —
   * but it is excluded from every count and from the readiness chase: there is
   * nothing left to get ready.
   */
  cancelled: boolean
  /**
   * A cancellation has been *requested* on this file and the accounts team has
   * not decided yet. Deliberately not the same thing as `cancelled`: the guest
   * is still coming until accounts says otherwise, so the row stays in every
   * count and every chase. It is flagged so the board can say out loud that the
   * work it is asking for may be about to be called off — the desk would
   * otherwise allocate drivers and issue tickets against a dying file.
   */
  cancelPending: boolean
  /**
   * Why this looks like a test file, or null. A booking is a test when "test"
   * appears as a word in one of its notes, its cancellation reason or the lead
   * guest's name — that is where the desk marks them. `field` names the place
   * it was found so a false positive can be spotted and fixed at the source.
   */
  testFile: { field: string; snippet: string } | null
  /**
   * The cancellation request behind `cancelPending` (and behind a `cancelled`
   * row that went through the approval queue). Null when nobody has asked.
   */
  cancellation: OpsCancellation | null
  /** Status has reached "Client Confirmed" or beyond. */
  clientConfirmed: boolean
  /** Null when no reconfirmation call has been logged for this booking. */
  preTourCall: PreTourCall | null
  /** WhatsApp permission and the pre-tour call schedule behind it. */
  call: ReconfirmCallInfo
  /**
   * How the Reconfirmation desk closed the case — AI call, final agenda by
   * WhatsApp / email, or a staff mark. Null while it is not reconfirmed there.
   * Optional so rows stored before 15 Dec 2026 still read.
   */
  deskReconfirm?: DeskReconfirm | null
  /** What the desk is doing for a booking it has not reconfirmed yet. */
  deskProgress?: DeskProgress | null
  /**
   * Where the booking sits against its D-10 reconfirmation deadline — ten days
   * before the guest travels. See `src/lib/reconfirm-delay-shared.ts`.
   */
  reconfirmStanding: ReconfirmStanding
  /**
   * Why the deadline was missed, as recorded on the booking page. Null means
   * nobody has said — which the board reports as loudly as it reports the breach
   * itself, because an unexplained breach is the one that needs a human.
   */
  reconfirmDelay: ReconfirmDelay | null
  /** Convenience mirror of `reconfirmStanding.breached`, for the facet filters. */
  reconfirmBreached: boolean
  /**
   * TE "slide to confirm" seal on the Movement Chart (`src/lib/agenda-confirm.ts`).
   * DONE = confirmed and locked; PENDING = not confirmed (or slid back); NA =
   * Hotel/Flight Only or cancelled. Display only — not part of `ready`.
   */
  agendaConfirm: {
    state: ReadinessState; short: string; detail: string; by: string | null; at: string | null
    /** confirmed · waiting (agenda built, not confirmed) · released (slid back) · no_agenda · na */
    reason: 'confirmed' | 'waiting' | 'released' | 'no_agenda' | 'na'
  }
  /**
   * The booking changed after TE confirmed its agenda (Apple System amendment,
   * store re-version, staff edit of dates / pax / flights / hotels, cancel) —
   * `amendments[]` on the seal row, see `src/lib/agenda-amendment-alert.ts`.
   * Null when it never was. Optional so rows stored before 15 Dec 2026 read.
   */
  amended?: OpsAmended | null
  /** True when driver, tickets, QC2 and both reconfirmation signals are clear. */
  ready: boolean
  outstanding: string[]
  /** Issued tickets and how many have gone to the guest on WhatsApp. */
  ticketSends: TicketSendStatus
  /** The daily plan (driver details) for the next trip day — sent, scheduled, missed. */
  driverBrief: DriverBrief
  /** Client-service calls on tour days 1–3. */
  guestCalls: GuestCalls
  /**
   * Which guest contact details are on file — booleans only, never the values,
   * so the report can count "WhatsApp missing" without carrying the number.
   */
  contact: { whatsapp: boolean; phone: boolean; email: boolean }
}

/** "Amended after the agenda was confirmed" — one booking's alerts, summarised. */
export interface OpsAmended {
  /**
   * Alerts nobody has reviewed yet while the agenda is still locked — the ones
   * the desk still owes a look. Same rule as the booking-page alert and the
   * Agenda Confirmation desk (`openAmendmentCounts`): once TE slides the agenda
   * back to edit it, nothing is left "to review".
   */
  open: number
  /** TE unlocked (slid back) the agenda after the change — being re-edited. */
  unlocked: boolean
  total: number
  /** ISO time of the latest change. */
  lastAt: string
  lastSummary: string
  /** Where it came from: "Apple System", "Booking edit", "Store order"… */
  lastSource: string
  /** Who changed the booking, when a person did. */
  lastBy: string | null
  /** Fields the changes touched, e.g. ["Arrival", "Pax"] (max 6). */
  fields: string[]
  /** Who had confirmed the agenda. */
  confirmedBy: string | null
  /** Last review, once every alert is reviewed. */
  reviewedBy: string | null
  reviewedAt: string | null
  /**
   * Every change, dated (Colombo day) and sorted by kind, so the board can
   * filter "updated on / between". Optional: rows stored before 16 Dec 2026.
   *   auto     Apple System changed the booking automatically
   *   pending  Apple System has a newer version that was NOT applied
   *   other    staff edit, store re-version, cancellation…
   */
  events?: { day: string; kind: 'auto' | 'pending' | 'other' }[]
  /** Latest automatic Apple System update after the agenda was locked. */
  autoAt?: string | null
  /**
   * The locked agenda still owes an update: Apple System holds a newer
   * version not applied yet, or a change nobody has dealt with (open).
   */
  pending?: boolean
  /** Apple System update found but not applied — when it was found. */
  asPendingAt?: string | null
}

/** Which kind of change an alert is, from the source noteAmendment() filed it under. */
function amendKind(source: string): 'auto' | 'pending' | 'other' {
  const s = (source || '').toLowerCase()
  if (s.startsWith('apple system update')) return 'auto'
  if (s.startsWith('apple system amendment found')) return 'pending'
  return 'other'
}

function amendedCell(seal: AgendaSeal | undefined, asPending?: PendingUpdate | null): OpsAmended | null {
  const list = seal?.amendments ?? []
  if (!list.length) return null
  const sorted = list.slice().sort((a, b) => (b.lastAt || b.at).localeCompare(a.lastAt || a.at))
  const last = sorted[0]
  const unlocked = !seal?.sealed
  const open = unlocked ? [] : list.filter(a => !a.reviewedAt)
  const reviewed = open.length ? null : list.slice().sort((a, b) => (b.reviewedAt ?? '').localeCompare(a.reviewedAt ?? ''))[0]
  const fields = Array.from(new Set(sorted.flatMap(a => (a.changes ?? []).map(c => c.field)).filter(Boolean))).slice(0, 6)
  return {
    open: open.length,
    unlocked,
    total: list.length,
    lastAt: last.lastAt || last.at,
    lastSummary: last.summary,
    lastSource: last.source,
    lastBy: last.by ?? null,
    fields,
    confirmedBy: seal?.by?.name ?? null,
    reviewedBy: reviewed?.reviewedBy?.name ?? null,
    reviewedAt: reviewed?.reviewedAt ?? null,
    events: eventsOf(list, !unlocked && asPending ? asPending.at : null),
    autoAt: sorted.find(a => amendKind(a.source) === 'auto')?.lastAt ?? sorted.find(a => amendKind(a.source) === 'auto')?.at ?? null,
    // Only a locked agenda can be waiting: once TE unlocks it they are re-editing.
    pending: !unlocked && (open.length > 0 || !!asPending),
    asPendingAt: !unlocked && asPending ? asPending.at : null,
  }
}

/** One dated entry per day an alert fired (first and latest), deduplicated. */
function eventsOf(list: NonNullable<AgendaSeal['amendments']>, heldAt: string | null): NonNullable<OpsAmended['events']> {
  const seen = new Set<string>()
  const out: NonNullable<OpsAmended['events']> = []
  const entries: { source: string; times: (string | null | undefined)[] }[] = list.map(a => ({ source: a.source, times: [a.at, a.lastAt] }))
  // The held Apple System update itself, when it was found.
  if (heldAt) entries.push({ source: 'Apple System amendment found', times: [heldAt] })
  for (const a of entries) {
    const kind = amendKind(a.source)
    for (const iso of a.times) {
      if (!iso) continue
      const t = new Date(iso)
      if (Number.isNaN(t.getTime())) continue
      const day = dateInTz(t, DEFAULT_REPORT_TZ)
      const k = `${day}|${kind}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ day, kind })
    }
  }
  return out
}

/** Board cell for the TE agenda confirmation seal. */
function agendaConfirmCell(
  seal: { sealed: boolean; by: { name: string | null } | null; at: string | null; history: { action: string; by: { name: string | null }; at: string }[] } | undefined,
  outOfScope: boolean,
  hasAgenda: boolean,
): OpsDayRow['agendaConfirm'] {
  if (outOfScope) return { state: 'NA', short: '—', detail: 'Draft, Hotel Only, Flight Only, cancelled / cancelling or test file — no agenda to confirm.', by: null, at: null, reason: 'na' }
  if (seal?.sealed) {
    const who = seal.by?.name || 'Travel Experience'
    return {
      state: 'DONE', short: 'Done',
      detail: `Agenda confirmed by ${who}${seal.at ? ` on ${seal.at.slice(0, 10)}` : ''} — locked against automatic changes.`,
      by: who, at: seal.at, reason: 'confirmed',
    }
  }
  const released = seal?.history.filter(h => h.action === 'released').slice(-1)[0]
  return {
    state: 'PENDING', short: 'Pending',
    detail: released
      ? `Was confirmed, then unlocked by ${released.by?.name || 'someone'} on ${released.at.slice(0, 10)} — needs confirming again.`
      : hasAgenda ? 'Agenda not confirmed by TE yet.' : 'No agenda built yet — nothing to confirm.',
    by: null, at: null,
    reason: released ? 'released' : hasAgenda ? 'waiting' : 'no_agenda',
  }
}

export interface OpsCountRow {
  key: string
  label: string
  /** Fully done. */
  done: number
  /** Started but not finished — part-allocated drivers, QC1 only. */
  partial: number
  /** Nothing done yet. */
  pending: number
  /** Nothing to do — no transfers, no tickets. */
  na: number
}

export interface OpsDaySummary {
  onGround: number
  arrivals: number
  departures: number
  paxOnGround: number
  paxArriving: number
  paxDeparting: number
  /** Bookings on ground with every check clear. */
  ready: number
  /** Per-check rollup, in the order ops asks the questions. */
  checks: OpsCountRow[]
  /** Head-count of each reconfirmation signal across the on-ground set. */
  reconfirm: {
    clientConfirmed: number; preTourCalled: number; neither: number
    /** Reconfirmed on the desk, any method. Optional: older stored summaries have none. */
    byDesk?: number
    /** …of which by the final agenda on WhatsApp / email (calls could not work). */
    byMessage?: number
  }
  /**
   * The D-10 deadline, counted three ways: how many bookings blew it, how many
   * of those carry a recorded reason, and how many are late and silent. The last
   * number is the one the morning stand-up acts on.
   */
  reconfirmDelay: { breached: number; explained: number; unexplained: number; stale: number }
  /** Accommodation-only files in the window — read as "out of scope, not late". */
  hotelOnly: number
  /**
   * Cancelled bookings in the window. Counted apart and excluded from every
   * other number here, so `onGround` still means "guests we are running".
   */
  cancelled: number
  /**
   * Bookings whose cancellation is sitting in the accounts approval queue. These
   * are *inside* every other number here — they are live files until accounts
   * decides — and counted separately so the board can flag work that may be
   * about to be called off.
   */
  cancelPending: number
  /** Total cancellation fee on those requests, in the window's own currencies. */
  cancelPendingFee: number
  /** How many rows each filter chip would keep — the chip badges read this. */
  facets: Record<ReconfirmFacet, number>
  /** WhatsApp approval split, including the rows we cannot speak for. */
  callApproval: Record<CallApprovalState, number>
  byCountry: { country: string; label: string; bookings: number; pax: number }[]
}

/** Rows the board's include switches took out of the window, by kind. */
export interface OpsDayHidden {
  /** Cancelled outright or waiting on accounts — together, since the switch is one. */
  cancelled: number
  test: number
}

export interface OpsDayBoard {
  /** First local date of the window, `yyyy-mm-dd`. Equals `to` for a single day. */
  from: string
  /** Last local date of the window, inclusive. */
  to: string
  /** Back-compat alias for `from` — the board's anchor date. */
  date: string
  /** Whole days in the window, inclusive of both ends. */
  days: number
  /** "Fri 07 Aug 2026", or "01 Aug 2026 → 07 Aug 2026" for a range. */
  label: string
  timezone: string
  /** True when the window is exactly today in the operations timezone. */
  isToday: boolean
  /** False when the TE reconfirmation table could not be read. */
  callDataAvailable: boolean
  /** False when the WhatsApp approval ledger could not be read. */
  approvalDataAvailable: boolean
  summary: OpsDaySummary
  rows: OpsDayRow[]
  /** What the include switches hid. Everything above is counted without them. */
  hidden: OpsDayHidden
  /** The shared board settings these counts were made with. */
  settings: OpsBoardSettings
  /** True when the row cap was hit and the window is showing a partial picture. */
  truncated: boolean
}

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * A cancelled tour is not on the ground, whatever its dates say — so it is kept
 * out of every count on the board. It is no longer kept out of the *listing*:
 * the desk needs to see that the file it was working is cancelled, on the same
 * board it reads every morning. Rows are flagged `cancelled` instead.
 */
const DEAD_STATUSES: BookingStatus[] = ['CANCELLED']

const MAX_ROWS = 2000

/**
 * The widest window the board will build. A quarter covers every drill-down ops
 * actually asks for ("this month", "next 30 days") while keeping one query
 * bounded — an unbounded range would happily try to load the whole book.
 */
const MAX_WINDOW_DAYS = 92

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isoDate(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : ''
}

/** Whole days between two `yyyy-mm-dd` dates, `to - from`. */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (isNaN(a) || isNaN(b)) return 0
  return Math.round((b - a) / 86_400_000)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/** Roll a check's four states up across every row on the board. */
function countStates(
  rows: OpsDayRow[],
  key: string,
  label: string,
  pick: (r: OpsDayRow) => ReadinessCheck,
): OpsCountRow {
  const out: OpsCountRow = { key, label, done: 0, partial: 0, pending: 0, na: 0 }
  for (const r of rows) {
    const state = pick(r).state
    if (state === 'DONE') out.done += 1
    else if (state === 'PARTIAL') out.partial += 1
    else if (state === 'PENDING') out.pending += 1
    else out.na += 1
  }
  return out
}

/**
 * The cancellation trail on a booking, or null when nobody has asked for one.
 *
 * Read from the booking itself rather than the status event log: the request
 * form's own fields (reason, fee lines, who asked) are what the accounts team
 * decides on, and they are the only things worth putting in front of ops.
 */
function buildCancellation(
  b: {
    status: BookingStatus
    currency: string | null
    cancelPrevStatus: BookingStatus | null
    cancelRequestedAt: Date | null
    cancelledByName: string | null
    cancellationReason: string | null
    cancellationFeeTotal: Prisma.Decimal | null
    cancelDecidedAt: Date | null
  },
  today: string,
): OpsCancellation | null {
  const requested = b.cancelRequestedAt
  // A file cancelled outright, without ever passing through the queue, carries
  // no request to describe — the status alone already says everything.
  if (!requested && !b.cancellationReason && b.status !== 'PENDING_CANCELLATION') return null

  return {
    requestedAt: requested ? requested.toISOString() : null,
    requestedBy: b.cancelledByName,
    reason: b.cancellationReason,
    feeTotal: b.cancellationFeeTotal != null ? Number(b.cancellationFeeTotal) : null,
    currency: b.currency,
    heldAtLabel: b.cancelPrevStatus ? STATUS_LABELS[b.cancelPrevStatus] ?? String(b.cancelPrevStatus) : null,
    waitingDays: requested ? Math.max(0, daysBetween(isoDate(requested), today)) : null,
    decidedAt: b.cancelDecidedAt ? b.cancelDecidedAt.toISOString() : null,
  }
}

// ─── Pre-tour calls ───────────────────────────────────────────────────────────

/**
 * Latest reconfirmation call per booking ref.
 *
 * The table can hold several rows for one booking (a retried call writes a new
 * row per schedule), so rows arrive newest-first and only the first one seen for
 * a ref is kept.
 */
async function loadPreTourCalls(
  refs: string[],
): Promise<{ map: Map<string, PreTourCall>; available: boolean }> {
  const map = new Map<string, PreTourCall>()
  if (!refs.length) return { map, available: true }

  try {
    const rows = await prisma.tbl_te_reconfirmation.findMany({
      where: { booking_ref: { in: refs } },
      orderBy: { created_at: 'desc' },
      select: {
        booking_ref: true, created_at: true, outcome: true, sentiment: true,
        summary: true, dates_ok: true, flight_ok: true, pax_ok: true,
        contact_ok: true, requested_change: true,
      },
    })
    for (const r of rows) {
      if (map.has(r.booking_ref)) continue
      map.set(r.booking_ref, {
        at: isoDate(r.created_at),
        outcome: str(r.outcome),
        sentiment: str(r.sentiment),
        summary: str(r.summary),
        datesOk: r.dates_ok ?? null,
        flightOk: r.flight_ok ?? null,
        paxOk: r.pax_ok ?? null,
        contactOk: r.contact_ok ?? null,
        requestedChange: r.requested_change ?? null,
      })
    }
    return { map, available: true }
  } catch {
    // TE stack not deployed here — the board still works, the call column is
    // simply reported as unavailable rather than silently showing "not called".
    return { map, available: false }
  }
}

// ─── WhatsApp call requests ───────────────────────────────────────────────────

/** Schedule statuses that mean the call actually connected. */
const CONNECTED_STATUSES = new Set(['answered', 'done', 'completed'])

/** Upstream spells the pre-tour phase three ways; all of them mean the same row. */
const PRE_TOUR_PHASES = new Set(['reconfirm', 'reconfirmation', 'pre_tour', 'pretour'])

function isoStamp(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null
}

const NO_CALL: ReconfirmCallInfo = {
  registered: false, phone: null, approval: 'unknown',
  approvalRequestedAt: null, approvedAt: null,
  scheduledAt: null, scheduleStatus: null, attempts: 0, completed: false,
}

/**
 * Resolve, per booking, whether the customer has accepted automated WhatsApp
 * calls and where the pre-tour call sits on the schedule.
 *
 * Three reads, each optional:
 *   • `tbl_te_service`       — the number the bot dials, and that the booking is
 *                              registered for calls at all;
 *   • `tbl_te_call_schedule` — the pre-tour row: due date, status, attempts;
 *   • the approval ledger    — `SystemSetting.te_call_approvals`, keyed by phone.
 *
 * A connected call is itself proof of approval — the bot could not have placed
 * it otherwise — so it overrides a ledger that never saw the request, which is
 * what happens when approval was sent from outside the dashboard.
 *
 * `available` is false only when the ledger read failed. Everything else can be
 * missing without making the answer a lie: no service row simply means the
 * booking was never registered for calls.
 */
async function loadCallState(
  refs: string[],
  calledRefs: Set<string>,
): Promise<{ map: Map<string, ReconfirmCallInfo>; available: boolean }> {
  const map = new Map<string, ReconfirmCallInfo>()
  if (!refs.length) return { map, available: true }

  const [services, schedules, ledger] = await Promise.all([
    prisma.tbl_te_service
      .findMany({
        where: { booking_ref: { in: refs } },
        select: { booking_ref: true, call_phone: true, customer_phone: true, status: true },
      })
      .catch(() => null),
    prisma.tbl_te_call_schedule
      .findMany({
        where: { booking_ref: { in: refs } },
        orderBy: { call_date: 'desc' },
        select: {
          booking_ref: true, phase: true, status: true, attempts: true,
          scheduled_at: true, call_date: true, conversation_id: true,
        },
      })
      .catch(() => null),
    getApprovalLedger().catch(() => null),
  ])

  // Index the ledger both ways. Phone is the real key, but an entry written
  // against a booking whose number has since changed still tells us the request
  // went out, so the ref is kept as a fallback rather than thrown away.
  const byPhone = new Map<string, ApprovalEntry>()
  const byRef = new Map<string, ApprovalEntry>()
  for (const [key, entry] of Object.entries(ledger ?? {})) {
    byPhone.set(key, entry)
    const ref = entry.bookingRef?.toUpperCase()
    if (ref && !byRef.has(ref)) byRef.set(ref, entry)
  }

  const serviceByRef = new Map(services?.map(s => [s.booking_ref, s]) ?? [])

  /** Latest pre-tour row per booking, plus whether any call ever connected. */
  const preTourByRef = new Map<string, (NonNullable<typeof schedules>)[number]>()
  const connectedRefs = new Set<string>()
  for (const s of schedules ?? []) {
    if (CONNECTED_STATUSES.has((s.status ?? '').toLowerCase()) || s.conversation_id) {
      connectedRefs.add(s.booking_ref)
    }
    if (!PRE_TOUR_PHASES.has((s.phase ?? '').toLowerCase())) continue
    if (!preTourByRef.has(s.booking_ref)) preTourByRef.set(s.booking_ref, s)
  }

  const phoneOf = (ref: string) => {
    const service = serviceByRef.get(ref)
    return normalizePhone(service?.call_phone ?? service?.customer_phone) || null
  }
  const entryOf = (ref: string, phone: string | null) =>
    (phone ? byPhone.get(phone) : undefined) ?? byRef.get(ref)

  // The ledger only knows about sends it saw. Ask Meta directly for every
  // registered number the ledger cannot yet call accepted — the same live check
  // as the "Customer allows calls" chip on the booking page — so the board and
  // the booking page agree.
  const live = await checkLivePermissions(
    refs.flatMap(ref => {
      const phone = phoneOf(ref)
      if (!phone || entryOf(ref, phone)?.approvedAt || connectedRefs.has(ref) || calledRefs.has(ref)) return []
      return [{ phone, bookingRef: ref }]
    }),
  ).catch(() => new Map<string, boolean>())

  for (const ref of refs) {
    const service = serviceByRef.get(ref)
    const phone = phoneOf(ref)
    const schedule = preTourByRef.get(ref)
    // A written-up reconfirmation is the strongest proof of all: the call ran.
    const connected = connectedRefs.has(ref) || calledRefs.has(ref)
      || (phone !== null && live.get(phone) === true)
    const entry = entryOf(ref, phone)

    map.set(ref, {
      registered: !!service,
      phone,
      approval: ledger === null && !connected ? 'unknown' : resolveApprovalState(entry, connected),
      approvalRequestedAt: entry?.requestedAt ?? null,
      approvedAt: entry?.approvedAt ?? null,
      scheduledAt: isoStamp(schedule?.scheduled_at) || isoDate(schedule?.call_date) || null,
      scheduleStatus: schedule?.status ?? null,
      attempts: schedule?.attempts ?? 0,
      completed: calledRefs.has(ref)
        || CONNECTED_STATUSES.has((schedule?.status ?? '').toLowerCase()),
    })
  }

  return { map, available: ledger !== null }
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export interface OpsDayOptions {
  /** Single-day shorthand: sets both ends of the window. `yyyy-mm-dd`. */
  date?: string | null
  /** First day of the window, inclusive. Falls back to `date`, then today. */
  from?: string | null
  /** Last day of the window, inclusive. Falls back to `from`. */
  to?: string | null
  /** A `CountryFilter` value; `ALL` or empty means no country restriction. */
  country?: string | null
  /** Free-text match on booking ref, agent, file handler or passenger name. */
  search?: string | null
  /** Keep cancelled files and ones awaiting cancellation approval. Default true. */
  includeCancelled?: boolean
  /** Keep files marked as tests. Default true. */
  includeTest?: boolean
  /** Treat SINGAPORE / MALAYSIA as that country only, not the SG/MY group. */
  exactCountry?: boolean
  timezone?: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A valid `yyyy-mm-dd` from the input, or null. */
function asDate(v: string | null | undefined): string | null {
  return v && ISO_DATE.test(v) ? v : null
}

/** "test", "testing", "test file", "TEST-BOOKING" — but not "latest" or "contest". */
const TEST_WORD = /\btest(?:ing)?\b/i

/** The first labelled field that marks this booking as a test, with the text around the match. */
function detectTestFile(fields: [string, string | null | undefined][]): OpsDayRow['testFile'] {
  for (const [field, raw] of fields) {
    const text = (raw ?? '').replace(/\s+/g, ' ').trim()
    const m = TEST_WORD.exec(text)
    if (!m) continue
    const start = Math.max(0, m.index - 24)
    const end = Math.min(text.length, m.index + m[0].length + 32)
    const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
    return { field, snippet }
  }
  return null
}

export async function collectOpsDay(opts: OpsDayOptions = {}): Promise<OpsDayBoard> {
  const timezone = opts.timezone || DEFAULT_REPORT_TZ
  const today = dateInTz(new Date(), timezone)

  // Resolve the window. Callers may pass a single `date`, a `from`/`to` pair, or
  // nothing at all; a reversed pair is swapped rather than rejected, since a
  // date picker makes that easy to do by accident.
  const anchor = asDate(opts.from) ?? asDate(opts.date) ?? today
  const other = asDate(opts.to) ?? asDate(opts.date) ?? anchor
  const from = anchor <= other ? anchor : other
  let to = anchor <= other ? other : anchor

  if (daysBetween(from, to) + 1 > MAX_WINDOW_DAYS) {
    to = shiftDate(from, MAX_WINDOW_DAYS - 1)
  }

  const dayStart = zonedDayStart(from, timezone)
  const dayEnd = zonedDayStart(shiftDate(to, 1), timezone)

  const and: Prisma.BookingWhereInput[] = [
    // On ground during the window: landed before the window ends, leaves on or
    // after it starts. Both bounds are half-open against the local days.
    { arrivalDate: { lt: dayEnd } },
    { departureDate: { gte: dayStart } },
  ]

  // An explicit Singapore or Malaysia pick (the board's country buttons) means
  // that country alone: its own value plus legacy SINGAPORE_MALAYSIA files with
  // the matching ref prefix — the same split the MC Report uses. Without
  // `exactCountry` either one still widens to the combined SG/MY group, which is
  // what a user assigned to that desk is scoped to.
  const exactSgMy = opts.exactCountry && (opts.country === 'SINGAPORE' || opts.country === 'MALAYSIA')
  if (exactSgMy) {
    const prefix = opts.country === 'SINGAPORE' ? 'SG' : 'MY'
    and.push({
      OR: [
        { operationCountry: opts.country as never },
        { operationCountry: 'SINGAPORE_MALAYSIA' as never, bookingRef: { startsWith: prefix } },
      ],
    })
  } else {
    const scope = opts.country && opts.country !== 'ALL'
      ? countryScope(opts.country as OperationCountry)
      : null
    if (scope) and.push({ operationCountry: { in: scope as never[] } })
  }

  const search = str(opts.search)
  if (search) {
    and.push({
      OR: [
        { bookingRef: { contains: search } },
        { agent: { contains: search } },
        { fileHandler: { contains: search } },
        { tourDestination: { contains: search } },
        { passengers: { some: { name: { contains: search } } } },
      ],
    })
  }

  const bookings = await prisma.booking.findMany({
    where: { AND: and },
    orderBy: [{ arrivalDate: 'asc' }, { bookingRef: 'asc' }],
    take: MAX_ROWS,
    select: {
      id: true, contactWhatsapp: true, contactPhone: true, contactEmail: true,
      bookingRef: true, agent: true, fileHandler: true, status: true,
      operationCountry: true, arrivalDate: true, departureDate: true,
      paxAdults: true, paxChildren: true, paxInfants: true,
      tourDestination: true, qcPassedAt: true, hotelOnly: true, flightOnly: true, noTickets: true,
      // The cancellation-approval trail. Read on every row, not just the pending
      // ones, so a file cancelled during the window still explains itself.
      currency: true, cancelPrevStatus: true, cancelRequestedAt: true,
      cancelledByName: true, cancellationReason: true,
      cancellationFeeTotal: true, cancelDecidedAt: true,
      // Where the desk writes "test" on a dummy file — read for test detection.
      importantNotes: true, otherNote: true, clientRequest: true, policyNotes: true,
      tips: true, amendmentNote: true, cancelDecisionNote: true,
      passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
      tourAgenda: {
        select: {
          items: {
            select: {
              date: true,
              serviceType: true,
              isLeisure: true,
              isHotelOnly: true,
              assignment: { select: { driverId: true, vendorId: true, tourVendorId: true, driverName: true, vendorName: true, tourVendorName: true } },
            },
          },
        },
      },
      slDriverAllocation: { select: { driverId: true, vendorId: true, vehicleType: true } },
      tickets: { select: { activated: true, status: true } },
    },
  })

  // Shared board settings (the gear). Unreadable → the defaults.
  const settings = parseOpsBoardSettings(
    await prisma.systemSetting.findUnique({ where: { key: OPS_BOARD_SETTINGS_KEY } })
      .then(r => r?.value).catch(() => null),
  )

  const refs = bookings.map(b => b.bookingRef)
  const { map: calls, available: callDataAvailable } = await loadPreTourCalls(refs)
  // Needs the logged calls first: a written-up reconfirmation proves the number
  // was approved, whatever the ledger has to say.
  const { map: callState, available: approvalDataAvailable } = await loadCallState(
    refs, new Set(calls.keys()),
  )
  // Recorded explanations for a missed D-10. Read for the whole window in one
  // query; an environment without the table degrades to an empty map, which
  // reads as "nobody has explained these" — the honest answer either way.
  const delays = await loadReconfirmDelays(refs)
  // TE agenda confirmation seals — one system_settings read; never throws.
  const seals = await readAgendaSeals(refs)
  // Apple System updates found but held back (not applied) — exact keys for
  // the board's refs, one read; a failure only hides the "pending" mark.
  const asPending = await getPendingUpdates(refs).catch(() => new Map<string, PendingUpdate>())
  // Reconfirmation desk verdicts (WhatsApp / email final agenda counts) plus
  // the WhatsApp read ticks. One system_settings read; never throws.
  const desk = await loadDeskSignals(refs).catch(() => null)

  // Test bookings on the shared register (All Bookings / MC Report hide the same
  // ones). A file can be marked there without "test" in any note — VN43472 was —
  // so the text check below is not enough on its own. Fail-open: an unreadable
  // register marks nothing.
  // B2C orders that are flight tickets only (read-only store lookup, fail-open).
  const flightOrders = await loadB2cFlightOrders(bookings)
  const registerTests = await testBookingRefs()
    .then(r => new Set(r.refs.map(x => x.trim().toUpperCase())))
    .catch(() => new Set<string>())

  // Guest communications: tickets sent, the daily plan with driver details,
  // and the D1–D3 client-service calls. Each degrades to "unknown", never throws.
  const [ticketSends, comms, journeys] = await Promise.all([
    loadTicketSendStatus(bookings.map(b => ({ id: b.id, bookingRef: b.bookingRef }))),
    loadGuestComms(bookings.map(b => ({
      id: b.id,
      bookingRef: b.bookingRef,
      operationCountry: b.operationCountry,
      arrivalDate: isoDate(b.arrivalDate),
      departureDate: isoDate(b.departureDate),
      hasContact: !!(b.contactWhatsapp?.trim() || b.contactPhone?.trim()),
      cancelled: DEAD_STATUSES.includes(b.status),
      hotelOnly: b.hotelOnly || b.flightOnly,
      items: (b.tourAgenda?.items ?? []).map(i => ({
        date: i.date.toISOString().slice(0, 10),
        needsDriver: !i.isLeisure && !i.isHotelOnly && i.serviceType !== 'OWN_ARRANGEMENT',
        hasDriver: !!(i.assignment?.driverId || i.assignment?.vendorId || i.assignment?.tourVendorId
          || i.assignment?.driverName?.trim() || i.assignment?.vendorName?.trim() || i.assignment?.tourVendorName?.trim()),
      })),
    })), from, today),
    // Trip Journey per booking — the QC1 / QC2 ticks come from here so the
    // board says what the booking page says. Fail-open: on error the board falls
    // back to the stored status ladder.
    journeysForRefs(bookings.map(b => b.bookingRef)).catch(err => {
      console.warn('[ops-day] trip journeys skipped:', err instanceof Error ? err.message.slice(0, 200) : err)
      return new Map<string, TripJourney>()
    }),
  ])

  const allRows: OpsDayRow[] = bookings.map(b => {
    const cancelled = DEAD_STATUSES.includes(b.status)
    const readiness = computeReadiness({
      status: b.status,
      qcPassedAt: b.qcPassedAt,
      hotelOnly: b.hotelOnly,
      flightOnly: b.flightOnly,
      noTickets: b.noTickets,
      tourAgenda: b.tourAgenda,
      slDriverAllocation: b.slDriverAllocation,
      tickets: b.tickets,
    })
    applyJourneyQc(readiness, journeys.get(b.bookingRef))

    const arrivalDate = isoDate(b.arrivalDate)
    const departureDate = isoDate(b.departureDate)
    const preTourCall = calls.get(b.bookingRef) ?? null
    const deskReconfirm = desk?.done.get(b.bookingRef.trim().toUpperCase()) ?? null
    const country = (b.operationCountry as string | null) ?? 'UNASSIGNED'

    // A reconfirmation is outstanding when neither signal is in: the client has
    // not confirmed and no pre-tour call has been logged. Either one on its own
    // is enough for ops to treat the guest as reconfirmed.
    //
    // A Hotel Only booking is reconfirmed by definition: there is no tour to run
    // the guest through, so neither signal is ever coming and leaving the row
    // red would park a permanent chase on the board. The hotel itself is still
    // reconfirmed — on the Pre-checking queue, which this board does not own.
    //
    // A cancelled file is reconfirmed by the same argument, only harder: there is
    // no guest coming, so nothing is outstanding and nobody should be chased.
    // A cancellation waiting on accounts counts the same way: the guest is not
    // to be reconfirmed while the file may be called off (QA #8).
    const cancelPending = b.status === 'PENDING_CANCELLATION'
    const reconfirmed = b.hotelOnly
      || b.flightOnly
      || cancelled
      || cancelPending
      || readiness.client.state === 'DONE'
      || !!preTourCall
      || !!deskReconfirm
    const outstanding = cancelled ? [] : [
      reconfirmed ? null : 'reconfirmation',
      ...readiness.outstanding.filter(o => o !== 'client confirmation'),
    ].filter((x): x is string => x !== null)

    // The deadline is measured against the operations-local *today*, not the
    // board's window: a booking is ten days late or it is not, whichever date
    // the operator happens to be looking at.
    const reconfirmStanding = classifyReconfirm({
      arrivalDate,
      today,
      clientConfirmed: readiness.client.state === 'DONE',
      preTourCalled: !!preTourCall,
      deskReconfirmed: !!deskReconfirm,
      // A cancelled booking has no D-10 deadline left to breach — treated the
      // same way an accommodation-only file is, so it never reads as "late".
      hotelOnly: b.hotelOnly || b.flightOnly || cancelled || cancelPending,
    })

    return {
      bookingRef: b.bookingRef,
      agent: b.agent,
      fileHandler: b.fileHandler,
      leadPassenger: b.passengers[0]?.name ?? null,
      country,
      countryLabel: country === 'UNASSIGNED' ? 'Others' : countryLabel(country as OperationCountry),
      destination: b.tourDestination,
      status: b.status,
      statusLabel: STATUS_LABELS[b.status] ?? String(b.status),
      arrivalDate,
      departureDate,
      pax: b.paxAdults + b.paxChildren + b.paxInfants,
      paxAdults: b.paxAdults,
      paxChildren: b.paxChildren,
      paxInfants: b.paxInfants,
      // Day-of-tour is measured against the start of the window; a tour that
      // began before it opened is clamped to day 1 rather than going negative.
      dayNo: Math.max(1, daysBetween(arrivalDate, from) + 1),
      totalDays: daysBetween(arrivalDate, departureDate) + 1,
      isArrival: arrivalDate >= from && arrivalDate <= to,
      isDeparture: departureDate >= from && departureDate <= to,
      driver: readiness.driver,
      tickets: readiness.tickets,
      qc: readiness.qc,
      hotelOnly: b.hotelOnly || b.flightOnly,
      flightOnly: b.flightOnly,
      flightBooking: b.flightOnly || flightOrders.has(b.bookingRef.trim().toUpperCase()),
      callHotelOnly: settings.callRequestHotelOnly,
      cancelled,
      cancelPending: b.status === 'PENDING_CANCELLATION',
      testFile: registerTests.has(b.bookingRef.trim().toUpperCase())
        ? { field: TEST_REGISTER_FIELD, snippet: 'Marked as a test booking' }
        : detectTestFile([
        ['Lead guest', b.passengers[0]?.name],
        ['Cancellation reason', b.cancellationReason],
        ['Cancel decision note', b.cancelDecisionNote],
        ['Other note', b.otherNote],
        ['Important notes', b.importantNotes],
        ['Client request', b.clientRequest],
        ['Policy notes', b.policyNotes],
        ['Tips', b.tips],
        ['Amendment note', b.amendmentNote],
      ]),
      cancellation: buildCancellation(b, today),
      clientConfirmed: readiness.client.state === 'DONE',
      preTourCall,
      call: callState.get(b.bookingRef) ?? NO_CALL,
      deskReconfirm,
      deskProgress: deskReconfirm ? null : desk?.progress.get(b.bookingRef.trim().toUpperCase()) ?? null,
      reconfirmStanding,
      // A reason recorded on a booking that has since been reconfirmed is
      // history, not an outstanding excuse, so it is only carried onto the board
      // while the breach it explains is still live.
      reconfirmDelay: reconfirmStanding.breached ? delays.get(b.bookingRef) ?? null : null,
      reconfirmBreached: reconfirmStanding.breached,
      // Same scope rule as the daily report tile and the Agenda Confirmation
      // desk (needsAgendaConfirm), plus register test files, which the report
      // and the MC Report leave out too.
      agendaConfirm: agendaConfirmCell(
        seals.get(b.bookingRef.trim().toUpperCase()),
        !needsAgendaConfirm(b) || registerTests.has(b.bookingRef.trim().toUpperCase()),
        (b.tourAgenda?.items.length ?? 0) > 0,
      ),
      amended: amendedCell(
        seals.get(b.bookingRef.trim().toUpperCase()),
        asPending.get(b.bookingRef) ?? asPending.get(b.bookingRef.trim().toUpperCase()) ?? null,
      ),
      ready: outstanding.length === 0,
      outstanding,
      ticketSends: ticketSends.get(b.bookingRef)
        ?? { issued: 0, sent: 0, notIssued: 0, lastSentAt: null, linksOnly: false },
      driverBrief: comms.get(b.bookingRef)?.brief
        ?? { state: 'na', target: null, at: null, time: null, tz: null, movements: 0, withDriver: 0, hint: null },
      guestCalls: comms.get(b.bookingRef)?.calls ?? { available: false, days: [], done: 0, due: 0 },
      // Presence only — the numbers and address themselves never leave the
      // booking page, so a report mail can say "missing" without leaking them.
      contact: {
        whatsapp: !!b.contactWhatsapp?.trim(),
        phone: !!b.contactPhone?.trim(),
        email: !!b.contactEmail?.trim(),
      },
    }
  })

  // ── Include switches ─────────────────────────────────────────────────────
  // Applied before the summary, so a hidden file leaves every number on the
  // board — not just the list. "Cancelled" covers both an approved cancellation
  // and one still waiting on accounts: either way the desk has said this file is
  // not worth looking at today.
  const isCancelledish = (r: OpsDayRow) => r.cancelled || r.cancelPending
  const hidden: OpsDayHidden = {
    cancelled: opts.includeCancelled === false ? allRows.filter(isCancelledish).length : 0,
    // A test file that is also cancelled is counted under cancelled when both are
    // off, so the two badges add up to the rows actually removed.
    test: opts.includeTest === false
      ? allRows.filter(r => r.testFile && !(opts.includeCancelled === false && isCancelledish(r))).length
      : 0,
  }
  const rows = allRows.filter(r =>
    !(opts.includeCancelled === false && isCancelledish(r))
    && !(opts.includeTest === false && r.testFile))

  // ── Summary ────────────────────────────────────────────────────────────────
  // Every number below is counted over the live rows only. Cancellations are
  // listed on the board but must not inflate pax on the ground, the readiness
  // rollups or the reconfirmation chase.
  const liveRows = rows.filter(r => !r.cancelled)
  const arrivals = liveRows.filter(r => r.isArrival)
  const departures = liveRows.filter(r => r.isDeparture)

  const countryMap = new Map<string, { country: string; label: string; bookings: number; pax: number }>()
  for (const r of liveRows) {
    const entry = countryMap.get(r.country)
      ?? { country: r.country, label: r.countryLabel, bookings: 0, pax: 0 }
    entry.bookings += 1
    entry.pax += r.pax
    countryMap.set(r.country, entry)
  }

  const summary: OpsDaySummary = {
    onGround: liveRows.length,
    arrivals: arrivals.length,
    departures: departures.length,
    paxOnGround: liveRows.reduce((s, r) => s + r.pax, 0),
    paxArriving: arrivals.reduce((s, r) => s + r.pax, 0),
    paxDeparting: departures.reduce((s, r) => s + r.pax, 0),
    ready: liveRows.filter(r => r.ready).length,
    checks: [
      countStates(liveRows, 'driver', 'Driver allocation', r => r.driver),
      countStates(liveRows, 'tickets', 'Tickets issued', r => r.tickets),
      countStates(liveRows, 'qc', 'QC1 / QC2', r => r.qc),
    ],
    // Over the files that need reconfirming: cancellations waiting on accounts
    // are left out like the cancelled ones (QA #8).
    reconfirm: {
      clientConfirmed: liveRows.filter(r => !r.cancelPending && r.clientConfirmed).length,
      preTourCalled: liveRows.filter(r => !r.cancelPending && !!r.preTourCall).length,
      // Hotel Only rows are excluded: they are not waiting on either signal, and
      // counting them as "neither" would inflate the number ops chases.
      neither: liveRows.filter(r => !r.hotelOnly && !r.cancelPending && !r.clientConfirmed && !r.preTourCall && !r.deskReconfirm).length,
      byDesk: liveRows.filter(r => !r.hotelOnly && !r.cancelPending && r.deskReconfirm).length,
      byMessage: liveRows.filter(r => !r.hotelOnly && !r.cancelPending && r.deskReconfirm?.channel === 'message').length,
    },
    reconfirmDelay: {
      breached: liveRows.filter(r => r.reconfirmBreached).length,
      explained: liveRows.filter(r => r.reconfirmBreached && r.reconfirmDelay).length,
      unexplained: liveRows.filter(r => r.reconfirmBreached && !r.reconfirmDelay).length,
      // Explained, but by an answer nobody has touched in days — counted apart
      // so a board full of amber does not read as a board under control.
      stale: liveRows.filter(r => r.reconfirmDelay?.stale).length,
    },
    hotelOnly: liveRows.filter(r => r.hotelOnly).length,
    cancelled: rows.length - liveRows.length,
    // Counted over the live rows, because that is what a pending cancellation
    // is: a file still being run, with a request against it that accounts has
    // not answered. Once approved it becomes a cancellation and moves above.
    cancelPending: liveRows.filter(r => r.cancelPending).length,
    cancelPendingFee: liveRows
      .filter(r => r.cancelPending)
      .reduce((s, r) => s + (r.cancellation?.feeTotal ?? 0), 0),
    facets: countFacets(liveRows),
    // Only the files a call request applies to — not flight bookings; Hotel Only per the board setting.
    callApproval: liveRows.filter(callApplies).reduce((acc, r) => {
      acc[r.call.approval] += 1
      return acc
    }, { approved: 0, pending: 0, not_requested: 0, unknown: 0 } as Record<CallApprovalState, number>),
    byCountry: Array.from(countryMap.values())
      .sort((a, b) => b.bookings - a.bookings || a.label.localeCompare(b.label)),
  }

  const days = daysBetween(from, to) + 1

  return {
    from,
    to,
    date: from,
    days,
    label: days === 1
      ? formatReportDate(from, { weekday: true })
      : `${formatReportDate(from)} → ${formatReportDate(to)}`,
    timezone,
    isToday: from === today && to === today,
    callDataAvailable,
    approvalDataAvailable,
    summary,
    rows,
    hidden,
    settings,
    truncated: bookings.length >= MAX_ROWS,
  }
}
