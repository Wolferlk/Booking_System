/** Chats and groups on a linked phone, with the bookings each is linked to. */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { listChats, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const sp = req.nextUrl.searchParams
  try {
    return buildApiSuccess(await listChats(sp.get('session') ?? '', user.role, sp.get('q') ?? '', sp.get('groups') === '1'))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
