/**
 * Send one message through a QR-linked phone. A person presses Send for every
 * message; this route never loops. Duplicate and quiet-hour checks answer with
 * `needsConfirm` so the desk decides.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { sendMessage, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'
import type { SendRequest } from '@/lib/temp-wa/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 150

export async function POST(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const body = await req.json().catch(() => null) as SendRequest | null
  if (!body?.sessionId || !body.chatJid || !body.kind) return buildApiError('Phone, chat and message type are required')
  try {
    const r = await sendMessage(body, { id: user.id, name: user.name }, user.role)
    return buildApiSuccess(r, r.ok ? 'Sent' : undefined)
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
