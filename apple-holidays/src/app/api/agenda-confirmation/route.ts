/**
 * Agenda Confirmation desk — the left-hand queue. Read-only (SELECTs only).
 *
 * GET query params:
 *   from, to — yyyy-mm-dd arrival window (inclusive). Default: today … today + 10
 *              (the D-10 window). At most MAX_RANGE_DAYS apart.
 *   q        — booking ref / IS number / guest name. When given, the window is
 *              ignored and the 60 best matches across all dates come back.
 *
 * In window mode, last-minute files (sold D-4 or later) created in the last
 * RECENT_HOURS are pulled in too, even when they arrive outside the window.
 *
 * Same roles and country scope as the Reconfirmation desk.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiSuccess, buildApiError } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { localDate, shiftDate, daysBetween, tzOffsetMin } from '@/lib/reconfirmation/store'
import { buildViews, RELEASE_BOOKING_SELECT } from '@/lib/agenda-release/store'
import { STATE_META } from '@/lib/agenda-release/shared'
import { canSealAgenda } from '@/lib/agenda-confirm'
import { openAmendmentCounts } from '@/lib/agenda-amendment-alert'
import { bookingSourceOf } from '@/lib/booking-source'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { classifyLastMinute, LAST_MINUTE_TZ } from '@/lib/last-minute'
import { parseStatus, KEY as AUTOGEN_KEY } from '@/lib/agenda-auto-generate'
import {
  DEFAULT_AHEAD_DAYS, MAX_RANGE_DAYS, RECENT_HOURS,
  type QueuePayload, type QueueRow,
} from '@/lib/agenda-confirmation/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DEAD = ['CANCELLED', 'PENDING_CANCELLATION']
const YMD = /^\d{4}-\d{2}-\d{2}$/
const CONNECTED = new Set(['answered', 'done', 'completed'])

export async function GET(req: NextRequest) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer

  const sp = req.nextUrl.searchParams
  const today = localDate(330)
  const q = (sp.get('q') ?? '').trim()
  let from = sp.get('from') ?? ''
  let to = sp.get('to') ?? ''
  if (!YMD.test(from)) from = today
  if (!YMD.test(to)) to = shiftDate(from, DEFAULT_AHEAD_DAYS)
  if (daysBetween(from, to) < 0) return buildApiError('"to" is before "from"')
  if (daysBetween(from, to) > MAX_RANGE_DAYS) return buildApiError(`Pick at most ${MAX_RANGE_DAYS} days`)

  const countryWhere = viewer.countries ? { operationCountry: { in: viewer.countries as never[] } } : {}
  const select = {
    ...RELEASE_BOOKING_SELECT,
    createdAt: true, hotelOnly: true, flightOnly: true, fileHandler: true, tourDestination: true,
    tourAgenda: { select: { updatedAt: true, _count: { select: { items: true } } } },
  } as const

  const search = q.length >= 2
  const recentSince = new Date(Date.now() - RECENT_HOURS * 3_600_000)
  const bookings = search
    ? await prisma.booking.findMany({
      where: {
        status: { not: 'DRAFT' as never },
        ...countryWhere,
        OR: [
          { bookingRef: { contains: q } },
          { isNumber: { contains: q } },
          { passengers: { some: { name: { contains: q } } } },
        ],
      },
      select,
      orderBy: { arrivalDate: 'desc' },
      take: 60,
    })
    : await prisma.booking.findMany({
      where: {
        status: { not: 'DRAFT' as never },
        ...countryWhere,
        OR: [
          { arrivalDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) } },
          // Freshly sold files that still lie ahead — filtered to last-minute below.
          { createdAt: { gte: recentSince }, arrivalDate: { gte: new Date(`${shiftDate(today, -1)}T00:00:00.000Z`) } },
        ],
      },
      select,
      orderBy: [{ arrivalDate: 'asc' }, { bookingRef: 'asc' }],
      take: 1500,
    })

  const fromMs = Date.parse(`${from}T00:00:00Z`)
  const toMs = Date.parse(`${to}T23:59:59Z`)
  const kept = bookings.filter(b => {
    if (search) return true
    const t = b.arrivalDate.getTime()
    if (t >= fromMs && t <= toMs) return true
    return classifyLastMinute({ createdAt: b.createdAt, arrivalDate: b.arrivalDate, timeZone: LAST_MINUTE_TZ }).lastMinute
  })
  const refs = kept.map(b => b.bookingRef)

  const noChart = kept.filter(b => !b.tourAgenda?._count.items).map(b => AUTOGEN_KEY(b.bookingRef))
  const [views, tests, msgGroups, callRows, autogen, amended] = await Promise.all([
    buildViews(kept),
    testBookingGuestBlockRefs().then(r => new Set(r.map(x => x.toUpperCase()))).catch(() => new Set<string>()),
    refs.length
      ? prisma.whatsAppMessage.groupBy({
        by: ['bookingRef', 'direction'],
        where: { bookingRef: { in: refs } },
        _count: { _all: true },
        _max: { createdAt: true },
      }).catch(() => [])
      : Promise.resolve([]),
    refs.length
      ? prisma.tbl_te_call_schedule.findMany({
        where: { booking_ref: { in: refs }, attempts: { gt: 0 } },
        select: { booking_ref: true, status: true },
      }).catch(() => [])
      : Promise.resolve([]),
    noChart.length
      ? prisma.systemSetting.findMany({ where: { key: { in: noChart } }, select: { key: true, value: true } }).catch(() => [])
      : Promise.resolve([] as { key: string; value: string }[]),
    openAmendmentCounts(refs),
  ])

  const viewByRef = new Map(views.map(v => [v.ref.trim().toUpperCase(), v]))
  const msgs = new Map<string, QueueRow['messages']>()
  for (const g of msgGroups) {
    const k = g.bookingRef.trim().toUpperCase()
    const m = msgs.get(k) ?? { out: 0, in: 0, lastAt: null }
    if (g.direction === 'inbound' || g.direction === 'in') m.in += g._count._all
    else m.out += g._count._all
    const last = g._max.createdAt?.toISOString() ?? null
    if (last && (!m.lastAt || last > m.lastAt)) m.lastAt = last
    msgs.set(k, m)
  }
  const calls = new Map<string, QueueRow['calls']>()
  for (const c of callRows) {
    const k = c.booking_ref.trim().toUpperCase()
    const v = calls.get(k) ?? { placed: 0, answered: 0 }
    v.placed++
    if (CONNECTED.has(String(c.status).toLowerCase())) v.answered++
    calls.set(k, v)
  }
  const gen = new Map(autogen.map(r => [r.key.slice(AUTOGEN_KEY('').length).toUpperCase(), parseStatus(r.value)?.state ?? null]))

  const nowMs = Date.now()
  const rows: QueueRow[] = kept.map(b => {
    const REF = b.bookingRef.trim().toUpperCase()
    const v = viewByRef.get(REF)
    const arrival = b.arrivalDate.toISOString().slice(0, 10)
    const departure = b.departureDate.toISOString().slice(0, 10)
    const lm = classifyLastMinute({ createdAt: b.createdAt, arrivalDate: b.arrivalDate, timeZone: LAST_MINUTE_TZ })
    const state = v?.state ?? 'NOT_APPLICABLE'
    const meta = STATE_META[state]
    return {
      ref: b.bookingRef,
      isNumber: b.isNumber,
      guest: b.passengers[0]?.name ?? '—',
      agent: b.agent,
      channel: bookingSourceOf(b.agent),
      country: b.operationCountry,
      status: b.status,
      cancelled: DEAD.includes(b.status) || !!b.cancelledAt,
      arrival,
      departure,
      nights: Math.max(0, daysBetween(arrival, departure)),
      dMinus: daysBetween(localDate(tzOffsetMin(b.operationCountry, b.bookingRef)), arrival),
      pax: [b.paxAdults ? `${b.paxAdults}A` : '', b.paxChildren ? `${b.paxChildren}C` : '', b.paxInfants ? `${b.paxInfants}I` : '']
        .filter(Boolean).join(' ') || '—',
      paxTotal: b.paxAdults + b.paxChildren + b.paxInfants,
      createdAt: b.createdAt.toISOString(),
      leadDays: lm.leadDays,
      lastMinute: lm.lastMinute,
      isNew: nowMs - b.createdAt.getTime() < 24 * 3_600_000,
      hotelOnly: b.hotelOnly,
      flightOnly: b.flightOnly,
      isTest: tests.has(REF),
      fileHandler: b.fileHandler,
      destination: b.tourDestination,
      agendaItems: b.tourAgenda?._count.items ?? 0,
      agendaUpdatedAt: b.tourAgenda?.updatedAt?.toISOString() ?? null,
      agendaGen: gen.get(REF) ?? null,
      sealed: v?.sealed ?? null,
      amendedOpen: amended.get(REF) ?? 0,
      release: { state, short: meta.short, tone: meta.tone, headline: v?.headline ?? meta.label, dueDate: v?.dueDate ?? '' },
      messages: msgs.get(REF) ?? { out: 0, in: 0, lastAt: null },
      calls: calls.get(REF) ?? { placed: 0, answered: 0 },
    }
  })

  const payload: QueuePayload = {
    rows,
    today,
    from,
    to,
    mode: search ? 'search' : 'window',
    canSeal: canSealAgenda(viewer.role),
    generatedAt: new Date().toISOString(),
  }
  return buildApiSuccess(payload)
}
