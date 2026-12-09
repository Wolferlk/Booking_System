/**
 * GET /api/bookings/[ref]/agenda/email-defaults
 *
 * What the agenda "Send via Email" modal starts with: the guest email (To) and
 * the CC list — Settings → Agenda Email default CCs plus the booking's file
 * handler (lib/agenda-email-config.ts). The desk can change all of it.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { agendaEmailDefaults } from '@/lib/agenda-email-config'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { contactEmail: true, fileHandler: true, operationCountry: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)
  const role = session.user.role as UserRole
  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as Parameters<typeof canSeeAllCountries>[1]) && userCountry && userCountry !== 'ALL' &&
      !isInCountryScope(booking.operationCountry, userCountry)) {
    return buildApiError('Forbidden', 403)
  }
  return buildApiSuccess(await agendaEmailDefaults(booking))
}
