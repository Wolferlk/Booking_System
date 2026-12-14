/**
 * Which movement (tour day) each of a booking's tickets is for.
 *
 *   GET                                       → { movements }  — for the day picker
 *   POST  { ticketIds?: string[] }            → { movements, suggestions, aiUsed } — AI suggestions, writes nothing
 *   PATCH { placements: [{ ticketId, agendaItemId | null }] } → places tickets on movements
 *
 * Only `Ticket.agendaItemId` is written — never a ticket's status, money or
 * files. Logic: src/lib/ticket-days.ts.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { countryScope } from '@/lib/country-detection'
import { logActivity, ACTION } from '@/lib/activity'
import {
  PLACE_ROLES, loadTicketDayMovements, suggestTicketDays, placeTickets, type Placement,
} from '@/lib/ticket-days'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

type Ctx = { params: { ref: string } }

async function resolve(ref: string) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return { error: buildApiError('Unauthorized', 401) }
  const role = session.user.role as UserRole
  if (role === 'CLIENT') return { error: buildApiError('Forbidden', 403) }

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { id: true, bookingRef: true, status: true, operationCountry: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, (userCountry ?? 'ALL') as never)) {
    const scope = countryScope(userCountry)
    if (scope && !scope.includes(booking.operationCountry as never)) return { error: buildApiError('Forbidden', 403) }
  }
  const canPlace = (PLACE_ROLES as readonly string[]).includes(role)
  return { session, role, booking, canPlace }
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const r = await resolve(params.ref)
  if ('error' in r) return r.error
  const movements = await loadTicketDayMovements(r.booking.id)
  return buildApiSuccess({ movements, canPlace: r.canPlace })
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const r = await resolve(params.ref)
  if ('error' in r) return r.error
  if (!r.canPlace) return buildApiError('Your role cannot place tickets on movement days', 403)

  const body = await req.json().catch(() => ({})) as { ticketIds?: unknown }
  const ticketIds = Array.isArray(body.ticketIds)
    ? body.ticketIds.filter((v): v is string => typeof v === 'string').slice(0, 60)
    : null
  const result = await suggestTicketDays(r.booking.id, r.booking.bookingRef, ticketIds)
  return buildApiSuccess(result)
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const r = await resolve(params.ref)
  if ('error' in r) return r.error
  if (!r.canPlace) return buildApiError('Your role cannot place tickets on movement days', 403)
  if (r.booking.status === 'CANCELLED') return buildApiError('This booking is cancelled — its tickets cannot be changed', 409)

  const body = await req.json().catch(() => ({})) as { placements?: unknown }
  const placements: Placement[] = Array.isArray(body.placements)
    ? body.placements
        .filter((p): p is Placement =>
          !!p && typeof (p as Placement).ticketId === 'string'
          && ((p as Placement).agendaItemId === null || typeof (p as Placement).agendaItemId === 'string'))
        .slice(0, 100)
    : []
  if (!placements.length) return buildApiError('Nothing to place')

  let changed: number
  try {
    changed = await placeTickets(r.booking.id, placements)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not place the tickets', 422)
  }

  await logActivity({
    userId: r.session.user.id as string,
    action: ACTION.TICKET_DAY_PLACED,
    entityType: 'Booking',
    entityId: r.booking.id,
    details: { bookingRef: r.booking.bookingRef, placements },
  })

  const placed = placements.filter(p => p.agendaItemId).length
  return buildApiSuccess(
    { changed },
    placed === placements.length
      ? `${placed} ticket${placed === 1 ? '' : 's'} placed on ${placed === 1 ? 'its movement day' : 'movement days'}`
      : placed === 0 ? 'Removed from the movement day' : `${changed} tickets updated`,
  )
}
