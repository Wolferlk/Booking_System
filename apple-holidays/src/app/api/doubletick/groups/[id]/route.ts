/** One DoubleTick booking group: detail, settings, unlink (admins). */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { doubleTickErrorResponse, getGroupDetail, unlinkGroup, updateGroupLink } from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'
import type { Streams } from '@/lib/doubletick/shared'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function GET(req: NextRequest, { params }: Ctx) {
  const { user, error } = await deskUser()
  if (error) return error
  try {
    return buildApiSuccess(await getGroupDetail(params.id, user.role, { fresh: req.nextUrl.searchParams.get('fresh') === '1' }))
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { user, error } = await deskUser()
  if (error) return error
  const body = await req.json().catch(() => null) as { streams?: Partial<Streams>; paused?: unknown; pinDaily?: unknown; subject?: unknown } | null
  try {
    await updateGroupLink(params.id, user.role, {
      streams: body?.streams && typeof body.streams === 'object' ? body.streams : undefined,
      paused: typeof body?.paused === 'boolean' ? body.paused : undefined,
      pinDaily: typeof body?.pinDaily === 'boolean' ? body.pinDaily : undefined,
      subject: typeof body?.subject === 'string' ? body.subject : undefined,
    })
    return buildApiSuccess({ ok: true }, 'Saved')
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { user, error } = await deskUser({ admin: true })
  if (error) return error
  try {
    await unlinkGroup(params.id, user)
    return buildApiSuccess({ ok: true }, 'Unlinked')
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
