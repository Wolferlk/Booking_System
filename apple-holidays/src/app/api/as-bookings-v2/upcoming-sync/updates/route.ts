/**
 * Upcoming Arrivals update check — what changed, and what is waiting.
 *
 *   GET ?range=today|yesterday|7d   → bookings refreshed from AppleSystem in that
 *                                     range (any path: daily check, pre-arrival,
 *                                     parity check or manual), with before → after
 *   GET ?range=review               → updates found but held back, for a person
 *
 * Read-only.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { prisma } from '@/lib/prisma'
import { dateInTz, shiftDay, listUpdatesBetween, getPendingUpdates } from '@/lib/as-update-log'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT' || !hasPermission(session.user.role, 'booking:create')) {
    return buildApiError('Forbidden', 403)
  }

  const range = req.nextUrl.searchParams.get('range') ?? 'yesterday'
  try {
    if (range === 'review') {
      const held = Array.from((await getPendingUpdates()).values())
      // Trip dates + status from OPS, so the list can put what still matters
      // (arriving soon / on tour) first and park trips that are already over.
      const rows = held.length
        ? await prisma.booking.findMany({
            where: { bookingRef: { in: held.map((p) => p.bookingRef) } },
            select: { bookingRef: true, arrivalDate: true, departureDate: true, status: true, agent: true },
          })
        : []
      const byRef = new Map(rows.map((r) => [r.bookingRef, r]))
      const today = dateInTz()
      const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)
      const pending = held
        .map((p) => {
          const b = byRef.get(p.bookingRef)
          const arrival = ymd(b?.arrivalDate) ?? p.arrival ?? null
          const departure = ymd(b?.departureDate)
          const ended = !!departure && departure < today
          const cancelled = b?.status === 'CANCELLED'
          return { ...p, arrival, departure, agent: b?.agent ?? null, status: b?.status ?? null, ended: ended || cancelled, cancelled }
        })
        // Soonest arrival first; ended / cancelled trips last.
        .sort((a, b) => Number(a.ended) - Number(b.ended) || (a.arrival ?? '9999').localeCompare(b.arrival ?? '9999') || b.at.localeCompare(a.at))
      return buildApiSuccess({ range, pending })
    }
    const today = dateInTz()
    const [from, to] =
      range === 'today' ? [today, today]
        : range === '7d' ? [shiftDay(today, -6), today]
        : [shiftDay(today, -1), shiftDay(today, -1)]
    return buildApiSuccess({ range, from, to, updates: await listUpdatesBetween(from, to) })
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not load updates', 500)
  }
}
