/**
 * One linked phone: reconnect, refresh its groups (any desk user), or stop,
 * log out and rename it (admins only).
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canAdminTempWa, phoneAction, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

const DESK_ACTIONS = ['start', 'refresh-groups']

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, error } = await deskUser()
  if (error) return error
  const body = await req.json().catch(() => null) as { action?: string; label?: string; country?: string | null } | null
  const action = String(body?.action ?? '')
  if (!DESK_ACTIONS.includes(action) && !canAdminTempWa(user.role)) return buildApiError('Only an admin can do that', 403)
  try {
    return buildApiSuccess(await phoneAction(params.id, action, user.role, { label: body?.label, country: body?.country }))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
