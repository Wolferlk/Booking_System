/** Add a phone to link by QR. Admins only. */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { addPhone, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const { user, error } = await deskUser({ admin: true })
  if (error) return error
  const body = await req.json().catch(() => null) as { label?: string; country?: string | null } | null
  try {
    return buildApiSuccess(await addPhone(String(body?.label ?? ''), body?.country || null, user.name), 'Phone added. Scan the QR code with it.')
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
