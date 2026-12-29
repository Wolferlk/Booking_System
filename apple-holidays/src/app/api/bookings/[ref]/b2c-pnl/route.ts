/**
 * GET /api/bookings/[ref]/b2c-pnl — the Accounts system's P&L for an Aahaas
 * B2C booking, exactly as the Accounts "B2C PNL" modal shows it (sale = what
 * the customer was charged, transport and service charges in, every amount at
 * the order-time rate). See src/lib/b2c-accounts-pnl.ts.
 *
 * READ-ONLY on both sides. `?fresh=1` skips the 60-second cache.
 *
 * Answers `{ b2c: false }` (200) for a booking that did not come from the
 * store, so pages can ask without knowing first; `{ b2c: true, available:
 * false, message }` when Accounts has no row for the order yet.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess, isClientPortalUnlocked } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isB2cOriginBooking } from '@/lib/b2c-booking-sync'
import { loadB2cBookingForOrder } from '@/lib/b2c-order-access'
import { loadB2cAccountsPnl } from '@/lib/b2c-accounts-pnl'
import { fetchOrderTransportJourneys } from '@/lib/b2c-db'
import { accountsAppUrl } from '@/lib/accounts-b2c-client'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  // Cost and profit: the same gate as every other P&L read.
  if (role === 'CLIENT' || !hasPermission(role, 'pnl:read')) return buildApiError('Forbidden', 403)

  const probe = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { id: true, agent: true, arrivalDate: true },
  })
  if (!probe) return buildApiError('Booking not found', 404)
  // Same rule as GET /api/bookings/[ref]: Ground sees no P&L before the portal unlocks.
  if ((role === 'GT_USER' || role === 'GT_VN_USER') && !isClientPortalUnlocked(probe.arrivalDate)) {
    return buildApiError('Forbidden', 403)
  }
  if (!(await isB2cOriginBooking(probe.id, probe.agent))) return buildApiSuccess({ b2c: false })

  // Country scope + which store order (same gate as the B2C order panel).
  const gate = await loadB2cBookingForOrder(params.ref, session)
  if ('error' in gate) return gate.error
  const { booking } = gate

  const accountsUrl = `${accountsAppUrl()}/b2c/pnl?search=${booking.baseOrderId}`

  try {
    let result = await loadB2cAccountsPnl(booking.baseOrderId, {
      fresh: req.nextUrl.searchParams.get('fresh') === '1',
    })
    // Priced from an older version than the booking is on now (AHS-16968:
    // amended into #16969, P&L still on #16968). A cached copy may simply be
    // old, so ask Accounts once more before showing it.
    const pricedFrom = (r: typeof result) =>
      r.status === 'none' ? null : (r.data.detail.live_order_id || r.data.detail.order_id || booking.baseOrderId)
    const before = pricedFrom(result)
    if (before != null && before < booking.orderId && req.nextUrl.searchParams.get('fresh') !== '1') {
      result = await loadB2cAccountsPnl(booking.baseOrderId, { fresh: true })
    }
    if (result.status === 'none') {
      return buildApiSuccess({ b2c: true, available: false, orderId: booking.baseOrderId, message: result.message, accountsUrl })
    }
    // The working behind each Transport line, from the order version the P&L was
    // priced on. An extra: a failed read never costs the statement itself.
    const pricedOrderId = pricedFrom(result) ?? booking.baseOrderId
    const transportJourneys = await fetchOrderTransportJourneys([pricedOrderId]).catch((err) => {
      console.error('[GET /api/bookings/[ref]/b2c-pnl] transport working', err)
      return []
    })
    return buildApiSuccess({
      b2c: true,
      available: true,
      transportJourneys,
      orderId: booking.baseOrderId,
      liveOrderId: booking.orderId,
      pricedOrderId,
      accountsUrl,
      ...result.data,
    })
  } catch (err) {
    console.error('[GET /api/bookings/[ref]/b2c-pnl]', err)
    return buildApiError('Could not reach the Accounts system for this B2C P&L. Try again in a moment.', 502)
  }
}
