/**
 * The booking's "send guest automations to the agent" switch (lib/guest-route.ts).
 *
 * GET → { routed, agentDigits, guestDigits }      read-only
 * PUT { on: boolean } → flips it. Turning it ON needs a saved agent WhatsApp or
 *     phone with a country code. Either way the AI-call service is moved to the
 *     number the automations now use (when it was following the old one), and
 *     the change goes in the booking's Contact log.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { logActivity, ACTION } from '@/lib/activity'
import { logBookingEvent } from '@/lib/booking-logs'
import { GUEST_AUTOMATION_ROLES } from '@/lib/guest-automation-access'
import { isRoutedToAgent, setRoutedToAgent, pickCallDigits } from '@/lib/guest-route'
import { followCallNumber } from '@/lib/guest-route-sync'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

async function gate(ref: string) {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) }
  const role = session.user.role as UserRole
  if (!GUEST_AUTOMATION_ROLES.includes(role)) return { error: buildApiError('Forbidden', 403) }
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      bookingRef: true, operationCountry: true,
      contactWhatsapp: true, contactPhone: true, agentWhatsapp: true, agentPhone: true,
    },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }
  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as Parameters<typeof canSeeAllCountries>[1]) && userCountry && userCountry !== 'ALL' &&
      !isInCountryScope(booking.operationCountry, userCountry)) {
    return { error: buildApiError('Forbidden', 403) }
  }
  return { session, role, booking }
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await gate(params.ref)
  if ('error' in g) return g.error
  return buildApiSuccess({
    routed: await isRoutedToAgent(g.booking.bookingRef),
    agentDigits: pickCallDigits(g.booking, true),
    guestDigits: pickCallDigits(g.booking, false),
  })
}

export async function PUT(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await gate(params.ref)
  if ('error' in g) return g.error
  const { session, role, booking } = g
  const body = await req.json().catch(() => ({})) as { on?: unknown }
  if (typeof body.on !== 'boolean') return buildApiError('Send { on: true | false }')
  const on = body.on

  const before = await isRoutedToAgent(booking.bookingRef)
  const agentDigits = pickCallDigits(booking, true)
  const guestDigits = pickCallDigits(booking, false)
  if (before === on) return buildApiSuccess({ routed: on, agentDigits, guestDigits, changed: false })

  if (on && !agentDigits) {
    return buildApiError('Save an agent WhatsApp or phone number with its country code first')
  }

  await setRoutedToAgent(booking.bookingRef, on)

  const actor = session.user.name || session.user.email || 'booking page'
  const follow = await followCallNumber({
    bookingRef: booking.bookingRef,
    before: booking, after: booking,
    routedBefore: before, routedAfter: on,
    actor,
  })

  // Turned OFF with no usable guest number: the AI-call service stays where it is.
  const warning = !on && !guestDigits
    ? 'The guest has no WhatsApp with a country code, so AI calls were not moved off the agent number. Fix the guest number to move them.'
    : follow.aiCallsSync?.result === 'kept-different'
      ? `AI calls were left on +${follow.aiCallsSync.callPhone}: they were set up for a different number on purpose.`
      : follow.aiCallsSync?.result === 'failed'
        ? `AI calls could not be moved: ${follow.aiCallsSync.error}`
        : null

  const summary = on
    ? `Guest automations now go to the agent (+${agentDigits})`
    : `Guest automations back to the guest${guestDigits ? ` (+${guestDigits})` : ''}`
  await logBookingEvent({
    bookingRef: booking.bookingRef,
    section: 'contact',
    action: on ? 'route_to_agent' : 'route_to_guest',
    summary,
    changes: [{ field: 'Automations go to', from: before ? 'Agent' : 'Guest', to: on ? 'Agent' : 'Guest' }],
    reason: warning,
    actor: { id: session.user.id, name: actor },
  })
  await logActivity({
    userId: session.user.id,
    action: ACTION.BOOKING_UPDATED,
    entityType: 'Booking',
    entityId: booking.bookingRef,
    details: {
      guestRouteToAgent: on, role,
      aiCallsSync: follow.aiCallsSync, guestEngage: follow.guestEngage,
    },
  })

  return buildApiSuccess({
    routed: on, agentDigits, guestDigits, changed: true,
    aiCallsSync: follow.aiCallsSync, guestEngage: follow.guestEngage, warning,
  })
}
