import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { userCountryScope } from '@/lib/country-detection'
import { resolveBookingOrigins } from '@/lib/booking-sales-source'
import type { Prisma, UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MAX_REFS = 300

/**
 * GET /api/bookings/sales-source?refs=VN43915,IS49748,16716
 *
 * Where each booking came from: Apple (New AI System / Old Apple System) or
 * the Aahaas store (AI WhatsApp Chat, AI Call, TravelQuoteGPT B2B / B2C, App,
 * Website, B2B Agent Portal). See `src/lib/booking-sales-source.ts`.
 *
 * Read-only everywhere — nothing on the booking is written. The pages call it
 * after they have rendered, so a slow upstream never holds the list up.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT') return buildApiError('Forbidden', 403)

  const refs = Array.from(new Set(
    (req.nextUrl.searchParams.get('refs') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[A-Za-z0-9_-]{1,40}$/.test(s)),
  )).slice(0, MAX_REFS)
  if (!refs.length) return buildApiSuccess({ origins: {} })

  const userCountry = (session.user as any).country as string | undefined
  const userCountries = (session.user as any).countries as string[] | undefined
  const and: Prisma.BookingWhereInput[] = [{ bookingRef: { in: refs } }]
  if (!canSeeAllCountries(role, userCountry as any)) {
    const scope = userCountryScope(userCountry, userCountries)
    if (scope) and.push({ operationCountry: { in: scope as any } })
  }

  const bookings = await prisma.booking.findMany({
    where: { AND: and },
    select: { bookingRef: true, agent: true, cntlNumber: true, isNumber: true, createdAt: true },
  })

  const origins = await resolveBookingOrigins(bookings)
  return buildApiSuccess({ origins })
}
