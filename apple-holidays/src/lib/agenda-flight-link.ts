/**
 * Links a movement-chart row to the booking's flights.
 *
 * The connection is *derived on every read*, never stored: an amendment
 * rewrites a booking's flight rows wholesale, and an agenda that had cached a
 * flight id would keep quoting a sector that no longer exists. Nothing here
 * writes, and no column was added — the same reason the reservation Request
 * Inbox materialises on read rather than being backfilled.
 *
 * Why it exists: the desk was typing "Hotel pickup at 11:35 (3 hrs before
 * 14:35 departure)" by hand into every airport row, and the two numbers drifted
 * apart the moment an airline moved a flight. The flight table already holds
 * the truth, so the movement chart, the PDF and the Word file now read it from
 * there instead.
 */

import { parse12h, to12h } from './clock-time'
import { airport, airportByName } from './ops-geo'
import {
  DEFAULT_FLIGHT_PICKUP_RULES, durationLabel, durationWords, findAirportOverride, shiftClock,
  type FlightPickupRules,
} from './flight-pickup-rules'

export interface LinkableFlight {
  id?: string
  flightNo: string
  airline?: string | null
  date: string | Date
  fromApt: string
  depTime?: string | null
  toApt: string
  arrTime?: string | null
}

export interface LinkableAgendaItem {
  date: string | Date
  fromPoint?: string | null
  toPoint?: string | null
  location?: string | null
  details?: string | null
  serviceType?: string | null
  /** Tells apart two flights from the same airport on one day. */
  meetingTime?: string | null
  timeFrom?: string | null
}

/** How the movement relates to the flight it was matched with. */
export type FlightRole =
  /** The row drops the guests at the departure airport for this flight. */
  | 'departure'
  /** The row collects them from the arrival airport after this flight. */
  | 'arrival'
  /** The row *is* the sector — a FLIGHT service type or an airport-to-airport hop. */
  | 'sector'

export interface FlightLink {
  flight: LinkableFlight
  role: FlightRole
  /**
   * Recommended meeting time, as a stored "HH:MM". For a departure it is the
   * hotel pickup (departure less the check-in buffer); for an arrival it is
   * when the guests meet the driver (landing plus the immigration / baggage
   * allowance). Null for a sector, when the flight has no time, or when the
   * shift would leave the day (a 01:30 departure), where a same-day time
   * would be a lie.
   */
  suggestedPickup: string | null
  /** Minutes before departure / after landing used for `suggestedPickup`. */
  bufferMinutes: number
  /** `bufferMinutes` for a label — "3 hrs", "2 hrs 30 min", "45 min". */
  bufferLabel: string
  /** The sector crosses a border — drives the check-in and immigration wording. */
  international: boolean
  /**
   * "PQC Airport" when a city / airport exception on Settings → Airport Pickup
   * Timings set `bufferMinutes`; null when the general rule did.
   */
  airportRule: string | null
}

/*
 * The check-in buffer and the arrivals allowance are no longer constants here:
 * they are set on Settings → Airport Pickup Timings (see flight-pickup-rules.ts)
 * and passed in. Whether a sector crosses a border is decided from the
 * gazetteer in ops-geo (see `isInternational`) and picks which rule applies.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}/

/** Reduce a Date or an ISO string to "YYYY-MM-DD" without shifting the zone. */
function dayKey(value: string | Date | null | undefined): string {
  if (!value) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    // Local parts, not toISOString(): a 07:00 +07 date must stay that date.
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  }
  const text = String(value)
  if (DATE_ONLY.test(text)) return text.slice(0, 10)
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? '' : dayKey(parsed)
}

/** Every 3-letter uppercase token in a string — "PQC Airport" → ["PQC"]. */
function codesIn(text: string | null | undefined): string[] {
  return String(text ?? '').toUpperCase().match(/\b[A-Z]{3}\b/g) ?? []
}

/**
 * Does `text` name the airport `apt`? `apt` is normally an IATA code, but the
 * extractor sometimes lands a full name in the column, so both are tried.
 */
function mentionsAirport(text: string | null | undefined, apt: string | null | undefined): boolean {
  const haystack = String(text ?? '').trim()
  const needle = String(apt ?? '').trim()
  if (!haystack || !needle) return false

  const needleCodes = codesIn(needle)
  const haystackCodes = codesIn(haystack)
  if (needleCodes.length > 0 && needleCodes.some(c => haystackCodes.includes(c))) return true

  // Full-name match: "Tan Son Nhat" inside "Tan Son Nhat International Airport".
  const words = needle.replace(/\b(international|airport|apt|terminal)\b/gi, '').trim()
  if (words.length >= 4 && haystack.toLowerCase().includes(words.toLowerCase())) return true
  // The row names the airport the way people type it — "Da Nang Airport",
  // "Noi Bai" — while the flight holds the code "DAD" / "HAN". On a day with
  // two flights (DAD → SGN → BLR) nothing else could tell them apart, and the
  // row showed no flight at all (QA #6, VN40692).
  if (needleCodes.length > 0) {
    const named = airportByName(haystack)?.iata
    if (named && needleCodes.includes(named)) return true
  }
  return false
}

/**
 * Several flights fit one airport row — same day, same airport. A single
 * candidate is returned as is. Otherwise the row's own time picks: a drop-off
 * belongs to the first flight leaving after it, a pickup to the last flight
 * landed by it. No time, or no flight on the right side of it, is still
 * ambiguous and gives null — a wrong flight in a guest's PDF is worse than none.
 */
function pickByTime(
  candidates: LinkableFlight[],
  item: LinkableAgendaItem,
  role: 'departure' | 'arrival',
): LinkableFlight | null {
  if (candidates.length === 1) return candidates[0]
  const rowTime = flightClock(item.meetingTime ?? item.timeFrom)
  if (!rowTime || !/^\d{2}:\d{2}$/.test(rowTime)) return null
  const clockOf = (f: LinkableFlight) => {
    const t = flightClock(role === 'departure' ? f.depTime : f.arrTime)
    return t && /^\d{2}:\d{2}$/.test(t) ? t : null
  }
  const timed = candidates
    .map(f => ({ f, t: clockOf(f) }))
    .filter((x): x is { f: LinkableFlight; t: string } => x.t !== null)
  if (role === 'departure') {
    const after = timed.filter(x => x.t > rowTime).sort((a, b) => a.t.localeCompare(b.t))
    return after[0]?.f ?? null
  }
  const before = timed.filter(x => x.t <= rowTime).sort((a, b) => b.t.localeCompare(a.t))
  return before[0]?.f ?? null
}

/** "PQC Airport", "Noi Bai", "Da Nang International Airport", "HAN". */
function isAirportPoint(text: string | null | undefined): boolean {
  const t = String(text ?? '')
  return AIRPORTISH.test(t) || airportByName(t) !== null
}

/** "2026-12-01" → "2026-12-02". */
function nextDayKey(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * The day the flight lands. Flight rows carry the DEPARTURE date, so an
 * overnight sector (BLR 23:35 → HAN 05:50, dated 01 Dec) lands the next day —
 * the day the airport pickup is on. Local clocks at each end, so "arrives
 * earlier than it left" means it crossed midnight.
 */
function arrivalDayKey(flight: LinkableFlight): string {
  const dep = dayKey(flight.date)
  const d = flightClock(flight.depTime)
  const a = flightClock(flight.arrTime)
  if (!dep || !d || !a || !/^\d{2}:\d{2}$/.test(d) || !/^\d{2}:\d{2}$/.test(a)) return dep
  return a < d ? nextDayKey(dep) : dep
}

/**
 * A flight time as the stored "HH:MM". Flight rows come from several sources
 * and their times are not uniform: "11.00", " 11:35", "19:30 hrs" and
 * "1:35 PM" are all on the live table. `shiftClock` reads only a leading
 * "H:MM", so "1:35 PM" came out as a 01:35 flight and "11.00" as no time at
 * all. Anything parse12h cannot read is passed through unchanged.
 */
export function flightClock(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  return parse12h(text) ?? text
}

const AIRPORTISH = /\b(airport|airfield|aerodrome|terminal|apt)\b/i

/** Does this row touch an airport at all? Cheap gate before any matching. */
export function isAirportMovement(item: LinkableAgendaItem): boolean {
  if (item.serviceType === 'FLIGHT') return true
  return isAirportPoint(item.fromPoint) || isAirportPoint(item.toPoint)
}

function isInternational(flight: LinkableFlight): boolean {
  const from = codesIn(flight.fromApt).map(airport).find(Boolean)
  const to = codesIn(flight.toApt).map(airport).find(Boolean)
  // An airport the gazetteer does not know is treated as international: being
  // early for a domestic hop costs an hour, being late for an international
  // one costs the flight.
  if (!from || !to) return true
  return from.country !== to.country
}

/**
 * Find the flight a movement row belongs to.
 *
 * Only flights on the row's own date are considered, and a role is assigned
 * only when the row's own text names the right end of the sector — a drop-off
 * has to mention the departure airport, a pickup the arrival airport. When
 * exactly one flight is left on an airport day and nothing matched by name,
 * that flight is used: an airport row on a single-flight day is not ambiguous.
 * Anything still ambiguous returns null rather than guessing, because a wrong
 * pickup time in a guest's PDF is worse than no pickup time.
 */
export function linkFlight(
  item: LinkableAgendaItem,
  flights: LinkableFlight[],
  rules: FlightPickupRules = DEFAULT_FLIGHT_PICKUP_RULES,
): FlightLink | null {
  if (!flights || flights.length === 0) return null
  if (!isAirportMovement(item)) return null

  const day = dayKey(item.date)
  if (!day) return null
  // Flights leaving on the row's date, and flights LANDING on it — an
  // overnight arrival is dated the day before its pickup (QA #6, VN40692:
  // VN982 BLR 23:35 → HAN 05:50 dated 01 Dec, pickup row 02 Dec).
  const departing = flights.filter(f => dayKey(f.date) === day)
  const landing = flights.filter(f => arrivalDayKey(f) === day)
  const sameDay = Array.from(new Set([...departing, ...landing]))
  if (sameDay.length === 0) return null

  const from = item.fromPoint ?? ''
  const to = item.toPoint ?? ''
  const text = `${from} ${to} ${item.details ?? ''}`

  const build = (flight: LinkableFlight, role: FlightRole): FlightLink => {
    const international = isInternational(flight)
    // City / airport exception first: the flight's own airport column, then the
    // row's airport point ("PQC Airport") for flights typed with a full name.
    const special = role === 'sector' ? null : findAirportOverride(
      rules, role, international,
      role === 'departure'
        ? [flight.fromApt, AIRPORT_POINT.test(to) ? to : null]
        : [flight.toApt, AIRPORT_POINT.test(from) ? from : null],
    )
    const bufferMinutes = special
      ? special.minutes
      : role === 'arrival'
        ? (international ? rules.arrivalIntlMin : rules.arrivalDomesticMin)
        : (international ? rules.departureIntlMin : rules.departureDomesticMin)
    const suggestedPickup = role === 'departure'
      ? shiftClock(flightClock(flight.depTime), -bufferMinutes, rules.roundToMin)
      : role === 'arrival'
        ? shiftClock(flightClock(flight.arrTime), bufferMinutes, rules.roundToMin)
        : null
    return {
      flight,
      role,
      suggestedPickup,
      bufferMinutes,
      bufferLabel: durationLabel(bufferMinutes),
      international,
      airportRule: special?.label ?? null,
    }
  }

  // 1. The row names the flight number outright — nothing beats that.
  const byNumber = sameDay.find(f => {
    const compact = f.flightNo.replace(/\s+/g, '').toUpperCase()
    return compact.length >= 3 && text.replace(/\s+/g, '').toUpperCase().includes(compact)
  })
  if (byNumber) {
    const isSector = item.serviceType === 'FLIGHT'
      || (mentionsAirport(from, byNumber.fromApt) && mentionsAirport(to, byNumber.toApt))
    if (isSector) return build(byNumber, 'sector')
    if (mentionsAirport(to, byNumber.fromApt)) return build(byNumber, 'departure')
    if (mentionsAirport(from, byNumber.toApt)) return build(byNumber, 'arrival')
    return build(byNumber, item.serviceType === 'FLIGHT' ? 'sector' : 'departure')
  }

  // 2. The sector itself: both ends named, or an explicit FLIGHT row.
  const sector = sameDay.find(f => mentionsAirport(from, f.fromApt) && mentionsAirport(to, f.toApt))
  if (sector) return build(sector, 'sector')

  // 3. Drop-off at the departure airport — a flight leaving that day. Two
  //    flights out of the same airport on one day (16864: TR 644 SIN 12:00 and
  //    AI 2108 SIN 19:40) used to both land on the first one, so the 08:00 and
  //    15:40 drop-offs showed the same flight. The row's own time decides.
  const departures = departing.filter(f => mentionsAirport(to, f.fromApt))
  if (departures.length > 0) {
    const departure = pickByTime(departures, item, 'departure')
    return departure ? build(departure, 'departure') : null
  }

  // 4. Pickup from the arrival airport — a flight landing that day first, then
  //    one dated that day (rows typed with the arrival date as the flight date).
  const landingHere = landing.filter(f => mentionsAirport(from, f.toApt))
  const arrivals = landingHere.length > 0
    ? landingHere
    : departing.filter(f => mentionsAirport(from, f.toApt))
  if (arrivals.length > 0) {
    const arrival = pickByTime(arrivals, item, 'arrival')
    return arrival ? build(arrival, 'arrival') : null
  }

  // 5. One flight, one airport row, no ambiguity left to resolve.
  if (sameDay.length === 1) {
    const only = sameDay[0]
    if (item.serviceType === 'FLIGHT') return build(only, 'sector')
    if (isAirportPoint(to) && departing.includes(only)) return build(only, 'departure')
    if (isAirportPoint(from)) return build(only, 'arrival')
  }

  return null
}

/**
 * The flight itself as one line: "✈ VN977 Vietnam Airlines · SGN → DEL ·
 * Dep 3:45 PM · Arr 6:20 PM". Times are 12-hour so a guest reading the PDF
 * cannot misread an evening departure as a morning one.
 */
export function flightLine(flight: LinkableFlight): string {
  const airline = flight.airline?.trim() ? ` ${flight.airline.trim()}` : ''
  const parts = [
    `✈ ${flight.flightNo.trim()}${airline}`,
    `${flight.fromApt} → ${flight.toApt}`,
  ]
  if (flight.depTime) parts.push(`Dep ${to12h(flight.depTime)}`)
  if (flight.arrTime) parts.push(`Arr ${to12h(flight.arrTime)}`)
  return parts.join(' · ')
}

/** Same line without the aeroplane glyph, for PDF fonts that lack it. */
export function flightLinePlain(flight: LinkableFlight): string {
  return flightLine(flight).replace(/^✈\s*/, 'Flight ')
}

/**
 * The airport-transfer sentence that goes into a row's Details.
 *
 * Written as operational instruction rather than a data dump: what the driver
 * does, when, and what the guest needs in hand. Returns `''` for a sector row —
 * the flight line alone says everything there.
 *
 * `chartTime` = the movement's own meeting time. When the desk's time differs
 * from the calculated one, the sentence says the desk's: a guest PDF must not
 * print "Meet 7:05 PM" with "Meeting time 6:50 PM" under it (VN43582).
 */
export function transferDescription(link: FlightLink, chartTime?: string | null): string {
  const { flight, role, suggestedPickup, bufferMinutes, international } = link
  const own = chartTime && to12h(chartTime) !== to12h(suggestedPickup ?? '') ? to12h(chartTime) : ''
  const buffer = durationWords(bufferMinutes)

  if (role === 'departure') {
    const bits: string[] = []
    if (own) {
      bits.push(`Hotel pickup at ${own} for ${flight.flightNo}${flight.depTime ? `, departing ${to12h(flight.depTime)}` : ''}.`)
    } else if (suggestedPickup) {
      bits.push(
        `Hotel pickup at ${to12h(suggestedPickup)} — ${buffer} before the `
        + `${to12h(flight.depTime ?? '')} departure of ${flight.flightNo}.`,
      )
    } else {
      bits.push(`Hotel pickup timed ${buffer} before ${flight.flightNo} departs.`)
    }
    bits.push(
      `Air-conditioned private vehicle to ${flight.fromApt} Airport, departure terminal, `
      + `with luggage assistance at the kerb.`,
    )
    bits.push(international
      ? 'Passports and e-tickets should be ready for check-in.'
      : 'Photo ID and e-tickets should be ready for check-in.')
    return bits.join(' ')
  }

  if (role === 'arrival') {
    const bits: string[] = [
      `Meet on arrival of ${flight.flightNo}`
      + (flight.arrTime ? ` at ${to12h(flight.arrTime)}` : '')
      + ` into ${flight.toApt} Airport.`,
      ...(own ? [`Meeting time ${own}.`] : suggestedPickup && bufferMinutes > 0
        ? [`Meeting time ${to12h(suggestedPickup)}, allowing ${buffer} after landing.`]
        : []),
      'Our representative waits in the arrivals hall with an Apple Holidays name board.',
      international
        ? 'Please allow time for immigration and baggage claim before meeting the driver.'
        : 'Please allow time for baggage claim before meeting the driver.',
    ]
    return bits.join(' ')
  }

  return ''
}

/**
 * The full block a movement row shows for its flight: the flight line, and the
 * transfer instruction under it when the row is a transfer rather than the
 * sector. Empty string when there is nothing to say.
 */
export function flightNote(link: FlightLink | null): string {
  if (!link) return ''
  const transfer = transferDescription(link)
  return [flightLine(link.flight), transfer].filter(Boolean).join('\n')
}

/**
 * Attach a link to every row in one pass — the shape the PDF, the Word file and
 * the print view all want.
 */
export function linkFlights<T extends LinkableAgendaItem>(
  items: T[], flights: LinkableFlight[], rules: FlightPickupRules = DEFAULT_FLIGHT_PICKUP_RULES,
): Map<T, FlightLink> {
  const out = new Map<T, FlightLink>()
  for (const item of items) {
    const link = linkFlight(item, flights, rules)
    if (link) out.set(item, link)
  }
  return out
}

/** An airport by name — not "terminal", which is just as often a bus or ferry one. */
const AIRPORT_POINT = /\b(airport|airfield|aerodrome)\b/i

/**
 * An airport transfer whose pickup time has nothing to come from: no flight on
 * that day matches it, or the matched flight has no usable time. Its meeting
 * time is left blank rather than guessed — the AI otherwise invents one (a
 * no-flight B2C arrival came out as 00:30) and the Sri Lanka 09:00 default is
 * no better. The flight row itself (a sector) keeps its own time.
 */
export function isUntimedAirportTransfer(
  item: LinkableAgendaItem,
  flights: LinkableFlight[],
  rules: FlightPickupRules = DEFAULT_FLIGHT_PICKUP_RULES,
): boolean {
  if (item.serviceType === 'FLIGHT') return false
  if (!AIRPORT_POINT.test(`${item.fromPoint ?? ''} ${item.toPoint ?? ''}`)) return false
  const link = linkFlight(item, flights ?? [], rules)
  if (link?.role === 'sector') return false
  return !link?.suggestedPickup
}

/**
 * Undo of "Add to details": strips the flight's transfer sentences from a
 * movement's details text, plus any other sentence naming the flight number
 * (catches text that was edited after it was added). Everything else the
 * operator typed — notes, timings — is kept as is.
 */
export function removeTransferDescription(details: string, link: FlightLink): string {
  const splitSentences = (s: string) => s.split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean)
  const flightNo = link.flight.flightNo.trim()
  const transfer = new Set(splitSentences(transferDescription(link)))
  return splitSentences(details)
    .filter(s => !transfer.has(s) && !(flightNo && s.includes(flightNo)))
    .join(' ')
}
