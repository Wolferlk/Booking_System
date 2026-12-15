/** Bookings a DoubleTick group can be made for (?q=), or the suggested group name (?subject=REF). */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { doubleTickErrorResponse, findGroupCandidates, suggestSubject } from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const sp = req.nextUrl.searchParams
  try {
    const ref = sp.get('subject')
    if (ref) return buildApiSuccess({ subject: await suggestSubject(ref, user.role) })
    return buildApiSuccess(await findGroupCandidates((sp.get('q') ?? '').slice(0, 60), user.role))
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
