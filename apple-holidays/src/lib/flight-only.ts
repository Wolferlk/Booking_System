/**
 * Flight Only bookings — air tickets, and nothing else.
 *
 * The mirror of Hotel Only (`hotel-only.ts`). Some files are a flight ticket and
 * no more: no hotel, no transfers, no tours, no entrances. Operations still owns
 * the flights (PNR, times, changes), but every other rung of the normal
 * lifecycle is noise — chasing a driver, a movement chart, a hotel
 * reconfirmation or a QC round for a file that has none of them.
 *
 * So a Flight Only booking is an explicit operator decision, recorded on
 * `Booking.flightOnly`, that **waives** a fixed set of modules. This module is
 * the only place that list lives.
 *
 * Not the same thing as the *B2B flight-only* mark (`b2b-flight-only.ts`): that
 * one is detected automatically for agent-portal store orders and only switches
 * the guest automations off. This is the operator's booking-level decision about
 * what ops must clear. Setting it can also switch the guest automations off
 * (the confirm dialog offers it), but that is a separate, optional step.
 *
 * Never on together with Hotel Only — between them they would waive the whole
 * file. The API refuses one while the other is set.
 *
 * Pure and Prisma-free on purpose — server queries, API routes and client
 * components all import it.
 */
import { waives as hotelOnlyWaives, type HotelOnlyModule } from '@/lib/hotel-only'

/** Badge text, kept in one place so no screen invents its own wording. */
export const FLIGHT_ONLY_LABEL = 'Flight Only'
export const FLIGHT_ONLY_SHORT = 'FO'

/** Every module either mark can waive. `accommodation` is Flight Only's own. */
export type OpsModule = HotelOnlyModule | 'accommodation'

/** The parts of the lifecycle a Flight Only booking does not have to clear. */
export type FlightOnlyModule = Exclude<OpsModule, 'flights'>

export interface FlightWaivedModule {
  key: FlightOnlyModule
  label: string
  why: string
  icon: string
}

/**
 * Everything Flight Only switches off, in the order operations meets it. The
 * confirmation dialog renders this list verbatim.
 */
export const FLIGHT_ONLY_WAIVED: FlightWaivedModule[] = [
  { key: 'accommodation',   label: 'Hotels & hotel reconfirmation', icon: '🏨', why: 'No stay is sold — the guest arranges their own accommodation' },
  { key: 'itinerary',       label: 'Itinerary',             icon: '🗺️', why: 'No day-by-day plan — there is no tour' },
  { key: 'agenda',          label: 'Tour agenda',           icon: '📋', why: 'No movement chart is built for this file' },
  { key: 'drivers',         label: 'Drivers & allocation',  icon: '🚗', why: 'No transfers are sold, so nothing to allocate' },
  { key: 'tickets',         label: 'Tickets',               icon: '🎫', why: 'No excursions or entrances to issue' },
  { key: 'clientReconfirm', label: 'Client reconfirmation', icon: '📞', why: 'No pre-tour call — there is no tour to run through' },
  { key: 'qc',              label: 'QC1 / QC2',             icon: '🛡️', why: 'The QC rounds check an operation this file does not have' },
]

const WAIVED_KEYS = new Set<OpsModule>(FLIGHT_ONLY_WAIVED.map(m => m.key))

export interface FlightOnlyCandidate {
  flightOnly?: boolean | null
}

/** Is this booking Flight Only? Explicit only — never guessed from the data. */
export function isFlightOnlyBooking(b: FlightOnlyCandidate | null | undefined): boolean {
  return b?.flightOnly === true
}

/** Does Flight Only waive `module` on this booking? */
export function flightOnlyWaives(
  b: FlightOnlyCandidate | null | undefined,
  module: OpsModule,
): boolean {
  return isFlightOnlyBooking(b) && WAIVED_KEYS.has(module)
}

/**
 * Does either mark (Hotel Only or Flight Only) waive `module`? Screens that hide
 * a section for both ask this, so they never need to know which mark it was.
 */
export function opsWaives(
  b: (FlightOnlyCandidate & { hotelOnly?: boolean | null }) | null | undefined,
  module: OpsModule,
): boolean {
  if (flightOnlyWaives(b, module)) return true
  return module !== 'accommodation' && hotelOnlyWaives(b, module)
}

/** What a waived check reads as on a board or in a report. */
export const FLIGHT_ONLY_NA = {
  short: FLIGHT_ONLY_LABEL,
  detail: 'Flight only booking — air tickets only, so this check does not apply',
} as const

/** Tailwind classes for the badge. Sky: informational, distinct from Hotel Only's amber. */
export const FLIGHT_ONLY_BADGE_CLASS =
  'bg-sky-50 text-sky-800 border-sky-300'

/** The audit note written to `StatusEvent` when the flag is toggled. */
export function flightOnlyAuditNote(on: boolean, reason?: string | null): string {
  const head = on
    ? 'Marked as Flight Only booking — hotels, itinerary, agenda, drivers, tickets, client reconfirmation and QC waived'
    : 'Flight Only removed — the full operational checklist applies again'
  const tail = reason?.trim() ? ` · ${reason.trim()}` : ''
  return `${head}${tail}`
}
