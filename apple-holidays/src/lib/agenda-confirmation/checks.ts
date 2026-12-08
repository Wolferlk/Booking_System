/**
 * Pre-confirm checks — what a TE officer would eyeball before sliding
 * "confirm". Pure: computed from the chart and the booking already on screen.
 * They advise; they never block the slide.
 */

export interface CheckItem {
  date: string               // yyyy-mm-dd
  serviceType: string
  meetingTime: string
  timeFrom: string
  isLeisure: boolean
  isHotelOnly: boolean
  driverAllocated: boolean
  text: string               // location + from + to + details, lower-cased
}

export interface CheckBooking {
  arrival: string
  departure: string
  hotelOnly: boolean
  flights: { flightNo: string; date: string }[]
  stays: { checkIn: string; checkOut: string }[]
}

export type CheckLevel = 'pass' | 'warn' | 'fail' | 'info'

export interface CheckResult {
  key: string
  level: CheckLevel
  title: string
  detail: string | null
  /** Dates the check points at — the viewer highlights those days. */
  dates?: string[]
}

const DAY = 86_400_000
const ymdAdd = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
const list = (ds: string[]) => ds.slice(0, 4).map(short).join(', ') + (ds.length > 4 ? ` +${ds.length - 4}` : '')

export function tripDates(arrival: string, departure: string): string[] {
  const out: string[] = []
  for (let d = arrival; d <= departure && out.length < 120; d = ymdAdd(d, 1)) out.push(d)
  return out
}

export function runChecks(items: CheckItem[], b: CheckBooking): CheckResult[] {
  const r: CheckResult[] = []
  if (!items.length) {
    r.push({ key: 'built', level: 'fail', title: 'No agenda yet', detail: 'Build or generate the Movement Chart before it can be confirmed.' })
    return r
  }
  r.push({ key: 'built', level: 'pass', title: `${items.length} movement${items.length === 1 ? '' : 's'} on the chart`, detail: null })

  const days = tripDates(b.arrival, b.departure)
  const byDate = new Set(items.map(i => i.date))

  const missing = days.filter(d => !byDate.has(d))
  r.push(missing.length
    ? { key: 'coverage', level: 'warn', title: `${missing.length} day${missing.length === 1 ? '' : 's'} with nothing planned`, detail: `${list(missing)} — add a movement or mark it a leisure day.`, dates: missing }
    : { key: 'coverage', level: 'pass', title: 'Every day of the trip is covered', detail: `${days.length} days, arrival to departure` })

  const outside = Array.from(new Set(items.filter(i => i.date < b.arrival || i.date > b.departure).map(i => i.date)))
  if (outside.length) r.push({ key: 'outside', level: 'fail', title: 'Movements outside the trip dates', detail: `${list(outside)} — the booking runs ${short(b.arrival)} → ${short(b.departure)}.`, dates: outside })

  const airport = /airport|apt\b|arrival|departure|flight|terminal/
  if (!b.hotelOnly) {
    const first = items.filter(i => i.date === b.arrival)
    r.push(first.some(i => airport.test(i.text))
      ? { key: 'arrival', level: 'pass', title: 'Arrival transfer on day 1', detail: null }
      : { key: 'arrival', level: 'warn', title: 'No airport arrival on day 1', detail: first.length ? 'Day 1 has movements but none mentions the airport / arrival.' : 'Nothing is planned on the arrival day.', dates: [b.arrival] })
    const last = items.filter(i => i.date === b.departure)
    r.push(last.some(i => airport.test(i.text))
      ? { key: 'departure', level: 'pass', title: 'Departure transfer on the last day', detail: null }
      : { key: 'departure', level: 'warn', title: 'No airport drop on the last day', detail: last.length ? 'The last day has movements but none mentions the airport / departure.' : 'Nothing is planned on the departure day.', dates: [b.departure] })
  }

  const working = items.filter(i => !i.isLeisure && !i.isHotelOnly)
  const untimed = working.filter(i => !i.meetingTime.trim() && !i.timeFrom.trim())
  r.push(untimed.length
    ? { key: 'times', level: 'warn', title: `${untimed.length} movement${untimed.length === 1 ? '' : 's'} without a time`, detail: `${list(Array.from(new Set(untimed.map(i => i.date))))} — the guest sees a blank time.`, dates: Array.from(new Set(untimed.map(i => i.date))) }
    : { key: 'times', level: 'pass', title: 'Every movement has a time', detail: null })

  if (!b.hotelOnly) {
    r.push(b.flights.length
      ? { key: 'flights', level: 'pass', title: `${b.flights.length} flight${b.flights.length === 1 ? '' : 's'} on file`, detail: b.flights.map(f => f.flightNo).filter(Boolean).slice(0, 4).join(' · ') || null }
      : { key: 'flights', level: 'info', title: 'No flights on file', detail: 'Airport times cannot be checked against a flight.' })
  }

  if (b.stays.length) {
    const nights = days.slice(0, -1)
    const noBed = nights.filter(d => !b.stays.some(s => s.checkIn <= d && d < s.checkOut))
    r.push(noBed.length
      ? { key: 'stays', level: 'info', title: `${noBed.length} night${noBed.length === 1 ? '' : 's'} without a hotel on file`, detail: list(noBed), dates: noBed }
      : { key: 'stays', level: 'pass', title: 'A hotel on file for every night', detail: null })
  }

  if (working.length) {
    const done = working.filter(i => i.driverAllocated).length
    r.push({ key: 'drivers', level: done === working.length ? 'pass' : 'info', title: `Drivers / vendors ${done}/${working.length} allocated`, detail: done === working.length ? null : 'Allocation stays open after confirming — not a blocker.' })
  }
  return r
}

export function checkScore(r: CheckResult[]): { pass: number; total: number; worst: CheckLevel } {
  const scored = r.filter(x => x.level !== 'info')
  const worst: CheckLevel = r.some(x => x.level === 'fail') ? 'fail' : r.some(x => x.level === 'warn') ? 'warn' : 'pass'
  return { pass: scored.filter(x => x.level === 'pass').length, total: scored.length, worst }
}
