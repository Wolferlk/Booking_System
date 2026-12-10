/**
 * Mark a booking as Activity Only, or take the mark off again.
 *
 * Built the same way as `../flight-only/route.ts`. The flag waives hotels, hotel
 * reconfirmation and flights (see `activity-only.ts`). Only the desks that own
 * the file may set it. The actor and time are stamped on the booking, and a
 * `StatusEvent` records who decided it and why.
 *
 * Refused while the booking is Hotel Only or Flight Only. The booking's
 * lifecycle status is never touched.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { activityOnlyAuditNote } from '@/lib/activity-only'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

/** Same desks as Hotel Only and Flight Only. Accounts is absent — the flag changes operations, not money. */
const CAN_SET: UserRole[] = [
  'BT_USER', 'GT_USER', 'GT_TE_USER', 'TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
]

const FROZEN_STATUSES = new Set<string>(['CANCELLED'])

export async function PATCH(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!CAN_SET.includes(role)) {
    return buildApiError('Forbidden — your role cannot change the Activity Only mark', 403)
  }

  const body = await req.json().catch(() => ({})) as { activityOnly?: unknown; note?: unknown }
  if (typeof body.activityOnly !== 'boolean') {
    return buildApiError('`activityOnly` must be true or false')
  }
  const on = body.activityOnly
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : ''

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { id: true, status: true, operationCountry: true, activityOnly: true, hotelOnly: true, flightOnly: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as any) && userCountry && userCountry !== 'ALL') {
    if (!isInCountryScope(booking.operationCountry, userCountry)) {
      return buildApiError('Forbidden', 403)
    }
  }

  if (FROZEN_STATUSES.has(booking.status)) {
    return buildApiError('This booking is cancelled — the Activity Only mark cannot be changed', 409)
  }

  if (booking.activityOnly === on) {
    return buildApiSuccess(
      { bookingRef: params.ref, activityOnly: on },
      on ? 'Already marked as Activity Only' : 'Not marked as Activity Only',
    )
  }

  if (on && booking.hotelOnly) {
    return buildApiError('This booking is marked Hotel Only — remove that mark first', 409)
  }
  if (on && booking.flightOnly) {
    return buildApiError('This booking is marked Flight Only — remove that mark first', 409)
  }

  const actor = session.user.name || session.user.email || 'Unknown'
  const now = new Date()

  const updated = await prisma.booking.update({
    where: { bookingRef: params.ref },
    data: on
      ? { activityOnly: true, activityOnlyAt: now, activityOnlyBy: actor, activityOnlyNote: note || null }
      : { activityOnly: false, activityOnlyAt: null, activityOnlyBy: null, activityOnlyNote: null },
    select: {
      bookingRef: true, activityOnly: true, activityOnlyAt: true,
      activityOnlyBy: true, activityOnlyNote: true, status: true,
    },
  })

  await prisma.statusEvent.create({
    data: {
      bookingId: booking.id,
      fromState: booking.status,
      toState:   booking.status,
      actorId:   session.user.id as string,
      note:      activityOnlyAuditNote(on, note),
    },
  }).catch(() => { /* the flag is the record that matters; never fail the write on its trail */ })

  return buildApiSuccess(
    updated,
    on
      ? `${params.ref} is now an Activity Only booking`
      : `Activity Only removed from ${params.ref}`,
  )
}
