/** Tie a chat on a linked phone to a booking, or untie it. */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { linkChat, tempWaErrorResponse, unlinkChat } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const body = await req.json().catch(() => null) as
    { sessionId?: string; chatJid?: string; chatName?: string | null; ref?: string; audience?: string } | null
  if (!body?.sessionId || !body.chatJid || !body.ref) return buildApiError('Phone, chat and booking are required')
  try {
    return buildApiSuccess(await linkChat({
      sessionId: body.sessionId, chatJid: body.chatJid, chatName: body.chatName, ref: body.ref.trim(), audience: body.audience,
    }, user.name, user.role), 'Linked')
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}

export async function DELETE(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return buildApiError('id is required')
  try {
    await unlinkChat(id, user.role)
    return buildApiSuccess({ ok: true }, 'Unlinked')
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
