/** Groups that already exist on the DoubleTick number, to link one to a booking. */
import { buildApiSuccess } from '@/lib/utils'
import { doubleTickErrorResponse, listRemoteGroups } from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await deskUser()
  if (error) return error
  try {
    return buildApiSuccess(await listRemoteGroups())
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
