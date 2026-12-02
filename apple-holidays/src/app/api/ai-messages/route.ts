/**
 * AI Messages — every WhatsApp message the system and the desk sent, per day.
 * Read-only (SELECTs only). Powers /dashboard/ai-messages.
 *
 * GET query params:
 *   from, to — YYYY-MM-DD (inclusive). Default: yesterday.
 *   tz       — timezone the days are cut in (default REPORT_TZ, as the AI Call Bot).
 *   id       — one message in full + its neighbours in the chat (popup lazy-load).
 *
 * Same roles and country rule as the WhatsApp inbox.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { WHATSAPP_STAFF_ROLES } from '@/lib/whatsapp'
import { DEFAULT_REPORT_TZ } from '@/lib/reports/report-window'
import { buildMessagesBoard, messageDetail } from '@/lib/ai-messages/server'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function validTz(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!(WHATSAPP_STAFF_ROLES as readonly string[]).includes(role)) return buildApiError('Forbidden', 403)

  const sp = req.nextUrl.searchParams

  const id = sp.get('id')
  if (id) {
    const detail = await messageDetail(id, role)
    return detail ? buildApiSuccess(detail) : buildApiError('Message not found', 404)
  }

  const tz = sp.get('tz') || DEFAULT_REPORT_TZ
  if (!validTz(tz)) return buildApiError('Unknown timezone')

  const board = await buildMessagesBoard({ from: sp.get('from'), to: sp.get('to'), tz, role })
  if ('error' in board) return buildApiError(board.error)
  return buildApiSuccess(board)
}
