/**
 * Mark a booking as Flight Only — or take the mark off again.
 *
 * The mirror of `../hotel-only/route.ts`. The flag waives most of the
 * operational checklist (see `flight-only.ts`), so only the desks that own the
 * file may set it, the actor and the moment are stamped on the booking, and a
 * `StatusEvent` is appended so the trail says who decided and why.
 *
 * Refused while the booking is Hotel Only: the two marks together would waive
 * the whole file. The booking's lifecycle status is never touched.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { flightOnlyAuditNote } from '@/lib/flight-only'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

/** Same desks as Hotel Only. Accounts is absent — the flag changes operations, not money. */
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
    return buildApiError('Forbidden — your role cannot change the Flight Only mark', 403)
  }

  const body = await req.json().catch(() => ({})) as { flightOnly?: unknown; note?: unknown }
  if (typeof body.flightOnly !== 'boolean') {
    return buildApiError('`flightOnly` must be true or false')
  }
  const on = body.flightOnly
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : ''

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    select: { id: true, status: true, operationCountry: true, flightOnly: true, hotelOnly: true, activityOnly: true },
  })
  if (!booking) return buildApiError('Booking not found', 404)

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as any) && userCountry && userCountry !== 'ALL') {
    if (!isInCountryScope(booking.operationCountry, userCountry)) {
      return buildApiError('Forbidden', 403)
    }
  }

  if (FROZEN_STATUSES.has(booking.status)) {
    return buildApiError('This booking is cancelled — the Flight Only mark cannot be changed', 409)
  }

  if (booking.flightOnly === on) {
    return buildApiSuccess(
      { bookingRef: params.ref, flightOnly: on },
      on ? 'Already marked as Flight Only' : 'Not marked as Flight Only',
    )
  }

  if (on && booking.hotelOnly) {
    return buildApiError('This booking is marked Hotel Only — remove that mark first', 409)
  }

  if (on && booking.activityOnly) {
    return buildApiError('This booking is marked Activity Only — remove that mark first', 409)
  }

  const actor = session.user.name || session.user.email || 'Unknown'
  const now = new Date()

  const updated = await prisma.booking.update({
    where: { bookingRef: params.ref },
    data: on
      ? { flightOnly: true, flightOnlyAt: now, flightOnlyBy: actor, flightOnlyNote: note || null }
      : { flightOnly: false, flightOnlyAt: null, flightOnlyBy: null, flightOnlyNote: null },
    select: {
      bookingRef: true, flightOnly: true, flightOnlyAt: true,
      flightOnlyBy: true, flightOnlyNote: true, status: true,
    },
  })

  await prisma.statusEvent.create({
    data: {
      bookingId: booking.id,
      fromState: booking.status,
      toState:   booking.status,
      actorId:   session.user.id as string,
      note:      flightOnlyAuditNote(on, note),
    },
  }).catch(() => { /* the flag is the record that matters; never fail the write on its trail */ })

  return buildApiSuccess(
    updated,
    on
      ? `${params.ref} is now a Flight Only booking`
      : `Flight Only removed from ${params.ref}`,
  )
}
