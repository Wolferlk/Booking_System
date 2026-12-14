/**
 * D-7 amendments — a booking changed inside the last week before (or during)
 * the tour, and the team has to be told, the same way as a last-minute booking.
 *
 * An amendment a month out is routine. The same amendment five days before the
 * guest lands means hotels, drivers, tickets and the confirmed agenda may all
 * already be committed against the old version — and the failure that ruins it
 * is the same as for a late sale: nobody noticed.
 *
 * Source: every amendment path already funnels through `noteAmendment()`
 * (agenda-amendment-alert.ts) — Apple System updates applied, Apple System
 * amendments found but held back, Aahaas store re-versions, staff edits to
 * dates / pax / flights / hotels, cancellations. That function calls
 * `noteD7Amendment()` first, for every booking (sealed or not).
 *
 * The rule:   the guest has not left yet (departure ≥ today) AND
 *             arrival is 7 days or fewer away (on tour counts too).
 *
 * Storage: one `system_settings` row per booking, key `d7_amend:<REF>`, JSON
 * below. No schema change. Acknowledging is team-wide, like the last-minute
 * alert: somebody has picked the change up. A new change after that alerts
 * again.
 *
 * Never throws on the write side: an alert must not fail the booking save /
 * sync that caused it.
 *
 * Email: each NEW change is also mailed through Settings → Alert Auto Mail
 * (lib/alert-mail, issue type "D-7 Amendment") — To / CC / file handler /
 * countries / how close live there. Repeats are counted here, so not re-mailed.
 */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import { canSeeAllCountries } from '@/lib/rbac'
import { userCountryScope } from '@/lib/country-detection'
import { DEFAULT_REPORT_TZ, dateInTz } from '@/lib/reports/report-window'
import type { Prisma, UserRole } from '@prisma/client'
import type { OperationCountry } from '@/lib/country-detection'

export const D7_WINDOW_DAYS = 7
export const D7_KEY_PREFIX = 'd7_amend:'
const keyOf = (ref: string) => `${D7_KEY_PREFIX}${ref.trim().toUpperCase()}`

const TZ = DEFAULT_REPORT_TZ
const DAY_MS = 86_400_000
/** Items kept per booking. */
const MAX_KEPT = 30
/** The same change found again (a daily check re-finding a held amendment) is counted, not re-alerted, for this long. */
const SAME_WINDOW_MS = 7 * DAY_MS
const MAX_BOOKINGS = 400
const MAX_NOTE = 600

export type D7Tier = 'CRITICAL' | 'URGENT' | 'NOTICE'

export interface D7Change { field: string; from: string | null; to: string | null }

export interface D7AmendmentItem {
  id: string
  source: string
  summary: string
  changes: D7Change[]
  by: string | null
  at: string
  lastAt: string
  times: number
  /** Days from the change to arrival when it was made (negative = on tour). */
  daysBefore: number
  ackedBy: string | null
  ackedAt: string | null
  ackNote?: string | null
}

interface D7Row { items: D7AmendmentItem[] }

export interface D7AmendmentAlert {
  bookingRef: string
  leadName: string | null
  agent: string | null
  fileHandler: string | null
  status: string
  operationCountry: string | null
  arrivalDate: string
  departureDate: string
  /** Days from today to arrival; ≤ 0 = arrives today / on tour. */
  daysToArrival: number
  onTour: boolean
  tier: D7Tier
  /** Open (unacknowledged) changes, newest first. */
  items: D7AmendmentItem[]
}

export interface D7AmendmentFeed {
  alerts: D7AmendmentAlert[]
  today: string
  truncated: boolean
}

export interface D7Viewer { role: UserRole; country?: string | null; countries?: string[] | null }

const parse = (raw: string | null | undefined): D7Row => {
  if (!raw) return { items: [] }
  try {
    const v = JSON.parse(raw) as Partial<D7Row>
    return { items: Array.isArray(v.items) ? v.items : [] }
  } catch { return { items: [] } }
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

export function d7TierFor(daysToArrival: number): D7Tier {
  if (daysToArrival <= 1) return 'CRITICAL'
  if (daysToArrival <= 3) return 'URGENT'
  return 'NOTICE'
}

// ── Recording ───────────────────────────────────────────────────────────────

export interface D7AmendmentInput {
  source: string
  summary: string
  changes?: { field: string; from: string | null; to: string | null }[]
  by?: { id?: string | null; name?: string | null } | null
}

/**
 * File a D-7 amendment for `ref` when the booking is inside the window.
 * Returns true when a new alert was filed. Never throws.
 */
export async function noteD7Amendment(ref: string | null | undefined, input: D7AmendmentInput): Promise<boolean> {
  if (!ref) return false
  try {
    const booking = await prisma.booking.findFirst({
      where: { bookingRef: ref },
      select: { bookingRef: true, arrivalDate: true, departureDate: true },
    })
    if (!booking) return false
    const today = dateInTz(new Date(), TZ)
    const daysToArrival = daysBetween(today, dayKey(booking.arrivalDate))
    const departed = daysBetween(today, dayKey(booking.departureDate)) < 0
    if (departed || daysToArrival > D7_WINDOW_DAYS) return false

    const key = keyOf(booking.bookingRef)
    const row = parse((await prisma.systemSetting.findUnique({ where: { key } }))?.value)
    const now = new Date().toISOString()
    const summary = input.summary.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Booking amended'
    const source = input.source.slice(0, 60)

    const same = row.items.find(i => i.source === source && i.summary === summary
      && Date.now() - Date.parse(i.at) < SAME_WINDOW_MS)
    if (same) {
      same.lastAt = now
      same.times += 1
      await prisma.systemSetting.update({ where: { key }, data: { value: JSON.stringify(row) } })
      return false
    }

    const item: D7AmendmentItem = {
      id: randomUUID(),
      source,
      summary,
      changes: (input.changes ?? []).slice(0, 15).map(c => ({
        field: String(c.field).slice(0, 80),
        from: c.from == null ? null : String(c.from).slice(0, 160),
        to: c.to == null ? null : String(c.to).slice(0, 160),
      })),
      by: input.by?.name?.trim() || null,
      at: now,
      lastAt: now,
      times: 1,
      daysBefore: daysToArrival,
      ackedBy: null,
      ackedAt: null,
    }
    const value = JSON.stringify({ items: [item, ...row.items].slice(0, MAX_KEPT) })
    await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })

    // Settings → Alert Auto Mail: email the new change in the background (off /
    // no recipients = nothing sent). The caller never waits on Graph.
    const otherOpen = row.items.filter(i => !i.ackedAt).slice(0, 6)
      .map(i => ({ summary: i.summary, source: i.source, at: i.at }))
    void import('@/lib/alert-mail/send')
      .then(m => m.sendD7AlertMail(booking.bookingRef, item, otherOpen))
      .catch(err => console.warn('[d7-amend] alert mail failed (non-fatal):', err instanceof Error ? err.message : err))
    return true
  } catch (err) {
    console.warn('[d7-amend] note failed (non-fatal):', err instanceof Error ? err.message : err)
    return false
  }
}

// ── The feed ────────────────────────────────────────────────────────────────

function scopeWhere(viewer: D7Viewer, today: string): Prisma.BookingWhereInput {
  const todayStart = new Date(`${today}T00:00:00.000Z`)
  const where: Prisma.BookingWhereInput = {
    arrivalDate: { lte: new Date(todayStart.getTime() + D7_WINDOW_DAYS * DAY_MS) },
    departureDate: { gte: todayStart },
  }
  if (!canSeeAllCountries(viewer.role, viewer.country as OperationCountry)) {
    const scope = userCountryScope(viewer.country, viewer.countries)
    if (scope) where.operationCountry = { in: scope }
  }
  return where
}

/**
 * Bookings in the D-7 window (not departed yet) with an amendment nobody has
 * acknowledged, nearest arrival first. Country-scoped like the bookings list.
 */
export async function listD7Amendments(viewer: D7Viewer): Promise<D7AmendmentFeed> {
  const today = dateInTz(new Date(), TZ)
  if (viewer.role === 'CLIENT') return { alerts: [], today, truncated: false }

  const bookings = await prisma.booking.findMany({
    where: scopeWhere(viewer, today),
    orderBy: { arrivalDate: 'asc' },
    take: MAX_BOOKINGS,
    select: {
      bookingRef: true, agent: true, fileHandler: true, status: true, operationCountry: true,
      arrivalDate: true, departureDate: true,
      passengers: { where: { isLead: true }, take: 1, select: { name: true } },
    },
  })
  if (!bookings.length) return { alerts: [], today, truncated: false }

  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: bookings.map(b => keyOf(b.bookingRef)) } },
    select: { key: true, value: true },
  })
  const byRef = new Map(rows.map(r => [r.key.slice(D7_KEY_PREFIX.length), parse(r.value)]))

  const alerts: D7AmendmentAlert[] = []
  for (const b of bookings) {
    const row = byRef.get(b.bookingRef.trim().toUpperCase())
    const open = (row?.items ?? []).filter(i => !i.ackedAt)
    if (!open.length) continue
    const daysToArrival = daysBetween(today, dayKey(b.arrivalDate))
    alerts.push({
      bookingRef: b.bookingRef,
      leadName: b.passengers[0]?.name ?? null,
      agent: b.agent,
      fileHandler: b.fileHandler,
      status: b.status,
      operationCountry: b.operationCountry,
      arrivalDate: b.arrivalDate.toISOString(),
      departureDate: b.departureDate.toISOString(),
      daysToArrival,
      onTour: daysToArrival < 0,
      tier: d7TierFor(daysToArrival),
      items: open,
    })
  }
  return { alerts, today, truncated: bookings.length >= MAX_BOOKINGS }
}

// ── The board (permanent header icon) ───────────────────────────────────────

/** Days after departure a finished tour stays on the board. */
const BOARD_KEEP_DAYS = 3
/** Changes older than this drop off the board. */
const BOARD_ITEM_DAYS = 14

export interface D7BoardRow {
  bookingRef: string
  leadName: string | null
  agent: string | null
  operationCountry: string | null
  arrivalDate: string
  departureDate: string
  daysToArrival: number
  onTour: boolean
  /** Tour already over (kept a few days so the week stays visible). */
  departed: boolean
  tier: D7Tier
  openCount: number
  /** Every recent change, newest first, acknowledged ones included. */
  items: D7AmendmentItem[]
  lastChangeAt: string
  /** Set when nothing is open: who took the latest change, and when. */
  acknowledgedBy: string | null
  acknowledgedAt: string | null
}

export interface D7Board {
  rows: D7BoardRow[]
  summary: { total: number; outstanding: number; critical: number; onTour: number }
  window: { from: string; to: string }
}

/**
 * Every booking in the D-7 window (plus tours that finished in the last few
 * days) with a recent amendment, acknowledged or not. Read-only: it answers
 * "what changed late this week, and who has it?" after the popup is cleared.
 */
export async function listD7Board(viewer: D7Viewer): Promise<D7Board> {
  const today = dateInTz(new Date(), TZ)
  const todayStart = new Date(`${today}T00:00:00.000Z`)
  const from = dayKey(new Date(todayStart.getTime() - BOARD_KEEP_DAYS * DAY_MS))
  const to = dayKey(new Date(todayStart.getTime() + D7_WINDOW_DAYS * DAY_MS))
  const empty: D7Board = { rows: [], summary: { total: 0, outstanding: 0, critical: 0, onTour: 0 }, window: { from, to } }
  if (viewer.role === 'CLIENT') return empty

  const where = scopeWhere(viewer, today)
  where.departureDate = { gte: new Date(`${from}T00:00:00.000Z`) }
  const bookings = await prisma.booking.findMany({
    where,
    orderBy: { arrivalDate: 'asc' },
    take: MAX_BOOKINGS,
    select: {
      bookingRef: true, agent: true, operationCountry: true, arrivalDate: true, departureDate: true,
      passengers: { where: { isLead: true }, take: 1, select: { name: true } },
    },
  })
  if (!bookings.length) return empty

  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: bookings.map(b => keyOf(b.bookingRef)) } },
    select: { key: true, value: true },
  })
  const byRef = new Map(rows.map(r => [r.key.slice(D7_KEY_PREFIX.length), parse(r.value)]))
  const cutoff = Date.now() - BOARD_ITEM_DAYS * DAY_MS

  const out: D7BoardRow[] = []
  for (const b of bookings) {
    const items = (byRef.get(b.bookingRef.trim().toUpperCase())?.items ?? [])
      .filter(i => i.ackedAt == null || Date.parse(i.lastAt || i.at) >= cutoff)
      .sort((x, y) => Date.parse(y.lastAt || y.at) - Date.parse(x.lastAt || x.at))
    if (!items.length) continue
    const daysToArrival = daysBetween(today, dayKey(b.arrivalDate))
    const departed = daysBetween(today, dayKey(b.departureDate)) < 0
    const openCount = items.filter(i => !i.ackedAt).length
    const latestAck = openCount ? null : items.find(i => i.ackedAt) ?? null
    out.push({
      bookingRef: b.bookingRef,
      leadName: b.passengers[0]?.name ?? null,
      agent: b.agent,
      operationCountry: b.operationCountry,
      arrivalDate: b.arrivalDate.toISOString(),
      departureDate: b.departureDate.toISOString(),
      daysToArrival,
      onTour: daysToArrival < 0 && !departed,
      departed,
      tier: d7TierFor(daysToArrival),
      openCount,
      items,
      lastChangeAt: items[0].lastAt || items[0].at,
      acknowledgedBy: latestAck?.ackedBy ?? null,
      acknowledgedAt: latestAck?.ackedAt ?? null,
    })
  }
  return {
    rows: out,
    summary: {
      total: out.length,
      outstanding: out.filter(r => r.openCount > 0 && !r.departed).length,
      critical: out.filter(r => r.tier === 'CRITICAL' && !r.departed).length,
      onTour: out.filter(r => r.onTour).length,
    },
    window: { from, to },
  }
}

// ── Acknowledging ───────────────────────────────────────────────────────────

/**
 * Mark every open change on these bookings as seen. Only bookings in the
 * caller's own feed are touched, so one desk cannot silence another's.
 * Errors are not swallowed — the operator must know if it did not save.
 */
export async function acknowledgeD7(
  refs: string[] | 'all',
  actor: { name?: string | null },
  viewer: D7Viewer,
  note?: string | null,
): Promise<{ acknowledged: string[] }> {
  if (viewer.role === 'CLIENT') return { acknowledged: [] }
  const feed = await listD7Amendments(viewer)
  const wanted = refs === 'all' ? null : new Set(refs.map(r => r.trim().toUpperCase()))
  const targets = feed.alerts.filter(a => !wanted || wanted.has(a.bookingRef.trim().toUpperCase()))
  const at = new Date().toISOString()
  const cleanNote = note?.trim().slice(0, MAX_NOTE) || null
  const done: string[] = []
  for (const t of targets) {
    const key = keyOf(t.bookingRef)
    const row = parse((await prisma.systemSetting.findUnique({ where: { key } }))?.value)
    let n = 0
    for (const i of row.items) {
      if (!i.ackedAt) { i.ackedAt = at; i.ackedBy = actor.name ?? null; i.ackNote = cleanNote; n++ }
    }
    if (!n) continue
    await prisma.systemSetting.update({ where: { key }, data: { value: JSON.stringify(row) } })
    done.push(t.bookingRef)
  }
  return { acknowledged: done }
}
