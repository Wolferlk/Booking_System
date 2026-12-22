/**
 * Trip readiness — the operational checklist a booking must clear before the
 * guest lands.
 *
 * Four questions, asked in the order ops asks them:
 *   1. Has the **client confirmed**?   status has reached `GT_VERIFIED`
 *      ("Client Confirmed" in STATUS_LABELS) or anything after it.
 *   2. Are **drivers allocated**?      at least one serviced agenda row has a
 *      driver or vendor on it (one allocation completes the tour).
 *   3. Are **tickets issued**?         every activated ticket is PURCHASED or PAID.
 *   4. What **QC stage** is it at?     QC1 / QC2 reached, from the booking status.
 *
 * The first three mirror the checks `BookingQCPanel` shows on a booking page, so
 * the daily mail and the screen tell the same story. Three deliberate
 * differences, all of which make the mail less wrong:
 *   - a booking past QC still counts as client-confirmed (the panel's status
 *     list stops at COMPLETED and misses the QC1/QC2/MSG_SENT rungs);
 *   - a vehicle vendor or tour vendor counts as an allocated driver, as does Sri Lanka's booking-level
 *     chauffeur allocation, which is not stored per agenda row;
 *   - part-done is its own state rather than a flat fail.
 *
 * A **Flight Only** booking (`flight-only.ts`) does the same, worded its own way.
 *
 * A **Hotel Only** booking (`hotel-only.ts`) short-circuits all four: it is
 * accommodation and nothing else, so client reconfirmation, drivers, tickets and
 * QC all read `NA` and the file counts as ready. Hotel reconfirmation is not
 * part of this checklist and is unaffected.
 *
 * Nothing here writes, and the panel is untouched — changing what an operator
 * sees mid-booking is a separate decision from what the report counts.
 *
 * Deliberately pure and Prisma-free — the input is structural, so both a server
 * report query and a client component can feed it.
 */
import type { BookingStatus } from '@prisma/client'
import { getCurrentStep } from '@/lib/state-machine'
import { HOTEL_ONLY_VEHICLE, resolveIsHotelOnly } from '@/lib/driver-requirement'
import { HOTEL_ONLY_NA, isHotelOnlyBooking, waives } from '@/lib/hotel-only'
import { FLIGHT_ONLY_NA, flightOnlyWaives, isFlightOnlyBooking } from '@/lib/flight-only'
import { NO_TICKETS_DONE, isNoTicketsBooking } from '@/lib/no-tickets'

/**
 * `PARTIAL` matters as much as the other three: a tour with three of five
 * drivers booked is a different conversation from one with none, and collapsing
 * the two would paint the whole report red every morning.
 */
export type ReadinessState = 'DONE' | 'PARTIAL' | 'PENDING' | 'NA'

export interface ReadinessCheck {
  state: ReadinessState
  /** Short cell text for a table — "4/4", "2 of 5", "None". */
  short: string
  /** Sentence-length explanation for a panel or tooltip. */
  detail: string
  /** How many of the things this check counts are done, and how many exist. */
  done: number
  required: number
}

export type QcStage = 'NONE' | 'QC1' | 'QC2'

export interface BookingReadiness {
  client: ReadinessCheck
  driver: ReadinessCheck
  tickets: ReadinessCheck
  /**
   * `qc1Pass` / `qc2Pass` are set only when a caller has overlaid the Trip
   * Journey verdict (`qcFromJourney` in trip-journey.ts) — the booking page rule.
   */
  qc: ReadinessCheck & { stage: QcStage; qc1Pass?: boolean; qc2Pass?: boolean }
  /**
   * Accommodation-only file. Every check above reads `NA`, so this is what a
   * screen badges to say *why* the row is empty rather than unstarted.
   */
  hotelOnly: boolean
  /** Air-tickets-only file (mirror of hotelOnly) — every check above reads `NA`. */
  flightOnly: boolean
  /**
   * True when nothing that stops the guest landing is outstanding — the booking
   * can be left alone. QC is deliberately excluded; see `blocking`.
   */
  ready: boolean
  /** Names of the checks still pending, for a one-line "what's missing". */
  outstanding: string[]
  /**
   * The subset of `outstanding` that actually blocks the arrival — client
   * confirmation, drivers and tickets. QC is an internal sign-off that carries
   * on after the tour is prepared, so a booking waiting on QC alone is still
   * operationally ready and should not be chased as if it were not.
   */
  blocking: string[]
}

// ─── Input shape ──────────────────────────────────────────────────────────────

export interface ReadinessAgendaItem {
  serviceType?: string | null
  isLeisure?: boolean | null
  isHotelOnly?: boolean | null
  assignment?: {
    driverId?: string | null
    vendorId?: string | null
    /** A local tour vendor handling the movement covers it just as a driver does. */
    tourVendorId?: string | null
    /**
     * Ad-hoc allocations carry only a name — the Excel MC import and manual
     * entries on the movement chart write `driverName` with no `driverId`. They
     * are as allocated as a registered driver; the agenda header counts them.
     */
    driverName?: string | null
    vendorName?: string | null
    tourVendorName?: string | null
  } | null
}

export interface ReadinessTicket {
  activated?: boolean | null
  status?: string | null
}

export interface ReadinessBooking {
  status: string
  qcPassedAt?: Date | string | null
  /**
   * Hotel Only — accommodation and nothing else. Waives driver, tickets, client
   * reconfirmation and QC in one go; see `hotel-only.ts`.
   */
  hotelOnly?: boolean | null
  /** Flight Only — air tickets and nothing else; see `flight-only.ts`. */
  flightOnly?: boolean | null
  /**
   * No Tickets — an explicit decision that this booking sells none, which makes
   * the ticket check done rather than empty; see `no-tickets.ts`.
   */
  noTickets?: boolean | null
  tourAgenda?: { items?: ReadinessAgendaItem[] | null } | null
  /** Sri Lanka allocates one driver per booking rather than per agenda row. */
  slDriverAllocation?: {
    driverId?: string | null
    vendorId?: string | null
    /** `hotel_only` means the whole file carries no transport. */
    vehicleType?: string | null
  } | null
  tickets?: ReadinessTicket[] | null
}

// ─── Rules ────────────────────────────────────────────────────────────────────

/**
 * The status at which the client is considered to have confirmed. Every later
 * step in `LIFECYCLE_STEPS` implies it, so this is a step comparison rather than
 * a hand-maintained list of statuses — a booking sitting at QC1_PASS has
 * obviously been confirmed by the client.
 */
const CLIENT_CONFIRMED_FROM: BookingStatus = 'GT_VERIFIED'

/** Statuses outside the forward lifecycle — step 0, so they need naming explicitly. */
const OFF_LIFECYCLE = new Set<string>(['CANCELLED', 'PENDING_CANCELLATION', 'AMENDED', 'CHANGE_REQUESTED'])

function stepOf(status: string): number {
  return getCurrentStep(status as BookingStatus)
}

/** Has the booking reached `target` on the lifecycle ladder? */
function hasReached(status: string, target: BookingStatus): boolean {
  if (OFF_LIFECYCLE.has(status)) return false
  const step = stepOf(status)
  return step > 0 && step >= getCurrentStep(target)
}

/**
 * Does this agenda row need a driver?
 *
 * `OWN_ARRANGEMENT` rows are the guest's own time — no vehicle is booked for
 * them — which is the same rule the QC panel uses. An explicit leisure flag says
 * the same thing and is honoured too, as does hotel-only: accommodation with the
 * guest arranging their own transport (see `driver-requirement.ts`).
 */
function needsDriver(item: ReadinessAgendaItem): boolean {
  if (resolveIsHotelOnly(item)) return false
  if (item.isLeisure === true) return false
  return String(item.serviceType ?? '') !== 'OWN_ARRANGEMENT'
}

function isAllocated(item: ReadinessAgendaItem): boolean {
  const a = item.assignment
  return !!(a?.driverId || a?.vendorId || a?.tourVendorId
    || a?.driverName?.trim() || a?.vendorName?.trim() || a?.tourVendorName?.trim())
}

// ─── Checks ───────────────────────────────────────────────────────────────────

/** A check that does not apply to this file, worded the Hotel Only way. */
function hotelOnlyNa(): ReadinessCheck {
  return { state: 'NA', short: HOTEL_ONLY_NA.short, detail: HOTEL_ONLY_NA.detail, done: 0, required: 0 }
}

/** The same, worded the Flight Only way. */
function flightOnlyNa(): ReadinessCheck {
  return { state: 'NA', short: FLIGHT_ONLY_NA.short, detail: FLIGHT_ONLY_NA.detail, done: 0, required: 0 }
}

/** NA for whichever mark waives `m`, or null when neither does. */
function markNa(b: ReadinessBooking, m: 'clientReconfirm' | 'drivers' | 'tickets' | 'qc'): ReadinessCheck | null {
  if (flightOnlyWaives(b, m)) return flightOnlyNa()
  if (waives(b, m)) return hotelOnlyNa()
  return null
}

function clientCheck(b: ReadinessBooking): ReadinessCheck {
  // Nothing to run past the client — there is no tour, only a bed.
  const naClient = markNa(b, 'clientReconfirm')
  if (naClient) return naClient

  const confirmed = hasReached(b.status, CLIENT_CONFIRMED_FROM)
  return {
    state: confirmed ? 'DONE' : 'PENDING',
    short: confirmed ? 'Confirmed' : 'Not confirmed',
    detail: confirmed
      ? 'Client has confirmed the booking'
      : 'Awaiting client confirmation — status has not reached Client Confirmed',
    done: confirmed ? 1 : 0,
    required: 1,
  }
}

function driverCheck(b: ReadinessBooking): ReadinessCheck {
  // The booking-level flag outranks everything below it: no transport is sold on
  // this file at all, whatever a half-built agenda might still be carrying.
  const naDrivers = markNa(b, 'drivers')
  if (naDrivers) return naDrivers

  // Hotel Only is an operator decision that the file carries no transport at
  // all — the Driver Allocation board reads it as "no driver needed", so the
  // report must not chase it as an unallocated tour.
  if (b.slDriverAllocation?.vehicleType === HOTEL_ONLY_VEHICLE) {
    return {
      state: 'NA', short: 'Hotel only',
      detail: 'Hotel only — no transport on this booking, so no driver is needed',
      done: 0, required: 0,
    }
  }

  // Sri Lanka books one chauffeur for the whole tour, recorded on the booking
  // rather than on each movement. When that allocation exists the tour has its
  // driver, whatever the per-row assignments say.
  if (b.slDriverAllocation?.driverId || b.slDriverAllocation?.vendorId) {
    return {
      state: 'DONE', short: 'Allocated', detail: 'Chauffeur allocated for the whole tour',
      done: 1, required: 1,
    }
  }

  const items = b.tourAgenda?.items ?? []
  if (!items.length) {
    // Never a bare "No agenda" — say what it is blocking. The agenda is
    // auto-generated at intake and comes *before* reconfirmation: a booking
    // cannot be reconfirmed without one. So a missing agenda on an
    // unreconfirmed file is the blocker for both reconfirmation and drivers;
    // on a file already past reconfirmation it is an anomaly (agenda removed
    // or never generated) and needs regenerating.
    const reconfirmed = hasReached(b.status, CLIENT_CONFIRMED_FROM)
    return reconfirmed
      ? {
          state: 'PENDING', short: 'No agenda · regenerate',
          detail: 'Reconfirmed but the agenda is missing — regenerate the movement chart so a driver or vendor can be allocated',
          done: 0, required: 0,
        }
      : {
          state: 'PENDING', short: 'No agenda · blocks reconfirm',
          detail: 'Agenda was not auto-generated — generate it first; until it exists the booking cannot be reconfirmed and no driver or vendor can be allocated',
          done: 0, required: 0,
        }
  }

  const serviced = items.filter(needsDriver)
  if (!serviced.length) {
    // Every movement excused. Say which way when it was hotel-only, so the row
    // reads the same as the Driver Allocation board rather than a bare dash.
    const hotelOnly = items.every(resolveIsHotelOnly)
    return {
      state: 'NA',
      short: hotelOnly ? 'Hotel only' : '—',
      detail: hotelOnly
        ? 'Hotel only — no transport on this booking, so no driver is needed'
        : 'No transfers in the agenda — nothing to allocate',
      done: 0, required: 0,
    }
  }

  // Ops rule: one driver or vendor on the movement chart means the tour's
  // allocation is complete. The desk allocates the tour, not each row — a
  // vendor booked for the trip carries every movement whether or not each row
  // was ticked — so a single allocation is DONE, and only a chart with nobody
  // on it at all is still PENDING. `done`/`required` keep the row-level
  // coverage so the mail can still show how many rows carry a name.
  const allocated = serviced.filter(isAllocated).length
  return {
    state: allocated > 0 ? 'DONE' : 'PENDING',
    short: allocated > 0 ? 'Allocated' : 'None',
    detail: allocated > 0
      ? `Driver/vendor allocated on the movement chart (${allocated} of ${serviced.length} movement${serviced.length === 1 ? '' : 's'} named)`
      : `No driver or vendor on any of the ${serviced.length} movement${serviced.length === 1 ? '' : 's'} yet`,
    done: allocated,
    required: serviced.length,
  }
}

function ticketsCheck(b: ReadinessBooking): ReadinessCheck {
  // No excursions, no entrances — nothing to issue.
  const naTickets = markNa(b, 'tickets')
  if (naTickets) return naTickets

  const active = (b.tickets ?? []).filter(t => t.activated !== false)
  if (!active.length) {
    // Somebody has decided this file sells no tickets, so the rung is finished
    // rather than empty — the same answer the QC panel gives.
    if (isNoTicketsBooking(b)) {
      return {
        state: 'DONE',
        short: NO_TICKETS_DONE.short,
        detail: NO_TICKETS_DONE.detail,
        done: 0, required: 0,
      }
    }
    // Undecided and empty. Same rule the QC panel uses: a booking with no
    // tickets on it has nothing to purchase. Plenty of tours are pure
    // transfers, so flagging every one of them red would drown the bookings
    // that do have unissued tickets.
    return {
      state: hasReached(b.status, 'TICKETS_ISSUED') ? 'DONE' : 'NA',
      short: hasReached(b.status, 'TICKETS_ISSUED') ? 'Issued' : 'None',
      detail: 'No tickets have been added to this booking',
      done: 0, required: 0,
    }
  }

  const issued = active.filter(t => t.status === 'PURCHASED' || t.status === 'PAID').length
  return {
    state: issued === active.length ? 'DONE' : issued > 0 ? 'PARTIAL' : 'PENDING',
    short: `${issued}/${active.length}`,
    detail: issued === active.length
      ? `All ${active.length} ticket(s) purchased`
      : `${active.length - issued} of ${active.length} tickets still in draft`,
    done: issued,
    required: active.length,
  }
}

function qcCheck(b: ReadinessBooking): ReadinessCheck & { stage: QcStage } {
  // QC1 and QC2 audit an operation — drivers, movements, tickets — that a Hotel
  // Only file does not have. A booking still free to pass QC on its own is not
  // held to it here, so `stage` reports what actually happened.
  const naQc = markNa(b, 'qc')
  if (naQc) {
    const passed: QcStage = hasReached(b.status, 'QC2_PASS') ? 'QC2'
      : hasReached(b.status, 'QC1_PASS') ? 'QC1' : 'NONE'
    return { stage: passed, ...naQc }
  }

  const stage: QcStage = hasReached(b.status, 'QC2_PASS') ? 'QC2'
    : hasReached(b.status, 'QC1_PASS') ? 'QC1'
      : 'NONE'
  const passedAt = b.qcPassedAt ? new Date(b.qcPassedAt) : null
  const when = passedAt && !isNaN(passedAt.getTime())
    ? ` on ${passedAt.toISOString().slice(0, 10)}`
    : ''

  if (stage === 'NONE') {
    return {
      stage, state: 'PENDING', short: 'Not passed',
      detail: 'Neither QC1 nor QC2 has been signed off',
      done: 0, required: 2,
    }
  }
  return {
    stage,
    state: stage === 'QC2' ? 'DONE' : 'PARTIAL',
    short: stage === 'QC2' ? 'QC2 pass' : 'QC1 pass',
    detail: stage === 'QC2'
      ? `Both QC rounds passed${when}`
      : `QC1 passed${when} — QC2 still outstanding`,
    done: stage === 'QC2' ? 2 : 1,
    required: 2,
  }
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export function computeReadiness(b: ReadinessBooking): BookingReadiness {
  const client = clientCheck(b)
  const driver = driverCheck(b)
  const tickets = ticketsCheck(b)
  const qc = qcCheck(b)

  // Outstanding means "not finished": half-allocated counts, N/A does not.
  const open = (c: ReadinessCheck) => c.state === 'PENDING' || c.state === 'PARTIAL'
  const outstanding = [
    open(client) ? 'client confirmation' : null,
    open(driver) ? 'driver allocation' : null,
    open(tickets) ? 'tickets' : null,
    open(qc) ? 'QC' : null,
  ].filter((x): x is string => x !== null)

  const blocking = outstanding.filter(o => o !== 'QC')

  return {
    client, driver, tickets, qc,
    hotelOnly: isHotelOnlyBooking(b),
    flightOnly: isFlightOnlyBooking(b),
    ready: blocking.length === 0,
    outstanding,
    blocking,
  }
}
