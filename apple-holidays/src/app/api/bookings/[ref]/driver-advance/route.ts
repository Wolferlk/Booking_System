/**
 * GET /api/bookings/[ref]/driver-advance: the rupees this booking's Sri Lankan
 * driver leaves with, for the "Vehicle & Driver" card. Accounts' own figure,
 * for Apple (IS…) and Aahaas B2C bookings alike; see booking-driver-advance.ts.
 *
 * READ-ONLY. Open to whoever may read the booking, the same rule as the Driver
 * Allocation board's advance column. Answers `{ advance: null, message: null }`
 * for a booking that has no Sri Lankan driver.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import { isB2cOriginBooking } from '@/lib/b2c-booking-sync'
import { fetchDriverAdvanceEnvelopes } from '@/lib/accounts-driver-advance-db'
import { fetchAccountsB2cDriverAdvance } from '@/lib/accounts-b2c-client'
import { fromAppleEnvelope, fromB2cEnvelope, type BookingDriverAdvanceAnswer } from '@/lib/booking-driver-advance'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

const none = (message: string | null = null): BookingDriverAdvanceAnswer => ({ advance: null, message })

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT' || !hasPermission(role, 'booking:read')) return buildApiError('Forbidden', 403)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { id: true, bookingRef: true, isNumber: true, agent: true, operationCountry: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)

  const country = booking.operationCountry as OperationCountry
  const scope = session.user.country as OperationCountry | undefined
  if (scope && scope !== 'ALL' && !isInCountryScope(country, scope)) {
    return buildApiError('Forbidden — this booking belongs to another country.', 403)
  }

  try {
    if (await isB2cOriginBooking(booking.id, booking.agent)) {
      // Many store bookings have no country set, so only a known other country is ruled out.
      if (country && country !== 'SRILANKA' && country !== 'ALL') return buildApiSuccess(none())
      const order = Number(/^\d+$/.test(booking.bookingRef) ? booking.bookingRef : booking.isNumber)
      if (!Number.isInteger(order) || order <= 0) return buildApiSuccess(none())
      const res = await fetchAccountsB2cDriverAdvance(order)
      if (res.status === 'ok') return buildApiSuccess(fromB2cEnvelope(res.data))
      // `no_advance` is a real answer; anything else means Accounts could not be asked.
      if (res.code === 'no_advance') return buildApiSuccess(none())
      console.warn('[GET /api/bookings/[ref]/driver-advance] b2c', res.message)
      return buildApiSuccess(none(country === 'SRILANKA' ? 'The driver advance could not be read from Accounts right now.' : null))
    }

    const reference = (booking.isNumber || '').trim() || booking.bookingRef
    if (country !== 'SRILANKA' && !/^IS\s*\d/i.test(reference)) return buildApiSuccess(none())
    const envelopes = await fetchDriverAdvanceEnvelopes([{ reference }])
    return buildApiSuccess(fromAppleEnvelope(envelopes.get(reference)))
  } catch (err) {
    console.error('[GET /api/bookings/[ref]/driver-advance]', err)
    return buildApiError('Could not reach Accounts for the driver advance.', 502)
  }
}
