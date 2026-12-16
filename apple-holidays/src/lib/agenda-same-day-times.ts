/**
 * Same-day meeting times — QA #3: "when there are 2 tours on the same day, one
 * in the morning and one in the evening, the agenda shows the morning time for
 * both".
 *
 * Why it happened: when a tour's time is not known, the generator (and the
 * model, told "Private full-day tour: meetingTime=08:00") falls back to 08:00.
 * Rows the model dropped and the code re-adds get 08:00 too. Nothing looked at
 * what the activity is, or at the other rows of the day, so a Night Safari after
 * a morning city tour came out at 08:00 as well.
 *
 * This pass runs on a freshly generated chart, after every other time rule
 * (airport / flight times, VN SIC windows, Sri Lanka defaults):
 *
 *   1. Evening rule. An evening activity (night safari, night market, dinner
 *      cruise, water puppet, sunset…) holding a MORNING time gets the evening
 *      time written in its own confirmation text, else 18:30 — the desk's
 *      "Night show / evening tour" default in public/Generating_Agenda_conditions.md.
 *      A leg LEAVING the evening venue (Night Safari → Hotel) is left blank:
 *      its time is the end of the show, which nothing tells us.
 *
 *   2. Same-day rule. A second driven movement on the same day that got the
 *      same morning time as an earlier one takes the time stated in its own
 *      text, or is left blank for the desk — never a copy. Any morning time,
 *      not only 08:00 / 07:30: the model hands out 09:00 as well. Skipped for
 *      Sri Lanka, where a chauffeur day legitimately shares the 09:00 start
 *      (see agenda-sri-lanka-rules.ts).
 *
 *   3. Arrival rule — `fixToursBeforeArrival`, its own pass because it has to
 *      run after the VN SIC windows. VN43661: Cu Chi from the Saigon hotel at
 *      09:00, while the guests' airport pickup in Saigon was 09:55.
 *
 * Rules 1 and 2 never change a time written in the row's own text. Airport rows,
 * own-arrangement, leisure, flight and hotel rows are never touched. Pure — no
 * I/O; the callers save the result.
 */

export interface SameDayTimeRow {
  date?: unknown
  fromPoint?: string | null
  toPoint?: string | null
  details?: string | null
  serviceType?: string | null
  meetingTime?: string | null
  timeFrom?: string | null
  timeTo?: string | null
}

export interface SameDayTimeChange {
  date: string
  label: string
  from: string | null
  to: string | null
  reason: 'evening' | 'evening-return' | 'same-day-default' | 'before-arrival'
}

/** "Night show / evening tour" default — public/Generating_Agenda_conditions.md §2. */
export const EVENING_DEFAULT_TIME = '18:30'

/** "Private half-day PM tour" default — the afternoon start on an arrival day. */
export const AFTERNOON_DEFAULT_TIME = '13:00'
/** A tour cannot leave the hotel sooner than this after the airport pickup. */
const ARRIVAL_GAP_MIN = 30
/** The afternoon default is only offered when this much is left to reach the hotel. */
const AFTERNOON_GAP_MIN = 90

/** Rows that carry a meeting time at all. */
const TIMED_TYPES = new Set(['PVT_TRANSFER', 'SIC_TRANSFER', 'INTERNAL_TOUR'])
/** Rows with a vehicle — two of these cannot leave at the same moment. */
const DRIVEN_TYPES = new Set(['PVT_TRANSFER', 'SIC_TRANSFER'])

const AIRPORTISH = /\b(airport|airfield|aerodrome|terminal|apt|arrival|departure)\b/i
/** An overnight cruise / multi-day package is not an evening outing. */
const MULTI_DAY = /\b(overnight|\d+\s*d(?:ays?)?\s*\/?\s*\d+\s*n(?:ights?)?|\d+\s*nights?)\b/i
const EVENING = /\b(evening|night\s+(?:safari|market|tour|cruise|show|walk|food|bazaar|bus)|nightlife|by night|at night|sunset|twilight|after dark|cabaret|water puppet|light (?:and|&) sound|light show|laser show|fireworks|moonlight)\b/i
/** "Dinner" alone names an evening outing only when no other meal is listed
 *  ("Ha Long cruise with lunch & dinner" is a day / overnight cruise). */
const DINNER = /\bdinner\b/i
const OTHER_MEALS = /\b(breakfast|brunch|lunch)\b/i
/** A day tour that merely ends with an evening stop: "Full-Day Hanoi City Tour
 *  with Lunch & Water Puppet Show", "South Phu Quoc Full Day Tour (… Sunset
 *  Town)". It leaves in the morning, so it is never an evening outing. */
const DAYTIME_TOUR = /\b(full[\s-]*day|whole[\s-]*day|morning|breakfast|brunch|lunch)\b/i
/** Wording that mentions the evening without being an evening outing. */
const NOT_AN_OUTING = [
  /\b(return|back|drop[\s-]?off|arriv)\w*\b[^.]{0,60}\b(evening|night)\b/gi,
  /\b(free|leisure)\s+(evening|night)\b/gi,
  /\b(evening|night)\s+(at|is)\s+(leisure|free)\b/gi,
  // A hotel's own name: "Saigon By Night Luxury Hotel", "Sunset Beach Resort".
  /\b(by night|sunset|evening|moonlight|twilight)(\s+(?!(?:from|to|at|in|with|and|cruise|tour|trip|dinner|show|walk)\b)[\w&'’-]+){0,3}\s+(hotels?|resorts?|villas?|hostels?|homestays?|inn)\b/gi,
]

function clean(v: unknown): string {
  return String(v ?? '').trim()
}

/** "8:00" / "08.00" → "08:00"; anything else → null. */
function normTime(v: unknown): string | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(clean(v))
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

function minus30(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const total = Math.max(0, h * 60 + m - 30)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Clock times written in a text, in order: "Time: 18:30", "pick up at 7 PM",
 * "19:00 hrs", "6.30pm". Opening windows ("10:00-17:00", "9am to 5pm") and
 * money / distances ("USD 15.00", "12.50 km") are not times anyone meets at.
 */
export function statedTimes(text: string): string[] {
  const out: string[] = []
  // (?![a-z]) so "2 amazing views" is not 02:00.
  const re = /(\d{1,2})(?:[:.](\d{2}))?\s*(?:(a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z]))?/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const [whole, hRaw, minRaw, ampmRaw] = m
    if (!minRaw && !ampmRaw) continue // a bare number ("2 pax", "Day 3")
    const start = m.index
    const end = start + whole.length
    const before = text.slice(Math.max(0, start - 14), start)
    const after = text.slice(end, end + 8)
    if (/[\d:.,]$/.test(before)) continue // middle of a longer number
    if (/(usd|vnd|sgd|myr|lkr|rs\.?|\$|€)\s*$/i.test(before)) continue
    if (/^\s*(usd|vnd|sgd|myr|lkr|\$|%|km|kg|pax|persons?|people|x\b)/i.test(after)) continue
    // End of a window: "10:00-17:00", "9am to 5pm".
    if (/\d\s*(?:[ap]\.?\s?m\.?)?\s*(?:-|–|—|to|till|until)\s*$/i.test(before)) continue
    if (/^\s*(?:-|–|—|to|till|until)\s*\d/i.test(after)) continue // start of a window
    let h = Number(hRaw)
    const min = minRaw ? Number(minRaw) : 0
    const ampm = (ampmRaw ?? '').toLowerCase().replace(/[^ap]/g, '')
    if (ampm === 'p' && h < 12) h += 12
    if (ampm === 'a' && h === 12) h = 0
    if (h > 23 || min > 59) continue
    out.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`)
  }
  return out
}

/** The row's name: its route plus the first phrase of its details. */
function nameOf(row: SameDayTimeRow, side: 'to' | 'from'): string {
  const firstPhrase = clean(row.details).split(/[\n.·;|]/)[0]?.slice(0, 160) ?? ''
  const point = side === 'to' ? clean(row.toPoint) : clean(row.fromPoint)
  return side === 'to' ? `${point} ${firstPhrase}` : point
}

function soundsEvening(text: string): boolean {
  let t = text
  for (const re of NOT_AN_OUTING) t = t.replace(re, ' ')
  if (MULTI_DAY.test(t) || DAYTIME_TOUR.test(t)) return false
  if (EVENING.test(t)) return true
  return DINNER.test(t) && !OTHER_MEALS.test(t)
}

/**
 * 'out'    — going to / being at an evening activity
 * 'return' — leaving an evening venue (Night Safari → Hotel)
 * null     — not an evening activity
 */
export function eveningRole(row: SameDayTimeRow): 'out' | 'return' | null {
  if (soundsEvening(nameOf(row, 'to'))) return 'out'
  if (clean(row.fromPoint) && soundsEvening(nameOf(row, 'from'))) return 'return'
  return null
}

function isAirportRow(row: SameDayTimeRow): boolean {
  return AIRPORTISH.test(`${clean(row.fromPoint)} ${clean(row.toPoint)}`)
}

function labelOf(row: SameDayTimeRow): string {
  const route = [clean(row.fromPoint), clean(row.toPoint)].filter(Boolean).join(' → ')
  return (route || clean(row.details).slice(0, 60) || '(no title)').slice(0, 120)
}

function withTime<T extends SameDayTimeRow>(row: T, time: string | null): T {
  const sic = row.serviceType === 'SIC_TRANSFER'
  return {
    ...row,
    meetingTime: time,
    // A SIC row's join window follows its meeting time; a cleared time clears it.
    ...(sic && { timeFrom: time ? minus30(time) : null, timeTo: time }),
  }
}

export function fixSameDayTimes<T extends SameDayTimeRow>(
  items: T[],
  opts: { sameDayRule?: boolean } = {},
): { items: T[]; changes: SameDayTimeChange[] } {
  const changes: SameDayTimeChange[] = []
  const dayOf = (row: SameDayTimeRow) => clean(row.date).slice(0, 10)
  const candidate = (row: SameDayTimeRow) =>
    TIMED_TYPES.has(clean(row.serviceType)) && !isAirportRow(row)
  const ownTimes = (row: SameDayTimeRow) =>
    statedTimes(`${clean(row.toPoint)} ${clean(row.fromPoint)} ${clean(row.details)}`)

  // ── 1. Evening activities holding a morning time ──────────────────────────
  let out = items.map(row => {
    const time = normTime(row.meetingTime)
    if (!candidate(row) || !time || time >= '12:00') return row
    const role = eveningRole(row)
    if (!role) return row
    const stated = ownTimes(row)
    if (stated.includes(time)) return row // the confirmation itself says so
    const next = role === 'return'
      ? null
      : stated.find(t => t >= '12:00') ?? EVENING_DEFAULT_TIME
    changes.push({ date: dayOf(row), label: labelOf(row), from: time, to: next, reason: role === 'return' ? 'evening-return' : 'evening' })
    return withTime(row, next)
  })

  // ── 2. A later movement copying an earlier one's morning time ─────────────
  if (opts.sameDayRule !== false) {
    const taken = new Map<string, Set<string>>()
    out = out.map(row => {
      const day = dayOf(row)
      const time = normTime(row.meetingTime)
      if (!day || !time || !candidate(row) || !DRIVEN_TYPES.has(clean(row.serviceType))) return row
      const seen = taken.get(day) ?? new Set<string>()
      taken.set(day, seen)
      if (time >= '12:00' || !seen.has(time)) { seen.add(time); return row }
      const stated = ownTimes(row)
      if (stated.includes(time)) { seen.add(time); return row }
      const next = stated.find(t => !seen.has(t)) ?? null
      if (next) seen.add(next)
      changes.push({ date: day, label: labelOf(row), from: time, to: next, reason: 'same-day-default' })
      return withTime(row, next)
    })
  }

  return { items: out, changes }
}

// ── Rule 3: tours timed before the guests have landed ────────────────────────

const AIRPORT_POINT = /\b(airport|airfield|aerodrome|terminal)\b/i

function toMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

/** "Diamond Hill Hotel" = "Diamond Hill Hotel, Saigon" — the same hotel on two rows. */
function samePlace(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => clean(v).toLowerCase().replace(/[\s,.;:()\[\]\\/|&'’"–—-]+/g, ' ').trim()
  const x = norm(a), y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  return Math.min(x.length, y.length) >= 8 && (x.includes(y) || y.includes(x))
}

/**
 * A tour starting from the hotel the guests only reach later that day.
 *
 * Only a row whose From point IS the hotel of that day's airport pickup is
 * looked at. A morning tour in the city they are leaving (Hanoi city tour, then
 * an evening flight to Da Nang) starts from another hotel and is correct.
 *
 * The tour moves to 13:00 — the desk's afternoon default, and what it set by
 * hand on VN43661 — when that leaves time to reach the hotel. Otherwise, and
 * always for a shared (SIC) tour whose pickup the supplier fixes, it is left
 * blank for the desk.
 */
export function fixToursBeforeArrival<T extends SameDayTimeRow>(
  items: T[],
): { items: T[]; changes: SameDayTimeChange[] } {
  const changes: SameDayTimeChange[] = []
  const dayOf = (row: SameDayTimeRow) => clean(row.date).slice(0, 10)
  const fromAirport = (row: SameDayTimeRow) => AIRPORT_POINT.test(clean(row.fromPoint))
  const toAirport = (row: SameDayTimeRow) => AIRPORT_POINT.test(clean(row.toPoint))

  /** Did the previous day end at this hotel? Then the guests are already in it. */
  const alreadyStaying = (day: string, hotel: unknown): boolean => {
    let last: T | null = null
    for (const row of items) {
      const d = dayOf(row)
      if (d && d < day && (!last || d >= dayOf(last))) last = row
    }
    if (!last || toAirport(last)) return false
    return samePlace(last.toPoint, hotel) || samePlace(last.fromPoint, hotel)
  }

  const out = items.map(row => {
    const day = dayOf(row)
    const type = clean(row.serviceType)
    const time = normTime(row.meetingTime)
    if (!day || !time || !TIMED_TYPES.has(type) || fromAirport(row) || toAirport(row)) return row

    const sameDay = items.filter(r => dayOf(r) === day)
    const pickups = sameDay
      .filter(r => fromAirport(r) && !toAirport(r) && samePlace(r.toPoint, row.fromPoint))
      .map(r => normTime(r.meetingTime))
      .filter((t): t is string => t !== null)
      .sort()
    if (!pickups.length) return row
    // Leaving that same hotel for the airport today: they slept there.
    if (sameDay.some(r => toAirport(r) && samePlace(r.fromPoint, row.fromPoint))) return row
    if (alreadyStaying(day, row.fromPoint)) return row

    const arrival = toMinutes(pickups[0])
    const sic = type === 'SIC_TRANSFER'
    // A SIC row may be picked up until the end of its window.
    const latest = (sic && normTime(row.timeTo)) || time
    if (toMinutes(latest) >= arrival + ARRIVAL_GAP_MIN) return row

    const free = !sameDay.some(r => r !== row && normTime(r.meetingTime) === AFTERNOON_DEFAULT_TIME)
      && !changes.some(c => c.date === day && c.to === AFTERNOON_DEFAULT_TIME)
    const next = !sic && free && eveningRole(row) === null
      && arrival + AFTERNOON_GAP_MIN <= toMinutes(AFTERNOON_DEFAULT_TIME)
      ? AFTERNOON_DEFAULT_TIME
      : null
    changes.push({ date: day, label: labelOf(row), from: time, to: next, reason: 'before-arrival' })
    return withTime(row, next)
  })

  return { items: out, changes }
}
