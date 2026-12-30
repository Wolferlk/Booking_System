import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import type { UserRole } from '@prisma/client'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import { getBookingSoldLines, guestTripDetails } from '@/lib/booking-vehicles'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/bookings/[ref]/sold-lines
 *
 * What each line of an Aahaas (B2C) order was sold as: vehicle and seats,
 * package, running hours, the desk's remark. The agenda page shows it under the
 * matching movement. Empty for every other booking. Never carries a price.
 * Read-only.
 *
 * ?doc=1 answers what the print pages show (`GuestTripDetails`): the same lines
 * plus the vehicles sold, for Apple System bookings too.
 */
export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT' || !hasPermission(role, 'booking:read')) return buildApiError('Forbidden', 403)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { id: true, bookingRef: true, isNumber: true, agent: true, operationCountry: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)
  const country = session.user.country as OperationCountry | undefined
  if (country && country !== 'ALL' && !isInCountryScope(booking.operationCountry as OperationCountry, country)) {
    return buildApiError('Forbidden — this booking belongs to another country.', 403)
  }

  try {
    if (req.nextUrl.searchParams.get('doc') === '1') return buildApiSuccess(await guestTripDetails(booking.bookingRef))
    return buildApiSuccess({ lines: await getBookingSoldLines(booking) })
  } catch (err) {
    console.error('[GET /api/bookings/[ref]/sold-lines]', err)
    return buildApiError('Could not read what was sold from the Aahaas store right now.', 502)
  }
}
