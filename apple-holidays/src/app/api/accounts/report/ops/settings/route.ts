/**
 * Operations Board settings (the gear on the board).
 *
 *   PUT { callRequestHotelOnly: boolean } — admins only.
 *
 * Reading needs no route: the board payload carries the settings it was counted
 * with. Writes one system_settings row and one activity log; no booking changes.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { logActivity } from '@/lib/activity'
import {
  OPS_BOARD_SETTINGS_KEY, OPS_BOARD_SETTINGS_ROLES, type OpsBoardSettings,
} from '@/lib/reports/ops-board-settings'

export const dynamic = 'force-dynamic'

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!OPS_BOARD_SETTINGS_ROLES.includes(session.user.role)) return buildApiError('Only admins can change the board settings', 403)

  const body = await req.json().catch(() => null) as Partial<OpsBoardSettings> | null
  if (typeof body?.callRequestHotelOnly !== 'boolean') return buildApiError('callRequestHotelOnly must be true or false')
  const next: OpsBoardSettings = { callRequestHotelOnly: body.callRequestHotelOnly }

  try {
    const value = JSON.stringify(next)
    await prisma.systemSetting.upsert({
      where: { key: OPS_BOARD_SETTINGS_KEY },
      update: { value },
      create: { key: OPS_BOARD_SETTINGS_KEY, value },
    })
  } catch (err) {
    console.error('[ops-board-settings] save failed', err)
    return buildApiError('Could not save. Nothing was changed.', 500)
  }
  await logActivity({
    userId: session.user.id, action: 'OPS_BOARD_SETTINGS_UPDATED', entityType: 'SystemSetting', entityId: OPS_BOARD_SETTINGS_KEY,
    details: { ...next },
  })
  return buildApiSuccess(next, 'Board settings saved')
}
