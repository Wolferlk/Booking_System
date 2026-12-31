/**
 * Report data collection — the single source of every number an auto-report shows.
 *
 * One `collectReportData()` call produces a fully self-describing snapshot that
 * both the HTML email renderer and the on-screen preview consume, so what
 * operations sees in the browser is byte-for-byte what lands in the mailbox.
 *
 * Design notes:
 *  - **Channel split (B2B / B2C)** is derived from `Booking.agent` via
 *    `bookingSourceOf()`. There is no channel column on the live DB and adding
 *    one is not worth the drift risk — see `booking-source.ts`.
 *  - **Country** is `Booking.operationCountry`, which may be null for orders
 *    sold outside the four ops markets; those roll up under `UNASSIGNED` rather
 *    than being dropped, because a booking nobody owns is exactly the thing a
 *    daily report exists to surface.
 *  - **Complaints** come from `tbl_te_important_alerts` (the TE call-agent raises
 *    one row per call+category). That table is part of the TE stack and may be
 *    absent on some environments, so the query is defensive: a missing table
 *    degrades to an empty complaints section instead of failing the whole report.
 *  - **Money** is never summed across currencies. Totals are grouped by currency
 *    code; a single blended number would be quietly wrong.
 */
import { prisma } from '@/lib/prisma'
import type { BookingSource } from '@/lib/booking-source'
import {
  BOOKING_SELECT, CANCELLED_STATUSES, UNASSIGNED, channelSplit, countryWhere, daysBetween,
  inSelectedCountries, isCancelledStatus, isoDate, labelFor, resolveCountry, rollUpByCountry, sumByCurrency, toLine,
  type BookingLine, type ChannelSplit, type CountryRow, type MoneyByCurrency,
} from './booking-lines'
import { computeReadiness, type BookingReadiness } from '@/lib/booking-readiness'
import { journeysForRefs } from '@/lib/trip-journey-server'
import { applyJourneyQc, type TripJourney } from '@/lib/trip-journey'
import { readAgendaSeals } from '@/lib/agenda-confirm'
import { AGENDA_CONFIRM_AHEAD_DAYS, needsAgendaConfirm } from '@/lib/agenda-confirmation/shared'
import { HOTEL_ONLY_VEHICLE, resolveIsHotelOnly } from '@/lib/driver-requirement'
import {
  RECONFIRM_DUE_DAYS, REASON_META, classifyReconfirm, loadReconfirmDelays,
  type ReconfirmDelay,
} from '@/lib/reconfirm-delay'
import { loadDeskReconfirms } from '@/lib/reconfirmation/desk-done'
import type { DeskReconfirm } from '@/lib/reconfirmation/desk-done-shared'
import { listByCreateDate } from '@/lib/applesystem'
import { normalizeIsNumber } from '@/lib/as-booking-map'
import { getReconcileDays, type ReconcileDay } from '@/lib/as-reconcile'
import { collectCountCheck, type CountCheckSection } from './count-check'
import { collectActivitySplit, bookingKey, type ActivitySplit, type SplitLine } from './activity-split'
import { resolveBookingOriginChannels, type OriginChannel } from '@/lib/booking-origin'
import { collectAppleCohort, cohortKey, type AppleCohort } from './apple-cohort'
import { groupByAgent } from './agent-names'
import { dedupeComplaints, type ComplaintOccurrence } from './complaint-dedupe'
import { isMissingComplaintsTable, listCarriedOpen, listComplaints, NOT_ALLOWED_TITLE_PREFIX } from '@/lib/complaints/store'
import { COMPLAINT_COUNTRY_PICKS, countryPickOf, type Complaint, type ComplaintCountryPick } from '@/lib/complaints/types'
import {
  buildReportWindow, previousWindow, zonedDayStart, shiftDate, dateInTz, formatReportDate,
  type ReportPeriod, type ReportWindow,
} from './report-window'
import { collectPeriodInsights, finaliseInsights, type PeriodInsights } from './period-insights'
import { collectOpsBoardDigest, type OpsBoardDigest } from './ops-board-digest'
import { collectB2cDay, type B2cDaySection } from './b2c-day'
import type { Prisma } from '@prisma/client'
import { loadTestBookings, testBookingKey, testBookingReference, testBookingRefs } from '@/lib/test-bookings'
import { getVersionLinks } from '@/lib/b2c-version-links'
import { flightPortalRefs } from '@/lib/b2c-flight-portal'
import { splitUpcoming, type UpcomingBreakdown, type UpcomingLeftOut } from './upcoming-breakdown'
import { reportScope } from './report-scope'
import { collectGuestVoice, EMPTY_GUEST_VOICE, type GuestVoiceSection } from './guest-voice'
import { collectAiComms, type AiCommsSection } from './ai-comms'
import { collectBookingHistory, type HistoryPoint, type PeriodAdvice } from './period-outlook'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TourLine extends BookingLine {
  /** 1-based day of the tour that the report date falls on. */
  dayNo: number
  totalDays: number
  leadPassenger: string | null
}

export interface ComplaintLine {
  id: string
  bookingRef: string | null
  customerName: string | null
  country: string
  countryLabel: string
  category: string
  severity: 'high' | 'medium' | 'low'
  status: 'open' | 'resolved' | string
  title: string | null
  details: string | null
  customerQuote: string | null
  sentiment: string | null
  resolutionNote: string | null
  resolvedAt: string | null
  createdAt: string
  /** Hours between the complaint being raised and resolved; null while open. */
  resolutionHours: number | null
  /**
   * How many raw alert rows this line stands for. The TE agent files one row
   * per call, so a guest repeating the same problem produces several; they are
   * merged into one line by `complaint-dedupe` and counted here rather than
   * printed again. `1` means it was raised once.
   */
  occurrences: number
  /** Most recent time this same issue came up again; equals `createdAt` at 1. */
  lastRaisedAt: string
  /** Every raw alert behind this line, oldest first. */
  trail: ComplaintOccurrence[]
  /** Categories the agent filed it under, when successive calls disagreed. */
  categories: string[]
  /**
   * Where the guest raised it: an AI call, a WhatsApp message or a feedback
   * form. Absent on reports stored before Dec 2026 (and the alerts fallback,
   * which is AI calls only).
   */
  channel?: ComplaintChannelKey
}

export type ComplaintChannelKey = 'AI_CALL' | 'WHATSAPP' | 'FORM'

/** One channel's complaints in the window, split by country, with how many are resolved. */
export interface ComplaintChannelRow {
  channel: ComplaintChannelKey
  label: string
  total: number
  resolved: number
  open: number
  /** Same country groups as the Complaints page: Vietnam · Sri Lanka · SG / MY · No country. */
  byCountry: { country: ComplaintCountryPick; label: string; total: number; resolved: number }[]
}

/**
 * What the report counts as "created", and everything it deliberately does not.
 *
 * `total` and every figure beside it describe the bookings **AppleSystem
 * confirmed** in the window (see `apple-cohort.ts`) — not the bookings this
 * system happened to file that day. The two differ by a booking confirmed at
 * 23:50 and entered here after midnight, and by a booking entered here today
 * against a confirmation raised last week; counting the second as today's
 * intake is why this mail said 42 while the accounts mail's count check said
 * 38 for the same day.
 *
 * Nothing is hidden by the change: `outside` carries what this system filed in
 * the window against an earlier confirmation, `missingRefs` names the
 * confirmations it has not filed at all, and both are printed — uncounted — in
 * the mail and the CSV.
 */
export interface CreatedSection {
  total: number
  pax: number
  channel: ChannelSplit
  byCountry: CountryRow[]
  byCurrency: MoneyByCurrency[]
  byAgent: { agent: string; bookings: number; pax: number }[]
  bookings: BookingLine[]
  /**
   * Every counted booking, uncapped — what the CSV attachment writes.
   *
   * `bookings` is cut to `maxRows` because a mail nobody scrolls is worse than
   * a short one, but the attachment exists precisely so finance can pivot the
   * whole population: a day with 50 confirmations that exported 30 rows read as
   * a report contradicting itself.
   */
  allBookings: BookingLine[]
  /** Same metric over the immediately preceding window, for the trend arrow. */
  previousTotal: number

  /** How the population was decided. `ops` = the accounts ledger was unreadable. */
  basis: 'apple' | 'ops'
  /** Confirmations AppleSystem raised in the window, cancellations included. */
  upstream: number
  /** Of those, how many were withdrawn upstream. */
  cancelledUpstream: number
  /** Confirmed in the window, nothing filed here. The number to act on. */
  missingRefs: string[]
  /**
   * Filed here inside the window against a confirmation raised on an earlier
   * day. Real work, not this day's business — shown, never counted.
   */
  outside: BookingLine[]
  /** The same not-counted population, uncapped, for the CSV attachment. */
  allOutside: BookingLine[]
  /** ISO instant the accounts ledger last swept these dates; null = never. */
  sweptAt: string | null
}

/**
 * The day in the two passes the desk works it in, and where its own new
 * business came in from.
 *
 * ## Why the strip changed
 *
 * The ribbon used to lead with `Created` (this period's confirmations),
 * `AS parity` and the accounts `Count check`. Those three answered "is the
 * integration whole?", which is a question about plumbing; the answer to it now
 * lives on /sync-ledger and in the reconciliation mail, and it was crowding out
 * the two figures the desk actually opens the mail for.
 *
 * Both accounts mails for the same day now lead with this split, and so does
 * this one — read from the same rows, so three reports cannot describe one day
 * three ways. See `activity-split.ts`.
 *
 * ## The origin split
 *
 * `origins` breaks **Today new & updated** down by how each of those bookings
 * actually reached this system — the AppleSystem importer, a OneDrive drop, the
 * confirmation mailbox, a person typing it. The parts sum to `todayCount`;
 * bookings this system does not hold at all are the `missing` line, which is
 * the one to act on. See `resolveBookingOriginChannels()`.
 */
export interface ActivityOriginRow {
  channel: OriginChannel | 'MISSING'
  label: string
  bookings: number
}

/**
 * One booking behind **Today new & updated**, as the accounts ledger lists it,
 * with this system's own file beside it when there is one. The workbook's New
 * Bookings tab is these rows, so its row count is the tile's number.
 */
export interface SplitFile extends SplitLine {
  /** 'New' — this period's own business; 'Amended' — an earlier confirmation edited. */
  pass: 'New' | 'Amended'
  /** The booking as filed here; null when this system holds no file for it. */
  booking: BookingLine | null
  /** How that file reached this system; 'Not filed here' when there is none. */
  intake: string
}

export interface ActivitySplitSection {
  available: boolean
  error?: string
  /** Bookings whose ledger chain opened inside the window. One per booking. */
  todayCount: number
  /** Bookings opened before the window and re-issued inside it. One per booking. */
  oldCount: number
  /** Distinct bookings behind `oldCount` — equal to it now both sides count bookings. */
  oldBookings: number
  /** The oldest confirmation re-opened, in days. */
  oldest: number | null
  /** The confirmations AppleSystem raised — what the two are checked against. */
  appleCount: number
  /** `todayCount`, split by how the booking reached this system. Sums to it. */
  origins: ActivityOriginRow[]
  /** Of `todayCount`, how many this system holds a booking for. */
  held: number
  /** Booking key → which table it belongs to, for marking the detail rows. */
  index: Record<string, 'today' | 'old'>
  /** Every booking behind `todayCount + oldCount`, new first. Sums to the tile. */
  files: SplitFile[]
}

/**
 * The day's "Today new & updated" figure, as the accounts invoice mail adds it
 * up: this period's own bookings (new + booked & amended same day) plus the
 * older confirmations edited in it. 29 + 16 on 07/10/2026 → 45.
 *
 * Falls back to AppleSystem's confirmation count, then this system's own, only
 * when the accounts ledger could not be read. One function so the ribbon, the
 * New bookings card, the workbook, the preview and the narrative can never
 * quote different numbers.
 */
export function todayNewAndUpdated(d: { split: Pick<ActivitySplitSection, 'available' | 'todayCount' | 'oldCount' | 'appleCount'>; created: { total: number } }): number {
  const sp = d.split
  return sp.available ? sp.todayCount + sp.oldCount : (sp.appleCount || d.created.total)
}

export interface OnGroundSection {
  /** The local date this section describes — always "today", not the window. */
  date: string
  total: number
  pax: number
  channel: ChannelSplit
  byCountry: CountryRow[]
  arrivingToday: number
  departingToday: number
  tours: TourLine[]
}

export interface ComplaintsSection {
  available: boolean
  /** Distinct issues in the window — repeats of one issue count once. */
  total: number
  /** Raw alert rows before merging; `total` plus `duplicatesMerged`. */
  rawTotal: number
  /** Repeat rows folded into an existing issue, so the numbers reconcile. */
  duplicatesMerged: number
  resolved: number
  open: number
  highSeverityOpen: number
  /** Still open *and* raised more than once — the ones that keep coming back. */
  recurringOpen: number
  avgResolutionHours: number | null
  byCategory: { category: string; total: number; open: number }[]
  bySeverity: { severity: string; total: number; open: number }[]
  byCountry: CountryRow[]
  /** The mail's list, cut to `maxRows`. */
  items: ComplaintLine[]
  /**
   * Every issue in the window, same order as `items`, uncapped — what the CSV
   * and workbook export, so the sheet's row count matches `total`.
   */
  allItems: ComplaintLine[]
  /** Complaints raised before the window that are still open — carried debt. */
  carriedOpen: ComplaintLine[]
  /**
   * Of `open`, how many somebody has acknowledged but not resolved yet — the
   * Complaints page's "In progress". Absent on reports stored before Dec 2026.
   */
  inProgress?: number
  /**
   * Where the figures come from: `hub` = ops_complaints, the same rows the
   * /dashboard/complaints page counts (AI calls · forms · WhatsApp); `alerts` =
   * the call bot's tbl_te_important_alerts, only where the hub is not installed.
   */
  source?: 'hub' | 'alerts'
  /**
   * AI calls · WhatsApp · feedback forms, each split by country, over the
   * window's complaints (not the carried-over ones). Always all three channels,
   * zeros included, so the mail reads the same every day. Absent on reports
   * stored before Dec 2026.
   */
  byChannel?: ComplaintChannelRow[]
  /** Country groups (Complaints-page picks) that have any complaint in the window, in page order. */
  channelCountries?: { country: ComplaintCountryPick; label: string; total: number; resolved: number }[]
}

export interface UpcomingSection {
  total: number
  pax: number
  channel: ChannelSplit
  next7: number
  /** Arriving tomorrow — All Bookings' "Tomorrow" card. */
  tomorrow?: number
  /** Day 2 to day 7 — All Bookings' "Upcoming" card (next7 = tomorrow + this). */
  days2to7?: number
  /** Left out like All Bookings does: test files, replaced B2C versions, agent-portal flights. */
  leftOut?: UpcomingLeftOut
  /** The same split All Bookings shows for "arrival from tomorrow". */
  breakdown?: UpcomingBreakdown
  next30: number
  beyond30: number
  byCountry: CountryRow[]
  byMonth: { month: string; label: string; bookings: number; pax: number }[]
  /** The soonest departures, for an at-a-glance "what lands next" list. */
  imminent: BookingLine[]
}

/** One imminent arrival, with its operational checklist resolved. */
export interface ReadinessLine extends BookingLine {
  leadPassenger: string | null
  /** Whole days from the report date to arrival — 1 = tomorrow. */
  daysToArrival: number
  readiness: BookingReadiness
  /**
   * The recorded reason this booking's guest reconfirmation is late, when its
   * D-10 deadline has passed and someone has explained it.
   *
   * A tour arriving in three days that is still unconfirmed is by definition
   * seven days past D-10, so the explanation belongs on the chase list too —
   * without it, the desk re-discovers the same blocker every morning of the
   * final week. Null on a booking that is either confirmed or unexplained.
   */
  delay: ReconfirmDelay | null
}

export interface ReadinessDay {
  date: string
  /** "Tomorrow", "Fri 07 Aug 2026". */
  label: string
  bookings: number
  pax: number
  ready: number
  notReady: number
}

export interface ReadinessSection {
  /** First and last local date covered — tomorrow through tomorrow + 2. */
  fromDate: string
  toDate: string
  total: number
  pax: number
  /** Arriving tomorrow, the subset ops acts on first. */
  tomorrow: number
  tomorrowNotReady: number
  ready: number
  notReady: number
  /** Counts of bookings with each check still outstanding. */
  pendingClient: number
  pendingDriver: number
  pendingTickets: number
  pendingQc: number
  /**
   * Accommodation-only arrivals in the window, left out of every figure and list
   * in this section. There is no operation to prepare on them — no driver, no
   * ticket — so counting them as "ready" made a room-only morning read as a
   * prepared one. The number is kept only so the mail can say they were removed.
   */
  hotelOnly: number
  /**
   * Arrivals in the window that are cancelled, or waiting on accounts to
   * approve a cancellation. Left out of everything else here, for the same
   * reason: nobody is travelling.
   */
  cancelled: number
  /** The D-3 driver allocation picture for the operating tours above. */
  drivers: DriverAllocationSection
  /**
   * The same picture over the D-10 horizon (tomorrow through D-10) — the
   * window the reconfirmation deadline works to, so a tour can be given its
   * driver while there is still a week to find one.
   */
  drivers10: DriverAllocationSection
  /**
   * Every live arrival tomorrow through D-10 — operating tours plus
   * accommodation-only files (they still land), cancelled left out.
   */
  arrivals10: {
    days: number; fromDate: string; toDate: string
    total: number; tours: number; hotelOnly: number; pax: number
    b2b: number; b2c: number; cancelled: number
    /** Arrivals per day, D-1 first — the ribbon draws these as a mini chart. */
    byDay: { date: string; tag: string; count: number }[]
  }
  byDay: ReadinessDay[]
  byCountry: CountryRow[]
  /** Arrivals split by trade channel — the two are worked by different desks. */
  channel: ChannelSplit
  /** Not-ready first, soonest first — the work list. */
  bookings: ReadinessLine[]
  /**
   * Every tour landing tomorrow that is still not ready, so the mail can spell
   * out what is missing on each one. Kept separate from `bookings` because that
   * list is capped for message size and would otherwise hide the arrivals the
   * desk has one day left to fix.
   */
  tomorrowOutstanding: ReadinessLine[]
}

/** One day of the D-3 driver allocation strip. */
export interface DriverAllocationDay {
  date: string
  /** "D-1" for tomorrow through "D-3". */
  tag: string
  label: string
  /** Tours on this day that carry at least one transfer. */
  tours: number
  allocated: number
  partial: number
  pending: number
  transfersRequired: number
  transfersCovered: number
}

/**
 * Driver allocation for the tours landing in the next N days (3 or 10).
 *
 * Only tours that actually operate are in it: cancelled files and
 * accommodation-only bookings are removed before anything is counted, and a tour
 * whose agenda carries no transfer at all (every movement leisure or own
 * arrangement) is counted in `noTransfers` rather than as allocated — there was
 * nothing to allocate, and calling it "done" would flatter the figure.
 *
 * A tour counts as allocated once at least one of its movements has a driver
 * or vendor — see `driverCheck()` in `booking-readiness.ts`.
 */
export interface DriverAllocationSection {
  /** The horizon in days — 3 for D-3, 10 for D-10. */
  days: number
  fromDate: string
  toDate: string
  /** Cancelled and accommodation-only arrivals left out of this window. */
  cancelled: number
  hotelOnly: number
  /** Tours needing at least one driver, or still missing the agenda that says. */
  tours: number
  allocated: number
  partial: number
  pending: number
  /** Operating tours whose agenda has no transfer to cover. */
  noTransfers: number
  /** Movements needing a driver across the window, and how many have one. */
  transfersRequired: number
  transfersCovered: number
  byDay: DriverAllocationDay[]
  /** Not fully allocated — soonest arrival first, then fewest covered. */
  outstanding: ReadinessLine[]
  /** Fully allocated — for the record, soonest first. */
  done: ReadinessLine[]
  /** Every tour in the window, outstanding first, uncapped — for the workbook. */
  all: ReadinessLine[]
}

/** How a guest reconfirmation stands in the Completed / Pending view. */
export type ReconfirmStage = 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING'

/** One tour in the reconfirmation status lists. */
export interface ReconfirmStatusLine extends BookingLine {
  leadPassenger: string | null
  daysToArrival: number
  /** `yyyy-mm-dd` of the D-10 deadline. */
  dueAt: string
  /** Days from today to the deadline — negative once it has passed. */
  daysToDue: number
  clientConfirmed: boolean
  preTourCalled: boolean
  /**
   * The Reconfirmation desk closed it — "WhatsApp", "Email", "AI call"… (the
   * method's short label). Null / missing when the desk has not reconfirmed it;
   * optional because stored reports from before 15 Dec 2026 have none.
   */
  deskMethod?: string | null
  /** True when that was the final agenda by WhatsApp / email (calls could not work). */
  deskByMessage?: boolean
  completed: boolean
  /** Only meaningful while pending. */
  stage: ReconfirmStage
  delay: ReconfirmDelay | null
}

/**
 * Reconfirmation status — **Completed** or **Pending** — for every tour
 * travelling inside the D-10 window.
 *
 * Completed means the client has confirmed, the pre-tour call has been logged,
 * or the Reconfirmation desk closed the case (AI call, or the final agenda by
 * WhatsApp / email when the calls could not work) — the same rule as the ops
 * board. Cancelled files (including those waiting on a
 * cancellation approval) and Hotel Only files are removed before counting, so
 * `completed + pending` is exactly the set of guests who still need to hear
 * from us.
 */
export interface ReconfirmStatus {
  completed: number
  pending: number
  /** Pending and already past D-10. Equal to `ReconfirmSection.breached`. */
  overdue: number
  /**
   * Of `overdue`, the ones with a reason recorded — shown amber, not as "not
   * reconfirmed" red (user, 15 Dec 2026). Optional: older stored data has none.
   */
  overdueExplained?: number
  /** Pending with the D-10 deadline today. */
  dueToday: number
  /** Pending with time still left before D-10. */
  upcoming: number
  /** Completed by client confirmation, by the call, or both. */
  viaClient: number
  viaCall: number
  viaBoth: number
  /**
   * Completed by the Reconfirmation desk — any method, and of those by the final
   * agenda on WhatsApp / email. Optional: older stored data has neither.
   */
  viaDesk?: number
  viaMessage?: number
  /** Share completed, 0–100, one decimal. Null when nothing is in scope. */
  completedPct: number | null
  /** `draft` is optional: stored data from before 15 Dec 2026 has none. */
  excluded: { cancelled: number; hotelOnly: number; draft?: number; test?: number }
  pendingLines: ReconfirmStatusLine[]
  completedLines: ReconfirmStatusLine[]
}

/** One booking that has blown its D-10 guest reconfirmation deadline. */
export interface ReconfirmLine extends BookingLine {
  leadPassenger: string | null
  /** Whole days from the report date to arrival. */
  daysToArrival: number
  /** `yyyy-mm-dd` the D-10 deadline fell on. */
  dueAt: string
  /** Whole days past that deadline. Always ≥ 1 on a line in this section. */
  daysLate: number
  clientConfirmed: boolean
  preTourCalled: boolean
  /**
   * The reason the desk recorded on the booking page, or null when nobody has
   * said. Null is the finding, not a gap in the data — see `reconfirm-delay.ts`.
   */
  delay: ReconfirmDelay | null
}

/**
 * The D-10 guest reconfirmation deadline across everything about to travel.
 *
 * Distinct from `readiness`, which looks three days out and asks whether a tour
 * can *run*. This looks ten days out and asks whether the guest has been
 * *spoken to* — a slower, earlier failure that the three-day window catches far
 * too late to fix politely.
 */
export interface ReconfirmSection {
  /** First and last arrival date covered — today through today + D-10. */
  fromDate: string
  toDate: string
  /**
   * Tours inside the window that need a guest reconfirmation at all — cancelled
   * and Hotel Only files are not counted, so this is `status.completed +
   * status.pending`.
   */
  total: number
  /** Completed / Pending, with both lists. */
  status: ReconfirmStatus
  /**
   * The tighter D-6 view: tours arriving tomorrow through D-6 that need a
   * guest reconfirmation, and how many are done. Same rule and exclusions as
   * `status`, counted on the uncapped list.
   */
  d6: {
    days: number; fromDate: string; toDate: string; total: number; completed: number; pending: number
    /**
     * Of `pending`: one signal only (client confirmed OR pre-tour call). Not in
     * the headline, which is `completed` alone, like the Ops Board ring.
     * Optional: stored data from before 19 Dec 2026 has none.
     */
    partial?: number
    /** Of `pending`: no signal at all, a recorded delay reason included. */
    notStarted?: number
    /** Of `notStarted`: late, with only a delay reason recorded (31 Dec 2026). */
    reasonOnly?: number
    /**
     * The same split per country, biggest first. The Ops Board is usually open
     * on one country, so its ring matches a line here, not the total (28 Dec
     * 2026: board 32/58 was Vietnam alone, the mail's 72 was every country).
     * Optional: stored data from before 28 Dec 2026 has none.
     */
    byCountry?: { country: string; label: string; total: number; completed: number; partial: number; notStarted: number }[]
  }
  /**
   * TE agenda confirmation (the Movement Chart "slide to confirm" seal) over the
   * arrivals tomorrow through D-7 that `needsAgendaConfirm` keeps (no DRAFT,
   * cancelled, cancellation-pending, Hotel or Flight Only) — the same count as
   * the Agenda Confirmation desk and the Ops Board gauge. Optional: stored data
   * from before Dec 2026 has none.
   */
  agendaConfirm?: {
    days: number; fromDate: string; toDate: string
    total: number; confirmed: number; pending: number
    /** Confirmed once, then slid back — needs confirming again. */
    released: number
    /** No agenda built yet, so nothing to confirm. */
    noAgenda: number
  }
  /** Past the deadline with the guest still unreconfirmed. */
  breached: number
  /** Breaches with a recorded reason. */
  explained: number
  /** Breaches nobody has explained — the number this section exists for. */
  unexplained: number
  /** Explained, but by an answer nobody has refreshed in days. */
  stale: number
  /** Breach counts per recorded reason, biggest first. Excludes the unexplained. */
  byReason: { reason: string; label: string; owner: string; count: number }[]
  byCountry: CountryRow[]
  channel: ChannelSplit
  /** Unexplained first, then most overdue — the order the desk works. */
  bookings: ReconfirmLine[]
}

/** One AppleSystem confirmation the reconciler could not get into the system. */
export interface ParityGap {
  ref: string
  /** `yyyy-mm-dd` the quotation was confirmed on, upstream. */
  date: string
}

/** One booking withdrawn upstream and cancelled here by the reconciler. */
export interface ParityCancellation {
  ref: string
  at: string
  /** The workflow status the booking held before it was cancelled. */
  prevStatus: string
  /** The AppleSystem status it moved to, which is why it was cancelled. */
  upstreamStatus: string
}

/**
 * **AppleSystem parity** — the two numbers that must be equal, and what the
 * automation did to make them so.
 *
 * The whole point of the section is the pair `upstreamConfirmed` /
 * `systemHeld`. Every other figure exists to explain a gap between them or to
 * evidence that there was none.
 *
 * `source` says where the pair came from. `live` means the report asked
 * AppleSystem itself while it was being written, which is the authoritative
 * answer; `ledger` means AppleSystem could not be reached and the numbers are
 * the last ones the 15-minute reconciler recorded. The difference matters to
 * anyone reading a mismatch, so it is stated in the mail rather than hidden.
 */
export interface ParitySection {
  /** False when the reconciler has never run for this window and upstream was unreachable. */
  available: boolean
  source: 'live' | 'ledger' | 'none'
  /** Confirmations AppleSystem created in the window. */
  upstreamConfirmed: number
  /** How many of those this system holds. Equal to the above, or something is wrong. */
  systemHeld: number
  /** `upstreamConfirmed - systemHeld`. Zero on a healthy day. */
  missing: number
  /** True when the two counts agree. The headline of the section. */
  inParity: boolean
  gaps: ParityGap[]

  /** What the reconciler did over the window. */
  createdByAutomation: number
  refreshed: number
  cancelled: number
  /** Withdrawn upstream but deliberately left for a person (tour already running). */
  flagged: number
  errors: number
  runs: number
  /** ISO instant of the most recent reconciliation covering the window. */
  lastRunAt: string | null
  cancellations: ParityCancellation[]
  /** Per-day pairs, so a multi-day report shows which day broke parity. */
  byDate: { date: string; upstreamConfirmed: number; systemHeld: number; missing: number }[]
  /** Set when the live check failed — explains why `source` fell back to the ledger. */
  note: string | null
}

/** One booking the test register marks as a test, touched by this period. */
export interface TestBookingLine {
  /** The reference as people read it — "VN 41054", "AHS14999". */
  ref: string
  /** Where the period met it: an AppleSystem confirmation, or a file in OPS. */
  seenAs: 'AppleSystem confirmation' | 'Filed in OPS' | 'Both'
  /** False when the confirmation never reached OPS — no booking details known. */
  inOps: boolean
  agent: string | null
  source: BookingSource
  countryLabel: string
  status: string
  arrivalDate: string
  pax: number
  currency: string
  quotedTotal: number | null
  createdAt: string
  markedBy: string | null
  markedAt: string | null
  reason: string | null
}

/**
 * The period's test bookings, printed on their own and in no other figure.
 *
 * A test is filtered out of the counts the moment somebody marks it, which is
 * right — but a filter nobody can see reads as a number that does not add up.
 * So the weekly and monthly reviews name every test they left out, with who
 * marked it and why. Empty on the daily mail, which has its own count-check line.
 */
export interface TestBookingsSection {
  /** False when the test register could not be read — nothing was hidden. */
  available: boolean
  total: number
  pax: number
  b2b: number
  b2c: number
  byCurrency: MoneyByCurrency[]
  lines: TestBookingLine[]
}

export interface ReportData {
  window: ReportWindow
  generatedAt: string
  countries: string[]
  created: CreatedSection
  /** The two-pass split all three daily mails lead with. See above. */
  split: ActivitySplitSection
  /** AppleSystem ↔ this system confirmation parity. Never scoped by country. */
  parity: ParitySection
  /**
   * The four-way count check both daily mails lead with — upstream, OPS, P&L,
   * invoice — read from the accounts Sync Ledger so this report and the accounts
   * report can never quote different figures for the same day. Never scoped by
   * country, for the same reason parity is not.
   */
  countCheck: CountCheckSection
  onGround: OnGroundSection
  readiness: ReadinessSection
  reconfirm: ReconfirmSection
  complaints: ComplaintsSection
  upcoming: UpcomingSection
  /**
   * The operations board for today and the next 7 days, split by channel with
   * Hotel Only and Cancelled apart — what `/dashboard/accounts/reports` shows,
   * printed in the daily mail. Daily reports only; absent on weekly / monthly.
   * See `ops-board-digest.ts`.
   */
  opsBoard?: OpsBoardDigest | null
  /**
   * Aahaas B2C bookings for the window — new orders placed + older bookings
   * amended — counted the way the accounts "Daily Invoice Report — Aahaas
   * (B2C)" mail counts them. See `b2c-day.ts`.
   */
  b2cDay?: B2cDaySection | null
  /** Cancel requests and accounts approvals in the period. Optional: stored / built-elsewhere data has none. */
  cancellationFlow?: CancellationFlowSection | null
  /**
   * WhatsApp messages, AI calls and mails the system sent in the window — the
   * AI Messages / AI Call Report / AI Mails pages, summed for the day. Daily
   * reports only; absent on weekly / monthly and on stored data. See `ai-comms.ts`.
   */
  aiComms?: AiCommsSection | null
  /** Test bookings the weekly / monthly review left out, listed. See TestBookingsSection. */
  testBookings: TestBookingsSection
  /** AI-call results, guest feedback forms and desk feedback. Weekly / monthly only. */
  guestVoice: GuestVoiceSection
  /** B2B confirmations per month, oldest first, ending with this one. Monthly only. */
  history: HistoryPoint[]
  /**
   * The AI outlook — forecast, complaint fixes, growth ideas. Written by the
   * runner after collection (it is the part that calls OpenAI); null until then
   * or when it could not be made.
   */
  advice?: PeriodAdvice | null
  /**
   * Period analytics — trends, movers, delivery, attrition and the derived
   * action list the weekly and monthly mails are built from.
   *
   * Null on a daily report. A day is not a trend: the daily mail is a work list
   * for the morning it lands, and computing week-shaped analytics for it would
   * cost four extra queries every night to render nothing.
   */
  insights: PeriodInsights | null
}

export interface CollectOptions {
  period: ReportPeriod
  timezone: string
  /** Empty = every country, including unassigned. */
  countries?: string[]
  now?: Date
  /**
   * `yyyy-mm-dd` inside the period to report on — back-dates the whole report.
   * Omitted for scheduled sends, which always report the period just closed.
   */
  anchorDate?: string | null
  /** WEEKLY: the schedule's send weekday, which fixes where its weeks start. */
  sendDay?: number | null
  /** Cap on the per-section detail tables. */
  maxRows?: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Cap on rows per detail table. Kept modest so a busy day's email stays under
 * Gmail's ~102 KB clipping threshold — the attachment and the dashboard carry
 * every row, the email carries the readable summary.
 */
const DEFAULT_MAX_ROWS = 30

/**
 * How far ahead the readiness section looks: tomorrow plus the two days after
 * it. Three days is the window in which an unallocated driver or an unissued
 * ticket can still be fixed without scrambling.
 */
const READINESS_DAYS = 3
/** The longer driver-allocation horizon — the D-10 reconfirmation window. */
const DRIVER_HORIZON_DAYS = RECONFIRM_DUE_DAYS
/**
 * The tighter reconfirmation check-point shown on the ribbon — D-7 (was D-6
 * until Dec 2026). The field is still called `d6` so stored report data reads.
 */
const RECONFIRM_D6_DAYS = 7

const SEVERITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

// ─── Sections ─────────────────────────────────────────────────────────────────

export async function collectCreated(
  w: ReportWindow,
  countries: string[],
  maxRows: number,
  cohort: AppleCohort,
): Promise<CreatedSection> {
  const scope = await reportScope(countries)
  const prev = previousWindow(w)

  // Everything the window could possibly be about: bookings filed here inside
  // it, plus the bookings AppleSystem confirmed inside it however late they
  // were filed. One query for both — a confirmation entered here the next
  // morning is not missing, and a report that called it missing sent somebody
  // looking for a booking that was already on the board.
  const refs = cohort.available ? Array.from(cohort.keys) : []

  const [rows, cohortRows, prevRows] = await Promise.all([
    prisma.booking.findMany({
      where: { createdAt: { gte: w.start, lt: w.end }, ...(scope ?? {}) },
      select: BOOKING_SELECT,
      orderBy: { createdAt: 'desc' },
    }),
    refs.length
      ? prisma.booking.findMany({
          // The ledger's key has no spacing; this system stores the reference
          // as it was written, so both spellings are asked for and the match
          // itself is made on the normalised key below.
          where: { OR: [{ bookingRef: { in: refs } }, { bookingRef: { in: refs.map(spacedRef) } }] },
          select: BOOKING_SELECT,
          orderBy: { createdAt: 'desc' },
        })
      : Promise.resolve([]),
    // Counted, not aggregated — but still resolved country-by-country so the
    // trend arrow compares like with like once legacy SG/MY rows are split.
    prisma.booking.findMany({
      where: { createdAt: { gte: prev.start, lt: prev.end }, ...(scope ?? {}) },
      select: { operationCountry: true, bookingRef: true, tourDestination: true },
    }),
  ])

  // The previous window on the same basis as this one, or the arrow compares a
  // confirmation count against an intake count and invents a trend.
  const previousTotal = cohort.available
    ? await previousCohortTotal(prev, countries, w.period !== 'DAILY')
    : prevRows.filter(r =>
        inSelectedCountries(resolveCountry(r.operationCountry, r.bookingRef, r.tourDestination), countries)).length

  const filed = rows.map(toLine).filter(l => inSelectedCountries(l.country, countries))

  // ---- Cut to the day's confirmations ----
  // Without a readable ledger there is no cohort to cut to, and the section
  // falls back to this system's own intake exactly as it behaved before.
  let lines = filed
  let outside: BookingLine[] = []
  let missingRefs: string[] = []

  if (cohort.available) {
    const held = new Map<string, BookingLine>()

    for (const line of [...filed, ...cohortRows.map(toLine)]) {
      const key = cohortKey(line.bookingRef)
      if (key && cohort.keys.has(key) && !held.has(key)) held.set(key, line)
    }

    // A country filter is a filter on this report, not on the ledger: a
    // confirmation for a country nobody asked about is neither counted nor
    // reported missing.
    lines = Array.from(held.values())
      .filter(l => inSelectedCountries(l.country, countries))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))

    outside = filed.filter(l => {
      const key = cohortKey(l.bookingRef)
      return !key || !cohort.keys.has(key)
    })

    missingRefs = cohort.entries
      .filter(e => !e.cancelled && !held.has(e.key))
      .map(e => e.ref)
  }

  // Spelling variants of one partner ("MMT" / "Make My Trip") are merged here.
  const byAgent = groupByAgent(lines, l => l.agent, l => l.pax)

  return {
    total: lines.length,
    pax: lines.reduce((s, l) => s + l.pax, 0),
    channel: channelSplit(lines),
    byCountry: rollUpByCountry(lines),
    byCurrency: sumByCurrency(lines),
    byAgent: byAgent.slice(0, 10),
    bookings: lines.slice(0, maxRows),
    allBookings: lines,
    previousTotal,
    basis: cohort.available ? 'apple' : 'ops',
    upstream: cohort.total,
    cancelledUpstream: cohort.cancelled,
    missingRefs: missingRefs.slice(0, 40),
    outside: outside.slice(0, maxRows),
    allOutside: outside,
    sweptAt: cohort.sweptAt,
  }
}

/** "VN41054" as this system usually stores it — "VN 41054". */
function spacedRef(key: string): string {
  const m = /^([A-Z]+)(\d.*)$/.exec(key)
  return m ? `${m[1]} ${m[2]}` : key
}

/**
 * The previous window's confirmation count, for the trend arrow only.
 *
 * Read straight off the ledger rather than by re-running the whole section: the
 * arrow needs one number, and the cheapest honest way to get it is to count the
 * same rows the cohort is built from. Country scoping is deliberately not
 * applied — the ledger holds no country, and an arrow is a direction, not a
 * figure anybody reconciles.
 */
async function previousCohortTotal(
  prev: { fromDate: string; toDate: string },
  _countries: string[],
  excludeTests: boolean,
): Promise<number> {
  const cohort = await collectAppleCohort(prev, { excludeTests })
  return cohort.available ? cohort.total : 0
}

const NO_TESTS: TestBookingsSection = { available: true, total: 0, pax: 0, b2b: 0, b2c: 0, byCurrency: [], lines: [] }

/**
 * Every test booking the period touched: AppleSystem confirmations in the window
 * that the register marks as tests, and test files created in OPS inside it.
 * One line per booking however it was met. Never throws.
 */
async function collectTestBookings(
  w: ReportWindow,
  countries: string[],
  cohort: AppleCohort,
): Promise<TestBookingsSection> {
  try {
    const set = await loadTestBookings()
    if (!set.marks.size) return { ...NO_TESTS, available: set.checked }

    const { refs } = await testBookingRefs(set)
    const cohortRefs = cohort.tests.map(t => t.key)

    const rows = await prisma.booking.findMany({
      where: {
        OR: [
          ...(refs.length ? [{ bookingRef: { in: refs }, createdAt: { gte: w.start, lt: w.end } }] : []),
          ...(cohortRefs.length
            ? [{ bookingRef: { in: cohortRefs } }, { bookingRef: { in: cohortRefs.map(spacedRef) } }]
            : []),
        ],
      },
      select: { ...BOOKING_SELECT, isNumber: true },
      orderBy: { createdAt: 'desc' },
    })

    const markFor = (...references: (string | null | undefined)[]) => {
      for (const r of references) {
        const m = set.marks.get(testBookingKey(r))
        if (m) return m
      }
      return null
    }

    const byKey = new Map<string, TestBookingLine>()
    const cohortKeys = new Set(cohortRefs)

    for (const b of rows) {
      const mark = markFor(b.bookingRef, b.isNumber, testBookingReference(b))
      // A neighbouring booking matched on spelling alone is not a test.
      if (!mark) continue
      const line = toLine(b)
      if (!inSelectedCountries(line.country, countries)) continue
      const key = testBookingKey(testBookingReference(b)) || cohortKey(b.bookingRef)
      if (byKey.has(key)) continue
      const confirmed = cohortKeys.has(cohortKey(b.bookingRef))
      const filedInWindow = line.createdAt >= w.start.toISOString() && line.createdAt < w.end.toISOString()
      byKey.set(key, {
        ref: line.bookingRef,
        seenAs: confirmed && filedInWindow ? 'Both' : confirmed ? 'AppleSystem confirmation' : 'Filed in OPS',
        inOps: true,
        agent: line.agent,
        source: line.source,
        countryLabel: line.countryLabel,
        status: line.status,
        arrivalDate: line.arrivalDate,
        pax: line.pax,
        currency: line.currency,
        quotedTotal: line.quotedTotal,
        createdAt: line.createdAt,
        markedBy: mark.markedBy,
        markedAt: mark.markedAt,
        reason: mark.reason,
      })
    }

    // Confirmed upstream as a test and never filed here: still a test the
    // period left out, so it is named — there are just no details to print.
    // Not country-scoped: with no file there is no country to scope it by.
    const held = new Set(Array.from(byKey.values()).map(l => cohortKey(l.ref)))
    for (const t of cohort.tests) {
      if (held.has(t.key)) continue
      const mark = markFor(t.ref, t.key)
      byKey.set(testBookingKey(t.ref) || t.key, {
        ref: t.ref,
        seenAs: 'AppleSystem confirmation',
        inOps: false,
        agent: null,
        source: 'B2B',
        countryLabel: '—',
        status: t.cancelled ? 'CANCELLED' : 'NOT FILED',
        arrivalDate: '',
        pax: 0,
        currency: '',
        quotedTotal: null,
        createdAt: '',
        markedBy: mark?.markedBy ?? null,
        markedAt: mark?.markedAt ?? null,
        reason: mark?.reason ?? null,
      })
    }

    const lines = Array.from(byKey.values())
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.ref.localeCompare(b.ref)))

    return {
      available: set.checked,
      total: lines.length,
      pax: lines.reduce((n, l) => n + l.pax, 0),
      b2b: lines.filter(l => l.source === 'B2B').length,
      b2c: lines.filter(l => l.source === 'B2C').length,
      byCurrency: sumByCurrency(lines.filter(l => l.currency)),
      lines,
    }
  } catch (err) {
    console.warn('[Reports] test bookings unavailable:', err instanceof Error ? err.message : err)
    return { ...NO_TESTS, available: false }
  }
}

/**
 * Tours physically on the ground **today** — arrival ≤ today ≤ departure.
 *
 * Deliberately keyed to today rather than to the report window: this is the
 * "who is in-country right now" panel that ops acts on the morning the mail
 * arrives, so it must not drift back to yesterday on a daily report.
 */
async function collectOnGround(w: ReportWindow, countries: string[], maxRows: number): Promise<OnGroundSection> {
  const scope = await reportScope(countries)
  const dayStart = zonedDayStart(w.today, w.timezone)
  const dayEnd = zonedDayStart(shiftDate(w.today, 1), w.timezone)

  const rows = await prisma.booking.findMany({
    where: {
      arrivalDate: { lt: dayEnd },
      departureDate: { gte: dayStart },
      // Cancelled and cancel-pending both mean the guest is not travelling.
      status: { notIn: [...CANCELLED_STATUSES] },
      ...(scope ?? {}),
    },
    select: { ...BOOKING_SELECT, passengers: { where: { isLead: true }, select: { name: true }, take: 1 } },
    orderBy: [{ operationCountry: 'asc' }, { arrivalDate: 'asc' }],
  })

  const tours: TourLine[] = rows.map(r => {
    const line = toLine(r)
    return {
      ...line,
      dayNo: daysBetween(line.arrivalDate, w.today) + 1,
      totalDays: daysBetween(line.arrivalDate, line.departureDate) + 1,
      leadPassenger: r.passengers[0]?.name ?? null,
    }
  }).filter(t => inSelectedCountries(t.country, countries))

  return {
    date: w.today,
    total: tours.length,
    pax: tours.reduce((s, t) => s + t.pax, 0),
    channel: channelSplit(tours),
    byCountry: rollUpByCountry(tours),
    arrivingToday: tours.filter(t => t.arrivalDate === w.today).length,
    departingToday: tours.filter(t => t.departureDate === w.today).length,
    tours: tours.slice(0, maxRows),
  }
}

/**
 * Accommodation only, however the desk recorded it: the booking-level Hotel Only
 * flag, Sri Lanka's `hotel_only` chauffeur allocation, or an agenda where every
 * movement is marked hotel-only. Any one of the three means no transport was
 * sold, so the file has no place on a driver list.
 */
function isAccommodationOnly(r: {
  hotelOnly: boolean
  /** Flight Only (`flight-only.ts`) — no transport either, so off the driver lists too. */
  flightOnly?: boolean
  slDriverAllocation: { vehicleType: string | null } | null
  tourAgenda: { items: { isHotelOnly: boolean | null }[] } | null
}): boolean {
  if (r.hotelOnly) return true
  if (r.flightOnly) return true
  if (r.slDriverAllocation?.vehicleType === HOTEL_ONLY_VEHICLE) return true
  const items = r.tourAgenda?.items ?? []
  return items.length > 0 && items.every(resolveIsHotelOnly)
}

/**
 * Driver allocation over the next `days` days of arrivals.
 *
 * `NA` on an operating tour means the agenda has no transfer to cover; it is
 * counted apart rather than as allocated. A tour with no agenda at all reads
 * PENDING in `computeReadiness`, which is right — nobody can allocate a driver
 * to movements that have not been written down yet. One driver or vendor on
 * the chart makes the tour DONE (see `driverCheck`), so `partial` stays at 0
 * under the current rule and is kept only so the shape does not change.
 */
function buildDriverAllocation(
  w: ReportWindow,
  lines: ReadinessLine[],
  days: number,
  maxRows: number,
  leftOut: { cancelled: number; hotelOnly: number },
): DriverAllocationSection {
  const driverDays = new Map<string, DriverAllocationDay>()
  for (let i = 1; i <= days; i++) {
    const date = shiftDate(w.today, i)
    const label = i === 1 ? 'Tomorrow' : formatReportDate(date, { weekday: true })
    driverDays.set(date, {
      date, tag: `D-${i}`, label, tours: 0, allocated: 0, partial: 0, pending: 0,
      transfersRequired: 0, transfersCovered: 0,
    })
  }

  const needsDriver = lines.filter(l => l.readiness.driver.state !== 'NA')
  for (const l of needsDriver) {
    const day = driverDays.get(l.arrivalDate)
    if (!day) continue
    const d = l.readiness.driver
    day.tours += 1
    if (d.state === 'DONE') day.allocated += 1
    else if (d.state === 'PARTIAL') day.partial += 1
    else day.pending += 1
    day.transfersRequired += d.required
    day.transfersCovered += d.done
  }

  const driverOrder = (a: ReadinessLine, b: ReadinessLine) =>
    a.arrivalDate.localeCompare(b.arrivalDate) ||
    (a.readiness.driver.state === 'PENDING' ? 0 : 1) - (b.readiness.driver.state === 'PENDING' ? 0 : 1) ||
    a.readiness.driver.done / Math.max(1, a.readiness.driver.required) -
      b.readiness.driver.done / Math.max(1, b.readiness.driver.required) ||
    a.bookingRef.localeCompare(b.bookingRef)
  const outstanding = needsDriver.filter(l => l.readiness.driver.state !== 'DONE').sort(driverOrder)
  const done = needsDriver.filter(l => l.readiness.driver.state === 'DONE').sort(driverOrder)

  return {
    days,
    fromDate: shiftDate(w.today, 1),
    toDate: shiftDate(w.today, days),
    cancelled: leftOut.cancelled,
    hotelOnly: leftOut.hotelOnly,
    tours: needsDriver.length,
    allocated: done.length,
    partial: needsDriver.filter(l => l.readiness.driver.state === 'PARTIAL').length,
    pending: needsDriver.filter(l => l.readiness.driver.state === 'PENDING').length,
    noTransfers: lines.length - needsDriver.length,
    transfersRequired: needsDriver.reduce((s, l) => s + l.readiness.driver.required, 0),
    transfersCovered: needsDriver.reduce((s, l) => s + l.readiness.driver.done, 0),
    byDay: Array.from(driverDays.values()),
    // Outstanding is the work list, so it gets the larger share of the cap.
    outstanding: outstanding.slice(0, maxRows),
    done: done.slice(0, maxRows),
    all: [...outstanding, ...done],
  }
}

/**
 * Tours arriving tomorrow and the two days after — each with its readiness
 * checklist (client confirmation, driver allocation, tickets, QC).
 *
 * Anchored to "today" like the on-ground section, not to the report window: a
 * daily mail read at 04:00 is used to chase what is about to land, and a list
 * that quietly meant "three days after yesterday" would drop a day of arrivals.
 *
 * The checklist itself is `computeReadiness()` — the same rules the booking QC
 * panel shows on screen, so the mail and the dashboard cannot disagree.
 *
 * Only tours that operate are counted. Cancelled files (including a
 * cancellation waiting on accounts) and accommodation-only bookings are removed
 * first and reported as a count, so every figure and list below — the D-3
 * driver allocation above all — is about guests we are actually moving.
 */
async function collectReadiness(w: ReportWindow, countries: string[], maxRows: number): Promise<ReadinessSection> {
  const scope = await reportScope(countries)
  const fromDate = shiftDate(w.today, 1)
  const toDate = shiftDate(w.today, READINESS_DAYS)
  // One read covers the longer D-10 driver horizon; the three-day readiness
  // figures below are cut from it, so both sections see the same records.
  const toDate10 = shiftDate(w.today, DRIVER_HORIZON_DAYS)
  const start = zonedDayStart(fromDate, w.timezone)
  const end = zonedDayStart(shiftDate(toDate10, 1), w.timezone)

  // No status filter in the query: cancelled files are read so they can be
  // counted as left out, then dropped below with every other non-operating file.
  const allRows = await prisma.booking.findMany({
    where: {
      arrivalDate: { gte: start, lt: end },
      ...(scope ?? {}),
    },
    select: {
      ...BOOKING_SELECT,
      qcPassedAt: true,
      passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
      tourAgenda: {
        select: {
          items: {
            select: {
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
    orderBy: { arrivalDate: 'asc' },
  })

  // Country is settled on the built line (that is where SG/MY is split), so the
  // scope filter runs before anything is counted — including what is left out.
  const inScope10 = allRows.filter(r => inSelectedCountries(toLine(r).country, countries))
  const cancelled10 = inScope10.filter(r => isCancelledStatus(r.status))
  const accommodationOnly10 = inScope10.filter(r => !isCancelledStatus(r.status) && isAccommodationOnly(r))
  const operating10 = inScope10.filter(r => !isCancelledStatus(r.status) && !isAccommodationOnly(r))
  const withinReadiness = (r: (typeof allRows)[number]) => toLine(r).arrivalDate <= toDate
  const cancelled = cancelled10.filter(withinReadiness)
  const accommodationOnly = accommodationOnly10.filter(withinReadiness)

  // Every arrival inside the window is at or past its D-10 deadline, so a
  // recorded reason is fetched for all of them in one query and attached to
  // the ones it is still true of.
  const delays = await loadReconfirmDelays(operating10.map(r => r.bookingRef))
  // Trip Journey per booking: QC1 / QC2 in the mail follow the booking page,
  // not the stored QC1_PASS / QC2_PASS status. Fail-open to the status rule.
  const journeys = await journeysForRefs(operating10.map(r => r.bookingRef)).catch(err => {
    console.warn('[report] trip journeys skipped:', err instanceof Error ? err.message.slice(0, 200) : err)
    return new Map<string, TripJourney>()
  })

  const lines10: ReadinessLine[] = operating10.map(r => {
    const line = toLine(r)
    const readiness = computeReadiness({
      status: r.status,
      qcPassedAt: r.qcPassedAt,
      hotelOnly: r.hotelOnly,
      flightOnly: r.flightOnly,
      noTickets: r.noTickets,
      tourAgenda: r.tourAgenda,
      slDriverAllocation: r.slDriverAllocation,
      tickets: r.tickets,
    })
    applyJourneyQc(readiness, journeys.get(r.bookingRef))
    // Only carried while the reconfirmation is genuinely still outstanding: an
    // explanation for a booking that has since been confirmed is history, and
    // printing it on the chase list would read as a live blocker.
    const stillOutstanding = readiness.client.state !== 'DONE'
    return {
      ...line,
      leadPassenger: r.passengers[0]?.name ?? null,
      daysToArrival: daysBetween(w.today, line.arrivalDate),
      readiness,
      delay: stillOutstanding ? delays.get(r.bookingRef) ?? null : null,
    }
  })

  // The three-day readiness picture is the first slice of the D-10 read.
  const lines = lines10.filter(l => l.arrivalDate <= toDate)

  const dayMap = new Map<string, ReadinessDay>()
  for (let i = 1; i <= READINESS_DAYS; i++) {
    const date = shiftDate(w.today, i)
    const label = i === 1 ? 'Tomorrow' : formatReportDate(date, { weekday: true })
    dayMap.set(date, { date, label, bookings: 0, pax: 0, ready: 0, notReady: 0 })
  }
  for (const l of lines) {
    const day = dayMap.get(l.arrivalDate)
    if (!day) continue
    day.bookings += 1
    day.pax += l.pax
    if (l.readiness.ready) day.ready += 1
    else day.notReady += 1
  }

  // ── D-3 and D-10 driver allocation ───────────────────────────────────────
  const drivers = buildDriverAllocation(w, lines, READINESS_DAYS, maxRows, {
    cancelled: cancelled.length, hotelOnly: accommodationOnly.length,
  })
  const drivers10 = buildDriverAllocation(w, lines10, DRIVER_HORIZON_DAYS, maxRows, {
    cancelled: cancelled10.length, hotelOnly: accommodationOnly10.length,
  })

  const tomorrow = lines.filter(l => l.arrivalDate === fromDate)
  const notReady = lines.filter(l => !l.readiness.ready)

  // Anything outstanding first, then by arrival — the order the desk works in.
  const byUrgency = (a: ReadinessLine, b: ReadinessLine) =>
    Number(a.readiness.ready) - Number(b.readiness.ready) ||
    a.arrivalDate.localeCompare(b.arrivalDate) ||
    a.bookingRef.localeCompare(b.bookingRef)

  // Eight columns a row makes the checklist the widest table in the mail, so it
  // is capped tighter than the rest to keep the message under Gmail's clip. The
  // cap is spent per channel rather than on one queue: B2C is a handful of
  // bookings against dozens of B2B, and a straight top-25 would drop every one
  // of them off a busy day's mail — the desk that works them would see nothing.
  const cap = Math.min(maxRows, 25)
  const ranked = lines.slice().sort(byUrgency)
  const b2c = ranked.filter(l => l.source === 'B2C')
  const b2b = ranked.filter(l => l.source === 'B2B')
  // Half the cap is held for B2C; whatever it does not use goes back to B2B.
  const b2cCount = Math.min(b2c.length, Math.max(Math.floor(cap / 2), cap - b2b.length))
  const b2bCount = Math.min(b2b.length, cap - b2cCount)
  const shown = [...b2c.slice(0, b2cCount), ...b2b.slice(0, b2bCount)].sort(byUrgency)

  return {
    fromDate,
    toDate,
    total: lines.length,
    pax: lines.reduce((s, l) => s + l.pax, 0),
    tomorrow: tomorrow.length,
    tomorrowNotReady: tomorrow.filter(l => !l.readiness.ready).length,
    ready: lines.length - notReady.length,
    notReady: notReady.length,
    pendingClient: lines.filter(l => l.readiness.outstanding.includes('client confirmation')).length,
    pendingDriver: lines.filter(l => l.readiness.outstanding.includes('driver allocation')).length,
    pendingTickets: lines.filter(l => l.readiness.outstanding.includes('tickets')).length,
    pendingQc: lines.filter(l => l.readiness.outstanding.includes('QC')).length,
    hotelOnly: accommodationOnly.length,
    cancelled: cancelled.length,
    drivers,
    drivers10,
    arrivals10: (() => {
      const hotelLines = accommodationOnly10.map(r => toLine(r))
      const live = [...lines10, ...hotelLines]
      return {
        days: DRIVER_HORIZON_DAYS,
        fromDate,
        toDate: toDate10,
        total: live.length,
        tours: lines10.length,
        hotelOnly: hotelLines.length,
        pax: live.reduce((s, l) => s + l.pax, 0),
        b2b: live.filter(l => l.source === 'B2B').length,
        b2c: live.filter(l => l.source === 'B2C').length,
        cancelled: cancelled10.length,
        byDay: Array.from({ length: DRIVER_HORIZON_DAYS }, (_, i) => {
          const date = shiftDate(w.today, i + 1)
          return { date, tag: `D-${i + 1}`, count: live.filter(l => l.arrivalDate === date).length }
        }),
      }
    })(),
    byDay: Array.from(dayMap.values()),
    byCountry: rollUpByCountry(lines),
    channel: channelSplit(lines),
    bookings: shown,
    tomorrowOutstanding: tomorrow
      .filter(l => !l.readiness.ready)
      .sort((a, b) =>
        b.readiness.blocking.length - a.readiness.blocking.length ||
        a.bookingRef.localeCompare(b.bookingRef)),
  }
}

/**
 * The D-10 guest reconfirmation deadline, and why it was missed.
 *
 * Scope is every booking arriving from the report date through the next ten
 * days: outside that window the deadline either has not arrived yet or the
 * guest has already travelled, and neither is worth a line in a morning mail.
 *
 * Two lookups sit behind it, both defensive in the same way the rest of this
 * file is. The TE pre-tour call table may be absent on an environment, and the
 * delay-reason table is new enough that it may not have been applied yet; either
 * missing degrades to "no call logged" / "no reason recorded", which are also
 * the honest answers when the tables are present and empty.
 *
 * Rows carry the recorded reason verbatim. The mail does not summarise or
 * re-word it: the whole point is that the desk's own sentence reaches the people
 * who would otherwise ask the same question again tomorrow.
 */
async function collectReconfirm(w: ReportWindow, countries: string[], maxRows: number): Promise<ReconfirmSection> {
  const scope = await reportScope(countries)
  const fromDate = w.today
  const toDate = shiftDate(w.today, RECONFIRM_DUE_DAYS)
  const start = zonedDayStart(fromDate, w.timezone)
  const end = zonedDayStart(shiftDate(toDate, 1), w.timezone)

  // Every status is read, cancelled included, so the section can say how many
  // cancelled files it left out rather than silently shrinking.
  const rows = await prisma.booking.findMany({
    where: {
      arrivalDate: { gte: start, lt: end },
      ...(scope ?? {}),
    },
    select: {
      ...BOOKING_SELECT,
      qcPassedAt: true,
      passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
      // Only "is there an agenda at all" — for the agenda-confirm tile.
      tourAgenda: { select: { items: { select: { id: true }, take: 1 } } },
    },
    orderBy: { arrivalDate: 'asc' },
  })

  // Country is resolved on the built line, not the raw row — `toLine` is where
  // the legacy SG/MY bucket gets split, and filtering before that would keep
  // rows the rest of the report has already decided belong elsewhere.
  const countryScoped = rows
    .map(r => ({ raw: r, line: toLine(r) }))
    .filter(x => inSelectedCountries(x.line.country, countries))
  // A cancelled file — or one whose cancellation is waiting on accounts — has
  // no guest to reconfirm. PENDING_CANCELLATION never reaches "Client
  // Confirmed", so leaving it in would park it on the pending list for good.
  // Hotel Only files waive guest reconfirmation by design.
  const cancelledCount = countryScoped.filter(x => isCancelledStatus(x.raw.status)).length
  // DRAFT files are not live yet: the Reconfirmation desk, its engine and the
  // D-3 release all skip them, so counting them here put ~160 files on the
  // D-7 reconfirmed tile (15 Dec 2026) that nobody is asked to reconfirm.
  const isDraft = (x: { raw: { status: string } }) => x.raw.status === 'DRAFT'
  const draftCount = countryScoped.filter(x => isDraft(x) && !x.raw.hotelOnly && !x.raw.flightOnly).length
  // Flight Only files waive it the same way and are counted with them.
  const hotelOnlyCount = countryScoped.filter(x => !isCancelledStatus(x.raw.status) && (x.raw.hotelOnly || x.raw.flightOnly)).length
  // Register test files are not real guests: the Reconfirmation desk, the
  // Agenda Confirmation desk and the Ops Board leave them out, so this section
  // does too. An unreadable register leaves nothing out.
  const testRefs = new Set(
    (await testBookingRefs().catch(() => ({ refs: [] as string[] }))).refs.map(t => t.trim().toUpperCase()),
  )
  const isTestFile = (x: { raw: { bookingRef: string } }) => testRefs.has(x.raw.bookingRef.trim().toUpperCase())
  const live = countryScoped.filter(x => !isCancelledStatus(x.raw.status) && !isDraft(x) && !x.raw.hotelOnly && !x.raw.flightOnly)
  const testCount = live.filter(isTestFile).length
  const inScope = live.filter(x => !isTestFile(x))
  const refs = inScope.map(x => x.line.bookingRef)

  // Which of these have a written-up pre-tour call, which the Reconfirmation
  // desk closed (WhatsApp / email final agenda counts), and which carry a reason.
  const [calledRefs, delays, deskDone] = await Promise.all([
    refs.length
      ? prisma.tbl_te_reconfirmation
          .findMany({ where: { booking_ref: { in: refs } }, select: { booking_ref: true } })
          .then(cs => new Set(cs.map(c => c.booking_ref)))
          .catch(() => new Set<string>())
      : Promise.resolve(new Set<string>()),
    loadReconfirmDelays(refs),
    loadDeskReconfirms(refs).catch(() => new Map<string, DeskReconfirm>()),
  ])

  const lines: ReconfirmLine[] = []
  const statusLines: ReconfirmStatusLine[] = []
  for (const { raw: r, line } of inScope) {
    const clientConfirmed = computeReadiness({
      status: r.status,
      qcPassedAt: r.qcPassedAt,
      hotelOnly: r.hotelOnly,
    }).client.state === 'DONE'
    const preTourCalled = calledRefs.has(r.bookingRef)
    const desk = deskDone.get(r.bookingRef.trim().toUpperCase()) ?? null
    const standing = classifyReconfirm({
      arrivalDate: line.arrivalDate,
      today: w.today,
      clientConfirmed,
      preTourCalled,
      deskReconfirmed: !!desk,
      hotelOnly: r.hotelOnly,
    })
    const completed = standing.state === 'DONE'
    statusLines.push({
      ...line,
      leadPassenger: r.passengers[0]?.name ?? null,
      daysToArrival: standing.daysToArrival,
      dueAt: standing.dueAt,
      daysToDue: standing.daysToDue,
      clientConfirmed,
      preTourCalled,
      deskMethod: desk?.short ?? null,
      deskByMessage: desk?.channel === 'message',
      completed,
      stage: standing.daysToDue < 0 ? 'OVERDUE' : standing.daysToDue === 0 ? 'DUE_TODAY' : 'UPCOMING',
      delay: completed ? null : delays.get(r.bookingRef) ?? null,
    })

    // Only breaches make the late list below. Everything else is carried by the
    // Completed / Pending status above.
    if (!standing.breached) continue

    lines.push({
      ...line,
      leadPassenger: r.passengers[0]?.name ?? null,
      daysToArrival: standing.daysToArrival,
      dueAt: standing.dueAt,
      daysLate: Math.abs(standing.daysToDue),
      clientConfirmed,
      preTourCalled,
      delay: delays.get(r.bookingRef) ?? null,
    })
  }

  // Reasons, commonest first. Only the explained appear: "no reason" is not a
  // reason, and mixing it in would make the biggest bar on the chart a
  // non-answer. It is reported as its own number instead.
  const reasonCount = new Map<string, number>()
  for (const l of lines) {
    if (!l.delay) continue
    reasonCount.set(l.delay.reason, (reasonCount.get(l.delay.reason) ?? 0) + 1)
  }
  const byReason = Array.from(reasonCount.entries())
    .map(([reason, count]) => ({
      reason,
      label: REASON_META[reason as keyof typeof REASON_META]?.label ?? reason,
      owner: REASON_META[reason as keyof typeof REASON_META]?.owner ?? '',
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

  // Unexplained first — those need a person before they need a plan — then the
  // most overdue, then a stable tiebreak so two runs never reorder the mail.
  const ranked = lines.slice().sort((a, b) =>
    Number(!!a.delay) - Number(!!b.delay) ||
    b.daysLate - a.daysLate ||
    a.bookingRef.localeCompare(b.bookingRef))

  // Pending: overdue first (most late at the top), then due today, then by how
  // soon the deadline falls. Completed: soonest arrival first.
  const pendingLines = statusLines.filter(l => !l.completed).sort((a, b) =>
    a.daysToDue - b.daysToDue || a.arrivalDate.localeCompare(b.arrivalDate) || a.bookingRef.localeCompare(b.bookingRef))
  const completedLines = statusLines.filter(l => l.completed).sort((a, b) =>
    a.arrivalDate.localeCompare(b.arrivalDate) || a.bookingRef.localeCompare(b.bookingRef))
  const done = completedLines.length

  const status: ReconfirmStatus = {
    completed: done,
    pending: pendingLines.length,
    overdue: pendingLines.filter(l => l.stage === 'OVERDUE').length,
    overdueExplained: pendingLines.filter(l => l.stage === 'OVERDUE' && l.delay).length,
    dueToday: pendingLines.filter(l => l.stage === 'DUE_TODAY').length,
    upcoming: pendingLines.filter(l => l.stage === 'UPCOMING').length,
    viaClient: completedLines.filter(l => l.clientConfirmed && !l.preTourCalled).length,
    viaCall: completedLines.filter(l => !l.clientConfirmed && l.preTourCalled).length,
    viaBoth: completedLines.filter(l => l.clientConfirmed && l.preTourCalled).length,
    viaDesk: completedLines.filter(l => l.deskMethod).length,
    viaMessage: completedLines.filter(l => l.deskByMessage).length,
    completedPct: statusLines.length ? Math.round((done / statusLines.length) * 1000) / 10 : null,
    excluded: { cancelled: cancelledCount, hotelOnly: hotelOnlyCount, draft: draftCount, test: testCount },
    pendingLines: pendingLines.slice(0, maxRows),
    completedLines: completedLines.slice(0, maxRows),
  }

  // D-6: tomorrow through D-6. Today's arrivals are already landing, so they are
  // not "to reconfirm" any more — the same D-1 start the driver horizons use.
  // "Done" here is the Ops Board's rule (`reconfirmState` in
  // ops-board-states.ts), not `classifyReconfirm`: closed by the
  // Reconfirmation desk, or client confirmed AND a pre-tour call. One signal on
  // its own is Partial on the board. The Next-7-days block in this same mail is
  // read off the board rows, and on 15 Dec 2026 the ribbon said 79/173 while
  // that block said 68 of 173 — the 11 one-signal tours. Same window, same
  // scope, so now the same count.
  const d6Lines = statusLines.filter(l => l.daysToArrival >= 1 && l.daysToArrival <= RECONFIRM_D6_DAYS)
  const d6State = (l: ReconfirmStatusLine): 'completed' | 'partial' | 'notStarted' =>
    l.deskMethod != null || (l.clientConfirmed && l.preTourCalled) ? 'completed'
      : l.clientConfirmed || l.preTourCalled ? 'partial'
        : 'notStarted'
  const d6Done = d6Lines.filter(l => d6State(l) === 'completed').length
  const d6Partial = d6Lines.filter(l => d6State(l) === 'partial').length
  const d6Country = new Map<string, { country: string; label: string; total: number; completed: number; partial: number; notStarted: number }>()
  for (const l of d6Lines) {
    const e = d6Country.get(l.country) ?? { country: l.country, label: labelFor(l.country), total: 0, completed: 0, partial: 0, notStarted: 0 }
    e.total += 1
    e[d6State(l)] += 1
    d6Country.set(l.country, e)
  }
  const d6 = {
    days: RECONFIRM_D6_DAYS,
    fromDate: shiftDate(w.today, 1),
    toDate: shiftDate(w.today, RECONFIRM_D6_DAYS),
    total: d6Lines.length,
    completed: d6Done,
    pending: d6Lines.length - d6Done,
    // Counted by `reconfirmCountState` (ops-board-states.ts), like the board
    // ring: one signal is partly done, a delay reason alone is still pending.
    partial: d6Partial,
    notStarted: d6Lines.length - d6Done - d6Partial,
    reasonOnly: d6Lines.filter(l => d6State(l) === 'notStarted' && l.stage === 'OVERDUE' && !!l.delay).length,
    byCountry: Array.from(d6Country.values()).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)),
  }

  // Agenda confirmation over the D-7 arrivals (tomorrow → today + 7), counted
  // by the shared rule in agenda-confirmation/shared.ts so this tile, the
  // Agenda Confirmation desk, the Ops Board gauge and the MC Report tile show
  // the same number. DRAFT files are out: they never reach the D-3 release,
  // and counting them roughly doubled the total (325 vs the desk's 168 on
  // 15 Dec 2026). Seals are read in one query; an unreadable seal table reads
  // as "nothing confirmed", never as done.
  const agendaFrom = shiftDate(w.today, 1)
  const agendaTo = shiftDate(w.today, AGENDA_CONFIRM_AHEAD_DAYS)
  const d6Raw = countryScoped
    .filter(x => x.line.arrivalDate >= agendaFrom && x.line.arrivalDate <= agendaTo && needsAgendaConfirm(x.raw) && !isTestFile(x))
    .map(x => x.raw)
  const seals = await readAgendaSeals(d6Raw.map(r => r.bookingRef))
  let confirmed = 0, released = 0, noAgenda = 0
  for (const r of d6Raw) {
    const seal = seals.get(r.bookingRef.trim().toUpperCase())
    if (seal?.sealed) { confirmed++; continue }
    if (seal?.history.some(h => h.action === 'released')) released++
    else if (!(r.tourAgenda?.items.length)) noAgenda++
  }
  const agendaConfirm = {
    days: AGENDA_CONFIRM_AHEAD_DAYS,
    fromDate: agendaFrom,
    toDate: agendaTo,
    total: d6Raw.length,
    confirmed,
    pending: d6Raw.length - confirmed,
    released,
    noAgenda,
  }

  return {
    fromDate,
    toDate,
    total: statusLines.length,
    status,
    d6,
    agendaConfirm,
    breached: lines.length,
    explained: lines.filter(l => l.delay).length,
    unexplained: lines.filter(l => !l.delay).length,
    stale: lines.filter(l => l.delay?.stale).length,
    byReason,
    byCountry: rollUpByCountry(lines),
    channel: channelSplit(lines),
    bookings: ranked.slice(0, maxRows),
  }
}

/**
 * Complaints raised in the window, plus anything still open from before it.
 *
 * `tbl_te_important_alerts` has no country column, so country is resolved by
 * joining `booking_ref` back to Booking in one batched lookup rather than N+1.
 */
async function collectComplaints(w: Pick<ReportWindow, 'start' | 'end'>, countries: string[], maxRows: number): Promise<ComplaintsSection> {
  // The Complaints hub is the number staff work from, so the mail counts the
  // same rows: before Dec 2026 this read the call bot's alerts table, which on
  // 14 Dec held 43 rows, every one a "Guest has not allowed AI calls" notice the
  // bot had already marked resolved. The mail said "43 · 0 open"; the page,
  // correctly, said 33 complaints, 32 open.
  const hub = await collectHubComplaints(w, countries, maxRows)
  if (hub) return hub
  return collectAlertComplaints(w, countries, maxRows)
}

/** ops_complaints → the report's complaint lines. null when the hub tables are not on this database. */
async function collectHubComplaints(w: Pick<ReportWindow, 'start' | 'end'>, countries: string[], maxRows: number): Promise<ComplaintsSection | null> {
  let rows: Complaint[]
  let carriedRows: Complaint[]
  try {
    ;[rows, carriedRows] = await Promise.all([
      listComplaints({ start: w.start, end: w.end }, 5000),
      listCarriedOpen({ start: w.start, end: w.end }, 5000),
    ])
  } catch (err) {
    if (!isMissingComplaintsTable(err)) {
      console.warn('[Reports] complaints hub unavailable, falling back to TE alerts:', err instanceof Error ? err.message : err)
    }
    return null
  }

  // The hub stores operation countries (and the old combined SG/MY value); a
  // complaint with no country is unscoped — every-country reports only.
  const SG_MY = ['SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA']
  const inScope = (country: string | null) => {
    if (!countries.length) return true
    if (!country) return false
    if (inSelectedCountries(country, countries)) return true
    return country === 'SINGAPORE_MALAYSIA' && countries.some(c => SG_MY.includes(c))
  }

  const map = (c: Complaint): ComplaintLine => {
    const country = c.country || UNASSIGNED
    const status = c.status.toLowerCase()
    const resolvedAt = c.resolvedAt
    const raised = Date.parse(c.raisedAt)
    return {
      id: c.id,
      bookingRef: c.bookingRef,
      customerName: c.guestName,
      country,
      countryLabel: labelFor(country),
      category: c.category || 'general',
      severity: c.severity,
      status,
      title: c.title,
      details: c.details,
      customerQuote: c.quote,
      sentiment: null,
      resolutionNote: c.resolutionNote,
      resolvedAt,
      createdAt: c.raisedAt,
      resolutionHours: resolvedAt
        ? Math.max(0, Math.round(((Date.parse(resolvedAt) - raised) / 3_600_000) * 10) / 10)
        : null,
      // The hub folds a repeat into the open complaint (bumpRepeat) instead of
      // filing a new row, so the count is already de-duplicated — no second merge
      // here, or the mail would stop matching the page.
      occurrences: Math.max(1, c.repeatCount),
      lastRaisedAt: c.raisedAt,
      trail: [{ id: c.id, createdAt: c.raisedAt, status, severity: c.severity, category: c.category || 'general' }],
      categories: [c.category || 'general'],
      channel: c.source,
    }
  }

  const items = rows.filter(c => inScope(c.country)).map(map)
  const carriedOpen = carriedRows.filter(c => inScope(c.country)).map(map)
  return summariseComplaints(items, carriedOpen, items.length, 0, maxRows, 'hub')
}

/** Fallback: the call bot's alerts table, as the report read it before the hub existed. */
async function collectAlertComplaints(w: Pick<ReportWindow, 'start' | 'end'>, countries: string[], maxRows: number): Promise<ComplaintsSection> {
  const empty: ComplaintsSection = {
    available: false, total: 0, rawTotal: 0, duplicatesMerged: 0, resolved: 0, open: 0,
    highSeverityOpen: 0, recurringOpen: 0,
    avgResolutionHours: null, byCategory: [], bySeverity: [], byCountry: [],
    items: [], allItems: [], carriedOpen: [],
  }

  let raw: Awaited<ReturnType<typeof prisma.tbl_te_important_alerts.findMany>>
  let carriedRaw: typeof raw
  try {
    ;[raw, carriedRaw] = await Promise.all([
      prisma.tbl_te_important_alerts.findMany({
        where: { created_at: { gte: w.start, lt: w.end }, OR: [{ title: null }, { NOT: { title: { startsWith: NOT_ALLOWED_TITLE_PREFIX } } }] },
        orderBy: { created_at: 'desc' },
      }),
      prisma.tbl_te_important_alerts.findMany({
        where: { created_at: { lt: w.start }, status: { not: 'resolved' }, OR: [{ title: null }, { NOT: { title: { startsWith: NOT_ALLOWED_TITLE_PREFIX } } }] },
        orderBy: { created_at: 'asc' },
        take: 25,
      }),
    ])
  } catch (err) {
    // The TE stack is not deployed everywhere; an absent table must not sink the report.
    console.warn('[Reports] complaints unavailable:', err instanceof Error ? err.message : err)
    return empty
  }

  const refs = Array.from(new Set(raw.concat(carriedRaw).map(r => r.booking_ref).filter((r): r is string => !!r)))
  const bookings = refs.length
    ? await prisma.booking.findMany({
        where: { bookingRef: { in: refs } },
        select: { bookingRef: true, operationCountry: true, tourDestination: true },
      })
    : []
  const countryByRef = new Map(bookings.map(b =>
    [b.bookingRef, resolveCountry(b.operationCountry, b.bookingRef, b.tourDestination)]))

  const map = (r: (typeof raw)[number]): ComplaintLine => {
    const country = (r.booking_ref && countryByRef.get(r.booking_ref)) || UNASSIGNED
    const severity = (r.severity ?? 'medium').toLowerCase()
    const resolvedAt = r.resolved_at ?? null
    return {
      id: String(r.id),
      bookingRef: r.booking_ref,
      customerName: r.customer_name,
      country,
      countryLabel: labelFor(country),
      category: r.category?.trim() || 'general',
      severity: (['high', 'medium', 'low'].includes(severity) ? severity : 'medium') as ComplaintLine['severity'],
      status: (r.status ?? 'open').toLowerCase(),
      title: r.title,
      details: r.details,
      customerQuote: r.customer_quote,
      sentiment: r.sentiment,
      resolutionNote: r.resolution_note,
      resolvedAt: resolvedAt ? resolvedAt.toISOString() : null,
      createdAt: r.created_at.toISOString(),
      resolutionHours: resolvedAt
        ? Math.max(0, Math.round(((resolvedAt.getTime() - r.created_at.getTime()) / 3_600_000) * 10) / 10)
        : null,
      // Seeded as a single occurrence; `dedupeComplaints` rewrites these on any
      // line it merges into.
      occurrences: 1,
      lastRaisedAt: r.created_at.toISOString(),
      trail: [{
        id: String(r.id),
        createdAt: r.created_at.toISOString(),
        status: (r.status ?? 'open').toLowerCase(),
        severity,
        category: r.category?.trim() || 'general',
      }],
      categories: [r.category?.trim() || 'general'],
      // The call bot's alerts table only ever holds AI-call complaints.
      channel: 'AI_CALL',
    }
  }

  const inScope = (c: ComplaintLine) => inSelectedCountries(c.country, countries)
  const scoped = raw.concat(carriedRaw).map(map).filter(inScope)

  // Window rows and carried-over rows are merged in one pass rather than
  // separately: a complaint opened last week and raised again today is one
  // issue, and de-duplicating the two lists in isolation would still print it
  // twice — once as carried debt, once as new. After merging, a cluster belongs
  // to the window if any of its occurrences landed inside it.
  const windowIds = new Set(raw.map(r => String(r.id)))
  const merged = dedupeComplaints(scoped)
  const raisedInWindow = (c: ComplaintLine) => c.trail.some(t => windowIds.has(t.id))
  const items = merged.filter(raisedInWindow)
  const carriedOpen = merged.filter(c => !raisedInWindow(c))

  const rawInWindow = raw.map(map).filter(inScope).length
  return summariseComplaints(items, carriedOpen, rawInWindow, Math.max(0, scoped.length - merged.length), maxRows, 'alerts')
}

/** The counts, groupings and ranked list every complaint source ends in. */
function summariseComplaints(
  items: ComplaintLine[],
  carriedOpen: ComplaintLine[],
  rawTotal: number,
  duplicatesMerged: number,
  maxRows: number,
  source: 'hub' | 'alerts',
): ComplaintsSection {
  const resolvedItems = items.filter(c => c.status === 'resolved')
  const openItems = items.filter(c => c.status !== 'resolved')

  const group = <K extends string>(keyOf: (c: ComplaintLine) => K) => {
    const m = new Map<K, { total: number; open: number }>()
    for (const c of items) {
      const k = keyOf(c)
      const e = m.get(k) ?? { total: 0, open: 0 }
      e.total += 1
      if (c.status !== 'resolved') e.open += 1
      m.set(k, e)
    }
    return m
  }

  const withHours = resolvedItems.filter(c => c.resolutionHours !== null)

  // The action list, in the order someone should work it: unresolved first,
  // then most severe, then whatever has been raised most times — an issue the
  // guest brought up on three calls outranks a one-off of equal severity —
  // and finally the most recently active.
  const ranked = items.slice()
    .sort((a, b) =>
      Number(a.status === 'resolved') - Number(b.status === 'resolved') ||
      (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) ||
      b.occurrences - a.occurrences ||
      b.lastRaisedAt.localeCompare(a.lastRaisedAt))

  return {
    available: true,
    total: items.length,
    rawTotal,
    duplicatesMerged,
    resolved: resolvedItems.length,
    open: openItems.length,
    inProgress: openItems.filter(c => c.status === 'acknowledged').length,
    source,
    highSeverityOpen: openItems.filter(c => c.severity === 'high').length,
    recurringOpen: items.concat(carriedOpen)
      .filter(c => c.status !== 'resolved' && c.occurrences > 1).length,
    avgResolutionHours: withHours.length
      ? Math.round((withHours.reduce((s, c) => s + (c.resolutionHours ?? 0), 0) / withHours.length) * 10) / 10
      : null,
    byCategory: Array.from(group(c => c.category).entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total),
    bySeverity: Array.from(group(c => c.severity).entries())
      .map(([severity, v]) => ({ severity, ...v }))
      .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)),
    byCountry: rollUpByCountry(items.map(c => ({ country: c.country, pax: 0, source: 'B2B' as BookingSource }))),
    items: ranked.slice(0, maxRows),
    allItems: ranked,
    // Oldest-first: carried debt is ranked by how long it has been ignored.
    carriedOpen: carriedOpen.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    ...complaintChannels(items),
  }
}

/** Tile and section order: the call bot first, then chats, then forms. */
const COMPLAINT_CHANNELS: { channel: ComplaintChannelKey; label: string }[] = [
  { channel: 'AI_CALL', label: 'AI calls' },
  { channel: 'WHATSAPP', label: 'WhatsApp messages' },
  { channel: 'FORM', label: 'Feedback forms' },
]

/**
 * The window's complaints by channel × country, resolved out of raised. Country
 * groups are the Complaints page's (SG and MY share one team), so each cell is
 * the number a country desk sees on that page.
 */
function complaintChannels(items: ComplaintLine[]): Pick<ComplaintsSection, 'byChannel' | 'channelCountries'> {
  const pick = (c: ComplaintLine) => countryPickOf(c.country === UNASSIGNED ? null : c.country)
  const isResolved = (c: ComplaintLine) => c.status === 'resolved'
  const split = (list: ComplaintLine[]) => COMPLAINT_COUNTRY_PICKS.map(p => {
    const rows = list.filter(c => pick(c) === p.id)
    return { country: p.id, label: p.label, total: rows.length, resolved: rows.filter(isResolved).length }
  })
  const byChannel = COMPLAINT_CHANNELS.map(({ channel, label }) => {
    const rows = items.filter(c => (c.channel ?? 'AI_CALL') === channel)
    const resolved = rows.filter(isResolved).length
    return { channel, label, total: rows.length, resolved, open: rows.length - resolved, byCountry: split(rows) }
  })
  return { byChannel, channelCountries: split(items).filter(c => c.total > 0) }
}

/** Every confirmed tour that has not started yet, from tomorrow onwards. */
/**
 * The cancellation workflow for the period — the two summary cards.
 *
 * A file handler's request moves a booking to PENDING_CANCELLATION and stamps
 * `cancelRequestedAt`; accounts then approves it (status CANCELLED,
 * `cancelDecidedAt`) or rejects it (the request trail is cleared). See
 * api/bookings/[ref]/cancel/decision.
 *
 *   • requested         — moved to cancel pending inside the window, still on
 *                         record (a rejected request clears its own stamp)
 *   • requestedAwaiting — of those, still waiting on accounts now
 *   • approved          — cancellations accounts approved inside the window
 *   • approvedSameDay   — of those, requested inside the window too
 *   • awaitingAll       — every booking waiting on accounts now, any date
 *
 * Read-only, country-scoped like every other booking section. Never throws.
 */
export interface CancellationFlowSection {
  available: boolean
  requested: number
  requestedAwaiting: number
  approved: number
  approvedSameDay: number
  awaitingAll: number
}

async function collectCancellationFlow(w: ReportWindow, countries: string[]): Promise<CancellationFlowSection> {
  const empty: CancellationFlowSection = {
    available: false, requested: 0, requestedAwaiting: 0, approved: 0, approvedSameDay: 0, awaitingAll: 0,
  }
  try {
    const scope = await reportScope(countries)
    const select = {
      bookingRef: true, operationCountry: true, tourDestination: true,
      status: true, cancelRequestedAt: true, cancelDecidedAt: true,
    } as const
    const [requested, approved, awaiting] = await Promise.all([
      prisma.booking.findMany({
        where: { cancelRequestedAt: { gte: w.start, lt: w.end }, ...(scope ?? {}) },
        select,
      }),
      prisma.booking.findMany({
        where: { status: 'CANCELLED', cancelDecidedAt: { gte: w.start, lt: w.end }, ...(scope ?? {}) },
        select,
      }),
      prisma.booking.findMany({
        where: { status: 'PENDING_CANCELLATION', ...(scope ?? {}) },
        select,
      }),
    ])
    const mine = <T extends { operationCountry: string | null; bookingRef: string; tourDestination: string | null }>(rows: T[]) =>
      rows.filter(r => inSelectedCountries(resolveCountry(r.operationCountry, r.bookingRef, r.tourDestination), countries))
    const req = mine(requested)
    const appr = mine(approved)
    const inWindow = (d: Date | null) => d !== null && d >= w.start && d < w.end
    return {
      available: true,
      requested: req.length,
      requestedAwaiting: req.filter(r => r.status === 'PENDING_CANCELLATION').length,
      approved: appr.length,
      approvedSameDay: appr.filter(r => inWindow(r.cancelRequestedAt)).length,
      awaitingAll: mine(awaiting).length,
    }
  } catch (err) {
    console.warn('[Reports] cancellation flow unavailable:', err instanceof Error ? err.message : err)
    return empty
  }
}

async function collectUpcoming(w: ReportWindow, countries: string[], maxRows: number): Promise<UpcomingSection> {
  const tomorrow = zonedDayStart(shiftDate(w.today, 1), w.timezone)
  const in7 = zonedDayStart(shiftDate(w.today, 8), w.timezone)
  const in30 = zonedDayStart(shiftDate(w.today, 31), w.timezone)

  const rows = await prisma.booking.findMany({
    where: {
      arrivalDate: { gte: tomorrow },
      ...(countryWhere(countries) ?? {}),
    },
    select: { ...BOOKING_SELECT, activityOnly: true },
    orderBy: { arrivalDate: 'asc' },
  })

  // Same list as All Bookings (QA 19 + 26 Dec "upcoming count is wrong"): test
  // files, B2C versions replaced by a newer booking and agent-portal flights
  // are left out. They are read here rather than filtered in the query, so the
  // report can say how many there were. Cancelled files are in the breakdown
  // only; every figure below counts active ones.
  const [testSet, links, portal] = await Promise.all([
    testBookingRefs().catch(() => ({ refs: [] as string[], checked: false })),
    getVersionLinks(rows.map(r => r.bookingRef)).catch(() => new Map()),
    flightPortalRefs(),
  ])
  const { active: inScope, breakdown, leftOut } = splitUpcoming(rows, {
    tests: new Set(testSet.refs),
    testsChecked: testSet.checked,
    portal: new Set(portal),
    replaced: new Set(rows.map(r => r.bookingRef).filter(ref => links.get(ref)?.state === 'superseded')),
  }, countries)
  const lines = inScope.map(toLine)
  const dayAfter = zonedDayStart(shiftDate(w.today, 2), w.timezone)

  const monthMap = new Map<string, { month: string; label: string; bookings: number; pax: number }>()
  for (const l of lines) {
    const month = l.arrivalDate.slice(0, 7)
    const entry = monthMap.get(month) ?? {
      month,
      label: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' })
        .format(new Date(`${month}-01T00:00:00Z`)),
      bookings: 0,
      pax: 0,
    }
    entry.bookings += 1
    entry.pax += l.pax
    monthMap.set(month, entry)
  }

  return {
    total: lines.length,
    pax: lines.reduce((s, l) => s + l.pax, 0),
    channel: channelSplit(lines),
    next7: inScope.filter(r => r.arrivalDate < in7).length,
    tomorrow: inScope.filter(r => r.arrivalDate < dayAfter).length,
    days2to7: inScope.filter(r => r.arrivalDate >= dayAfter && r.arrivalDate < in7).length,
    leftOut,
    breakdown,
    next30: inScope.filter(r => r.arrivalDate < in30).length,
    beyond30: inScope.filter(r => r.arrivalDate >= in30).length,
    byCountry: rollUpByCountry(lines),
    byMonth: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)).slice(0, 12),
    imminent: lines.slice(0, Math.min(maxRows, 25)),
  }
}

// ─── AppleSystem parity ───────────────────────────────────────────────────────

/**
 * Ask both systems the same question and put the answers next to each other.
 *
 * Two passes, in order of authority:
 *
 *  1. **Live.** List AppleSystem's status-2 quotations created in the window and
 *     check each predicted `bookingRef` against our own table in one query. This
 *     is the honest answer *at send time* — it cannot be stale, and it does not
 *     depend on the reconciler having run.
 *  2. **Ledger.** If AppleSystem cannot be reached, fall back to the per-date
 *     rows the 15-minute reconciler writes, and say so in `note`. A number from
 *     twenty minutes ago beats no number at all, but the reader is told which
 *     one they are looking at.
 *
 * The counters describing what the automation *did* (created, refreshed,
 * cancelled) always come from the ledger — only the reconciler knows those, and
 * no live query can reconstruct them.
 *
 * Never throws: a report that cannot render because an upstream API blipped is
 * worse than a report with one section marked unavailable.
 */
async function collectParity(window: ReportWindow): Promise<ParitySection> {
  const empty: ParitySection = {
    available: false, source: 'none',
    upstreamConfirmed: 0, systemHeld: 0, missing: 0, inParity: true, gaps: [],
    createdByAutomation: 0, refreshed: 0, cancelled: 0, flagged: 0, errors: 0, runs: 0,
    lastRunAt: null, cancellations: [], byDate: [], note: null,
  }

  // ── Ledger: what the reconciler recorded ──────────────────────────────────
  let days: ReconcileDay[] = []
  try {
    days = await getReconcileDays(window.fromDate, window.toDate)
  } catch (err) {
    console.error('[report] parity ledger read failed:', err instanceof Error ? err.message : err)
  }

  const ledgerTotals = days.reduce(
    (acc, d) => ({
      upstreamConfirmed: acc.upstreamConfirmed + d.upstreamConfirmed,
      systemHeld:        acc.systemHeld        + d.systemHeld,
      created:           acc.created           + d.createdTotal,
      refreshed:         acc.refreshed         + d.refreshedTotal,
      cancelled:         acc.cancelled         + d.cancelledTotal,
      flagged:           acc.flagged           + d.flaggedTotal,
      errors:            acc.errors            + d.errorsTotal,
      runs:              acc.runs              + d.runs,
    }),
    { upstreamConfirmed: 0, systemHeld: 0, created: 0, refreshed: 0, cancelled: 0, flagged: 0, errors: 0, runs: 0 },
  )

  const lastRunAt = days.map(d => d.lastRunAt).filter(Boolean).sort().pop() ?? null
  const cancellations = days
    .flatMap(d => d.cancelled ?? [])
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 25)

  const base: ParitySection = {
    ...empty,
    createdByAutomation: ledgerTotals.created,
    refreshed: ledgerTotals.refreshed,
    cancelled: ledgerTotals.cancelled,
    flagged: ledgerTotals.flagged,
    errors: ledgerTotals.errors,
    runs: ledgerTotals.runs,
    lastRunAt,
    cancellations,
  }

  // ── Live: ask AppleSystem now ─────────────────────────────────────────────
  try {
    const { items } = await listByCreateDate({
      fromCreateDate: window.fromDate,
      toCreateDate: window.toDate,
      statuses: ['2'],
    })

    const perDate = new Map<string, { upstreamConfirmed: number; systemHeld: number; missing: number }>()
    const rows = items.map(it => {
      const raw = normalizeIsNumber(String(it.is_number ?? ''))
      const ref = !raw || raw === 'NA' ? null : raw
      const created = (typeof it.created_at === 'string' ? it.created_at : it.created_at?.date)?.slice(0, 10)
      return {
        ref,
        label: ref ?? `Quotation ${it.quotation_no}`,
        date: created && /^\d{4}-\d{2}-\d{2}$/.test(created) ? created : window.toDate,
      }
    })

    const refs = Array.from(new Set(rows.map(r => r.ref).filter((r): r is string => r !== null)))
    const held = new Set(
      (await prisma.booking.findMany({ where: { bookingRef: { in: refs } }, select: { bookingRef: true } }))
        .map(b => b.bookingRef),
    )

    const gaps: ParityGap[] = []
    for (const r of rows) {
      const bucket = perDate.get(r.date) ?? { upstreamConfirmed: 0, systemHeld: 0, missing: 0 }
      bucket.upstreamConfirmed++
      // A row upstream has not given an IS number to cannot be matched by ref;
      // it is counted as a gap rather than assumed present, because "we cannot
      // tell" and "it is here" are not the same answer.
      if (r.ref && held.has(r.ref)) bucket.systemHeld++
      else { bucket.missing++; if (gaps.length < 40) gaps.push({ ref: r.label, date: r.date }) }
      perDate.set(r.date, bucket)
    }

    const upstreamConfirmed = rows.length
    const systemHeld = Array.from(perDate.values()).reduce((n, b) => n + b.systemHeld, 0)

    return {
      ...base,
      available: true,
      source: 'live',
      upstreamConfirmed,
      systemHeld,
      missing: upstreamConfirmed - systemHeld,
      inParity: upstreamConfirmed === systemHeld,
      gaps,
      byDate: Array.from(perDate.entries())
        .map(([date, b]) => ({ date, ...b }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[report] live parity check failed:', message)

    if (!days.length) {
      return { ...base, note: `AppleSystem could not be reached (${message}) and the reconciler has no record for this period.` }
    }

    return {
      ...base,
      available: true,
      source: 'ledger',
      upstreamConfirmed: ledgerTotals.upstreamConfirmed,
      systemHeld: ledgerTotals.systemHeld,
      missing: Math.max(0, ledgerTotals.upstreamConfirmed - ledgerTotals.systemHeld),
      inParity: ledgerTotals.upstreamConfirmed === ledgerTotals.systemHeld,
      gaps: days.flatMap(d => (d.missingRefs ?? []).map(ref => ({ ref, date: d.date }))).slice(0, 40),
      byDate: days.map(d => ({
        date: d.date,
        upstreamConfirmed: d.upstreamConfirmed,
        systemHeld: d.systemHeld,
        missing: d.missing,
      })),
      note: `AppleSystem could not be reached while the report was written (${message}) — these figures are from the last reconciliation${lastRunAt ? ` at ${lastRunAt.slice(11, 16)} UTC` : ''}.`,
    }
  }
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export async function collectReportData(opts: CollectOptions): Promise<ReportData> {
  const now = opts.now ?? new Date()
  const countries = (opts.countries ?? []).filter(Boolean)
  const maxRows = opts.maxRows ?? DEFAULT_MAX_ROWS
  const window = buildReportWindow(opts.period, opts.timezone, now, opts.anchorDate, opts.sendDay)

/** The labels the mail prints for each intake channel. */
const ORIGIN_LABELS: Record<OriginChannel | 'MISSING', string> = {
  APPLESYSTEM: 'Apple System',
  B2C: 'Aahaas B2C',
  ONEDRIVE: 'OneDrive',
  EMAIL: 'Confirmation mail',
  OPS_AI: 'OPS AI',
  API: 'Public API',
  MANUAL: 'Entered by hand',
  UNKNOWN: 'Not recorded',
  MISSING: 'Not filed here',
}

/** The order they are printed in — biggest intake paths first. */
const ORIGIN_ORDER: (OriginChannel | 'MISSING')[] =
  ['APPLESYSTEM', 'ONEDRIVE', 'EMAIL', 'B2C', 'API', 'OPS_AI', 'MANUAL', 'UNKNOWN', 'MISSING']

/**
 * The split, plus where this system's own new business came in from.
 *
 * The accounts ledger decides *which* bookings are this period's own — it is
 * the only place that holds every revision and can therefore date a booking —
 * and this system then says how each of them arrived here. Two systems, one
 * population, neither re-deciding the other's half.
 *
 * Never fatal: an unreachable accounts database, or an OPS query that fails,
 * leaves the section marked unavailable and the mail renders without the tiles.
 */
async function collectActivitySplitSection(
  window: ReportWindow,
  appleCount: number,
): Promise<ActivitySplitSection> {
  const empty: ActivitySplitSection = {
    available: false, todayCount: 0, oldCount: 0, oldBookings: 0, oldest: null,
    appleCount, origins: [], held: 0, index: {}, files: [],
  }

  let split: ActivitySplit
  try {
    split = await collectActivitySplit(window)
  } catch (error) {
    return { ...empty, error: error instanceof Error ? error.message : String(error) }
  }

  if (!split.available) return { ...empty, error: split.error }

  const base: ActivitySplitSection = {
    available: true,
    todayCount: split.today.count,
    oldCount: split.old.count,
    oldBookings: split.old.bookings,
    oldest: split.old.lines.reduce<number | null>(
      (max, l) => (l.ageDays !== null && (max === null || l.ageDays > max) ? l.ageDays : max), null),
    appleCount,
    origins: [],
    held: 0,
    index: split.index,
    files: [],
  }

  // The files list stands even when the OPS lookup below fails — the ledger
  // decides the population, this system only annotates it.
  const fileOf = (line: SplitLine, pass: SplitFile['pass']): SplitFile =>
    ({ ...line, pass, booking: null, intake: ORIGIN_LABELS.MISSING })
  base.files = [
    ...split.today.lines.map(l => fileOf(l, 'New')),
    ...split.old.lines.map(l => fileOf(l, 'Amended')),
  ]

  const keys = split.today.keys
  const allKeys = Array.from(new Set([...keys, ...split.old.keys]))
  if (allKeys.length === 0) return base

  try {
    // Matched on the ledger's own key rule rather than on the reference as
    // either system happens to spell it: "VN 40499" here is "VN40499" there.
    // The lookup itself cannot use that rule — it is a SQL `IN` on a stored
    // column — so it asks for both spellings and the filter below decides.
    const spellings = Array.from(new Set(allKeys.flatMap(k => {
      const parts = /^([A-Z]+)(\d+)$/.exec(k)
      return parts ? [k, `${parts[1]} ${parts[2]}`] : [k]
    })))

    const candidates = await prisma.booking.findMany({
      where: {
        OR: [
          { createdAt: { gte: window.start, lt: window.end } },
          { bookingRef: { in: spellings } },
          { isNumber: { in: spellings } },
        ],
      },
      select: { ...BOOKING_SELECT, id: true, isNumber: true, sourceDocUrl: true },
    })

    const wanted = new Set(allKeys)
    // One booking per key: a reference filed twice is one booking to the
    // accounts ledger, and counting both here would push the parts past the
    // headline they are supposed to add up to.
    const seen = new Set<string>()
    const byKey = new Map<string, (typeof candidates)[number]>()
    for (const b of candidates) {
      const key = wanted.has(bookingKey(b.bookingRef))
        ? bookingKey(b.bookingRef)
        : wanted.has(bookingKey(b.isNumber)) ? bookingKey(b.isNumber) : ''

      if (!key || seen.has(key)) continue
      seen.add(key)
      byKey.set(key, b)
    }

    const channels = await resolveBookingOriginChannels(Array.from(byKey.values()))

    for (const f of base.files) {
      const b = byKey.get(f.key)
      if (!b) continue
      f.booking = toLine(b)
      f.intake = ORIGIN_LABELS[channels.get(b.id) ?? 'UNKNOWN']
    }

    // The origin split is about this period's own business only.
    const todayKeys = new Set(keys)
    const held = Array.from(byKey.entries()).filter(([k]) => todayKeys.has(k)).map(([, b]) => b)

    const counts = new Map<OriginChannel | 'MISSING', number>()
    for (const booking of held) {
      const channel = channels.get(booking.id) ?? 'UNKNOWN'
      counts.set(channel, (counts.get(channel) ?? 0) + 1)
    }

    // Confirmed and dated to this period by accounts, with no booking here at
    // all. Counted into the split so the parts still add up to the whole.
    const missing = Math.max(0, split.today.count - held.length)
    if (missing > 0) counts.set('MISSING', missing)

    base.held = held.length
    base.origins = ORIGIN_ORDER
      .filter(c => (counts.get(c) ?? 0) > 0)
      .map(c => ({ channel: c, label: ORIGIN_LABELS[c], bookings: counts.get(c) ?? 0 }))

    return base
  } catch (error) {
    console.warn('[Reports] intake origins unavailable:', error instanceof Error ? error.message : error)
    return base
  }
}

  // Read first, because the "bookings created" section is now a cut of it: the
  // report counts the confirmations AppleSystem raised in the window, not this
  // system's own intake. See apple-cohort.ts.
  //
  // The weekly and monthly reviews leave test bookings out of the cohort — and
  // so out of every figure built on it — and list them on their own instead.
  const periodic = window.period !== 'DAILY'
  const cohort = await collectAppleCohort(window, { excludeTests: periodic })

  const [created, split, parity, countCheck, onGround, readiness, reconfirm, complaints, upcoming, opsBoard, b2cDay, cancellationFlow, aiComms] = await Promise.all([
    // The two figures this mail now leads with, read from the accounts ledger
    // so all three daily mails describe the day with one set of numbers.
    // `cohort.total` is the Apple System count they are checked against.
    collectCreated(window, countries, maxRows, cohort),
    collectActivitySplitSection(window, cohort.available ? cohort.total : 0),
    // Deliberately unscoped by country: parity is a question about the integration
    // as a whole, and a per-country view of it would hide a gap in whichever
    // market the reader was not looking at.
    collectParity(window),
    // Same reasoning, one system further down: the count check asks whether the
    // day is whole across all four systems, and a per-country slice of it would
    // hide a shortfall in whichever market the reader was not looking at.
    collectCountCheck(window),
    collectOnGround(window, countries, maxRows),
    collectReadiness(window, countries, maxRows),
    collectReconfirm(window, countries, maxRows),
    collectComplaints(window, countries, maxRows),
    collectUpcoming(window, countries, maxRows),
    // The board itself, today and D+1 … D+7. Only the daily mail prints it, so only
    // the daily run pays for it. Never throws — see ops-board-digest.ts.
    window.period === 'DAILY' ? collectOpsBoardDigest(window, countries) : Promise.resolve(null),
    // Aahaas B2C, counted as the accounts B2C invoice mail counts it. Read-only
    // on the storefront and the accounts ledger; never throws. Only when the
    // report is not narrowed to a country — B2C orders carry no country scope.
    countries.length ? Promise.resolve(null) : collectB2cDay(window),
    // Cancel requests and accounts approvals — the summary strip's two cards.
    collectCancellationFlow(window, countries),
    // WhatsApp messages, AI calls and mails for the day. Daily only; never throws.
    window.period === 'DAILY' ? collectAiComms(window, countries) : Promise.resolve(null),
  ])

  // Only the periodic mails carry analytics, and only they pay for the extra
  // reads. Never allowed to sink a report: an insight is a nice-to-have, the
  // sections above are the deliverable.
  const [testBookings, previousComplaints, guestVoice] = periodic
    ? await Promise.all([
        collectTestBookings(window, countries, cohort),
        // Last period's complaints, de-duplicated exactly as this period's are:
        // a raw alert count against a merged one reads as a rise that is not one.
        collectComplaints(previousWindow(window), countries, 0)
          .then(c => (c.available ? c.total : null))
          .catch(() => null),
        collectGuestVoice(window, countries),
      ])
    : [NO_TESTS, null, EMPTY_GUEST_VOICE]

  const insights = !periodic
    ? null
    : await collectPeriodInsights({
        window,
        countries,
        counted: created.allBookings,
        basis: created.basis,
        complaints,
        previousComplaints,
      })
        // The figures parity, the count check, readiness and D-10 already hold
        // are handed over rather than re-queried, and the action list is derived
        // from the complete picture.
        .then(base => finaliseInsights(base, { window, parity, countCheck, readiness, reconfirm }))
        .catch(err => {
          console.warn('[Reports] period insights failed:', err instanceof Error ? err.message : err)
          return null
        })

  return {
    window,
    generatedAt: now.toISOString(),
    countries,
    created,
    split,
    parity,
    countCheck,
    onGround,
    readiness,
    reconfirm,
    complaints,
    upcoming,
    opsBoard,
    b2cDay,
    cancellationFlow,
    aiComms,
    insights,
    testBookings,
    guestVoice,
    // The forecast's raw material. Monthly only — a week-by-week history is
    // noise at this volume — and only when the month itself was counted.
    history: window.period === 'MONTHLY' && insights
      ? await collectBookingHistory(window, countries, insights.totals.bookings).catch(() => [])
      : [],
  }
}

export { UNASSIGNED as UNASSIGNED_COUNTRY, labelFor as reportCountryLabel, dateInTz }
// Re-exported from `booking-lines` so every consumer keeps importing the report
// vocabulary from one place, wherever the definitions happen to live.
export type { BookingLine, ChannelSplit, CountryRow, MoneyByCurrency } from './booking-lines'
