/**
 * My own notification and sidebar choices (lib/ui-prefs.ts).
 *
 * Reads and writes only the signed-in person's row, `user_prefs:<their id>` —
 * the id comes from the session, never from the request — so being signed in is
 * the only check needed.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { USER_PREFS_PREFIX, parseUiPrefs } from '@/lib/ui-prefs'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return buildApiError('Unauthorized', 401)
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: USER_PREFS_PREFIX + session.user.id } })
    return buildApiSuccess(parseUiPrefs(row?.value))
  } catch (err) {
    console.error('[profile/preferences] GET', err)
    return buildApiError('Your choices could not be loaded.', 500)
  }
}

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return buildApiError('Unauthorized', 401)

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return buildApiError('Nothing to save', 400)

  const prefs = parseUiPrefs(body)
  const key = USER_PREFS_PREFIX + session.user.id
  const value = JSON.stringify(prefs)
  try {
    await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
    return buildApiSuccess(prefs)
  } catch (err) {
    console.error('[profile/preferences] PUT', err)
    return buildApiError('Your choices could not be saved.', 500)
  }
}
