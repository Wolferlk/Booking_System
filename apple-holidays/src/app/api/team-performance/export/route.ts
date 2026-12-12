/**
 * GET /api/team-performance/export?kind=&anchor=&from=&to=&country=
 * The Team Performance Excel file for the window on screen.
 */
import { NextRequest } from 'next/server'
import { buildApiError } from '@/lib/utils'
import { requireAdmin, scopedCountry, windowFromQuery } from '@/lib/team-performance/access'
import { buildTeamReport } from '@/lib/team-performance/compute'
import { buildWorkbook } from '@/lib/team-performance/workbook'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const sp = req.nextUrl.searchParams
  try {
    const report = await buildTeamReport({ window: await windowFromQuery(sp), country: scopedCountry(v, sp.get('country')) })
    const { buffer, filename } = await buildWorkbook(report)
    return new Response(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not build the Excel file', 500)
  }
}
