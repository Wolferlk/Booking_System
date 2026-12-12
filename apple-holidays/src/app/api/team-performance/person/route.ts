/**
 * GET /api/team-performance/person?key=<person key>&kind=&anchor=&from=&to=
 * One person's recorded actions in the window (newest first, max 400), for the drawer.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireAdmin, windowFromQuery } from '@/lib/team-performance/access'
import { personTimeline } from '@/lib/team-performance/compute'
import { windowFor } from '@/lib/team-performance/window'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const sp = req.nextUrl.searchParams
  const key = sp.get('key')?.trim()
  if (!key) return buildApiError('key is required')
  let window = await windowFromQuery(sp)
  // The timeline is detail, not a roll-up: keep it to the last 31 days of the window.
  if (window.days > 31) window = windowFor('custom', new Date(Date.parse(`${window.toDate}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10), window.toDate)
  try {
    return buildApiSuccess({ window, items: await personTimeline(key, window) })
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not load the timeline', 500)
  }
}
