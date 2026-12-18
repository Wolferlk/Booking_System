/**
 * Wording rules for the service type of an AI-generated movement-chart row.
 *
 * Both agenda generators — the interactive one in
 * `api/bookings/[ref]/agenda/generate` and the email pipeline in
 * `lib/incoming-mail-automation.ts` — post-process the model's `serviceType`
 * with these, so they classify the same row the same way.
 *
 * Two mistakes these exist to stop (both reported as "shown as Private Transfer"):
 *  - A leisure day turned into a Private Transfer because its details said
 *    "No transport or guide arranged" — the very sentence our own conditions
 *    template tells the model to write — and "transport" read as a vehicle.
 *  - A shared transfer turned into a Private Transfer because only the literal
 *    word "SIC" counted as shared; "Shared Transfers" did not.
 */

import { airportByName } from './ops-geo'

/** Wording that marks a shared (seat-in-coach) service. */
export const SHARED_SERVICE_RE = /\b(sic|shared|sharing|seat[\s-]?in[\s-]?coach)\b/i

/** Wording that marks a private service. Beats a shared word in the same title. */
export const PRIVATE_SERVICE_RE = /\b(private|pvt)\b/i

/** Wording that means a vehicle and driver are part of the service. */
export const TRANSFER_WORDING_RE = /\b(transfer|transport|pick[\s-]?up|drop[\s-]?off|by (car|coach|bus|van|vehicle)|private basis|round trip|one way)\b/i

/** A title that says the guest has the day / time to themselves. */
export const LEISURE_TITLE_RE = /\b(leisure|free day|free time|at leisure|own arrangement|own basis|at own pace)\b/i

/**
 * Negated service phrases — "No transport or guide arranged", "without
 * transfer", "transport not included". They argue *against* a vehicle, but name
 * the very words `TRANSFER_WORDING_RE` looks for, so they are removed first.
 */
const NEGATED_SERVICE_RES: RegExp[] = [
  /\b(?:no|without)\s+(?:transport(?:ation)?|transfers?|vehicles?|drivers?|guides?|cars?|coach(?:es)?|bus(?:es)?|pick[\s-]?ups?)\b[^.;]*/gi,
  /\b(?:transport(?:ation)?|transfers?)\s+(?:is\s+|are\s+)?not\s+(?:included|arranged|provided)\b/gi,
  // "Own arrangement for the transfer", "transfer on own arrangement", "own
  // transport", "self transfer" — the guest moves themselves (QA #12, VN42330).
  /\bown\s+(?:arrangements?|basis)\s+(?:for|of)\s+(?:the\s+)?(?:transfers?|transport(?:ation)?|vehicles?|pick[\s-]?ups?)\b/gi,
  /\b(?:transfers?|transport(?:ation)?)\s+(?:is\s+|are\s+|will\s+be\s+)?(?:on|by|under|as)\s+(?:the\s+)?(?:(?:guest|client|customer)'?s?\s+)?own\s+(?:arrangements?|basis)\b/gi,
  /\bown\s+transport(?:ation)?\b/gi,
  /\bself[\s-]?transfers?\b/gi,
]

/** Wording that says the guest arranges it themselves — not a service we run. */
export const OWN_ARRANGEMENT_RE =
  /\b(own[\s-]?arrangements?|own basis|own transport(?:ation)?|self[\s-]?transfers?|arranged by (?:the )?(?:guests?|clients?|customers?))\b/i

export function stripNegatedServices(text: unknown): string {
  let s = String(text ?? '')
  for (const re of NEGATED_SERVICE_RES) s = s.replace(re, ' ')
  return s
}

export interface ServiceTypeCandidate {
  fromPoint?: unknown
  toPoint?: unknown
  location?: unknown
  details?: unknown
}

/** The row's own title says leisure / free time / own arrangement. */
export function isLeisureTitle(item: ServiceTypeCandidate): boolean {
  return LEISURE_TITLE_RE.test(String(item.toPoint ?? '')) || LEISURE_TITLE_RE.test(String(item.location ?? ''))
}

/**
 * The row's title says shared / SIC and does not also say private. A title
 * naming both ("Private Transfer + SIC Tour") is left to the model.
 */
export function isSharedTitle(item: ServiceTypeCandidate): boolean {
  const to  = String(item.toPoint ?? '')
  const loc = String(item.location ?? '')
  if (!SHARED_SERVICE_RE.test(to) && !SHARED_SERVICE_RE.test(loc)) return false
  return !PRIVATE_SERVICE_RE.test(to)
}

/** Any shared signal on the row, details included (negations removed). */
export function hasSharedSignal(item: ServiceTypeCandidate): boolean {
  return isSharedTitle(item)
    || SHARED_SERVICE_RE.test(String(item.fromPoint ?? ''))
    || SHARED_SERVICE_RE.test(stripNegatedServices(item.details))
}

/**
 * Something is actually being driven: the wording names a transfer, or there is
 * a pickup and a drop-off. A pickup + drop-off whose title says the day is free
 * ("Hotel" → "Day at leisure") is not a drive — the model fills both fields
 * out of habit.
 */
export function hasVehicleMovement(item: ServiceTypeCandidate): boolean {
  const from = stripNegatedServices(item.fromPoint)
  const to   = stripNegatedServices(item.toPoint)
  const det  = stripNegatedServices(item.details)
  if (TRANSFER_WORDING_RE.test(to) || TRANSFER_WORDING_RE.test(from) || TRANSFER_WORDING_RE.test(det)) return true
  // A pickup and a drop-off on a row that itself says "own arrangement" is the
  // guest's own move, not ours (QA #12, VN42330). A sold transfer on such a row
  // still names itself ("Private Transfer") and was caught just above.
  if (saysOwnArrangement(item)) return false
  return !!from.trim() && !!to.trim() && !isLeisureTitle(item)
}

/** The row's own wording says the guest arranges it themselves. */
export function saysOwnArrangement(item: ServiceTypeCandidate): boolean {
  return [item.fromPoint, item.toPoint, item.location, item.details]
    .some(v => OWN_ARRANGEMENT_RE.test(String(v ?? '')))
}

/** Wording that names a service we sell and run — a tour, a ticket, a cruise. */
const BOOKED_SERVICE_RE =
  /\b(tours?|cruises?|excursions?|tickets?|entrance|sightseeing|guided?|safari|shows?|class(?:es)?|activit(?:y|ies)|visits?)\b/i
const LEISURE_DAY_RE = /\b(day\s+at\s+(?:your\s+)?leisure|free\s+day|day\s+free|leisure\s+day|at\s+leisure)\b/i

export interface ItinerarySource {
  date: unknown
  title?: unknown
  description?: unknown
}

/** A hotel stay, as much of it as the own-arrangement rules read. */
export interface OwnStay {
  checkIn: unknown
  checkOut: unknown
  ownArrangement?: boolean | null
  city?: unknown
}

/** "Da Nang( City Center)" → "da nang". */
const placeKey = (v: unknown) =>
  String(v ?? '').replace(/\([^)]*\)?/g, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * A bare day header: only the place ("Phu Quoc") or the day's route ("Phu Quoc
 * -> Da Nang( City Center)"). AppleSystem writes one for a day on which it sold
 * NOTHING — every sold service is its own line (`expandDay` in as-booking-map) —
 * with a description of the city under it ("a popular base for visiting the Ba
 * Na hills"), so only the title may be judged for service words.
 */
export function isPlaceHeader(title: unknown, cities: string[]): boolean {
  const text = String(title ?? '').trim()
  if (!text || TRANSFER_WORDING_RE.test(text) || BOOKED_SERVICE_RE.test(text)) return false
  if (/\b(hotel|resort|airport|station|pier|port)\b/i.test(text)) return false
  // "Phu Quoc (VinWonders + Grand World)" is an outing, not a heading.
  if (/[+|&]/.test(text)) return false
  const known = new Set(cities.map(placeKey).filter(Boolean))
  const stops = text.split(/\s*(?:->|→|⇒)\s*/).map(placeKey)
  if (stops.length === 1) return known.has(stops[0])
  return stops.every(s => s && s.split(' ').length <= 4) && stops.some(s => known.has(s))
}

/**
 * Dates on which every confirmed itinerary line is own arrangement or leisure
 * and none names a service we run. Nothing is driven by us on those days, so a
 * movement the model invents there ("Hotel → Phu Quoc Airport") is the guest's
 * own (QA #12: VN42330 has one sold transfer, every other day "Own Arrangement",
 * and the chart showed transfers on those days).
 *
 * Two strengths:
 *   'own'     — a line on the day SAYS own arrangement. Every movement that day
 *               is the guest's own, airport runs included.
 *   'leisure' — the lines only say leisure / free day. A TC can sell the
 *               arrival transfer outside the day line ("Day 1: Arrive Hanoi,
 *               rest of the day at leisure"), so airport rows are kept; only
 *               the in-town drives the model invents are dropped.
 *
 * Conservative on purpose: one line on the day that names a transfer, a tour, a
 * ticket or a visit — or no itinerary line at all — and the day is left alone.
 */
export function ownArrangementDates(
  items: ItinerarySource[],
  /** Days inside an own-arrangement hotel stay (see `ownHotelDays`): a leisure
   *  day there is the guest's own end to end — they booked the bed themselves
   *  and we sold nothing that day. */
  ownStayDays: Set<string> = new Set(),
): Map<string, 'own' | 'leisure'> {
  const byDay = new Map<string, { ok: boolean; own: boolean }>()
  for (const it of items) {
    const day = String(it.date ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    const text = `${String(it.title ?? '')} ${String(it.description ?? '')}`
    const own = OWN_ARRANGEMENT_RE.test(text)
    const leisure = LEISURE_TITLE_RE.test(text) || LEISURE_DAY_RE.test(text)
    const stripped = stripNegatedServices(text)
    const booked = TRANSFER_WORDING_RE.test(stripped) || BOOKED_SERVICE_RE.test(stripped)
    const prev = byDay.get(day) ?? { ok: true, own: false }
    byDay.set(day, { ok: prev.ok && (own || leisure) && !booked, own: prev.own || own })
  }
  const out = new Map<string, 'own' | 'leisure'>()
  byDay.forEach((v, day) => { if (v.ok) out.set(day, v.own || ownStayDays.has(day) ? 'own' : 'leisure') })
  return out
}

/**
 * Every date touched by an own-arrangement hotel stay, check-out day included
 * (the guest leaves their own hotel that morning).
 */
export function ownHotelDays(stays: OwnStay[]): Set<string> {
  return stayDays(stays.filter(s => s.ownArrangement))
}

/**
 * Days on which every hotel is the guest's own. The day they move between their
 * own hotel and one we booked is left out: we may be running that move.
 */
function allOwnDays(stays: OwnStay[]): { days: Set<string>; cities: string[] } {
  const ours = stayDays(stays.filter(s => !s.ownArrangement))
  const days = new Set<string>()
  ownHotelDays(stays).forEach(d => { if (!ours.has(d)) days.add(d) })
  return { days, cities: stays.map(s => String(s.city ?? '')).filter(Boolean) }
}

/**
 * Heading-only days inside the guest's own hotels → that day's stops ("phu
 * quoc", "da nang"). VN42330's "Phu Quoc" and "Phu Quoc -> Da Nang( City
 * Center)" days say neither "own" nor "leisure", so `ownArrangementDates`
 * leaves them alone and they were still charted as Private Transfers.
 */
function headingOnlyDays(items: ItinerarySource[], stays: OwnStay[]): Map<string, string[]> {
  const { days, cities } = allOwnDays(stays)
  const out = new Map<string, string[]>()
  const sold = new Set<string>()
  for (const it of items) {
    const day = String(it.date ?? '').slice(0, 10)
    if (!days.has(day)) continue
    // "Phu Quoc" / "Transfer to airport for home bound flight": the day itself
    // names a transfer, so it is not heading-only.
    if (!isPlaceHeader(it.title, cities)
      || TRANSFER_WORDING_RE.test(stripNegatedServices(String(it.description ?? '')))) { sold.add(day); continue }
    out.set(day, [...(out.get(day) ?? []), ...String(it.title).split(/\s*(?:->|→|⇒)\s*/).map(placeKey)])
  }
  sold.forEach(d => out.delete(d))
  return out
}

/** "Hanoi To Phu Quoc Transfers on Private basis in A/C" — AppleSystem prints one
 *  per route change on every quote, sold or not (VN42330 has it too). */
const ROUTE_BOILERPLATE_RE = /^.{2,60}\bto\b.{2,60}\btransfers? on private basis in a\/c\.?$/i
/** A line that IS a transfer: "Da Nang Hotel to Da Nang Airport Transfer". */
const TRANSFER_LINE_RE = /\b(hotel|airport|station|pier|terminal)\b.*\bto\b.*\b(hotel|airport|station|pier|terminal)\b/i
/** A run the file spells out: "Pick up from Noi Bai International Airport",
 *  "Da Nang( City Center) -> Drop Off to Da Nang International Airport". */
const NAMED_AIRPORT_RUN_RE = /\b(pick[\s-]?up|drop[\s-]?off)\b.*\b(airport|airfield|aerodrome|terminal)\b/i
/** A package that brings the guests back another day: "Sapa 2D1N from Hanoi". */
const PACKAGE_RE = /\b(\d+\s*d(?:ays?)?\s*\/?\s*\d+\s*n(?:ights?)?|\d+\s*n(?:ights?)?\s*\/?\s*\d+\s*d(?:ays?)?|overnight|round[\s-]?trip|return|two[\s-]?way|2[\s-]?way|both ways)\b/i

/** The file's sold lines: every itinerary title and every inclusion, boilerplate out. */
export function soldLines(items: ItinerarySource[], inclusions: unknown): string[] {
  const list = Array.isArray(inclusions) ? inclusions : String(inclusions ?? '').split(/\r?\n|<br\s*\/?>|•|●/)
  return [...items.map(i => String(i.title ?? '')), ...list.map(v => String(v ?? ''))]
    .map(s => s.replace(/^[\s\-*•●]+/, '').trim())
    .filter(s => s && !ROUTE_BOILERPLATE_RE.test(s) && (TRANSFER_WORDING_RE.test(s) || BOOKED_SERVICE_RE.test(s)
      || PACKAGE_RE.test(s) || AIRPORT_ROW_RE.test(s)))
}

/**
 * Is this movement sold ANYWHERE in the file? Quotes often put the line on the
 * wrong day ("Hanoi Hotel to Hanoi Airport" on the 8th, flown on the 9th), only
 * in the inclusions, or inside a package ("Sapa 2D1N" covers Sa Pa -> Hanoi).
 * Whenever in doubt the answer is yes: a transfer we sold must never disappear.
 */
function isSoldSomewhere(
  row: { fromPoint?: string | null; toPoint?: string | null }, stops: string[], lines: string[],
  /** An airport transfer is sold on this day, the day before or the day after. */
  airportLineNearby: boolean,
): boolean {
  const from = String(row.fromPoint ?? ''), to = String(row.toPoint ?? '')
  // The row names a tour or a ticket: not a bare hotel / airport / city move.
  if (BOOKED_SERVICE_RE.test(to) || SHARED_SERVICE_RE.test(to)) return true
  // "ho chi minh city" → "ho chi": the files write "Ho Chi Minh Hotel" too.
  const short = (s: string) => s.split(' ').slice(0, 2).join(' ')
  const names = (line: string, place: string) => !!place && ` ${placeKey(line)} `.includes(` ${short(place)}`)
  const arrives = AIRPORT_ROW_RE.test(from), departs = AIRPORT_ROW_RE.test(to)

  // The row carries a sold line's own name ("Hanoi Bus Station to Hanoi Hotel").
  if (TRANSFER_WORDING_RE.test(to) && lines.some(l => placeKey(l).includes(placeKey(to)))) return true

  if (arrives !== departs) {
    if (airportLineNearby) return true
    const city = arrives ? stops[stops.length - 1] : stops[0]
    return lines.some(line => {
      if (!AIRPORT_ROW_RE.test(line)) return false
      // "Airport transfers" with no city in it covers every airport.
      if (!stops.some(s => names(line, s)) && !/\bto\b/i.test(line)) return true
      if (!names(line, city)) return false
      const a = line.search(AIRPORT_ROW_RE), h = line.search(/\b(hotel|resort|city center|centre|pier|cruise)\b/i)
      if (h < 0 || PACKAGE_RE.test(line) || /vice versa/i.test(line)) return true
      return arrives ? a < h : h < a
    })
  }
  const places = Array.from(new Set(stops.map(short)))
  return lines.some(line =>
    (places.length > 1 && places.every(p => names(line, p)))
    || (PACKAGE_RE.test(line) && places.some(p => names(line, p) || placeKey(line).replace(/ /g, '').includes(p.replace(/ /g, '')))))
}

/**
 * The airport runs a file sells, by airport and direction, from lines that spell
 * them out: "Pick up from Cat Bi International Airport", "Drop off to Noi Bai
 * International Airport", and route titles ("Hanoi -> Drop Off To -> Noi Bai
 * International Airport -> Cat Bi International Airport -> Halong Bay").
 * `pickupsListed` / `dropsListed`: the file names that direction airport by
 * airport, so silence about one airport means it was not sold. Whenever a line
 * is unclear it counts both ways, and a line that names an airport run without
 * saying which airport ("Airport transfers") turns the check off.
 */
export function listedAirportRuns(lines: string[]) {
  const pickups = new Set<string>(), drops = new Set<string>()
  let pickupsListed = false, dropsListed = false, unknown = false
  const code = (text: string) => airportByName(text)?.iata ?? null
  // Every airport a line names: "Noi Bai International Airport and Da Nang
  // International Airport drop off to Danang hotel" → HAN, DAD.
  const airportsIn = (text: string): string[] => {
    const out: string[] = []
    const parts = text.split(/\b(?:airport|airfield|aerodrome|terminal)\b/i)
    for (let i = 0; i < parts.length - 1; i++) {
      const c = code(`${parts[i].trim().split(/\s+/).slice(-5).join(' ')} Airport`)
      if (c) out.push(c); else unknown = true
    }
    return out
  }
  const both = (cs: string[]) => cs.forEach(c => { pickups.add(c); drops.add(c) })
  // Inclusions sometimes arrive as one run-on line ("Pick up from Phu Quoc Drop
  // off to Halong Bay … | Private Transfers …").
  // Route titles ("A -> Drop Off To -> B Airport -> …") are read whole below.
  const pieces = lines.flatMap(l => /->|→|⇒/.test(l) ? [l]
    : l.split(/\s*\|\s*|(?=\b(?:pick[\s-]?up\s+from|drop[\s-]?off\s+to)\b)/i))
  for (const raw of pieces) {
    const line = String(raw ?? '').trim()
    if (!line) continue
    const pick = line.match(/^pick[\s-]?up\s+(?:from|at)\s+(.+)$/i)
    const drop = line.match(/^drop[\s-]?off\s+(?:to|at)\s+(.+)$/i)
    const target = (pick ?? drop)?.[1]?.trim()
    if (target) {
      // Only "Pick up from <an airport>" and nothing else is a clean listing.
      // "Pick up from Phu Quoc" may be the airport or the town: stop guessing.
      if (!AIRPORT_ROW_RE.test(target)) { unknown = true; continue }
      const cs = airportsIn(target)
      const clean = cs.length === 1 && /\b(?:airport|airfield|aerodrome|terminal)\b\W*(?:\(?[A-Z]{3}\)?)?\W*$/i.test(target)
      if (!clean) { both(cs); continue }
      if (pick) { pickupsListed = true; pickups.add(cs[0]) } else { dropsListed = true; drops.add(cs[0]) }
      continue
    }
    if (!AIRPORT_ROW_RE.test(line)) continue
    const segs = line.split(/\s*(?:->|→|⇒)\s*/)
    if (segs.length > 1) {
      segs.forEach((seg, i) => {
        if (!AIRPORT_ROW_RE.test(seg)) return
        const cs = airportsIn(seg)
        // The airport right after "Drop Off To" is the drop; any other airport
        // on the route may be a pickup or a drop.
        if (cs.length === 1 && i > 0 && /drop[\s-]?off\s*(?:to)?$/i.test(segs[i - 1])) drops.add(cs[0])
        else both(cs)
      })
      continue
    }
    // Any other line naming an airport sells it, whichever way.
    both(airportsIn(line))
  }
  return { pickups, drops, pickupsListed: pickupsListed && !unknown, dropsListed: dropsListed && !unknown }
}

/**
 * An airport run that the file's "Pick up from …" / "Drop off to …" lines leave
 * out (VN44024, 17 Dec: every run listed except the Noi Bai pickup, and the
 * model still charted "HAN Airport → Hanoi" into the guest's own hotel).
 * False whenever the row's airport cannot be told: a sold run must never go.
 */
function isUnlistedAirportRun(
  row: { fromPoint?: string | null; toPoint?: string | null },
  runs: ReturnType<typeof listedAirportRuns>,
): boolean {
  const from = String(row.fromPoint ?? ''), to = String(row.toPoint ?? '')
  const arrives = AIRPORT_ROW_RE.test(from), departs = AIRPORT_ROW_RE.test(to)
  if (arrives === departs) return false
  const c = airportByName(arrives ? from : to)?.iata
  if (!c) return false
  return arrives ? runs.pickupsListed && !runs.pickups.has(c) : runs.dropsListed && !runs.drops.has(c)
}

function stayDays(stays: OwnStay[]): Set<string> {
  const out = new Set<string>()
  for (const s of stays) {
    const from = new Date(String(s.checkIn instanceof Date ? s.checkIn.toISOString() : s.checkIn))
    const to = new Date(String(s.checkOut instanceof Date ? s.checkOut.toISOString() : s.checkOut))
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) continue
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()))
    const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate())
    for (let i = 0; i < 60 && d.getTime() <= end; i++) {
      out.add(d.toISOString().slice(0, 10))
      d.setUTCDate(d.getUTCDate() + 1)
    }
  }
  return out
}

/** Countries whose quotes list every transfer as its own line — see `dayHeaders`.
 *  Vietnam only: the rule was checked against completed Vietnam trips. Check
 *  another country's completed trips the same way before adding it. */
const LINE_BY_LINE_COUNTRIES = new Set(['VIETNAM'])
export function sellsTransfersByLine(country: unknown): boolean {
  return LINE_BY_LINE_COUNTRIES.has(String(country ?? ''))
}

/** Service types that mean "we drive / run this". */
const RUN_BY_US = new Set(['PVT_TRANSFER', 'SIC_TRANSFER', 'INTERNAL_TOUR'])
const AIRPORT_ROW_RE = /\b(airport|airfield|aerodrome|terminal)\b/i

/**
 * Turn the movements on own-arrangement days (see `ownArrangementDates`) into
 * OWN_ARRANGEMENT rows: no driver, no meeting time. Route and details are kept,
 * so the guest's own move still reads on the chart. Flight, hotel and leisure
 * rows are untouched.
 */
export function applyOwnArrangementDays<T extends {
  date?: unknown; serviceType?: string | null
  fromPoint?: string | null; toPoint?: string | null
  meetingTime?: string | null; timeFrom?: string | null; timeTo?: string | null
}>(
  rows: T[],
  sources: ItinerarySource[],
  stays: OwnStay[] = [],
  /**
   * `dayHeaders`: on a heading-only day inside the guest's own hotels, a move
   * that is sold nowhere in the file is the guest's own. ONLY where transfers
   * are sold line by line (Vietnam). In Sri Lanka one
   * chauffeur drives the whole tour whoever books the hotels, and "Kandy ->
   * Nuwara Eliya" is a real drive — so it is off unless the caller asks.
   */
  opts: { dayHeaders?: boolean; inclusions?: unknown } = {},
): { items: T[]; changed: string[] } {
  const days = ownArrangementDates(sources, ownHotelDays(stays))
  const headings = opts.dayHeaders ? headingOnlyDays(sources, stays) : new Map<string, string[]>()
  const lines = headings.size ? soldLines(sources, opts.inclusions) : []
  // A file that names none of its transfers (only tours and headings) proves
  // nothing by staying silent: VN42558's airport runs were all ours.
  // "Drop off to Da Nang International Airport" names a run too (VN44063, 18 Dec:
  // its one sold run was written that way, so the rule switched itself off and
  // the own-hotel arrival + Hanoi -> Da Nang day stayed Private Transfers).
  if (!lines.some(l => TRANSFER_LINE_RE.test(l) || NAMED_AIRPORT_RUN_RE.test(l))) headings.clear()
  const airportDays = new Set<string>()
  if (headings.size) for (const it of sources) {
    if (!AIRPORT_ROW_RE.test(String(it.title ?? ''))) continue
    const t = Date.parse(`${String(it.date ?? '').slice(0, 10)}T00:00:00Z`)
    if (!Number.isNaN(t)) [-1, 0, 1].forEach(n => airportDays.add(new Date(t + n * 86_400_000).toISOString().slice(0, 10)))
  }
  // Airport runs on the guest's own-hotel days that the file's run-by-run
  // inclusions leave out. Same countries as `dayHeaders`.
  const ownDays = opts.dayHeaders ? allOwnDays(stays).days : new Set<string>()
  const runs = ownDays.size ? listedAirportRuns(soldLines(sources, opts.inclusions)) : null
  if (days.size === 0 && headings.size === 0 && !(runs && (runs.pickupsListed || runs.dropsListed))) {
    return { items: rows, changed: [] }
  }
  const changed: string[] = []
  const items = rows.map(row => {
    const day = String(row.date ?? '').slice(0, 10)
    const stops = headings.get(day)
    const kind = days.get(day)
      ?? (stops && !isSoldSomewhere(row, stops, lines, airportDays.has(day)) ? 'own' : undefined)
      ?? (runs && ownDays.has(day) && isUnlistedAirportRun(row, runs) ? 'own' : undefined)
    if (!kind || !RUN_BY_US.has(String(row.serviceType ?? ''))) return row
    if (kind === 'leisure' && AIRPORT_ROW_RE.test(`${row.fromPoint ?? ''} ${row.toPoint ?? ''}`)) return row
    changed.push(`${day} ${row.fromPoint ?? ''} → ${row.toPoint ?? ''}`.trim())
    return { ...row, serviceType: 'OWN_ARRANGEMENT', meetingTime: null, timeFrom: null, timeTo: null } as T
  })
  return { items, changed }
}
