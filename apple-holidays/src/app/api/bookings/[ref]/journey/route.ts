/**
 * GET  /api/bookings/:ref/journey — the booking's Trip Journey (read-only).
 * POST /api/bookings/:ref/journey — record or remove a manual mark:
 *        { kind: 'confirmed' | 'reconfirmed' | 'agendaSent' | 'portalSent',
 *          action: 'mark' | 'unmark', how?: string, note?: string }
 *
 * A mark only writes this booking's `journey_marks:<REF>` row and one line in
 * the booking log. The stored BookingStatus is never changed and nothing is
 * sent to the guest.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { journeyViewer, inScope } from '@/lib/trip-journey-session'
import { journeyFor, getMarks, setMark } from '@/lib/trip-journey-server'
import { isMarkKind, MARK_LABELS } from '@/lib/trip-journey'
import { logBookingEvent } from '@/lib/booking-logs'

export const dynamic = 'force-dynamic'

async function scoped(ref: string) {
  const viewer = await journeyViewer()
  if (viewer instanceof Response) return { error: viewer }
  const booking = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: { bookingRef: true, operationCountry: true, status: true } })
  if (!booking) return { error: buildApiError('Booking not found', 404) }
  if (!inScope(viewer, booking.operationCountry)) return { error: buildApiError('Forbidden', 403) }
  return { viewer, booking }
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const s = await scoped(params.ref)
  if ('error' in s) return s.error
  try {
    const [journey, marks] = await Promise.all([journeyFor(params.ref), getMarks(params.ref)])
    return buildApiSuccess({ journey, marks, canManage: s.viewer.canManage, me: s.viewer.name })
  } catch (err) {
    console.error('[journey] GET', params.ref, err)
    return buildApiError(err instanceof Error ? err.message.slice(0, 300) : 'Could not load the journey', 500)
  }
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const s = await scoped(params.ref)
  if ('error' in s) return s.error
  const body = await req.json().catch(() => ({})) as { kind?: string; action?: string; how?: string; note?: string }
  if (!isMarkKind(body.kind)) return buildApiError('Unknown mark', 400)
  if (body.action !== 'mark' && body.action !== 'unmark') return buildApiError('action must be mark or unmark', 400)
  if (s.booking.status === 'CANCELLED') return buildApiError('This booking is cancelled', 409)

  const kind = body.kind
  const how = (body.how ?? '').trim().slice(0, 80) || 'By hand'
  const note = (body.note ?? '').trim().slice(0, 500) || null

  try {
    const before = (await getMarks(params.ref))[kind]
    if (body.action === 'unmark') {
      if (!before) return buildApiError('Nothing to remove', 404)
      // The person who made it, or an admin, may take it back.
      if (before.by !== s.viewer.name && !s.viewer.canManage) return buildApiError(`Only ${before.by} or an admin can remove this mark`, 403)
    }
    await setMark(params.ref, kind, body.action === 'mark'
      ? { by: s.viewer.name, at: new Date().toISOString(), how, note }
      : null)
    await logBookingEvent({
      bookingRef: params.ref,
      section: 'overview',
      action: body.action === 'mark' ? 'journey_mark' : 'journey_unmark',
      summary: body.action === 'mark'
        ? `Trip Journey: ${MARK_LABELS[kind]} (${how})${note ? ` — ${note}` : ''}`
        : `Trip Journey: removed "${MARK_LABELS[kind]}"`,
      actor: { id: s.viewer.id, name: s.viewer.name },
    })
    const [journey, marks] = await Promise.all([journeyFor(params.ref), getMarks(params.ref)])
    return buildApiSuccess({ journey, marks, canManage: s.viewer.canManage, me: s.viewer.name },
      body.action === 'mark' ? 'Marked' : 'Mark removed')
  } catch (err) {
    console.error('[journey] POST', params.ref, err)
    return buildApiError(err instanceof Error ? err.message.slice(0, 300) : 'Could not save', 500)
  }
}
