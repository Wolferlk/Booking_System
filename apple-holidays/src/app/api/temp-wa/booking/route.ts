/** One booking's trip messages, their status on both channels, and the send history. */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { bookingPack, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const ref = req.nextUrl.searchParams.get('ref')?.trim()
  if (!ref) return buildApiError('ref is required')
  try {
    return buildApiSuccess(await bookingPack(ref, user.role))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
