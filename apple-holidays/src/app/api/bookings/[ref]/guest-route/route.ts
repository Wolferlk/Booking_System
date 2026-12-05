/**
 * Who gets the booking's guest automations (lib/guest-route.ts).
 *
 * GET → { route: { messages, calls }, routed, agentDigits, guestDigits }   read-only
 * PUT { messages?: 'guest'|'agent'|'both', calls?: 'guest'|'agent' }
 *     Anything that reaches the agent needs a saved agent WhatsApp or phone
 *     with a country code. When the calls side changes, the AI-call service is
 *     moved to that number (when it was following the old one). The change
 *     goes in the booking's Contact log.
 *     The old switch body { on: boolean } still works: on = agent + agent.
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
import {
  getGuestRoute, setGuestRoute, pickCallDigits, isMessageRoute, isCallRoute, usesAgent, describeRoute,
  type GuestRoute,
} from '@/lib/guest-route'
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

const MSG_LABEL = { guest: 'Guest', agent: 'Agent', both: 'Guest + Agent' } as const
const CALL_LABEL = { guest: 'Guest', agent: 'Agent' } as const

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await gate(params.ref)
  if ('error' in g) return g.error
  const route = await getGuestRoute(g.booking.bookingRef)
  return buildApiSuccess({
    route,
    routed: route.calls === 'agent' && route.messages === 'agent',
    agentDigits: pickCallDigits(g.booking, true),
    guestDigits: pickCallDigits(g.booking, false),
  })
}

export async function PUT(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await gate(params.ref)
  if ('error' in g) return g.error
  const { session, role, booking } = g
  const body = await req.json().catch(() => ({})) as { on?: unknown; messages?: unknown; calls?: unknown }

  const before = await getGuestRoute(booking.bookingRef)
  let next: GuestRoute
  if (typeof body.on === 'boolean') {
    next = body.on ? { messages: 'agent', calls: 'agent' } : { messages: 'guest', calls: 'guest' }
  } else {
    if (body.messages !== undefined && !isMessageRoute(body.messages)) return buildApiError('messages must be guest, agent or both')
    if (body.calls !== undefined && !isCallRoute(body.calls)) return buildApiError('calls must be guest or agent')
    if (body.messages === undefined && body.calls === undefined) return buildApiError('Send { messages, calls }')
    next = {
      messages: (body.messages as GuestRoute['messages'] | undefined) ?? before.messages,
      calls: (body.calls as GuestRoute['calls'] | undefined) ?? before.calls,
    }
  }

  const agentDigits = pickCallDigits(booking, true)
  const guestDigits = pickCallDigits(booking, false)
  const out = (changed: boolean, extra: Record<string, unknown> = {}) => buildApiSuccess({
    route: next, routed: next.calls === 'agent' && next.messages === 'agent', agentDigits, guestDigits, changed, ...extra,
  })
  if (before.messages === next.messages && before.calls === next.calls) return out(false)

  // Newly reaching the agent needs a number to reach them on.
  const newlyToAgent =
    (next.messages === 'agent' && before.messages !== 'agent') ||   // agent-only cuts the guest off
    (next.messages === 'both' && before.messages === 'guest') ||
    (next.calls === 'agent' && before.calls !== 'agent')
  if (newlyToAgent && !agentDigits) {
    return buildApiError('Save an agent WhatsApp or phone number with its country code first')
  }

  await setGuestRoute(booking.bookingRef, next)

  const actor = session.user.name || session.user.email || 'booking page'
  const callsChanged = before.calls !== next.calls
  const follow = callsChanged
    ? await followCallNumber({
        bookingRef: booking.bookingRef,
        before: booking, after: booking,
        routedBefore: before.calls === 'agent', routedAfter: next.calls === 'agent',
        actor,
      })
    : null
  // The guest's extra WhatsApp numbers: paused while calls go to the agent, back on with the guest.
  if (callsChanged) {
    await import('@/lib/guest-extra-numbers').then(m => m.syncExtraCallServices(booking.bookingRef)).catch(() => {})
  }

  // Calls back to the guest with no usable guest number: the AI-call service stays where it is.
  const warning = callsChanged && next.calls === 'guest' && !guestDigits
    ? 'The guest has no WhatsApp with a country code, so AI calls were not moved off the agent number. Fix the guest number to move them.'
    : follow?.aiCallsSync?.result === 'kept-different'
      ? `AI calls were left on +${follow.aiCallsSync.callPhone}: they were set up for a different number on purpose.`
      : follow?.aiCallsSync?.result === 'failed'
        ? `AI calls could not be moved: ${follow.aiCallsSync.error}`
        : null

  const changes: { field: string; from: string; to: string }[] = []
  if (before.messages !== next.messages) changes.push({ field: 'Automatic messages go to', from: MSG_LABEL[before.messages], to: MSG_LABEL[next.messages] })
  if (callsChanged) changes.push({ field: 'AI calls go to', from: CALL_LABEL[before.calls], to: CALL_LABEL[next.calls] })

  await logBookingEvent({
    bookingRef: booking.bookingRef,
    section: 'contact',
    action: usesAgent(next) ? 'route_to_agent' : 'route_to_guest',
    summary: `Guest automations: ${describeRoute(next)}`,
    changes,
    reason: warning,
    actor: { id: session.user.id, name: actor },
  })
  await logActivity({
    userId: session.user.id,
    action: ACTION.BOOKING_UPDATED,
    entityType: 'Booking',
    entityId: booking.bookingRef,
    details: {
      guestRoute: { from: before, to: next }, role,
      aiCallsSync: follow?.aiCallsSync ?? null, guestEngage: follow?.guestEngage ?? null,
    },
  })

  return out(true, { aiCallsSync: follow?.aiCallsSync ?? null, guestEngage: follow?.guestEngage ?? null, warning })
}
