/**
 * Team Performance — turn collected actions into the report.
 *
 * Server-only (reads the DB through collect/presence). The output is plain
 * JSON shared by the page, the email and the Excel file.
 *
 * Working time, honestly labelled:
 *   first / last  — first and last recorded action or online ping that day
 *   active        — 5-minute slots with an action (plus the slot before it, the
 *                   few minutes of work that lead up to a save) or an online ping
 *   online        — slots with an OPS tab open and in use (presence only)
 */
import { detectCountryFromRef, isInCountryScope } from '@/lib/country-detection'
import { collectActs, type Act } from './collect'
import { HEADLINE, METRIC, METRIC_GROUPS, METRIC_KEYS, emptyCounts, starsFor, type MetricGroup, type MetricKey } from './metrics'
import { userInCountry, type Directory } from './people'
import { readPresence, SLOT_MIN } from './presence'
import { getSettings, isExcluded, pointsFor, type TeamPerfSettings } from './settings'
import { boundsOf, makeLocalizer, previousOf, type DayWindow } from './window'

export interface DayStat {
  date: string
  points: number
  actions: number
  activeMinutes: number
  onlineMinutes: number
  first: number | null
  last: number | null
}

export interface PersonRow {
  key: string
  userId: string | null
  name: string
  email: string | null
  role: string | null
  country: string | null
  hasAccount: boolean
  counts: Record<MetricKey, number>
  points: number
  pointsByGroup: Record<MetricGroup, number>
  actions: number
  bookings: number
  chats: number
  activeDays: number
  activeMinutes: number
  onlineMinutes: number
  spanMinutes: number
  /** Single-day windows: the day's first / last minute. Longer: the average. */
  first: number | null
  last: number | null
  byHour: number[]
  byDay: DayStat[]
  stars: number
  rank: number
  prevPoints: number
  prevRank: number | null
  deltaPct: number | null
  highlights: string[]
}

export interface Leader { metric: MetricKey; key: string; name: string; value: number; runnerUp: { name: string; value: number } | null }

export interface TeamReport {
  window: DayWindow
  previous: DayWindow
  timezone: string
  country: string
  generatedAt: string
  people: PersonRow[]
  team: {
    people: number
    actions: number
    points: number
    activeMinutes: number
    onlineMinutes: number
    counts: Record<MetricKey, number>
    byHour: number[]
    byDay: { date: string; points: number; actions: number; people: number }[]
    medianPoints: number
    prevPoints: number
    prevPeople: number
  }
  leaders: Leader[]
  spotlight: {
    star: string | null
    mostImproved: { key: string; deltaPct: number } | null
    earlyBird: { key: string; minute: number } | null
    lateOwl: { key: string; minute: number } | null
    marathon: { key: string; minutes: number } | null
  }
  warnings: string[]
  presenceOn: boolean
}

export interface ReportOptions {
  window: DayWindow
  /** Sidebar country (VIETNAM, SRILANKA, SINGAPORE_MALAYSIA…) or ALL. */
  country?: string | null
  /** Limit to these person keys (individual reports). Ranks still use the whole team. */
  only?: string[] | null
  /** Skip the previous-window read (cheaper; trend arrows become null). */
  noCompare?: boolean
}

const groupZero = (): Record<MetricGroup, number> => Object.fromEntries(METRIC_GROUPS.map(g => [g.id, 0])) as Record<MetricGroup, number>
const round1 = (n: number) => Math.round(n * 10) / 10

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

function inCountry(a: Act, dir: Directory, country: string | null | undefined): boolean {
  if (!country || country === 'ALL') return true
  const c = a.ref ? detectCountryFromRef(a.ref) : null
  if (c) return isInCountryScope(c, country)
  return userInCountry(dir.users.get(a.who), country)
}

interface Acc {
  key: string
  name: string
  counts: Record<MetricKey, number>
  /** metric → `${date}|${ref}` → count, for the cap-per-booking rule. */
  capped: Map<MetricKey, Map<string, number>>
  refs: Set<string>
  chatsByDay: Map<string, Set<string>>
  actions: number
  byHour: number[]
  days: Map<string, { slots: Set<number>; online: number; actions: number; first: number; last: number }>
}

type Presence = Map<string, Map<string, number[]>>
export interface Tally { accs: Map<string, Acc>; warnings: string[]; dir: Directory }

/** Read one window (used for the current and the previous window) and tally it. */
async function aggregate(w: DayWindow, s: TeamPerfSettings, country: string | null | undefined): Promise<Tally> {
  const { start, end } = boundsOf(w, s.timezone)
  const [{ acts, warnings, dir }, presence] = await Promise.all([
    collectActs(start, end),
    s.presence ? readPresence(w.fromDate, w.toDate) : Promise.resolve(new Map() as Presence),
  ])
  return tally(acts, presence, dir, s, country, warnings)
}

/** Pure: actions + online pings → one accumulator per person. */
export function tally(acts: Act[], presence: Presence, dir: Directory, s: TeamPerfSettings, country: string | null | undefined, warnings: string[] = []): Tally {
  const local = makeLocalizer(s.timezone)
  const accs = new Map<string, Acc>()
  const get = (key: string, name: string): Acc => {
    let a = accs.get(key)
    if (!a) {
      a = { key, name, counts: emptyCounts(), capped: new Map(), refs: new Set(), chatsByDay: new Map(), actions: 0, byHour: Array(24).fill(0), days: new Map() }
      accs.set(key, a)
    }
    return a
  }
  const dayOf = (a: Acc, date: string) => {
    let d = a.days.get(date)
    if (!d) { d = { slots: new Set(), online: 0, actions: 0, first: 1440, last: -1 }; a.days.set(date, d) }
    return d
  }

  for (const act of acts) {
    if (isExcluded(s, act.name)) continue
    if (!inCountry(act, dir, country)) continue
    const { date, minute } = local(act.at)
    const a = get(act.who, act.name)
    a.actions++
    a.byHour[Math.floor(minute / 60)]++
    const d = dayOf(a, date)
    d.actions++
    const slot = Math.floor(minute / SLOT_MIN)
    d.slots.add(slot)
    if (slot > 0) d.slots.add(slot - 1)
    d.first = Math.min(d.first, minute)
    d.last = Math.max(d.last, minute)
    if (act.ref) a.refs.add(act.ref)
    if (act.m) {
      a.counts[act.m]++
      const capKey = `${date}|${act.ref ?? act.chat ?? '—'}`
      let cm = a.capped.get(act.m)
      if (!cm) { cm = new Map(); a.capped.set(act.m, cm) }
      cm.set(capKey, (cm.get(capKey) ?? 0) + 1)
    }
    if (act.chat) {
      let set = a.chatsByDay.get(date)
      if (!set) { set = new Set(); a.chatsByDay.set(date, set) }
      set.add(act.chat.replace(/\D/g, '').slice(-9))
    }
  }

  // Online pings (presence) — only for people with an account and, when a
  // country is picked, an assignment in that country or recorded work there.
  for (const [userId, perDay] of Array.from(presence)) {
    const u = dir.users.get(userId)
    if (!u || isExcluded(s, u.name)) continue
    if (country && country !== 'ALL' && !accs.has(userId) && !userInCountry(u, country)) continue
    const a = get(userId, u.name)
    for (const [date, slots] of Array.from(perDay)) {
      const d = dayOf(a, date)
      d.online += slots.length
      for (const sl of slots) {
        d.slots.add(sl)
        d.first = Math.min(d.first, sl * SLOT_MIN)
        d.last = Math.max(d.last, sl * SLOT_MIN + SLOT_MIN - 1)
      }
    }
  }

  // Chats handled = distinct numbers per day.
  for (const a of Array.from(accs.values())) {
    let chats = 0
    for (const set of Array.from(a.chatsByDay.values())) chats += set.size
    a.counts.waChat = chats
  }

  return { accs, warnings, dir }
}

function pointsOf(a: Acc, s: TeamPerfSettings): { total: number; byGroup: Record<MetricGroup, number> } {
  const byGroup = groupZero()
  let total = 0
  for (const k of METRIC_KEYS) {
    const w = pointsFor(s, k)
    if (!w) continue
    let counted: number
    if (k === 'waChat') counted = a.counts.waChat
    else {
      const cap = METRIC[k].capPerBooking
      const cm = a.capped.get(k)
      if (!cm) continue
      counted = 0
      for (const n of Array.from(cm.values())) counted += cap ? Math.min(n, cap) : n
    }
    const p = counted * w
    total += p
    byGroup[METRIC[k].group] += p
  }
  for (const g of Object.keys(byGroup) as MetricGroup[]) byGroup[g] = round1(byGroup[g])
  return { total: round1(total), byGroup }
}

export async function buildTeamReport(opts: ReportOptions): Promise<TeamReport> {
  const s = await getSettings()
  const prevW = previousOf(opts.window)
  const [cur, prev] = await Promise.all([
    aggregate(opts.window, s, opts.country),
    opts.noCompare ? Promise.resolve(null) : aggregate(prevW, s, opts.country),
  ])
  return reportFrom(cur, prev, s, opts)
}

/** Pure: tallies of the window (and the one before) → the report. */
export function reportFrom(cur: Tally, prev: Tally | null, s: TeamPerfSettings, opts: ReportOptions): TeamReport {
  const w = opts.window
  const prevW = previousOf(w)
  const { accs, dir } = cur

  // Previous-window points + ranks.
  const prevPoints = new Map<string, number>()
  if (prev) for (const a of Array.from(prev.accs.values())) {
    const p = pointsOf(a, s).total
    if (p > 0) prevPoints.set(a.key, p)
  }
  const prevRanked = Array.from(prevPoints.entries()).sort((a, b) => b[1] - a[1])
  const prevRank = new Map(prevRanked.map(([k], i) => [k, i + 1]))

  const rows: PersonRow[] = []
  for (const a of Array.from(accs.values())) {
    const u = dir.users.get(a.key)
    const { total, byGroup } = pointsOf(a, s)
    const days = Array.from(a.days.entries()).sort((x, y) => x[0].localeCompare(y[0]))
    const byDay: DayStat[] = days.map(([date, d]) => ({
      date,
      points: 0,
      actions: d.actions,
      activeMinutes: d.slots.size * SLOT_MIN,
      onlineMinutes: d.online * SLOT_MIN,
      first: d.last >= 0 ? d.first : null,
      last: d.last >= 0 ? d.last : null,
    }))
    // Points per day (same cap rule, day by day).
    const dayPoints = new Map<string, number>()
    for (const k of METRIC_KEYS) {
      const wgt = pointsFor(s, k)
      if (!wgt || k === 'waChat') continue
      const cap = METRIC[k].capPerBooking
      for (const [capKey, n] of Array.from(a.capped.get(k) ?? new Map<string, number>())) {
        const date = capKey.slice(0, 10)
        dayPoints.set(date, (dayPoints.get(date) ?? 0) + (cap ? Math.min(n, cap) : n) * wgt)
      }
    }
    const chatW = pointsFor(s, 'waChat')
    for (const [date, set] of Array.from(a.chatsByDay)) dayPoints.set(date, (dayPoints.get(date) ?? 0) + set.size * chatW)
    for (const d of byDay) d.points = round1(dayPoints.get(d.date) ?? 0)

    const worked = byDay.filter(d => d.actions > 0 || d.onlineMinutes > 0)
    const withClock = worked.filter(d => d.first !== null && d.last !== null)
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((t, x) => t + x, 0) / xs.length) : null)
    const pp = prevPoints.get(a.key) ?? 0

    rows.push({
      key: a.key,
      userId: u?.id ?? null,
      name: u?.name ?? a.name,
      email: u?.email ?? null,
      role: u?.role ?? null,
      country: u?.country ?? null,
      hasAccount: !!u,
      counts: a.counts,
      points: total,
      pointsByGroup: byGroup,
      actions: a.actions,
      bookings: a.refs.size,
      chats: a.counts.waChat,
      activeDays: worked.length,
      activeMinutes: byDay.reduce((t, d) => t + d.activeMinutes, 0),
      onlineMinutes: byDay.reduce((t, d) => t + d.onlineMinutes, 0),
      spanMinutes: withClock.reduce((t, d) => t + Math.max(0, (d.last as number) - (d.first as number)), 0),
      first: avg(withClock.map(d => d.first as number)),
      last: avg(withClock.map(d => d.last as number)),
      byHour: a.byHour,
      byDay,
      stars: 0,
      rank: 0,
      prevPoints: pp,
      prevRank: prevRank.get(a.key) ?? null,
      deltaPct: opts.noCompare ? null : pp > 0 ? Math.round(((total - pp) / pp) * 100) : total > 0 ? null : 0,
      highlights: [],
    })
  }

  // Drop people with nothing that counts AND under a few minutes online.
  const visible = rows.filter(r => r.points > 0 || r.actions > 0 || r.onlineMinutes >= 15)
  visible.sort((a, b) => b.points - a.points || b.actions - a.actions || a.name.localeCompare(b.name))
  const med = median(visible.filter(r => r.points > 0).map(r => r.points))
  visible.forEach((r, i) => { r.rank = i + 1; r.stars = starsFor(r.points, med) })

  // ── Leaders per metric
  const leaders: Leader[] = []
  for (const k of METRIC_KEYS) {
    if (k === 'deallocation') continue
    const sorted = visible.filter(r => r.counts[k] > 0).sort((a, b) => b.counts[k] - a.counts[k])
    if (!sorted.length) continue
    leaders.push({
      metric: k, key: sorted[0].key, name: sorted[0].name, value: sorted[0].counts[k],
      runnerUp: sorted[1] ? { name: sorted[1].name, value: sorted[1].counts[k] } : null,
    })
  }

  // ── Spotlight
  const scored = visible.filter(r => r.points > 0)
  const improved = scored.filter(r => r.prevPoints >= 5 && r.deltaPct !== null && r.deltaPct > 0)
    .sort((a, b) => (b.deltaPct ?? 0) - (a.deltaPct ?? 0))[0]
  const clocked = scored.filter(r => r.first !== null && r.activeMinutes >= s.minActiveMinutes)
  const early = [...clocked].sort((a, b) => (a.first as number) - (b.first as number))[0]
  const late = [...clocked].sort((a, b) => (b.last as number) - (a.last as number))[0]
  const marathon = [...scored].sort((a, b) => b.activeMinutes - a.activeMinutes)[0]

  // ── Highlights (short, human phrases per person)
  const leaderOf = new Map<string, Leader[]>()
  for (const l of leaders) leaderOf.set(l.key, [...(leaderOf.get(l.key) ?? []), l])
  for (const r of visible) {
    const h: string[] = []
    if (r.rank === 1 && r.points > 0) h.push('🏆 Top score of the team')
    for (const l of (leaderOf.get(r.key) ?? []).filter(x => HEADLINE.includes(x.metric) || METRIC[x.metric].points >= 3).slice(0, 2)) {
      h.push(`${METRIC[l.metric].emoji} Most ${METRIC[l.metric].label.toLowerCase()} (${l.value})`)
    }
    if (improved?.key === r.key) h.push(`📈 Most improved (+${r.deltaPct}%)`)
    if (early?.key === r.key && w.days === 1) h.push(`🌅 First in`)
    if (marathon?.key === r.key && r.activeMinutes >= 60) h.push(`⏱️ Longest active time`)
    if (r.bookings >= 10) h.push(`📚 Worked on ${r.bookings} bookings`)
    r.highlights = h.slice(0, 4)
  }

  const shown = opts.only?.length ? visible.filter(r => opts.only!.includes(r.key) || (r.userId && opts.only!.includes(r.userId))) : visible

  // ── Team roll-up (always whole visible team)
  const counts = emptyCounts()
  const byHour = Array(24).fill(0)
  const byDayMap = new Map<string, { points: number; actions: number; people: Set<string> }>()
  for (const r of visible) {
    for (const k of METRIC_KEYS) counts[k] += r.counts[k]
    r.byHour.forEach((n, i) => { byHour[i] += n })
    for (const d of r.byDay) {
      let x = byDayMap.get(d.date)
      if (!x) { x = { points: 0, actions: 0, people: new Set() }; byDayMap.set(d.date, x) }
      x.points += d.points; x.actions += d.actions
      if (d.actions > 0) x.people.add(r.key)
    }
  }

  return {
    window: w,
    previous: prevW,
    timezone: s.timezone,
    country: opts.country || 'ALL',
    generatedAt: new Date().toISOString(),
    people: shown,
    team: {
      people: visible.filter(r => r.actions > 0).length,
      actions: visible.reduce((t, r) => t + r.actions, 0),
      points: round1(visible.reduce((t, r) => t + r.points, 0)),
      activeMinutes: visible.reduce((t, r) => t + r.activeMinutes, 0),
      onlineMinutes: visible.reduce((t, r) => t + r.onlineMinutes, 0),
      counts,
      byHour,
      byDay: Array.from(byDayMap, ([date, x]) => ({ date, points: round1(x.points), actions: x.actions, people: x.people.size })).sort((a, b) => a.date.localeCompare(b.date)),
      medianPoints: round1(med),
      prevPoints: round1(Array.from(prevPoints.values()).reduce((t, p) => t + p, 0)),
      prevPeople: prevPoints.size,
    },
    leaders,
    spotlight: {
      star: scored[0]?.key ?? null,
      mostImproved: improved ? { key: improved.key, deltaPct: improved.deltaPct ?? 0 } : null,
      earlyBird: early ? { key: early.key, minute: early.first as number } : null,
      lateOwl: late ? { key: late.key, minute: late.last as number } : null,
      marathon: marathon && marathon.activeMinutes > 0 ? { key: marathon.key, minutes: marathon.activeMinutes } : null,
    },
    warnings: cur.warnings,
    presenceOn: s.presence,
  }
}

/** One person's actions in a window, newest first, for the drawer timeline. */
export async function personTimeline(key: string, w: DayWindow, limit = 400): Promise<{ at: string; metric: MetricKey | null; text: string }[]> {
  const s = await getSettings()
  const { start, end } = boundsOf(w, s.timezone)
  const { acts } = await collectActs(start, end)
  return acts
    .filter(a => a.who === key)
    .slice(-limit)
    .reverse()
    .map(a => ({ at: a.at.toISOString(), metric: a.m, text: a.text }))
}
