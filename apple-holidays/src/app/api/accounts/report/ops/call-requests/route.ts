/**
 * Operations Board → bulk WhatsApp call requests.
 *
 *   POST { refs: string[] } — send the call-permission request to every listed
 *   booking whose request was never sent (or failed). Each booking is re-checked
 *   server-side; see lib/bulk-call-requests.ts.
 *
 * Only the desks that may send a call request from the booking page
 * (GUEST_AUTOMATION_ROLES), and only for bookings in their own country.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { logActivity, ACTION } from '@/lib/activity'
import { GUEST_AUTOMATION_ROLES } from '@/lib/guest-automation-access'
import { MAX_BULK_CALL_REQUESTS, sendBulkCallRequests } from '@/lib/bulk-call-requests'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!GUEST_AUTOMATION_ROLES.includes(role)) return buildApiError('Your role cannot send call requests to guests', 403)

  const body = await req.json().catch(() => ({})) as { refs?: unknown }
  const refs = Array.isArray(body.refs) ? body.refs.filter((r): r is string => typeof r === 'string') : []
  if (refs.length === 0) return buildApiError('No bookings selected')
  if (refs.length > MAX_BULK_CALL_REQUESTS) return buildApiError(`At most ${MAX_BULK_CALL_REQUESTS} bookings at a time`)

  const userCountry = session.user.country as string | undefined
  const scope = canSeeAllCountries(role, (userCountry ?? 'ALL') as Parameters<typeof canSeeAllCountries>[1]) ? null : (userCountry ?? null)
  const actor = session.user.name || session.user.email || 'staff'

  const results = await sendBulkCallRequests({ refs, actor, scope })
  for (const r of results.filter(x => x.status === 'sent' || x.status === 'already-allowed')) {
    await logActivity({
      userId: session.user.id, action: ACTION.BOOKING_UPDATED, entityType: 'Booking', entityId: r.bookingRef,
      details: { guestAutomation: 'approval-request-started', via: 'ops-board-bulk', result: r.status, detail: r.detail },
    })
  }
  const sent = results.filter(r => r.status === 'sent').length
  return buildApiSuccess({ results }, `${sent} call request${sent === 1 ? '' : 's'} sent`)
}
