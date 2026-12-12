/**
 * GET /api/festive-theme — the Festive Theme switch, for any signed-in staff
 * member (the shell reads it to decide whether to dress the screen).
 * Read-only. Written by admins through /api/admin/settings
 * (key `ops_festive_theme`), see lib/festive-theme.ts. Default: OFF.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { FESTIVE_THEME_KEY, parseFestiveTheme, type FestiveTheme } from '@/lib/festive-theme'

export const dynamic = 'force-dynamic'

// Every open OPS tab asks on load and every few minutes; one tiny row, cached.
let cache: { at: number; value: FestiveTheme } | null = null
const CACHE_MS = 20_000

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  if (!cache || Date.now() - cache.at > CACHE_MS) {
    let value = parseFestiveTheme(null)
    try {
      const row = await prisma.systemSetting.findUnique({ where: { key: FESTIVE_THEME_KEY } })
      value = parseFestiveTheme(row?.value)
    } catch { /* unreadable → default (off) */ }
    cache = { at: Date.now(), value }
  }
  return buildApiSuccess(cache.value)
}
