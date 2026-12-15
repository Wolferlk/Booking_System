/**
 * MC Report — advanced filtering.
 *
 * The chart is loaded once per date range and every filter here runs over the
 * rows already on the page, so flipping between "arrivals" and "departures"
 * is instant and the CSV / Excel exports (which read the displayed rows) carry
 * exactly what the desk is looking at.
 *
 * The hard part is not the filtering, it is deciding what a row *is*. Only Sri
 * Lanka files carry structured flights; Vietnam and Singapore / Malaysia rows
 * say "Noi Bai Airport → Hanoi Old Quarter" in plain text. So a movement is
 * classed as an arrival or departure from the strongest signal it has:
 *
 *   1. a flight on the row's own date (ARR / DEP from `flightDirection`)
 *   2. an airport in the route — from an airport is a pickup, to one a drop
 *   3. an airport named in the details on the file's arrival / departure day
 *
 * and the row keeps which signal decided it, so the chart can say "by flight"
 * versus "by route" instead of asking anybody to trust a guess.
 */

import type { McFlight } from '@/lib/mc-report-fields'
import { bookingSourceOf, type BookingSource } from '@/lib/booking-source'
import { isReconfirmed, type ReconfirmMarkState } from '@/lib/reconfirmation/desk-done-shared'

// ─── Row shape this module reads ─────────────────────────────────────────────

/** The slice of an MC row the filters need — the page's row type satisfies it. */
/**
 * TE agenda confirmation for the row's booking, set by the API: `na` when the
 * file needs none (Draft, cancelled / cancelling, Hotel or Flight Only) —
 * needsAgendaConfirm in agenda-confirmation/shared.ts, the rule the daily
 * report, the Agenda Confirmation desk and the Ops Board count by.
 */
export type McAgendaConfirm = 'confirmed' | 'pending' | 'na'
/** Guest reconfirmation mark — see `lib/reconfirmation/desk-done-shared.ts`. */
export type McReconfirm = ReconfirmMarkState

export interface McFilterRow {
  id:          string
  date:        string
  vnCode:      string
  location:    string
  paxAdults:   number
  paxChildren: number
  fromPoint:   string | null
  toPoint:     string | null
  details:     string | null
  meetingTime: string | null
  isLeisure:   boolean
  isHotelOnly: boolean
  /** No Driver Needed rows also carry isHotelOnly — see driver-requirement.ts. */
  noDriverNeeded?: boolean
  isHotelOnlyBooking: boolean
  driverId:    string | null
  driverName:  string | null
  vendor:      string | null
  vendorId:    string | null
  vendorName:  string | null
  tourVendorId:   string | null
  tourVendorName: string | null
  agent:       string | null
  bookingStatus: string
  /** "test" in the lead guest or a booking note — same rule as the Ops Board. */
  testFile?:     boolean
  agendaConfirm?: McAgendaConfirm
  /** Guest reconfirmation: AI call / WhatsApp-email final agenda / staff, pending or n/a. */
  reconfirm?:    McReconfirm
  /** "💬 WhatsApp", "🤖 AI call"… for the badge. */
  reconfirmHow?: string | null
  flights?:      McFlight[]
  arrivalDate?:  string | null
  departureDate?: string | null
  /**
   * Set by the API (`markTourEdges`) on the one row that stands for the tour
   * starting / ending when no row on that day reads as an airport run - a file
   * whose first day is "Hanoi -> Ha Long cruise" still starts that day, and the
   * Ops Board and All Bookings count it as an arrival.
   */
  tourStartFallback?: boolean
  tourEndFallback?:   boolean
  mealPrefs?:    unknown[]
  bookingRequests?: unknown[]
  mcDetails?:    { specialRequest?: unknown } | null
}

// ─── Airports ────────────────────────────────────────────────────────────────

/**
 * Airports the four desks fly through, keyed by IATA code. A name, a city
 * nickname or the code itself all resolve to the same chip, so "BIA",
 * "Katunayake" and "Colombo (CMB)" are counted as one airport.
 */
const AIRPORTS: { code: string; name: string; codes: RegExp; names?: RegExp }[] = [
  { code: 'CMB', name: 'Colombo',       codes: /\b(CMB|BIA)\b/,  names: /bandaranaike|katunayake/i },
  { code: 'HRI', name: 'Mattala',       codes: /\bHRI\b/,        names: /mattala/i },
  { code: 'SGN', name: 'Ho Chi Minh',   codes: /\bSGN\b/,        names: /tan\s*son\s*nhat/i },
  { code: 'HAN', name: 'Hanoi',         codes: /\bHAN\b/,        names: /noi\s*bai/i },
  { code: 'DAD', name: 'Da Nang',       codes: /\bDAD\b/,        names: /da\s*nang\s+(int'?l\s+|international\s+)?airport/i },
  { code: 'CXR', name: 'Cam Ranh',      codes: /\bCXR\b/,        names: /cam\s*ranh/i },
  { code: 'PQC', name: 'Phu Quoc',      codes: /\bPQC\b/,        names: /phu\s*quoc\s+(int'?l\s+|international\s+)?airport/i },
  { code: 'HUI', name: 'Hue',           codes: /\bHUI\b/,        names: /phu\s*bai/i },
  { code: 'SIN', name: 'Singapore',     codes: /\bSIN\b/,        names: /changi/i },
  { code: 'KUL', name: 'Kuala Lumpur',  codes: /\b(KUL|KLIA2?)\b/i },
  { code: 'PEN', name: 'Penang',        codes: /\bPEN\b/,        names: /penang\s+(int'?l\s+|international\s+)?airport/i },
  { code: 'BKI', name: 'Kota Kinabalu', codes: /\bBKI\b/,        names: /kota\s*kinabalu\s+(int'?l\s+|international\s+)?airport/i },
  { code: 'LGK', name: 'Langkawi',      codes: /\bLGK\b/,        names: /langkawi\s+(int'?l\s+|international\s+)?airport/i },
]

/**
 * Codes are matched in capitals only — "HAN" is Hanoi's airport, but "Han
 * Market" is a Da Nang sightseeing stop. Names are matched in any case.
 */
function matchAirport(text: string) {
  return AIRPORTS.find(a => a.codes.test(text) || !!a.names?.test(text))
}

/** Anything that reads as an airport, named or not. */
const AIRPORT_WORD = /\b(airport|air\s*port|terminal\s*\d|int'?l\s+arrivals?)\b/i

function mentionsAirport(text: string | null | undefined): boolean {
  if (!text) return false
  return AIRPORT_WORD.test(text) || !!matchAirport(text)
}

/** "CMB" for anything that names Colombo's airport; `null` when none is known. */
export function airportCode(text: string | null | undefined): string | null {
  if (!text) return null
  return matchAirport(text)?.code ?? null
}

export function airportName(code: string): string {
  return AIRPORTS.find(a => a.code === code)?.name ?? code
}

// ─── Classification ──────────────────────────────────────────────────────────

export type FlowSource = 'flight' | 'route' | 'day' | 'tour'

export interface MovementFlow {
  arrival:   boolean
  departure: boolean
  /** Which signal decided it — shown on the row so nobody has to trust a guess. */
  source:    FlowSource | null
  /** The flight on this row's date that decided it, when there is one. */
  flight:    McFlight | null
  /** IATA code of the airport involved, when it could be resolved. */
  airport:   string | null
  /** "HH:MM" the movement works to: flight time first, then the meeting time. */
  time:      string | null
}

const flowCache = new WeakMap<object, MovementFlow>()

/** What kind of movement this row is. Cached per row object. */
export function movementFlow(row: McFilterRow): MovementFlow {
  const hit = flowCache.get(row)
  if (hit) return hit
  const flow = withTourEdges(row, classify(row))
  flowCache.set(row, flow)
  return flow
}

/** A tour-start / tour-end stand-in row counts as the arrival / departure too. */
function withTourEdges(row: McFilterRow, flow: MovementFlow): MovementFlow {
  const arrival   = flow.arrival   || !!row.tourStartFallback
  const departure = flow.departure || !!row.tourEndFallback
  if (arrival === flow.arrival && departure === flow.departure) return flow
  return { ...flow, arrival, departure, source: flow.source ?? 'tour' }
}

/**
 * Marks, per booking, the row that stands for its tour start (and end) when no
 * row on that day classifies as an airport run. Without it a tour starting with
 * no airport pickup on its agenda was missing from Arrivals, and the MC Report
 * disagreed with the Ops Board and All Bookings about how many tours start that
 * day. Picks the earliest row of the first day / the latest of the last day.
 * Run on the server over every row of the window - the client only sees rows
 * left after its own filters.
 */
export function markTourEdges<R extends McFilterRow>(rows: R[]): R[] {
  const starts = new Map<string, R[]>()
  const ends   = new Map<string, R[]>()
  for (const r of rows) {
    if (isTourStart(r)) starts.set(r.vnCode, [...(starts.get(r.vnCode) ?? []), r])
    if (isTourEnd(r))   ends.set(r.vnCode, [...(ends.get(r.vnCode) ?? []), r])
  }
  const byTime = (a: R, b: R) => (clock(a.meetingTime) ?? '99:99').localeCompare(clock(b.meetingTime) ?? '99:99')
  const startIds = new Set<string>()
  const endIds   = new Set<string>()
  starts.forEach(rs => {
    if (!rs.some(r => classify(r).arrival)) startIds.add([...rs].sort(byTime)[0].id)
  })
  ends.forEach(rs => {
    if (!rs.some(r => classify(r).departure)) endIds.add([...rs].sort(byTime)[rs.length - 1].id)
  })
  if (startIds.size === 0 && endIds.size === 0) return rows
  return rows.map(r => (startIds.has(r.id) || endIds.has(r.id)
    ? { ...r, tourStartFallback: startIds.has(r.id), tourEndFallback: endIds.has(r.id) }
    : r))
}

// --- Tours with no chart row ------------------------------------------------

/**
 * A booking starting (or ending) in the window with no agenda row on that day -
 * usually no agenda at all yet. It has nothing to chart, but it is still a tour
 * starting, so the Arrivals / Departures tour counts include it; otherwise the
 * MC Report said 16 where the Ops Board said 31.
 */
export interface UnchartedTour {
  vnCode:        string
  isNumber:      string | null
  leadGuest:     string | null
  agent:         string | null
  arrivalDate:   string
  departureDate: string
  paxAdults:     number
  paxChildren:   number
  bookingStatus: string
  testFile:      boolean
  /** Starts in the window with no row on its arrival date. */
  starts:        boolean
  /** Ends in the window with no row on its departure date. */
  ends:          boolean
  /** Whether the booking has any agenda at all - "no agenda yet" vs "nothing on that day". */
  hasAgenda:     boolean
  agendaConfirm?: McAgendaConfirm
  reconfirm?:    McReconfirm
  reconfirmHow?: string | null
}

function classify(row: McFilterRow): MovementFlow {
  const none: MovementFlow = {
    arrival: false, departure: false, source: null, flight: null, airport: null,
    time: clock(row.meetingTime),
  }
  // A Hotel Only stay is a night in a room, not a movement — never a pickup.
  if (row.isHotelOnlyBooking) return none

  // "Arrival" means the tour starting: only the file's first day can be one.
  // A mid-tour landing (Hanoi → Phu Quoc on day 4) is an in-tour airport run,
  // not an arrival — the desk counts arrivals as guests starting their trip.
  const tourStart = isTourStart(row)
  // And "Departure" means the tour ending: only the file's last day. A mid-tour
  // flight out (Hanoi → Phu Quoc on day 4) is an in-tour airport run.
  const tourEnd = isTourEnd(row)

  const todays = (row.flights ?? []).filter(f => f.date === row.date)
  const arrFlight = todays.find(f => f.direction === 'ARR') ?? null
  const depFlight = todays.find(f => f.direction === 'DEP') ?? null

  if (arrFlight || depFlight) {
    const f = arrFlight ?? depFlight!
    return {
      arrival:   !!arrFlight && tourStart,
      departure: !!depFlight && tourEnd,
      source:    'flight',
      flight:    f,
      airport:   arrFlight ? airportCode(arrFlight.toApt) ?? arrFlight.toApt.toUpperCase()
                           : airportCode(depFlight!.fromApt) ?? depFlight!.fromApt.toUpperCase(),
      time:      clock(arrFlight ? arrFlight.arrTime : depFlight!.depTime) ?? clock(row.meetingTime),
    }
  }

  const fromApt = mentionsAirport(row.fromPoint)
  const toApt   = mentionsAirport(row.toPoint)
  if (fromApt || toApt) {
    return {
      arrival:   fromApt && tourStart,
      departure: toApt && tourEnd,
      source:    'route',
      flight:    null,
      airport:   airportCode(fromApt ? row.fromPoint : row.toPoint),
      time:      clock(row.meetingTime),
    }
  }

  // Last resort: the details mention the airport on the file's first / last day.
  // A first-day sightseeing row that says nothing about the airport stays put.
  if (mentionsAirport(row.details)) {
    const arrival   = tourStart
    const departure = tourEnd
    if (arrival || departure) {
      return {
        arrival, departure, source: 'day', flight: null,
        airport: airportCode(row.details),
        time:    clock(row.meetingTime),
      }
    }
  }

  return none
}

/** The row falls on the booking's arrival date — the first day of the tour. */
export function isTourStart(row: Pick<McFilterRow, 'date' | 'arrivalDate'>): boolean {
  return !!row.arrivalDate && row.date.slice(0, 10) === row.arrivalDate.slice(0, 10)
}

/** The row falls on the booking's departure date — the last day of the tour. */
export function isTourEnd(row: Pick<McFilterRow, 'date' | 'departureDate'>): boolean {
  return !!row.departureDate && row.date.slice(0, 10) === row.departureDate.slice(0, 10)
}

/** "05:40" from anything that starts with a clock time, else null. */
function clock(raw: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(raw ?? '').trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${m[1].padStart(2, '0')}:${m[2]}`
}

// ─── Facets ──────────────────────────────────────────────────────────────────

export type FlowFilter = 'all' | 'arrivals' | 'departures' | 'airport' | 'touring'

export const FLOW_OPTIONS: { key: FlowFilter; label: string; hint: string }[] = [
  { key: 'all',        label: 'All movements', hint: 'Everything in the date range' },
  { key: 'arrivals',   label: 'Arrivals (Tour Start)', hint: 'Every tour starting — the airport pickup on the first day (or its first movement when there is none); tours with no agenda yet are counted and listed too' },
  { key: 'departures', label: 'Departures (Tour Ending)', hint: 'Every tour ending — the airport drop on the last day (or its last movement when there is none); tours with no agenda yet are counted and listed too' },
  { key: 'airport',    label: 'Any airport',   hint: 'Tour-start arrivals and tour-end departures together' },
  { key: 'touring',    label: 'In-tour',       hint: 'Everything that is not a tour-start or tour-end airport run — mid-tour flights included' },
]

export type TimeBucket = 'early' | 'morning' | 'afternoon' | 'night' | 'none'

export const TIME_BUCKETS: { key: TimeBucket; label: string; range: string }[] = [
  { key: 'early',     label: 'Early hours', range: '00:00–05:59' },
  { key: 'morning',   label: 'Morning',     range: '06:00–11:59' },
  { key: 'afternoon', label: 'Afternoon',   range: '12:00–17:59' },
  { key: 'night',     label: 'Evening',     range: '18:00–23:59' },
  { key: 'none',      label: 'No time',     range: 'Nothing set yet' },
]

export function timeBucket(row: McFilterRow): TimeBucket {
  const t = movementFlow(row).time
  if (!t) return 'none'
  const h = Number(t.slice(0, 2))
  return h < 6 ? 'early' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'night'
}

export type DriverState = 'needs' | 'assigned' | 'na'

export const DRIVER_STATES: { key: DriverState; label: string }[] = [
  { key: 'needs',    label: 'Needs allocation' },
  { key: 'assigned', label: 'Allocated' },
  { key: 'na',       label: 'No driver needed' },
]

/** A tour vendor counts as an allocation, the same as on the Ops Board. */
export function driverState(row: McFilterRow): DriverState {
  if (row.isHotelOnlyBooking || row.isHotelOnly || row.isLeisure) return 'na'
  const allocated = row.driverId || row.driverName || row.vendorId || row.vendorName
    || row.tourVendorId || row.tourVendorName
  return allocated ? 'assigned' : 'needs'
}

export type TripStage = 'first' | 'mid' | 'last'

export const TRIP_STAGES: { key: TripStage; label: string }[] = [
  { key: 'first', label: 'First day' },
  { key: 'mid',   label: 'Mid-tour' },
  { key: 'last',  label: 'Last day' },
]

/** A one-day file is both its first and its last day. */
export function tripStages(row: McFilterRow): TripStage[] {
  const out: TripStage[] = []
  if (row.arrivalDate && row.date === row.arrivalDate) out.push('first')
  if (row.departureDate && row.date === row.departureDate) out.push('last')
  return out.length ? out : ['mid']
}

export type FlagKey = 'children' | 'mealPref' | 'specialReq' | 'hotelOnly' | 'leisure' | 'noDriver' | 'bigGroup'

export const FLAGS: { key: FlagKey; label: string }[] = [
  { key: 'children',   label: 'Children on board' },
  { key: 'bigGroup',   label: 'Group 6+ pax' },
  { key: 'mealPref',   label: 'Meal preference' },
  { key: 'specialReq', label: 'Special request' },
  { key: 'leisure',    label: 'Leisure day' },
  { key: 'noDriver',   label: 'No driver needed' },
  { key: 'hotelOnly',  label: 'Hotel only' },
]

function hasFlag(row: McFilterRow, flag: FlagKey): boolean {
  switch (flag) {
    case 'children':   return row.paxChildren > 0
    case 'bigGroup':   return row.paxAdults + row.paxChildren >= 6
    case 'mealPref':   return !!row.mealPrefs?.length
    case 'specialReq': return !!row.bookingRequests?.length || !!row.mcDetails?.specialRequest
    case 'leisure':    return row.isLeisure
    case 'noDriver':   return row.noDriverNeeded === true
    case 'hotelOnly':  return (row.isHotelOnly && !row.noDriverNeeded) || row.isHotelOnlyBooking
  }
}

/**
 * Sales channel — B2C is an Aahaas storefront order, B2B everything an agent
 * sent (email / OneDrive / AppleSystem). Same rule as All Bookings: read from
 * `agent`, see booking-source.ts.
 */
export const SOURCES: { key: BookingSource; label: string; hint: string }[] = [
  { key: 'B2B', label: 'B2B', hint: 'Agent bookings — email, OneDrive, AppleSystem' },
  { key: 'B2C', label: 'B2C', hint: 'Aahaas storefront orders' },
]

export function rowSource(row: Pick<McFilterRow, 'agent'>): BookingSource {
  return bookingSourceOf(row.agent)
}

export type CancelMode = 'show' | 'hide' | 'only'

function isCancelled(row: McFilterRow): boolean {
  return row.bookingStatus === 'CANCELLED' || row.bookingStatus === 'PENDING_CANCELLATION'
}

/** Name in the Driver / Vendor column — the one people search the chart by. */
export function allocatedName(row: McFilterRow): string | null {
  return row.driverName || row.vendor || row.tourVendorName || null
}

// ─── Filter state ────────────────────────────────────────────────────────────

export interface AdvancedFilters {
  flow:      FlowFilter
  times:     TimeBucket[]
  driver:    DriverState[]
  stages:    TripStage[]
  airports:  string[]
  agents:    string[]
  locations: string[]
  drivers:   string[]
  flags:     FlagKey[]
  /** B2B / B2C — empty means both. */
  sources:   BookingSource[]
  cancelled: CancelMode
  /** Test files — hidden unless asked for, like cancellations. */
  tests:     CancelMode
}

export const EMPTY_FILTERS: AdvancedFilters = {
  flow: 'all', times: [], driver: [], stages: [], airports: [],
  agents: [], locations: [], drivers: [], flags: [], sources: [], cancelled: 'hide', tests: 'hide',
}

/**
 * Cancelled and test files are hidden by default — the chart is the list of work
 * to run. Showing them is what counts as a filter, not hiding them.
 */
export const DEFAULT_HIDDEN: CancelMode = 'hide'

export type FilterField = keyof AdvancedFilters

/** How many separate filters are switched on — the badge on the panel toggle. */
export function activeFilterCount(f: AdvancedFilters): number {
  return (f.flow !== 'all' ? 1 : 0)
    + (f.cancelled !== DEFAULT_HIDDEN ? 1 : 0) + (f.tests !== DEFAULT_HIDDEN ? 1 : 0)
    + [f.times, f.driver, f.stages, f.airports, f.agents, f.locations, f.drivers, f.flags, f.sources ?? []]
      .filter(a => a.length > 0).length
}

/** Unset values pass; within a facet any selected value matches; facets AND together. */
function passes(row: McFilterRow, f: AdvancedFilters, skip?: FilterField): boolean {
  if (skip !== 'flow' && f.flow !== 'all') {
    const m = movementFlow(row)
    const ok = f.flow === 'arrivals'   ? m.arrival
             : f.flow === 'departures' ? m.departure
             : f.flow === 'airport'    ? m.arrival || m.departure
             : !m.arrival && !m.departure
    if (!ok) return false
  }
  if (skip !== 'times'    && f.times.length    && !f.times.includes(timeBucket(row))) return false
  if (skip !== 'driver'   && f.driver.length   && !f.driver.includes(driverState(row))) return false
  if (skip !== 'stages'   && f.stages.length   && !tripStages(row).some(s => f.stages.includes(s))) return false
  if (skip !== 'airports' && f.airports.length) {
    const a = movementFlow(row).airport
    if (!a || !f.airports.includes(a)) return false
  }
  if (skip !== 'sources'   && f.sources?.length  && !f.sources.includes(rowSource(row))) return false
  if (skip !== 'agents'    && f.agents.length    && !f.agents.includes(row.agent ?? '')) return false
  if (skip !== 'locations' && f.locations.length && !f.locations.includes(row.location)) return false
  if (skip !== 'drivers'   && f.drivers.length) {
    const n = allocatedName(row)
    if (!f.drivers.includes(n ?? '')) return false
  }
  // Flags narrow: "children" + "meal preference" means rows with both.
  if (skip !== 'flags' && f.flags.length && !f.flags.every(fl => hasFlag(row, fl))) return false
  if (skip !== 'cancelled' && f.cancelled !== 'show') {
    if (f.cancelled === 'hide' &&  isCancelled(row)) return false
    if (f.cancelled === 'only' && !isCancelled(row)) return false
  }
  if (skip !== 'tests' && f.tests !== 'show') {
    if (f.tests === 'hide' &&  row.testFile) return false
    if (f.tests === 'only' && !row.testFile) return false
  }
  return true
}

export function applyAdvancedFilters<R extends McFilterRow>(rows: R[], f: AdvancedFilters, skip?: FilterField): R[] {
  // Nothing switched on still hides cancelled and test files, so only skip the
  // pass when both are shown too.
  if (!skip && activeFilterCount(f) === 0 && f.cancelled === 'show' && f.tests === 'show') return rows
  return rows.filter(r => passes(r, f, skip))
}

// ─── Facet counts ────────────────────────────────────────────────────────────

/**
 * How many rows each option would leave, given every *other* filter. That is
 * what makes a chip worth clicking: "Evening 3" means three rows, now, with
 * the arrivals filter already on — not three in the whole range.
 */
export interface FacetCounts {
  flow:      Record<FlowFilter, number>
  times:     Record<TimeBucket, number>
  driver:    Record<DriverState, number>
  stages:    Record<TripStage, number>
  airports:  [string, number][]
  agents:    [string, number][]
  locations: [string, number][]
  drivers:   [string, number][]
  flags:     Record<FlagKey, number>
  sources:   Record<BookingSource, number>
  cancelled: number
  tests:     number
  /** Pax on the arrivals / departures currently passing every other filter. */
  arrivalPax:   number
  departurePax: number
  /** Distinct tours (booking refs) behind each flow card's movements. */
  tours:        Record<FlowFilter, number>
  /** Tours counted on Arrivals / Departures that have no row on that day. */
  uncharted:    { arrivals: UnchartedTour[]; departures: UnchartedTour[] }
  /**
   * TE agenda confirmation over the Arrivals (Tour Start) tours that need one —
   * the same files, for the same dates, as the Agenda Confirmation desk and the
   * daily report's "Agenda confirms" tile.
   */
  agenda:       { total: number; confirmed: number; pending: number }
  /**
   * Guest reconfirmation over the same Arrivals (Tour Start) tours, split by how
   * it happened — the AI call, or the final agenda by WhatsApp / email when the
   * calls could not work (Reconfirmation desk), or a staff / agent mark.
   */
  reconfirm:    { total: number; done: number; call: number; message: number; manual: number; pending: number }
}

/** Row-level facets an uncharted tour cannot be judged on - any of them on hides it. */
function rowFacetActive(f: AdvancedFilters): boolean {
  return f.times.length + f.driver.length + f.stages.length + f.airports.length
    + f.locations.length + f.drivers.length + f.flags.length > 0
}

/** The booking-level filters, applied to a tour that has no chart row. */
function unchartedPasses(t: UnchartedTour, f: AdvancedFilters): boolean {
  if (rowFacetActive(f)) return false
  const cancelled = t.bookingStatus === 'CANCELLED' || t.bookingStatus === 'PENDING_CANCELLATION'
  if (f.cancelled === 'hide' && cancelled) return false
  if (f.cancelled === 'only' && !cancelled) return false
  if (f.tests === 'hide' && t.testFile) return false
  if (f.tests === 'only' && !t.testFile) return false
  if (f.sources?.length && !f.sources.includes(bookingSourceOf(t.agent))) return false
  if (f.agents.length && !f.agents.includes(t.agent ?? '')) return false
  return true
}

function tally<K extends string>(keys: readonly K[], rows: McFilterRow[], get: (r: McFilterRow) => K | K[]): Record<K, number> {
  const out = Object.fromEntries(keys.map(k => [k, 0])) as Record<K, number>
  for (const r of rows) {
    const v = get(r)
    for (const k of Array.isArray(v) ? v : [v]) out[k] = (out[k] ?? 0) + 1
  }
  return out
}

function ranked(rows: McFilterRow[], get: (r: McFilterRow) => string | null): [string, number][] {
  const m = new Map<string, number>()
  for (const r of rows) {
    const v = get(r)
    if (v) m.set(v, (m.get(v) ?? 0) + 1)
  }
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export function facetCounts(rows: McFilterRow[], f: AdvancedFilters, uncharted: UnchartedTour[] = []): FacetCounts {
  const without = (field: FilterField) => applyAdvancedFilters(rows, f, field)

  const flowRows = without('flow')
  const flow: Record<FlowFilter, number> = { all: flowRows.length, arrivals: 0, departures: 0, airport: 0, touring: 0 }
  // Pax per tour, not per movement: two airport rows on one file are still one
  // party landing - and the Ops Board counts pax by booking.
  const arrivalPaxBy = new Map<string, number>(), departurePaxBy = new Map<string, number>()
  // One tour can have several movements on a card (two airport runs on the
  // same day, a week of in-tour rows), so tours are counted by booking ref.
  const tourSets: Record<FlowFilter, Set<string>> = {
    all: new Set(), arrivals: new Set(), departures: new Set(), airport: new Set(), touring: new Set(),
  }
  // Agenda confirmation per tour starting in the window (booking ref → mark).
  const agendaBy = new Map<string, McAgendaConfirm>()
  const reconfirmBy = new Map<string, McReconfirm>()
  for (const r of flowRows) {
    const m = movementFlow(r)
    const pax = isCancelled(r) ? 0 : r.paxAdults + r.paxChildren
    tourSets.all.add(r.vnCode)
    if (m.arrival)   { flow.arrivals   += 1; arrivalPaxBy.set(r.vnCode, pax);   tourSets.arrivals.add(r.vnCode); agendaBy.set(r.vnCode, r.agendaConfirm ?? 'na'); reconfirmBy.set(r.vnCode, r.reconfirm ?? 'na') }
    if (m.departure) { flow.departures += 1; departurePaxBy.set(r.vnCode, pax); tourSets.departures.add(r.vnCode) }
    if (m.arrival || m.departure) { flow.airport += 1; tourSets.airport.add(r.vnCode) }
    else { flow.touring += 1; tourSets.touring.add(r.vnCode) }
  }
  const unchartedShown = { arrivals: [] as UnchartedTour[], departures: [] as UnchartedTour[] }
  for (const t of uncharted) {
    if (!unchartedPasses(t, f)) continue
    const cancelled = t.bookingStatus === 'CANCELLED' || t.bookingStatus === 'PENDING_CANCELLATION'
    const pax = cancelled ? 0 : t.paxAdults + t.paxChildren
    if (t.starts && !tourSets.arrivals.has(t.vnCode)) {
      unchartedShown.arrivals.push(t); arrivalPaxBy.set(t.vnCode, pax)
      tourSets.arrivals.add(t.vnCode); tourSets.airport.add(t.vnCode)
      agendaBy.set(t.vnCode, t.agendaConfirm ?? 'na')
      reconfirmBy.set(t.vnCode, t.reconfirm ?? 'na')
    }
    if (t.ends && !tourSets.departures.has(t.vnCode)) {
      unchartedShown.departures.push(t); departurePaxBy.set(t.vnCode, pax)
      tourSets.departures.add(t.vnCode); tourSets.airport.add(t.vnCode)
    }
  }
  const sum = (m: Map<string, number>) => Array.from(m.values()).reduce((a, b) => a + b, 0)
  const arrivalPax = sum(arrivalPaxBy), departurePax = sum(departurePaxBy)

  const tours = Object.fromEntries(
    (Object.keys(tourSets) as FlowFilter[]).map(k => [k, tourSets[k].size]),
  ) as Record<FlowFilter, number>

  const agendaMarks = Array.from(agendaBy.values()).filter(v => v !== 'na')
  const agendaConfirmed = agendaMarks.filter(v => v === 'confirmed').length
  const agenda = { total: agendaMarks.length, confirmed: agendaConfirmed, pending: agendaMarks.length - agendaConfirmed }
  const rcMarks = Array.from(reconfirmBy.values()).filter(v => v !== 'na')
  const rcCount = (s: McReconfirm) => rcMarks.filter(v => v === s).length
  const reconfirm = {
    total: rcMarks.length,
    done: rcMarks.filter(isReconfirmed).length,
    call: rcCount('call'), message: rcCount('message'), manual: rcCount('manual'), pending: rcCount('pending'),
  }

  const flagRows = without('flags')
  return {
    flow,
    times:     tally(TIME_BUCKETS.map(t => t.key), without('times'), timeBucket),
    driver:    tally(DRIVER_STATES.map(d => d.key), without('driver'), driverState),
    stages:    tally(TRIP_STAGES.map(s => s.key), without('stages'), tripStages),
    airports:  ranked(without('airports'),  r => movementFlow(r).airport),
    agents:    ranked(without('agents'),    r => r.agent),
    locations: ranked(without('locations'), r => r.location),
    drivers:   ranked(without('drivers'),   allocatedName),
    flags:     Object.fromEntries(FLAGS.map(fl => [fl.key, flagRows.filter(r => hasFlag(r, fl.key)).length])) as Record<FlagKey, number>,
    sources:   tally(SOURCES.map(s => s.key), without('sources'), rowSource),
    cancelled: without('cancelled').filter(isCancelled).length,
    tests:     without('tests').filter(r => r.testFile).length,
    arrivalPax, departurePax, tours, uncharted: unchartedShown, agenda, reconfirm,
  }
}

// ─── Quick views ─────────────────────────────────────────────────────────────

/** One-click combinations for the questions the desk asks every morning. */
export const QUICK_VIEWS: { key: string; label: string; hint: string; filters: Partial<AdvancedFilters> }[] = [
  { key: 'arr-unalloc', label: 'Arrivals without a driver', hint: 'Guests landing with nobody allocated to meet them',
    filters: { flow: 'arrivals', driver: ['needs'], cancelled: 'hide' } },
  { key: 'dep-unalloc', label: 'Departures without a driver', hint: 'Airport drops nobody is booked for yet',
    filters: { flow: 'departures', driver: ['needs'], cancelled: 'hide' } },
  { key: 'redeye', label: 'Late & early flights', hint: 'Airport runs between 18:00 and 06:00',
    filters: { flow: 'airport', times: ['night', 'early'], cancelled: 'hide' } },
  { key: 'unalloc', label: 'Everything unallocated', hint: 'Every movement that still needs a driver or vendor',
    filters: { driver: ['needs'], cancelled: 'hide' } },
  { key: 'no-time', label: 'Missing a time', hint: 'No flight time and no meeting time — the driver has nothing to work to',
    filters: { times: ['none'], driver: ['needs', 'assigned'], cancelled: 'hide' } },
  { key: 'kids', label: 'Kids on board', hint: 'Child seats and family pacing',
    filters: { flags: ['children'], cancelled: 'hide' } },
  { key: 'leisure', label: 'Leisure days', hint: 'Show only movements marked as leisure days',
    filters: { flags: ['leisure'] } },
  { key: 'no-driver', label: 'No driver needed', hint: 'Show only movements covered by a vendor or otherwise needing no driver',
    filters: { flags: ['noDriver'] } },
]

export function quickViewFilters(key: string): AdvancedFilters | null {
  const v = QUICK_VIEWS.find(q => q.key === key)
  return v ? { ...EMPTY_FILTERS, ...v.filters } : null
}

/** Whether the current filters are exactly a quick view — lights its chip. */
export function matchingQuickView(f: AdvancedFilters): string | null {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return QUICK_VIEWS.find(q => same({ ...EMPTY_FILTERS, ...q.filters }, f))?.key ?? null
}

// ─── URL ─────────────────────────────────────────────────────────────────────

/**
 * Advanced filters live in the address bar, so "arrivals without a driver,
 * this week" is a link the desk can paste into chat — and a reload keeps it.
 */
const LIST_FIELDS = ['times', 'driver', 'stages', 'airports', 'agents', 'locations', 'drivers', 'flags', 'sources'] as const

export function filtersToParams(f: AdvancedFilters, into: URLSearchParams) {
  into.delete('flow'); into.delete('cancelled'); into.delete('tests')
  for (const k of LIST_FIELDS) into.delete(k)
  if (f.flow !== 'all') into.set('flow', f.flow)
  if (f.cancelled !== DEFAULT_HIDDEN) into.set('cancelled', f.cancelled)
  if (f.tests !== DEFAULT_HIDDEN) into.set('tests', f.tests)
  for (const k of LIST_FIELDS) if (f[k].length) into.set(k, (f[k] as string[]).join('|'))
}

export function filtersFromParams(p: URLSearchParams): AdvancedFilters {
  const list = <T extends string>(k: string, allowed?: readonly T[]) =>
    (p.get(k)?.split('|').filter(Boolean) ?? []).filter(v => !allowed || allowed.includes(v as T)) as T[]
  const flow = p.get('flow') as FlowFilter | null
  const cancelled = p.get('cancelled') as CancelMode | null
  const tests = p.get('tests') as CancelMode | null
  return {
    flow:      flow && FLOW_OPTIONS.some(o => o.key === flow) ? flow : 'all',
    cancelled: cancelled === 'show' || cancelled === 'only' ? cancelled : DEFAULT_HIDDEN,
    tests:     tests === 'show' || tests === 'only' ? tests : DEFAULT_HIDDEN,
    times:     list('times',  TIME_BUCKETS.map(t => t.key)),
    driver:    list('driver', DRIVER_STATES.map(d => d.key)),
    stages:    list('stages', TRIP_STAGES.map(s => s.key)),
    flags:     list('flags',  FLAGS.map(fl => fl.key)),
    sources:   list('sources', SOURCES.map(s => s.key)),
    airports:  list('airports'),
    agents:    list('agents'),
    locations: list('locations'),
    drivers:   list('drivers'),
  }
}
