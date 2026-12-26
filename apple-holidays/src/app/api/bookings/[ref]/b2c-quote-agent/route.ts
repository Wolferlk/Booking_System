/**
 * GET → { agent } the TravelQuoteGPT agent behind one booking (lib/b2c-quote-agent).
 * Read-only. The agency's name goes to every staff role that opens the booking;
 * the contact details only to the roles that see Contact Information on the page.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import { getB2cQuoteAgent } from '@/lib/b2c-quote-agent'

export const dynamic = 'force-dynamic'

/** Same list as `canViewClientDetails` on the booking page. */
const CONTACT_ROLES = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { bookingRef: true, operationCountry: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)
  const country = session.user.country as OperationCountry | undefined
  if (country && country !== 'ALL' && !isInCountryScope(booking.operationCountry as OperationCountry, country)) {
    return buildApiError('Forbidden — this booking belongs to another country.', 403)
  }

  try {
    const agent = await getB2cQuoteAgent(booking.bookingRef)
    if (agent && !CONTACT_ROLES.includes(session.user.role)) {
      return buildApiSuccess({ agent: { ...agent, contactName: null, email: null, phone: null } })
    }
    return buildApiSuccess({ agent })
  } catch (err) {
    console.warn('[b2c-quote-agent]', err instanceof Error ? err.message : err)
    return buildApiError('Could not read TravelQuoteGPT just now', 502)
  }
}
