/**
 * GET /api/activity-check/final-agenda — Activity Check → Final Agenda tab.
 *
 * ?basis=arrival|departure|created|sent|travelling &from=yyyy-mm-dd &to=yyyy-mm-dd
 * &country=VIETNAM|SRILANKA|SINGAPORE_MALAYSIA… &cancelled=1
 *
 * Read-only: reads bookings and the Reconfirmation desk's case rows. Nothing
 * is sent or changed — working a booking stays on the Reconfirmation desk.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { ACTIVITY_CHECK_ROLES } from '@/lib/activity-check'
import { buildFinalAgendaRegister, parseFaQuery } from '@/lib/final-agenda-register'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!ACTIVITY_CHECK_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  const u = session.user as { country?: string; countries?: string[] }
  try {
    const payload = await buildFinalAgendaRegister(parseFaQuery(req.nextUrl.searchParams), {
      role, country: u.country, countries: u.countries,
    })
    return buildApiSuccess(payload)
  } catch (err) {
    console.error('[activity-check/final-agenda]', err)
    return buildApiError(err instanceof Error ? err.message : 'Final agenda register failed', 500)
  }
}
