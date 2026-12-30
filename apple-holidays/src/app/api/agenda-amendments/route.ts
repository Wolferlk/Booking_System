/**
 * Bookings amended after Travel Experience confirmed (locked) their agenda,
 * still open — for the Agenda Confirmation desk popup + side notifications
 * and the All Bookings poster. Read-only; see lib/agenda-amendment-alert.ts.
 *
 *   GET                → { items: AmendFeedItem[], testCount, canAck }  (test bookings left out)
 *   GET ?tests=include → the same with test bookings in, marked `isTest`
 *                        (the poster's "Show tests" switch)
 *
 * `fresh > 0` = nobody acknowledged it yet (the loud state). Acknowledge /
 * close go through POST /api/bookings/[ref]/agenda/confirm (action ack / review).
 * Country-scoped like every booking list; cancelled-and-past trips are left out.
 */
import type { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { countryScope } from '@/lib/country-detection'
import { canSealAgenda } from '@/lib/agenda-confirm'
import { listOpenAmendmentFeed } from '@/lib/agenda-amendment-alert'
import type { AmendFeedItem } from '@/lib/agenda-amendments-shared'
import { getPendingUpdates } from '@/lib/as-update-log'
import { testBookingWhere } from '@/lib/test-bookings'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'


const DAY = 86_400_000

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT') return buildApiError('Forbidden', 403)

  const feed = await listOpenAmendmentFeed()
  if (!feed.length) return buildApiSuccess({ items: [], testCount: 0, canAck: canSealAgenda(role) })

  const userCountry = session.user.country as string | undefined
  const scope = canSeeAllCountries(role, (userCountry ?? 'ALL') as never) ? null : countryScope(userCountry)

  const refs = feed.map(f => f.ref)
  // Bookings on the test register stay out, as on All Bookings (fail-open:
  // an unreadable register hides nothing).
  // They are still counted, so the poster can offer its "Show tests" switch.
  const includeTests = req.nextUrl.searchParams.get('tests') === 'include'
  const testRefs = new Set((await testBookingWhere('exclude')).refs)
  const [bookings, pending] = await Promise.all([
    prisma.booking.findMany({
      where: {
        AND: [
          { bookingRef: { in: refs } },
          ...(scope ? [{ operationCountry: { in: scope as never[] } }] : []),
        ],
      },
      select: {
        bookingRef: true, isNumber: true, agent: true, operationCountry: true, status: true,
        arrivalDate: true, departureDate: true,
        passengers: { where: { isLead: true }, take: 1, select: { name: true } },
      },
    }),
    getPendingUpdates(refs).catch(() => new Map()),
  ])
  const byRef = new Map(bookings.map(b => [b.bookingRef.trim().toUpperCase(), b]))

  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  const todayMs = Date.parse(`${today}T00:00:00Z`)

  const items: AmendFeedItem[] = []
  let testCount = 0
  for (const f of feed) {
    const b = byRef.get(f.ref.toUpperCase())
    if (!b) continue // other country, or the booking is gone
    const departure = b.departureDate.toISOString().slice(0, 10)
    if (departure < today) continue // trip is over — nothing left to update
    const isTest = testRefs.has(b.bookingRef)
    if (isTest) {
      testCount++
      if (!includeTests) continue
    }
    const arrival = b.arrivalDate.toISOString().slice(0, 10)
    items.push({
      ...f,
      bookingRef: b.bookingRef,
      isNumber: b.isNumber,
      guest: b.passengers[0]?.name ?? null,
      agent: b.agent,
      country: b.operationCountry,
      status: b.status,
      arrival,
      departure,
      dMinus: Math.round((Date.parse(`${arrival}T00:00:00Z`) - todayMs) / DAY),
      asPending: pending.has(b.bookingRef) || pending.has(b.bookingRef.toUpperCase()),
      ...(isTest ? { isTest: true } : {}),
    })
  }
  // Unacknowledged first, then nearest arrival.
  items.sort((a, b) => (b.fresh > 0 ? 1 : 0) - (a.fresh > 0 ? 1 : 0) || a.dMinus - b.dMinus)
  return buildApiSuccess({ items, testCount, canAck: canSealAgenda(role) })
}
