/**
 * GET — Guest Autopilot "How it works" for one booking: every automatic
 * message and AI call, on which date, at what guest-local time, and whether it
 * is on / off / waiting (lib/guest-autopilot-guide.ts). Read-only; sends nothing.
 * Same access as the Guest Autopilot panel (guest-automation route).
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { GUEST_AUTOMATION_ROLES } from '@/lib/guest-automation-access'
import { buildAutopilotGuide } from '@/lib/guest-autopilot-guide'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!GUEST_AUTOMATION_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { bookingRef: true, operationCountry: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)
  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as Parameters<typeof canSeeAllCountries>[1]) && userCountry && userCountry !== 'ALL' &&
      !isInCountryScope(booking.operationCountry, userCountry)) {
    return buildApiError('Forbidden', 403)
  }

  const data = await buildAutopilotGuide(booking.bookingRef)
  if (!data) return buildApiError('Booking not found', 404)
  return buildApiSuccess(data)
}
