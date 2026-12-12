/**
 * Team Performance — date windows. Pure and isomorphic.
 *
 * Windows are whole local days `[fromDate, toDate]` (inclusive) in the report
 * timezone. Weeks run Monday → Sunday.
 */

export type PeriodKind = 'day' | 'week' | 'month' | 'year' | 'custom'

/** Relative windows an automation can ask for at send time. */
export const AUTO_WINDOWS = [
  { id: 'yesterday', label: 'Yesterday', hint: 'Daily morning report' },
  { id: 'today', label: 'Today so far', hint: 'Evening wrap-up' },
  { id: 'last_7_days', label: 'Last 7 days', hint: 'Rolling week' },
  { id: 'last_week', label: 'Last week (Mon–Sun)', hint: 'Weekly report' },
  { id: 'month_to_date', label: 'This month so far', hint: 'Month-to-date' },
  { id: 'last_month', label: 'Last month', hint: 'Monthly report' },
  { id: 'year_to_date', label: 'This year so far', hint: 'Year-to-date' },
  { id: 'last_year', label: 'Last year', hint: 'Yearly report' },
] as const
export type AutoWindow = (typeof AUTO_WINDOWS)[number]['id']

export const MAX_DAYS = 400

export interface DayWindow {
  fromDate: string
  toDate: string
  days: number
  label: string
  kind: PeriodKind
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
}

export function todayIn(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() // 0 = Sun

export function mondayOf(date: string): string {
  return addDays(date, -((dow(date) + 6) % 7))
}

function lastOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

const fmt = (date: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(new Date(`${date}T00:00:00Z`))

export function prettyDay(date: string, weekday = true): string {
  return fmt(date, { ...(weekday ? { weekday: 'short' as const } : {}), day: '2-digit', month: 'short', year: 'numeric' })
}

export function labelFor(fromDate: string, toDate: string): string {
  if (fromDate === toDate) return prettyDay(fromDate)
  const [fy, fm] = fromDate.split('-')
  const [ty, tm] = toDate.split('-')
  if (fromDate.endsWith('-01-01') && toDate.endsWith('-12-31') && fy === ty) return `Year ${fy}`
  if (fromDate.endsWith('-01') && toDate === lastOfMonth(toDate) && fy === ty && fm === tm) return fmt(fromDate, { month: 'long', year: 'numeric' })
  return `${fmt(fromDate, { day: '2-digit', month: 'short', ...(fy !== ty ? { year: 'numeric' as const } : {}) })} – ${fmt(toDate, { day: '2-digit', month: 'short', year: 'numeric' })}`
}

function make(fromDate: string, toDate: string, kind: PeriodKind): DayWindow {
  if (toDate < fromDate) [fromDate, toDate] = [toDate, fromDate]
  let days = daysBetween(fromDate, toDate)
  if (days > MAX_DAYS) { fromDate = addDays(toDate, -(MAX_DAYS - 1)); days = MAX_DAYS }
  return { fromDate, toDate, days, label: labelFor(fromDate, toDate), kind }
}

/** The window containing `anchor` for a period kind. */
export function windowFor(kind: PeriodKind, anchor: string, customTo?: string): DayWindow {
  switch (kind) {
    case 'day': return make(anchor, anchor, kind)
    case 'week': { const mon = mondayOf(anchor); return make(mon, addDays(mon, 6), kind) }
    case 'month': return make(`${anchor.slice(0, 7)}-01`, lastOfMonth(anchor), kind)
    case 'year': return make(`${anchor.slice(0, 4)}-01-01`, `${anchor.slice(0, 4)}-12-31`, kind)
    default: return make(anchor, isIsoDate(customTo) ? customTo : anchor, 'custom')
  }
}

/** Step a period window back or forward by one unit. */
export function stepWindow(w: DayWindow, dir: -1 | 1): DayWindow {
  switch (w.kind) {
    case 'day': return windowFor('day', addDays(w.fromDate, dir))
    case 'week': return windowFor('week', addDays(w.fromDate, 7 * dir))
    case 'month': return windowFor('month', dir < 0 ? addDays(w.fromDate, -1) : addDays(w.toDate, 1))
    case 'year': return windowFor('year', dir < 0 ? addDays(w.fromDate, -1) : addDays(w.toDate, 1))
    default: return make(addDays(w.fromDate, dir * w.days), addDays(w.toDate, dir * w.days), 'custom')
  }
}

/** The window just before `w`, of the same length — what trend arrows compare against. */
export function previousOf(w: DayWindow): DayWindow {
  if (w.kind === 'month' || w.kind === 'year' || w.kind === 'week' || w.kind === 'day') return stepWindow(w, -1)
  return make(addDays(w.fromDate, -w.days), addDays(w.fromDate, -1), 'custom')
}

/** Resolve an automation's relative window at `now` in `tz`. */
export function resolveAutoWindow(id: AutoWindow, tz: string, now: Date = new Date()): DayWindow {
  const today = todayIn(tz, now)
  switch (id) {
    case 'today': return windowFor('day', today)
    case 'last_7_days': return make(addDays(today, -7), addDays(today, -1), 'custom')
    case 'last_week': return windowFor('week', addDays(mondayOf(today), -7))
    case 'month_to_date': return make(`${today.slice(0, 7)}-01`, today, 'custom')
    case 'last_month': return windowFor('month', addDays(`${today.slice(0, 7)}-01`, -1))
    case 'year_to_date': return make(`${today.slice(0, 4)}-01-01`, today, 'custom')
    case 'last_year': return windowFor('year', addDays(`${today.slice(0, 4)}-01-01`, -1))
    default: return windowFor('day', addDays(today, -1))
  }
}

/** UTC instant of local midnight at the start of `date` in `tz`. */
export function zonedStart(date: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const naive = Date.UTC(y, m - 1, d)
  const off = (at: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(at))
    const g = (t: string) => Number(p.find(x => x.type === t)?.value ?? 0)
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second')) - at
  }
  let t = naive - off(naive)
  t = naive - off(t)
  return new Date(t)
}

/** UTC bounds of a window: [start, end). */
export function boundsOf(w: DayWindow, tz: string): { start: Date; end: Date } {
  return { start: zonedStart(w.fromDate, tz), end: zonedStart(addDays(w.toDate, 1), tz) }
}

/** Local `{ date, minuteOfDay }` for an instant. */
export function localParts(at: Date, tz: string): { date: string; minute: number } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(at)
  const g = (t: string) => p.find(x => x.type === t)?.value ?? '00'
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minute: (Number(g('hour')) % 24) * 60 + Number(g('minute')) }
}

/**
 * Same as `localParts`, but caches the UTC offset per hour so tens of
 * thousands of events convert in milliseconds (DST changes on hour edges).
 */
export function makeLocalizer(tz: string): (at: Date) => { date: string; minute: number } {
  const offsets = new Map<number, number>()
  return (at: Date) => {
    const ms = at.getTime()
    const bucket = Math.floor(ms / 3_600_000)
    let off = offsets.get(bucket)
    if (off === undefined) {
      const lp = localParts(new Date(bucket * 3_600_000), tz)
      const localMs = Date.parse(`${lp.date}T00:00:00Z`) + lp.minute * 60_000
      off = localMs - bucket * 3_600_000
      offsets.set(bucket, off)
    }
    const local = new Date(ms + off)
    return { date: local.toISOString().slice(0, 10), minute: local.getUTCHours() * 60 + local.getUTCMinutes() }
  }
}

export const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
