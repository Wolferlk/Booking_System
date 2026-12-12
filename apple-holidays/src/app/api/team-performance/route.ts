/**
 * GET /api/team-performance?kind=day|week|month|year|custom&anchor=YYYY-MM-DD&from=&to=&country=
 *
 * The Team Performance tab of Booking Logs: per-person scores, ratings, hours
 * and category leaders for a window. Read-only; admin-only.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireAdmin, scopedCountry, windowFromQuery } from '@/lib/team-performance/access'
import { buildTeamReport } from '@/lib/team-performance/compute'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const sp = req.nextUrl.searchParams
  try {
    const window = await windowFromQuery(sp)
    const report = await buildTeamReport({ window, country: scopedCountry(v, sp.get('country')), noCompare: sp.get('compare') === '0' })
    return buildApiSuccess(report)
  } catch (err) {
    console.error('[team-performance] report failed:', err)
    return buildApiError(err instanceof Error ? err.message : 'Could not build the report', 500)
  }
}
