/**
 * Mark a ticket On Ground — bought at the venue by the Traveller Experience
 * team — or take the mark off again. Rules: `src/lib/ticket-on-ground.ts`.
 *
 *   POST { onGround: true,  note? }  → status PURCHASED, stamped who/when/why
 *   POST { onGround: false, note? }  → back to DRAFT (only an On Ground ticket)
 *
 * The portal (G3) and Accounts approval (G4) gates are deliberately not asked:
 * nothing is bought through the office. Instead the route refuses whenever the
 * office *is* already buying it — a live Issue Desk hold or an open/paid
 * Accounts approval — so no payment is ever hidden behind the mark.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { logActivity, ACTION } from '@/lib/activity'
import { onGroundAuditNote, onGroundBlocker } from '@/lib/ticket-on-ground'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

/** The TE team is who buys on the ground, so it may mark too — not only purchasers. */
const TE_ROLES: UserRole[] = ['TE_USER', 'GT_TE_USER']

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!hasPermission(role, 'ticket:purchase') && !TE_ROLES.includes(role)) {
    return buildApiError('Forbidden — your role cannot mark tickets On Ground', 403)
  }

  const body = await req.json().catch(() => ({})) as { onGround?: unknown; note?: unknown }
  if (typeof body.onGround !== 'boolean') return buildApiError('`onGround` must be true or false')
  const on = body.onGround
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : ''

  const ticket = await prisma.ticket.findUnique({
    where: { id: params.id },
    select: {
      id: true, type: true, status: true, onGround: true, approvalStatus: true,
      portalId: true, portalName: true, fileUrl: true,
      booking: { select: { bookingRef: true, status: true } },
    },
  })
  if (!ticket) return buildApiError('Ticket not found', 404)
  if (ticket.booking.status === 'CANCELLED') {
    return buildApiError('This booking is cancelled — its tickets cannot be changed', 409)
  }

  const actor = session.user.name || session.user.email || 'Unknown'

  if (!on) {
    if (!ticket.onGround) {
      return buildApiSuccess({ id: ticket.id, onGround: false }, 'Not marked On Ground')
    }
    const updated = await prisma.ticket.update({
      where: { id: ticket.id },
      data: {
        onGround: false, onGroundBy: null, onGroundAt: null, onGroundNote: null,
        // Back to where the office picks it up. A receipt the TE team uploaded
        // stays on the ticket — it is still evidence of what was spent.
        status: 'DRAFT', purchasedAt: null,
      },
    })
    await logActivity({
      userId: session.user.id as string, action: ACTION.TICKET_PURCHASED,
      entityType: 'Ticket', entityId: ticket.id,
      details: { bookingRef: ticket.booking.bookingRef, onGround: false, note: onGroundAuditNote(false, ticket.type, note) },
    })
    return buildApiSuccess(updated, 'On Ground removed — the ticket is back to Draft')
  }

  const blocked = onGroundBlocker(ticket)
  if (blocked) {
    return ticket.onGround
      ? buildApiSuccess({ id: ticket.id, onGround: true }, blocked)
      : buildApiError(blocked, 409)
  }

  // A live hold on the Ticket Issue Desk means it is being bought on a portal
  // right now. Same check the purchase route makes; a database without the
  // desk's table simply has no holds.
  const liveHold = await prisma.ticketPortalBooking
    .findFirst({ where: { ticketId: ticket.id, liveKey: { not: null } }, select: { reference: true, provider: true } })
    .catch(() => null)
  if (liveHold) {
    return buildApiError(`This ticket has a live ${liveHold.provider} booking (${liveHold.reference ?? 'in progress'}). Release it on the Issue Desk first.`, 409)
  }

  const now = new Date()
  // A portal picked for a purchase that will now never happen is cleared:
  // Accounts' payable matching reads `portalName` and would otherwise expect to
  // pay that portal. Recorded in the log so nothing is silently lost.
  const clearedPortal = ticket.portalName
  const updated = await prisma.ticket.update({
    where: { id: ticket.id },
    data: {
      onGround: true,
      onGroundBy: actor,
      onGroundAt: now,
      onGroundNote: note || null,
      status: 'PURCHASED',
      purchasedAt: now,
      // On the ground means it is needed — it counts with the active tickets.
      activated: true,
      ...(clearedPortal && { portalId: null, portalName: null, portalRef: null, portalBy: null, portalAt: null }),
    },
  })

  await logActivity({
    userId: session.user.id as string, action: ACTION.TICKET_PURCHASED,
    entityType: 'Ticket', entityId: ticket.id,
    details: {
      bookingRef: ticket.booking.bookingRef, onGround: true,
      note: onGroundAuditNote(true, ticket.type, note),
      ...(clearedPortal && { clearedPortal }),
    },
  })

  return buildApiSuccess(
    updated,
    clearedPortal
      ? `Marked On Ground — purchased by the TE team at the venue (portal “${clearedPortal}” cleared)`
      : 'Marked On Ground — purchased by the TE team at the venue',
  )
}
