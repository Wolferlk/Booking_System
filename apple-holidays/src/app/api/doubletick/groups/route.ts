/** DoubleTick booking groups: list, create a new one, or link an existing one. */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { createBookingGroup, doubleTickErrorResponse, linkExistingGroup, listGroupRows } from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'
import type { Streams } from '@/lib/doubletick/shared'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { user, error } = await deskUser()
  if (error) return error
  try {
    return buildApiSuccess(await listGroupRows(user.role))
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const body = await req.json().catch(() => null) as {
    bookingRef?: unknown; subject?: unknown; groupId?: unknown; streams?: Partial<Streams>; joinApproval?: unknown
  } | null
  const ref = typeof body?.bookingRef === 'string' ? body.bookingRef.trim() : ''
  if (!ref) return buildApiError('Pick a booking')
  const streams = body?.streams && typeof body.streams === 'object' ? body.streams : undefined
  try {
    const id = typeof body?.groupId === 'string' && body.groupId.trim()
      ? await linkExistingGroup({ bookingRef: ref, groupId: body.groupId.trim(), streams }, user)
      : await createBookingGroup({
          bookingRef: ref, streams, joinApproval: body?.joinApproval === true,
          subject: typeof body?.subject === 'string' ? body.subject : undefined,
        }, user)
    return buildApiSuccess({ id }, 'Group ready')
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
