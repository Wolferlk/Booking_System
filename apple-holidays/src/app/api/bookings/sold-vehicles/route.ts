import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import { getSoldVehiclesForRefs } from '@/lib/booking-vehicles'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Most bookings one request may ask about — the board sends chunks. */
const MAX_REFS = 25

/**
 * POST /api/bookings/sold-vehicles   { refs: string[] }
 *
 * The vehicle each booking was sold / quoted on — the same "Vehicle quoted"
 * the booking page's Vehicle & Driver card shows (AppleSystem quote vehicle
 * named from Apple's catalogue, or the Aahaas store's vehicle). Used by the
 * Sri Lanka Driver Allocation board, which fills its column progressively.
 *
 * Never returns rates or bata. Read-only apart from the booking card's own
 * one-row `booking_quoted_vehicles` save for bookings imported before it was
 * captured. Bookings outside the user's country are skipped.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT' || !hasPermission(role, 'booking:read')) return buildApiError('Forbidden', 403)

  let refs: string[] = []
  try {
    const body = await req.json()
    refs = Array.isArray(body?.refs) ? body.refs.map((r: unknown) => String(r ?? '').trim()).filter(Boolean) : []
  } catch {
    return buildApiError('Invalid JSON', 400)
  }
  if (!refs.length) return buildApiSuccess({ vehicles: [] })
  if (refs.length > MAX_REFS) return buildApiError(`At most ${MAX_REFS} bookings per request`, 400)

  try {
    const sessionCountry = session.user.country as OperationCountry | undefined
    let allowed = refs
    if (sessionCountry && sessionCountry !== 'ALL') {
      const rows = await prisma.booking.findMany({
        where: { bookingRef: { in: refs } },
        select: { bookingRef: true, operationCountry: true },
      })
      allowed = rows
        .filter(r => isInCountryScope(r.operationCountry as OperationCountry, sessionCountry))
        .map(r => r.bookingRef)
    }
    const vehicles = await getSoldVehiclesForRefs(allowed)
    return buildApiSuccess({ vehicles })
  } catch (err) {
    console.error('[POST /api/bookings/sold-vehicles]', err)
    return buildApiError(`Could not load vehicles: ${(err as Error)?.message ?? 'unknown error'}`, 500)
  }
}
