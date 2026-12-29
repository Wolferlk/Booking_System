import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess, isClientPortalUnlocked } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import { getBookingVehicleSummary } from '@/lib/booking-vehicles'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/bookings/[ref]/vehicles[?refresh=1]
 *
 * The booking page's "Vehicle & Driver" card: the vehicle that was sold
 * (AppleSystem quote vehicle code resolved to its name, or the Aahaas B2C
 * store's vehicle) and the drivers / vehicles / guides assigned in OPS.
 *
 * For a B2C chauffeur trip it also carries the road day by day and the cost
 * working (P&L readers only).
 *
 * Read-only — nothing is written to OPS, AppleSystem or the store. Per-km and
 * bata figures are only returned to users who may read the P&L.
 */
export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role
  if (role === 'CLIENT') return buildApiError('Forbidden', 403)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { operationCountry: true, arrivalDate: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)

  const sessionCountry = session.user.country as OperationCountry | undefined
  if (
    sessionCountry &&
    sessionCountry !== 'ALL' &&
    !isInCountryScope(booking.operationCountry as OperationCountry, sessionCountry)
  ) {
    return buildApiError('Forbidden — this booking belongs to another country.', 403)
  }

  // The trip's cost and margin follow the P&L's own rule: Ground sees none before the portal unlocks.
  const isGround = role === 'GT_USER' || role === 'GT_VN_USER'
  const mayReadPnl = hasPermission(role, 'pnl:read')

  try {
    const summary = await getBookingVehicleSummary(params.ref, {
      includeRates: mayReadPnl,
      includeCosts: mayReadPnl && (!isGround || isClientPortalUnlocked(booking.arrivalDate)),
      refresh: req.nextUrl.searchParams.get('refresh') === '1',
    })
    if (!summary) return buildApiError('Booking not found', 404)
    return buildApiSuccess(summary)
  } catch (err) {
    console.error('[GET /api/bookings/[ref]/vehicles]', err)
    return buildApiError(`Could not load vehicle details: ${(err as Error)?.message ?? 'unknown error'}`, 500)
  }
}
