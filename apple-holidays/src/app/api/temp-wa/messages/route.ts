/** Recent messages of one chat. Never sends a read receipt. */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { chatMessages, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const sp = req.nextUrl.searchParams
  try {
    return buildApiSuccess(await chatMessages(sp.get('session') ?? '', sp.get('jid') ?? '', user.role))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
