/** Build a trip message exactly as the guest would get it. Sends nothing. */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { previewMessage, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'
import { isTempKind } from '@/lib/temp-wa/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const body = await req.json().catch(() => null) as { ref?: string; kind?: string; date?: string | null } | null
  if (!body?.ref || !isTempKind(body.kind)) return buildApiError('ref and a valid kind are required')
  try {
    return buildApiSuccess(await previewMessage(body.ref, body.kind, body.date ?? null, user.role))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
