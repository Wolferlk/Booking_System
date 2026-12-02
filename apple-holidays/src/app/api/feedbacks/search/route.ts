/**
 * Booking search for the Feedbacks explorer.
 *
 * Answers "which bookings match what I typed, and did any of them actually
 * leave feedback?" — the second half is what makes it useful, because a ref
 * with no feedback is a dead end and the picker should say so before the user
 * clicks it.
 *
 * Read-only. GET only.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { BookingStatus, Prisma } from '@prisma/client'
import { bookingSourceWhere } from '@/lib/booking-source'
import { resolveViewer } from '../scope'

export const dynamic = 'force-dynamic'

const MAX_RESULTS = 40
const MAX_LIMIT = 200

/** Statuses a complaint is closed in — anything else counts as open. */
const CLOSED_ALERT = ['resolved', 'closed', 'done', 'dismissed']

/**
 * Feedback-kind filters. A booking matches when it has ANY of the chosen kinds
 * (OR). `any` alone = any kind at all; `none` = nothing at all and wins.
 */
const FEEDBACK_KINDS = [
  'any', 'none', 'reconfirm', 'onground', 'posttour', 'form', 'desk',
  'complaint', 'openComplaint', 'highComplaint',
] as const
type FeedbackKind = typeof FEEDBACK_KINDS[number]
type TableKind = Exclude<FeedbackKind, 'any' | 'none' | 'form' | 'desk'>

const SORTS = {
  arrival_desc: { arrivalDate: 'desc' },
  arrival_asc: { arrivalDate: 'asc' },
  departure_desc: { departureDate: 'desc' },
  created_desc: { createdAt: 'desc' },
  created_asc: { createdAt: 'asc' },
} as const satisfies Record<string, Prisma.BookingOrderByWithRelationInput>
type SortKey = keyof typeof SORTS

const CANCELLED_STATUSES: BookingStatus[] = ['CANCELLED', 'PENDING_CANCELLATION']

/** `YYYY-MM-DD` → start / end of that day (UTC, matching how trip dates are stored). */
function dayStart(v: string | null): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) ? null : d
}
function dayEnd(v: string | null): Date | null {
  const d = dayStart(v)
  return d ? new Date(d.getTime() + 86_400_000 - 1) : null
}
function range(from: Date | null, to: Date | null): Prisma.DateTimeFilter | null {
  if (!from && !to) return null
  return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) }
}

/** Distinct booking refs that have at least one row of one feedback source. */
async function refsWith(kind: TableKind): Promise<string[]> {
  switch (kind) {
    case 'reconfirm':
      return (await prisma.tbl_te_reconfirmation.findMany({ distinct: ['booking_ref'], select: { booking_ref: true } })).map(r => r.booking_ref)
    case 'onground':
      return (await prisma.tbl_te_feedback.findMany({ distinct: ['booking_ref'], select: { booking_ref: true } })).map(r => r.booking_ref)
    case 'posttour':
      return (await prisma.tbl_te_post_tour.findMany({ distinct: ['booking_ref'], select: { booking_ref: true } })).map(r => r.booking_ref)
    case 'complaint':
    case 'openComplaint':
    case 'highComplaint': {
      const rows = await prisma.tbl_te_important_alerts.findMany({
        where: {
          booking_ref: { not: null },
          ...(kind === 'openComplaint' ? { status: { notIn: CLOSED_ALERT } } : {}),
          ...(kind === 'highComplaint' ? { severity: 'high' } : {}),
        },
        distinct: ['booking_ref'],
        select: { booking_ref: true },
      })
      return rows.map(r => r.booking_ref as string)
    }
  }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const scope = await resolveViewer(sp.get('country'))
  if (!scope.ok) return buildApiError(scope.error, scope.status)

  const q = sp.get('q')?.trim() ?? ''
  const limit = Math.min(Number(sp.get('limit')) || MAX_RESULTS, MAX_LIMIT)

  // Feedback kinds — the old `withFeedback=1` is kept as an alias for `any`.
  const kinds = new Set<FeedbackKind>(
    (sp.get('feedback') ?? '').split(',').map(s => s.trim())
      .filter((s): s is FeedbackKind => (FEEDBACK_KINDS as readonly string[]).includes(s)),
  )
  if (sp.get('withFeedback') === '1') kinds.add('any')

  const rawSort = sp.get('sort') ?? ''
  const sortKey: SortKey = rawSort in SORTS ? (rawSort as SortKey) : 'arrival_desc'

  const and: Prisma.BookingWhereInput[] = []

  if (scope.viewer.countries) and.push({ operationCountry: { in: scope.viewer.countries } })

  if (q) {
    and.push({
      OR: [
        { bookingRef: { contains: q } },
        { isNumber: { contains: q } },
        { dealName: { contains: q } },
        { agent: { contains: q } },
        { tourDestination: { contains: q } },
        { passengers: { some: { name: { contains: q } } } },
      ],
    })
  }

  // Travel dates. `overlap` = on tour at any point in the range; `arrival` /
  // `departure` = that end of the trip falls inside it.
  const travelFrom = dayStart(sp.get('travelFrom'))
  const travelTo = dayEnd(sp.get('travelTo'))
  const travelMode = sp.get('travelMode')
  const travel = range(travelFrom, travelTo)
  if (travel) {
    if (travelMode === 'arrival') and.push({ arrivalDate: travel })
    else if (travelMode === 'departure') and.push({ departureDate: travel })
    else {
      if (travelTo) and.push({ arrivalDate: { lte: travelTo } })
      if (travelFrom) and.push({ departureDate: { gte: travelFrom } })
    }
  }

  const created = range(dayStart(sp.get('createdFrom')), dayEnd(sp.get('createdTo')))
  if (created) and.push({ createdAt: created })

  // Status: one exact status, or the `__active` / `__cancelled` groups.
  const status = sp.get('status')
  if (status === '__active') and.push({ status: { notIn: CANCELLED_STATUSES } })
  else if (status === '__cancelled') and.push({ status: { in: CANCELLED_STATUSES } })
  else if (status && (Object.values(BookingStatus) as string[]).includes(status)) and.push({ status: status as BookingStatus })

  const channel = sp.get('channel')
  const channelWhere = bookingSourceWhere(channel === 'B2C' || channel === 'B2B' ? channel : null)
  if (channelWhere) and.push(channelWhere as Prisma.BookingWhereInput)

  // Feedback filters run in the database so they search every booking in
  // scope, not just the page of results already fetched.
  if (kinds.has('none')) {
    const lists = await Promise.all((['reconfirm', 'onground', 'posttour', 'complaint'] as TableKind[]).map(refsWith))
    const withAny = Array.from(new Set(lists.flat()))
    and.push({ guestFeedback: { is: null } }, { customerFeedback: { is: null } })
    if (withAny.length) and.push({ bookingRef: { notIn: withAny } })
  } else if (kinds.size) {
    // Specific kinds narrow the list; `any` on its own means every kind. (Every
    // specific kind already implies "left feedback", so `any` adds nothing to them.)
    const specific = Array.from(kinds).filter(k => k !== 'any')
    const wanted = new Set<FeedbackKind>(specific.length ? specific : ['reconfirm', 'onground', 'posttour', 'form', 'desk', 'complaint'])
    const or: Prisma.BookingWhereInput[] = []
    if (wanted.has('form')) or.push({ guestFeedback: { isNot: null } })
    if (wanted.has('desk')) or.push({ customerFeedback: { isNot: null } })
    const tableKinds = Array.from(wanted).filter((k): k is TableKind => !['any', 'none', 'form', 'desk'].includes(k))
    const refs = Array.from(new Set((await Promise.all(tableKinds.map(refsWith))).flat()))
    if (refs.length) or.push({ bookingRef: { in: refs } })
    // Nothing can match → keep the query valid but empty.
    and.push(or.length ? { OR: or } : { bookingRef: { in: [] } })
  }

  const where: Prisma.BookingWhereInput = and.length ? { AND: and } : {}

  const [bookings, matching] = await Promise.all([
    prisma.booking.findMany({
      where,
      select: {
        bookingRef: true, isNumber: true, agent: true, status: true,
        operationCountry: true, tourDestination: true,
        arrivalDate: true, departureDate: true, createdAt: true,
        paxAdults: true, paxChildren: true, paxInfants: true,
        passengers: { where: { isLead: true }, take: 1, select: { name: true } },
        guestFeedback: { select: { id: true } },
        customerFeedback: { select: { rating: true } },
        _count: { select: { contactLogs: true } },
      },
      orderBy: [SORTS[sortKey], { bookingRef: 'desc' }],
      take: limit,
    }),
    prisma.booking.count({ where }),
  ])

  const refs = bookings.map(b => b.bookingRef)

  // Which of these actually have call feedback — three cheap grouped counts
  // rather than a per-booking query.
  const [onGround, reconfirm, postTour, alerts] = refs.length
    ? await Promise.all([
        prisma.tbl_te_feedback.groupBy({ by: ['booking_ref'], where: { booking_ref: { in: refs } }, _count: { _all: true } }),
        prisma.tbl_te_reconfirmation.groupBy({ by: ['booking_ref'], where: { booking_ref: { in: refs } }, _count: { _all: true } }),
        prisma.tbl_te_post_tour.groupBy({ by: ['booking_ref'], where: { booking_ref: { in: refs } }, _count: { _all: true } }),
        prisma.tbl_te_important_alerts.findMany({
          where: { booking_ref: { in: refs } },
          select: { booking_ref: true, status: true, severity: true },
        }),
      ])
    : [[], [], [], []]

  const countOf = (rows: { booking_ref: string | null; _count: { _all: number } }[]) =>
    new Map(rows.filter(r => r.booking_ref).map(r => [r.booking_ref as string, r._count._all]))

  const onGroundBy = countOf(onGround)
  const reconfirmBy = countOf(reconfirm)
  const postTourBy = countOf(postTour)

  const alertsBy = new Map<string, { total: number; open: number; high: number }>()
  for (const a of alerts) {
    if (!a.booking_ref) continue
    const e = alertsBy.get(a.booking_ref) ?? { total: 0, open: 0, high: 0 }
    e.total += 1
    if (!CLOSED_ALERT.includes(String(a.status).toLowerCase())) e.open += 1
    if (String(a.severity).toLowerCase() === 'high') e.high += 1
    alertsBy.set(a.booking_ref, e)
  }

  const results = bookings.map(b => {
    const calls = (onGroundBy.get(b.bookingRef) ?? 0) + (reconfirmBy.get(b.bookingRef) ?? 0) + (postTourBy.get(b.bookingRef) ?? 0)
    const alert = alertsBy.get(b.bookingRef) ?? { total: 0, open: 0, high: 0 }
    return {
      bookingRef: b.bookingRef,
      isNumber: b.isNumber,
      clientName: b.passengers[0]?.name ?? null,
      agent: b.agent,
      status: b.status,
      operationCountry: b.operationCountry,
      tourDestination: b.tourDestination,
      arrivalDate: b.arrivalDate.toISOString(),
      departureDate: b.departureDate.toISOString(),
      createdAt: b.createdAt.toISOString(),
      pax: b.paxAdults + b.paxChildren + b.paxInfants,
      signals: {
        calls,
        onGroundCalls: onGroundBy.get(b.bookingRef) ?? 0,
        reconfirmCalls: reconfirmBy.get(b.bookingRef) ?? 0,
        postTourCalls: postTourBy.get(b.bookingRef) ?? 0,
        form: !!b.guestFeedback,
        deskNote: !!b.customerFeedback,
        contactLogs: b._count.contactLogs,
        complaints: alert.total,
        openComplaints: alert.open,
        highComplaints: alert.high,
      },
      hasFeedback: calls > 0 || !!b.guestFeedback || !!b.customerFeedback || alert.total > 0,
    }
  })

  return buildApiSuccess({
    results,
    /** Bookings matching every filter — `results` is the first `limit` of them. */
    total: matching,
    query: q,
    /** Only all-country viewers may switch country; for anyone else it is ignored. */
    canPickCountry: scope.viewer.canPickCountry,
  })
}
