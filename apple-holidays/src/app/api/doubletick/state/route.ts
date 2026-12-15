/** DoubleTick desk: connection, switch, sending number and today's counts. */
import { buildApiSuccess } from '@/lib/utils'
import { doubleTickErrorResponse, getDeskState } from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { user, error } = await deskUser()
  if (error) return error
  try {
    return buildApiSuccess(await getDeskState(user.role))
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
