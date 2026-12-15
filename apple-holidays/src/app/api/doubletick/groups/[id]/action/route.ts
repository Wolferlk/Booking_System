/**
 * Actions on one DoubleTick booking group:
 *   send       { text } or { quick, date? }   post into the group now
 *   preview    { since }                      what Catch-up would post (no send)
 *   catchup    { since, ids? }                post earlier guest messages once each
 *   retry      { sendId }                     resend a failed copy
 *   invite     { phone }                      send the join link to a booking contact
 *   remove     { phone }                      remove a member (admins)
 *   summary    { days }                       DoubleTick's AI summary of the chat
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import {
  canAdminDoubleTick, doubleTickErrorResponse, groupSummary, previewCatchUp, removeMember, retrySend, runCatchUp, sendFromDesk, sendInvite,
} from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'
import { QUICK_KINDS, type QuickKind } from '@/lib/doubletick/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const str = (v: unknown) => (typeof v === 'string' ? v : '')

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, error } = await deskUser()
  if (error) return error
  const b = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>
  try {
    switch (b.action) {
      case 'send': {
        const quick = QUICK_KINDS.some(q => q.kind === b.quick) ? (b.quick as QuickKind) : undefined
        await sendFromDesk(params.id, user, { text: str(b.text), quick, date: str(b.date) || undefined })
        return buildApiSuccess({ ok: true }, 'Posted to the group')
      }
      case 'preview':
        return buildApiSuccess(await previewCatchUp(params.id, user.role, str(b.since)))
      case 'catchup': {
        const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : undefined
        return buildApiSuccess(await runCatchUp(params.id, user, str(b.since), ids))
      }
      case 'retry':
        await retrySend(params.id, str(b.sendId), user)
        return buildApiSuccess({ ok: true })
      case 'invite':
        return buildApiSuccess(await sendInvite(params.id, user, str(b.phone)), 'Invite sent')
      case 'remove':
        if (!canAdminDoubleTick(user.role)) return buildApiError('Only an admin can remove a member', 403)
        await removeMember(params.id, user, str(b.phone))
        return buildApiSuccess({ ok: true }, 'Removed')
      case 'summary':
        return buildApiSuccess(await groupSummary(params.id, user.role, Number(b.days) || 3))
      default:
        return buildApiError('Unknown action')
    }
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
