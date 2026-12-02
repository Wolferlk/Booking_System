/**
 * POST /api/te/call-board/follow-up — acknowledge / resolve / reopen a Bad AI call.
 *
 * Body: { callKey: '<kind>:<id>', action: 'ack' | 'resolve' | 'reopen', note?: string, verdict?: string }
 *
 * Writes only its own row in `te_call_followups` (see lib/te/call-followup.ts).
 * Alerts raised on the call are moved through the call server's own API, not
 * written here. A resolve needs a note — "what did we do about it".
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { countryScope } from '@/lib/country-detection'
import { applyFollowUp, FOLLOW_UP_NOT_INSTALLED, isMissingTable, parseCallKey, type FollowUpAction } from '@/lib/te/call-followup'
import type { OperationCountry, UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ALLOWED_ROLES: UserRole[] = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']
const COUNTRY_PREFIX: Record<string, string> = { VIETNAM: 'VN', SRILANKA: 'IS', SINGAPORE: 'SG', MALAYSIA: 'MY' }
const ACTIONS: FollowUpAction[] = ['ack', 'resolve', 'reopen']

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!ALLOWED_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  let body: { callKey?: string; action?: string; note?: string; verdict?: string }
  try { body = await req.json() } catch { return buildApiError('Invalid JSON body') }

  const parsed = parseCallKey(String(body.callKey ?? ''))
  if (!parsed) return buildApiError('Unknown call')
  const action = body.action as FollowUpAction
  if (!ACTIONS.includes(action)) return buildApiError('Unknown action')
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 4000) : null
  if (action === 'resolve' && !note) return buildApiError('Add a note saying how it was resolved.')

  // ── The call record (and its booking, for country scope) ──────────────────
  const sel = { booking_ref: true, schedule_id: true, conversation_id: true } as const
  const { kind, id } = parsed
  const rec = kind === 'on_tour' ? await prisma.tbl_te_feedback.findUnique({ where: { id }, select: sel })
    : kind === 'reconfirm' ? await prisma.tbl_te_reconfirmation.findUnique({ where: { id }, select: sel })
    : await prisma.tbl_te_post_tour.findUnique({ where: { id }, select: sel })
  if (!rec) return buildApiError('Call not found', 404)

  const userCountry = session.user.country as OperationCountry | undefined
  if (!canSeeAllCountries(role, userCountry ?? 'ALL')) {
    const scoped = countryScope(userCountry || null)
    const prefixes = scoped ? scoped.map(c => COUNTRY_PREFIX[c]).filter(Boolean) : null
    if (prefixes && !prefixes.some(p => rec.booking_ref.toUpperCase().startsWith(p))) return buildApiError('Call not found', 404)
  }

  try {
    const result = await applyFollowUp({
      callKey: `${kind}:${id}`,
      action,
      note,
      verdict: typeof body.verdict === 'string' ? body.verdict.slice(0, 16) : null,
      bookingRef: rec.booking_ref.toUpperCase(),
      scheduleId: rec.schedule_id,
      conversationId: rec.conversation_id,
      user: { id: session.user.id ?? null, name: session.user.name ?? session.user.email ?? null },
    })
    return buildApiSuccess(result)
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(FOLLOW_UP_NOT_INSTALLED, 503)
    console.error('[call-board/follow-up]', err)
    return buildApiError('Could not save the follow-up', 500)
  }
}
